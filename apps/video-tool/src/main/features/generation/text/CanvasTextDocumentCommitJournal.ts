import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { canonicalJson, type GenerationRun, type GenerationSelection, type GenerationTextAdoptionOutcome } from '@hoodmagic/generation-core'
import type { TextDocumentGuardSnapshot } from '../../../workflows/workflowTextDocumentGuard'

import { atomicPublishFileIfAbsent, atomicWriteJson, serializeJsonPathOperation } from '../../../persistence/atomicJson'

export type CanvasTextDocumentCommitIntent = Readonly<{
  version: 1
  runId: string
  workflowId: string
  nodeId: string
  snapshotIdentity: string
  explicitSelection?: TextDocumentGuardSnapshot & Readonly<{ selectionId: string; selectionRevision: number; artifactId: string }>
}>

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const fileNameFor = (runId: string): string => `${digest(runId)}.json`
const identityFor = (run: GenerationRun): string => digest(canonicalJson({
  input: run.inputSnapshot,
  configuration: run.configurationSnapshot,
  owner: run.owner ?? null,
}))
const intentFor = (run: GenerationRun): CanvasTextDocumentCommitIntent => Object.freeze({
  version: 1,
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  snapshotIdentity: identityFor(run),
})
const sameIntent = (left: CanvasTextDocumentCommitIntent, right: CanvasTextDocumentCommitIntent): boolean =>
  left.version === right.version && left.runId === right.runId && left.workflowId === right.workflowId &&
  left.nodeId === right.nodeId && left.snapshotIdentity === right.snapshotIdentity
const missing = (error: unknown): boolean => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')

/** A Main-private write-ahead obligation, separate from artifact materialization. */
export class CanvasTextDocumentCommitJournal {
  private readonly directory: string
  private readonly outcomesDirectory: string

  constructor(dataDirectory: string) {
    this.directory = join(dataDirectory, 'generation-v2', 'text-document-commits')
    this.outcomesDirectory = join(dataDirectory, 'generation-v2', 'text-document-adoptions')
  }

  async recordOutcome(run: GenerationRun, outcome: GenerationTextAdoptionOutcome): Promise<void> {
    const path = join(this.outcomesDirectory, fileNameFor(run.id))
    await serializeJsonPathOperation(path, async () => {
      await mkdir(this.outcomesDirectory, { recursive: true })
      await atomicWriteJson(path, { ...intentFor(run), outcome })
    })
  }

  async readOutcome(run: GenerationRun): Promise<GenerationTextAdoptionOutcome | undefined> {
    const path = join(this.outcomesDirectory, fileNameFor(run.id))
    try {
      if ((await stat(path)).size > 16_384) throw new Error('Text document adoption receipt is too large.')
      const value = JSON.parse(await readFile(path, 'utf8')) as CanvasTextDocumentCommitIntent & { outcome?: unknown }
      if (!sameIntent(value, intentFor(run)) || !['applied', 'user_edited', 'superseded', 'target_deleted', 'storage_pending'].includes(String(value.outcome))) {
        throw new Error('Text document adoption receipt is invalid.')
      }
      return value.outcome as GenerationTextAdoptionOutcome
    } catch (error) { if (missing(error)) return undefined; throw error }
  }

  matchesRun(intent: CanvasTextDocumentCommitIntent, run: GenerationRun): boolean {
    return run.mediaKind === 'text' && run.owner?.kind !== 'storyboard' && run.owner?.kind !== 'chat' &&
      sameIntent(intent, intentFor(run))
  }

  async hasPending(run: GenerationRun): Promise<boolean> {
    const intent = await this.read(join(this.directory, fileNameFor(run.id)))
    return Boolean(intent && this.matchesRun(intent, run))
  }

  async pendingFor(run: GenerationRun): Promise<CanvasTextDocumentCommitIntent | undefined> {
    const intent = await this.read(join(this.directory, fileNameFor(run.id)))
    if (intent && !this.matchesRun(intent, run)) throw new Error('Text document commit obligation identity does not match.')
    return intent
  }

  async prepareExplicitSelection(run: GenerationRun, selection: GenerationSelection, snapshot: TextDocumentGuardSnapshot): Promise<void> {
    if (selection.runId !== run.id || !selection.artifactId || selection.policy !== 'pinned') throw new Error('Text history adoption requires its pinned selection.')
    const path = join(this.directory, fileNameFor(run.id))
    await serializeJsonPathOperation(path, async () => {
      await mkdir(this.directory, { recursive: true })
      await atomicWriteJson(path, { ...intentFor(run), explicitSelection: { ...snapshot, selectionId: selection.id, selectionRevision: selection.revision, artifactId: selection.artifactId } })
    })
  }

  async prepare(run: GenerationRun): Promise<void> {
    const intent = intentFor(run)
    const path = join(this.directory, fileNameFor(run.id))
    await serializeJsonPathOperation(path, async () => {
      await mkdir(this.directory, { recursive: true })
      await atomicPublishFileIfAbsent(path, Buffer.from(JSON.stringify(intent), 'utf8'))
      const saved = await this.read(path)
      if (!saved || !sameIntent(saved, intent)) throw new Error('Text document commit obligation identity does not match.')
    })
  }

  async completeRun(run: GenerationRun): Promise<void> {
    await this.complete(intentFor(run))
  }

  async complete(intent: CanvasTextDocumentCommitIntent): Promise<void> {
    const path = join(this.directory, fileNameFor(intent.runId))
    await serializeJsonPathOperation(path, async () => {
      const saved = await this.read(path)
      if (!saved) return
      if (!sameIntent(saved, intent)) throw new Error('Text document commit obligation identity does not match.')
      // A manual history adoption can replace the older automatic obligation
      // while its artifact was being read. That older attempt cannot retire it.
      if (JSON.stringify(saved.explicitSelection) !== JSON.stringify(intent.explicitSelection)) return
      await unlink(path).catch(error => { if (!missing(error)) throw error })
    })
  }

  async listPending(onError: (error: unknown) => void): Promise<readonly CanvasTextDocumentCommitIntent[]> {
    let names: string[]
    try { names = await readdir(this.directory) }
    catch (error) { if (missing(error)) return Object.freeze([]); throw error }
    const pending: CanvasTextDocumentCommitIntent[] = []
    // Only this journal's pending files are read; no successful-run history is scanned.
    for (const name of names.filter(value => /^[a-f0-9]{64}\.json$/u.test(value)).sort()) {
      try {
        const intent = await this.read(join(this.directory, name))
        if (intent && fileNameFor(intent.runId) !== name) throw new Error('Text document commit obligation path does not match.')
        if (intent) pending.push(intent)
      } catch { onError(new Error('A pending text document commit obligation could not be read.')) }
    }
    return Object.freeze(pending)
  }

  private async read(path: string): Promise<CanvasTextDocumentCommitIntent | undefined> {
    try {
      if ((await stat(path)).size > 16_384) throw new Error('Text document commit obligation is too large.')
      const value: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Text document commit obligation is invalid.')
      const record = value as Record<string, unknown>
      if (record.version !== 1 || ![record.runId, record.workflowId, record.nodeId].every(item => typeof item === 'string' && item.trim().length > 0 && item.length <= 1_000) ||
          typeof record.snapshotIdentity !== 'string' || !/^[a-f0-9]{64}$/u.test(record.snapshotIdentity)) {
        throw new Error('Text document commit obligation is invalid.')
      }
      const explicit = record.explicitSelection
      if (explicit !== undefined) {
        if (!explicit || typeof explicit !== 'object' || Array.isArray(explicit)) throw new Error('Text history adoption obligation is invalid.')
        const value = explicit as Record<string, unknown>
        if (![value.selectionId, value.artifactId, value.expectedDocumentTextIdentity].every(item => typeof item === 'string' && item.length > 0 && item.length <= 1_000) ||
          !Number.isSafeInteger(value.selectionRevision) || (value.selectionRevision as number) < 0 ||
          !Number.isSafeInteger(value.expectedWorkflowRevision) || (value.expectedWorkflowRevision as number) < 0 ||
          value.expectedInstanceId !== undefined && (typeof value.expectedInstanceId !== 'string' || !value.expectedInstanceId || !Number.isSafeInteger(value.expectedBodyRevision) || (value.expectedBodyRevision as number) < 0)) throw new Error('Text history adoption obligation is invalid.')
      }
      return Object.freeze({ version: 1, runId: record.runId as string, workflowId: record.workflowId as string, nodeId: record.nodeId as string, snapshotIdentity: record.snapshotIdentity, ...(explicit ? { explicitSelection: explicit as NonNullable<CanvasTextDocumentCommitIntent['explicitSelection']> } : {}) })
    } catch (error) { if (missing(error)) return undefined; throw error }
  }
}
