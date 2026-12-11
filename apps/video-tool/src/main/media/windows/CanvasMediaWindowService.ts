import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type {
  VideoAnnotationDocument,
  VideoAnnotationDocumentRef,
  VideoAnnotationFrame,
  VideoAnnotationSaveRequest,
  VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import {
  type CanvasMediaSubmission,
  type CanvasMediaWindowDraft,
  type CanvasMediaWindowSession,
  canvasMediaIdentifier,
  type OpenCanvasMediaWindowRequest,
  parseOpenCanvasMediaWindow,
} from '../../../shared/ipc/canvasMediaWindow'
import type { AnnotationSaveReceipt, CanvasVideoAnnotationTargetSaveRequest } from '../../../shared/ipc/videoAnnotation'
import type { RendererGenerationRuntimeModelDto } from '../../../shared/providerConfigurationV5Contracts'
import { withCanvasMediaRecoveryUrl } from './CanvasMediaWindowResourceUrl'
import { mediaSessionResourceUrl, releaseMediaSessionResource } from './MediaSessionResources'
import { parseCanvasAnnotationTargetSave } from './VideoAnnotationTargetSupport'

export type ResolvedCanvasMedia = {
  kind: 'image' | 'video'
  mediaUrl: string
  title: string
  revision: string
  width?: number | undefined
  height?: number | undefined
  durationSeconds?: number | undefined
  primarySource?: VideoPrimarySourceIdentity | undefined
  modelConfigId?: string | undefined
  availability: CanvasMediaWindowSession['availability']
  workflowRevision: number
  targetFingerprint?: string | undefined
  annotationSourceFingerprint?: string | undefined
  initialDraft?: CanvasMediaWindowDraft | undefined
  /** Main-private original bytes/locator. Never included in the public projection. */
  bytes?: Uint8Array | undefined
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | undefined
  filePath?: string | undefined
  /** Actual producing node when the clicked node is a read-only result proxy. */
  sourceNodeId?: string | undefined
}
export type CanvasMediaGenerationCommand = {
  commandId: string
  graphCommandId: string
  targetNodeId: string
  targetFingerprint?: string | undefined
  /** A previous dispatch established this target; removal must never become add_nodes. */
  targetMustExist?: boolean | undefined
}
export const CANVAS_MEDIA_COMMAND_LIMIT = 2048
export type CanvasMediaWindowJournal = {
  version: 1
  revision: string
  draftRevision: number
  draft?: CanvasMediaWindowDraft | undefined
  /** Only an existing or graph-assigned target. Uncommitted plans stay in commands. */
  targetNodeId?: string | undefined
  targetFingerprint?: string | undefined
  commandId?: string | undefined
  fingerprint?: string | undefined
  submission?: CanvasMediaSubmission | undefined
  sourceChanged?: boolean | undefined
  /** Durable receipts for *all* explicit commands, not just the latest. */
  commands?:
    | Record<string, { fingerprint: string; command: CanvasMediaGenerationCommand; submission: CanvasMediaSubmission }>
    | undefined
}
export type CanvasMediaWindowDependencies = {
  resolveSource(request: OpenCanvasMediaWindowRequest): Promise<ResolvedCanvasMedia>
  readEnvironment(): Promise<{
    theme: 'dark' | 'light'
    language: 'zh' | 'en'
    models: readonly RendererGenerationRuntimeModelDto[]
  }>
  loadJournal(key: string): Promise<CanvasMediaWindowJournal | undefined>
  mutateJournal(
    key: string,
    update: (current: CanvasMediaWindowJournal | undefined) => CanvasMediaWindowJournal,
  ): Promise<CanvasMediaWindowJournal>
  assertOwnerActive?(owner: number): void
  publish(owner: number, session: CanvasMediaWindowSession): void
  exportOriginal(
    owner: number,
    request: OpenCanvasMediaWindowRequest,
    source: ResolvedCanvasMedia,
    sessionId: string,
  ): Promise<{ cancelled: boolean }>
  validateDraft(
    request: OpenCanvasMediaWindowRequest,
    source: ResolvedCanvasMedia,
    input: unknown,
    generating: boolean,
  ): Promise<CanvasMediaWindowDraft>
  submit(
    request: OpenCanvasMediaWindowRequest,
    source: ResolvedCanvasMedia,
    draft: CanvasMediaWindowDraft,
    command: CanvasMediaGenerationCommand,
  ): Promise<CanvasMediaSubmission>
  findSubmission(
    request: OpenCanvasMediaWindowRequest,
    command: CanvasMediaGenerationCommand,
  ): Promise<CanvasMediaSubmission | undefined>
  cancelSubmission(
    request: OpenCanvasMediaWindowRequest,
    submission: CanvasMediaSubmission,
  ): Promise<CanvasMediaSubmission>
  captureAnnotation(source: VideoPrimarySourceIdentity, timestamp: number): Promise<VideoAnnotationFrame>
  loadAnnotation(ref: VideoAnnotationDocumentRef): Promise<VideoAnnotationDocument>
  saveAnnotation(request: VideoAnnotationSaveRequest): Promise<VideoAnnotationDocumentRef>
  saveAnnotationTarget?(
    request: OpenCanvasMediaWindowRequest,
    source: ResolvedCanvasMedia,
    input: CanvasVideoAnnotationTargetSaveRequest,
    legacyDraft?: import('../../../shared/ipc/canvasMediaWindow').CanvasMediaOperationDraft,
    targetNodeId?: string,
  ): Promise<AnnotationSaveReceipt>
  projectAnnotation?(
    reference: VideoAnnotationDocumentRef,
  ): Promise<readonly import('@hoodmagic/video-core').VideoAnnotationMaterialProjection[]>
}
type Entry = {
  id: string
  key: string
  owner: number
  request: OpenCanvasMediaWindowRequest
  resolved: ResolvedCanvasMedia
  journal: CanvasMediaWindowJournal
  mode: 'preview' | 'edit'
  dirty: boolean
  closed: boolean
  annotations: Set<string>
  pending?: Promise<CanvasMediaSubmission>
  observedDraftRevision: number
  publicationSequence: number
  frameSelectionRevision?: number
  recoveryId: string
  sourceIssue?: string | undefined
}
export class CanvasMediaWindowInputError extends Error {}
/** Closed safe reasons; provider messages, URLs and paths never enter this projection. */
export const canvasVideoEditErrorCodes = [
  'video_edit_source_facts_pending',
  'video_edit_source_duration_invalid',
  'video_edit_source_identity_invalid',
  'video_edit_reference_duplicate',
  'video_edit_annotation_stale',
  'video_edit_model_unavailable',
  'video_edit_parameters_invalid',
  'video_edit_target_conflict',
  'video_edit_preflight_rejected',
] as const
export function canvasVideoEditFail(
  code: (typeof canvasVideoEditErrorCodes)[number],
  stage: string,
  field: string,
): never {
  throw Object.assign(new CanvasMediaWindowInputError(code), { code, stage, field })
}
export function canvasVideoEditFailureReason(error: unknown): string | undefined {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return canvasVideoEditErrorCodes.find((allowed) => allowed === code)
}
/** Only local closed vocabulary is projected; never copy exception messages or raw diagnostics. */
export function canvasVideoEditDiagnostic(error: unknown, requestId?: string): CanvasMediaSubmission['diagnostic'] {
  const code = canvasVideoEditFailureReason(error)
  if (!code) return undefined
  const stages = ['source', 'model', 'parameters', 'annotation', 'references', 'graph', 'preflight']
  const fields = [
    'source',
    'mediaFacts',
    'duration',
    'modelConfigId',
    'output',
    'annotationDocument',
    'referenceAssetIds',
    'target',
    'graph',
  ]
  const input = error as { stage?: unknown; field?: unknown }
  return {
    code,
    stage: stages.includes(String(input.stage)) ? String(input.stage) : 'preflight',
    field: fields.includes(String(input.field)) ? String(input.field) : 'graph',
    ...(requestId && canvasMediaIdentifier(requestId) ? { requestId } : {}),
  }
}
export const canvasMediaFail = (message: string): never => {
  throw new CanvasMediaWindowInputError(message)
}
export const canvasMediaFingerprint = (value: unknown): string => {
  const canonical = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(canonical)
      : input && typeof input === 'object'
        ? Object.fromEntries(
            Object.keys(input)
              .sort()
              .map((key) => [key, canonical((input as Record<string, unknown>)[key])]),
          )
        : input
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
}
export const canvasMediaRecord = (input: unknown, keys?: readonly string[]): Record<string, unknown> => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Invalid Canvas media request.')
  if (keys && Object.keys(input).some((key) => !keys.includes(key)))
    throw new TypeError('Unsupported Canvas media field.')
  return input as Record<string, unknown>
}
const clone = <T>(input: T): T => structuredClone(input)
const plannedTarget = (key: string): string => `canvas-media-edit-${key.slice(0, 40)}`
const publicSubmission = (
  request: OpenCanvasMediaWindowRequest,
  key: string,
  value: CanvasMediaSubmission | undefined,
): CanvasMediaSubmission | undefined => {
  if (request.target.kind !== 'derived' || value?.nodeId !== plannedTarget(key)) return value
  const { nodeId: _privatePlan, ...submission } = value
  return submission
}
/** Compatibility for journals written before admission plans became private. No status/command is unlocked. */
const normalizeJournal = (
  request: OpenCanvasMediaWindowRequest,
  key: string,
  journal: CanvasMediaWindowJournal,
): CanvasMediaWindowJournal => {
  if (request.target.kind !== 'derived') return journal
  const targetNodeId = journal.targetNodeId === plannedTarget(key) ? undefined : journal.targetNodeId
  return {
    ...journal,
    targetNodeId,
    targetFingerprint: targetNodeId ? journal.targetFingerprint : undefined,
    submission: publicSubmission(request, key, journal.submission),
    ...(journal.commands
      ? {
          commands: Object.fromEntries(
            Object.entries(journal.commands).map(([id, receipt]) => [
              id,
              { ...receipt, submission: publicSubmission(request, key, receipt.submission)! },
            ]),
          ),
        }
      : {}),
  }
}
/** Separate sessions, journals and Canvas commands. No active page or Chat authority enters this service. */
export class CanvasMediaWindowService {
  private readonly annotationSaves = new Map<string, number>()
  hasUnsavedAnnotations(workflowId: string, nodeId: string): boolean {
    return [...this.entries.values()].some(
      (entry) =>
        !entry.closed &&
        entry.resolved.kind === 'video' &&
        entry.request.workflowId === workflowId &&
        this.target(entry) === nodeId &&
        (entry.dirty || this.annotationSaves.has(entry.id)),
    )
  }
  private readonly entries = new Map<string, Entry>()
  private readonly opening = new Map<string, Promise<{ sessionId: string }>>()
  private readonly retiredOwners = new Set<number>()
  private disposed = false
  constructor(private readonly dependencies: CanvasMediaWindowDependencies) {}
  /** Synchronous Main permission queries never load sources or alter a journal. */
  hasOwnedSession(owner: number): boolean {
    return (
      !this.disposed &&
      !this.retiredOwners.has(owner) &&
      [...this.entries.values()].some((entry) => entry.owner === owner && !entry.closed)
    )
  }
  hasActiveVideoPreview(owner: number): boolean {
    if (this.disposed || this.retiredOwners.has(owner)) return false
    const entries = [...this.entries.values()].filter((entry) => entry.owner === owner && !entry.closed)
    const entry = entries[0]
    return (
      entries.length === 1 &&
      entry?.mode === 'preview' &&
      entry.resolved.kind === 'video' &&
      entry.resolved.availability === 'available'
    )
  }
  private target(entry: Entry, journal = entry.journal): string | undefined {
    const existing = entry.request.target.kind === 'existing' ? entry.request.target.nodeId : undefined
    if (existing && journal.targetNodeId && journal.targetNodeId !== existing)
      return canvasMediaFail('The established Canvas editing target cannot change.')
    return existing ?? (journal.targetNodeId === plannedTarget(entry.key) ? undefined : journal.targetNodeId)
  }
  private submission(
    entry: Entry,
    journal: CanvasMediaWindowJournal,
    value: CanvasMediaSubmission,
  ): CanvasMediaSubmission {
    const submission = publicSubmission(entry.request, entry.key, value)!
    const editingTarget = this.target(entry, journal)
    const receipt =
      entry.resolved.kind === 'video' && journal.commandId ? journal.commands?.[journal.commandId] : undefined
    // A locally saved replacement editor does not acquire the historical task.
    // Only its already-persisted command/receipt can authorize the old task node.
    const historicalTarget = receipt?.command.targetMustExist
      ? receipt.command.targetNodeId
      : publicSubmission(entry.request, entry.key, receipt?.submission)?.nodeId
    const target = historicalTarget ?? editingTarget
    if (receipt && submission.commandId && submission.commandId !== receipt.command.commandId)
      return canvasMediaFail('The Canvas command receipt has a different command owner.')
    if (receipt?.submission.runId && submission.runId && submission.runId !== receipt.submission.runId)
      return canvasMediaFail('The Canvas command receipt has a different run owner.')
    if (submission.workflowId && submission.workflowId !== entry.request.workflowId)
      return canvasMediaFail('The Canvas command receipt has a different owner.')
    if (submission.nodeId && target && submission.nodeId !== target)
      return canvasMediaFail('The established Canvas editing target cannot change.')
    return submission
  }
  private async mutate(
    key: string,
    update: (current: CanvasMediaWindowJournal | undefined) => CanvasMediaWindowJournal,
  ) {
    const journal = await this.dependencies.mutateJournal(key, (current) => {
      if (current && (current.version !== 1 || !Number.isSafeInteger(current.draftRevision)))
        return canvasMediaFail('Saved Canvas draft cannot be read. It has not been overwritten.')
      return update(current)
    })
    for (const entry of this.entries.values()) if (!entry.closed && entry.key === key) entry.journal = clone(journal)
    return journal
  }
  async open(owner: number, input: unknown): Promise<{ sessionId: string }> {
    if (this.disposed || this.retiredOwners.has(owner)) return canvasMediaFail('The parent window is closed.')
    this.dependencies.assertOwnerActive?.(owner)
    const request = parseOpenCanvasMediaWindow(input)
    const { initialMode: _mode, initialFrameId: _frame, ...identity } = request
    const key = canvasMediaFingerprint(identity)
    const existing = [...this.entries.values()].find((e) => !e.closed && e.owner === owner && e.key === key)
    if (existing) {
      await this.verify(existing, true)
      if (request.initialMode === 'edit') existing.mode = 'edit'
      if (request.initialFrameId !== undefined) {
        existing.request.initialFrameId = request.initialFrameId
        existing.frameSelectionRevision = (existing.frameSelectionRevision ?? 0) + 1
      }
      await this.publish(existing)
      return { sessionId: existing.id }
    }
    const openingKey = `${owner}:${key}`
    const pending = this.opening.get(openingKey)
    if (pending) {
      const result = await pending,
        entry = this.entries.get(result.sessionId)
      if (!entry || entry.closed) return canvasMediaFail('The parent window is closed.')
      if (request.initialMode === 'edit') entry.mode = 'edit'
      if (request.initialFrameId !== undefined) {
        entry.request.initialFrameId = request.initialFrameId
        entry.frameSelectionRevision = (entry.frameSelectionRevision ?? 0) + 1
      }
      await this.publish(entry)
      return result
    }
    const operation = (async () => {
      const resolved = await this.dependencies.resolveSource(request)
      let journal = await this.mutate(key, (latest) =>
        !latest
          ? {
              version: 1,
              revision: resolved.revision,
              draftRevision: 0,
              draft: resolved.initialDraft,
              ...(request.target.kind === 'existing'
                ? { targetNodeId: request.target.nodeId, targetFingerprint: resolved.targetFingerprint }
                : {}),
            }
          : normalizeJournal(
              request,
              key,
              latest.revision !== resolved.revision ? { ...latest, sourceChanged: true } : latest,
            ),
      )
      if (resolved.kind === 'video' && journal.targetNodeId) {
        // A derived editor becomes an ordinary fixed target after its first save.
        // Read its latest authored state on reopen without rewriting old journals.
        const target = await this.dependencies
          .resolveSource({ ...request, target: { kind: 'existing', nodeId: journal.targetNodeId } })
          .catch(() => undefined)
        if (target?.initialDraft?.kind === 'video') {
          resolved.initialDraft = target.initialDraft
          journal = { ...journal, draft: target.initialDraft }
        }
      }
      if (this.disposed || this.retiredOwners.has(owner)) return canvasMediaFail('The parent window is closed.')
      this.dependencies.assertOwnerActive?.(owner)
      const entry: Entry = {
        id: randomUUID(),
        key,
        owner,
        request,
        resolved,
        journal,
        mode: request.initialMode,
        dirty: false,
        closed: false,
        annotations: new Set(),
        observedDraftRevision: journal.draftRevision,
        publicationSequence: 0,
        recoveryId: randomUUID(),
      }
      this.entries.set(entry.id, entry)
      try {
        await this.recover(owner, entry.id)
        await this.publish(entry)
        if (entry.closed || this.disposed || this.retiredOwners.has(owner))
          return canvasMediaFail('The parent window is closed.')
        return { sessionId: entry.id }
      } catch (error) {
        entry.closed = true
        this.entries.delete(entry.id)
        releaseMediaSessionResource(entry.id)
        throw error
      }
    })()
    this.opening.set(openingKey, operation)
    try {
      return await operation
    } finally {
      this.opening.delete(openingKey)
    }
  }
  private entry(owner: number, sessionId: string): Entry {
    const entry = this.entries.get(sessionId)
    if (
      !canvasMediaIdentifier(sessionId) ||
      !entry ||
      entry.closed ||
      this.disposed ||
      entry.owner !== owner ||
      this.retiredOwners.has(owner)
    )
      return canvasMediaFail('Canvas media session does not belong to the caller.')
    this.dependencies.assertOwnerActive?.(owner)
    return entry
  }
  assertOwnedSession(owner: number, sessionId: string): void {
    this.entry(owner, sessionId)
  }
  /** Used by narrow ancillary IPC before exposing references or opening a native picker. */
  async assertSession(owner: number, sessionId: string): Promise<void> {
    await this.verify(this.entry(owner, sessionId), true)
  }
  hasDirtyOwner(owner: number): boolean {
    return [...this.entries.values()].some(
      (entry) => entry.owner === owner && !entry.closed && (entry.dirty || this.annotationSaves.has(entry.id)),
    )
  }
  private async verify(
    entry: Entry,
    allowUnavailable = false,
    acknowledgeSource = false,
  ): Promise<ResolvedCanvasMedia> {
    try {
      const current = await this.dependencies.resolveSource(entry.request)
      if (entry.closed) return canvasMediaFail('Canvas media window is closed.')
      this.entry(entry.owner, entry.id)
      if (
        current.kind !== entry.resolved.kind ||
        (!acknowledgeSource &&
          (current.revision !== entry.resolved.revision ||
            !isDeepStrictEqual(current.primarySource, entry.resolved.primarySource)))
      )
        return canvasMediaFail(
          'The original Canvas media changed. Your draft is retained; save explicitly to acknowledge the verified original before generating.',
        )
      if (
        entry.resolved.annotationSourceFingerprint &&
        current.annotationSourceFingerprint !== entry.resolved.annotationSourceFingerprint
      )
        return canvasMediaFail('The fixed Canvas primary source binding changed. Your annotations are retained.')
      entry.resolved = current
      entry.sourceIssue = undefined
      return current
    } catch (error) {
      if (!allowUnavailable || entry.closed) throw error
      this.entry(entry.owner, entry.id)
      entry.sourceIssue = 'The originating Canvas, node or original is unavailable or changed. Your draft is retained.'
      entry.resolved = { ...entry.resolved, availability: 'missing' }
      return entry.resolved
    }
  }
  private async projection(entry: Entry): Promise<CanvasMediaWindowSession> {
    const environment = await this.dependencies.readEnvironment()
    this.entry(entry.owner, entry.id)
    return clone({
      ...entry.request,
      sessionId: entry.id,
      kind: entry.resolved.kind,
      ...(entry.request.initialFrameId ? { frameSelectionRevision: entry.frameSelectionRevision ?? 0 } : {}),
      mediaUrl: mediaSessionResourceUrl(
        entry.owner,
        'canvas',
        entry.id,
        withCanvasMediaRecoveryUrl(entry.resolved.mediaUrl, entry.recoveryId),
        async () => {
          await this.verify(this.entry(entry.owner, entry.id))
        },
      ),
      title: entry.resolved.title,
      width: entry.resolved.width,
      height: entry.resolved.height,
      durationSeconds: entry.resolved.durationSeconds,
      primarySource: entry.resolved.primarySource,
      mode: entry.mode,
      ...environment,
      originalModelConfigId: entry.resolved.modelConfigId,
      availability: entry.resolved.availability,
      sourceIssue: entry.sourceIssue,
      draft: entry.journal.draft,
      draftRevision: entry.journal.draftRevision,
      workflowRevision: entry.resolved.workflowRevision,
      targetNodeId: this.target(entry),
      submission: entry.journal.submission
        ? this.submission(entry, entry.journal, entry.journal.submission)
        : undefined,
      savedDraftSourceChanged: entry.journal.sourceChanged === true,
      draftMatchesSubmission:
        !!entry.journal.fingerprint && entry.journal.fingerprint === canvasMediaFingerprint(entry.journal.draft),
    })
  }
  async read(owner: number, sessionId: string): Promise<CanvasMediaWindowSession> {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry, true)
    entry.observedDraftRevision = entry.journal.draftRevision
    return this.projection(entry)
  }
  private async publish(entry: Entry): Promise<void> {
    const owner = entry.owner
    if (entry.closed) return
    const sequence = ++entry.publicationSequence
    let view: CanvasMediaWindowSession
    try {
      view = await this.projection(entry)
    } catch (error) {
      if (entry.closed) return
      throw error
    }
    if (!entry.closed && entry.owner === owner && entry.publicationSequence === sequence)
      this.dependencies.publish(owner, view)
  }
  private async publishKey(key: string) {
    await Promise.all([...this.entries.values()].filter((e) => !e.closed && e.key === key).map((e) => this.publish(e)))
  }
  async synchronize(): Promise<void> {
    await Promise.all(
      [...this.entries.values()]
        .map(async (entry) => {
          if (entry.closed) return
          if (!entry.pending) await this.recover(entry.owner, entry.id)
          await this.verify(entry, true)
          await this.publish(entry)
        })
        .map((operation) => operation.catch(() => {})),
    )
  }
  async setMode(owner: number, sessionId: string, input: unknown): Promise<CanvasMediaWindowSession> {
    const value = canvasMediaRecord(input, ['mode'])
    if (value.mode !== 'preview' && value.mode !== 'edit') throw new TypeError('Invalid Canvas media mode.')
    const entry = this.entry(owner, sessionId)
    entry.mode = value.mode
    await this.verify(entry, true)
    await this.publish(entry)
    return this.projection(entry)
  }
  markDirty(owner: number, sessionId: string, input: unknown): void {
    const value = canvasMediaRecord(input, ['dirty'])
    if (typeof value.dirty !== 'boolean') throw new TypeError('Invalid Canvas media dirty state.')
    this.entry(owner, sessionId).dirty = value.dirty
  }
  isDirty(owner: number, sessionId: string): boolean {
    return this.entry(owner, sessionId).dirty
  }
  private expectedRevision(entry: Entry, value: unknown): number {
    if (value === undefined) return entry.observedDraftRevision
    if (!Number.isSafeInteger(value) || Number(value) < 0) throw new TypeError('Invalid Canvas media draft revision.')
    return Number(value)
  }
  async save(owner: number, sessionId: string, input: unknown): Promise<CanvasMediaWindowSession> {
    const value = canvasMediaRecord(input, ['draft', 'expectedDraftRevision']),
      entry = this.entry(owner, sessionId)
    // Loss of the original must not erase or prevent saving authored work.
    await this.verify(entry, true, true)
    const expected = this.expectedRevision(entry, value.expectedDraftRevision)
    const draft = await this.dependencies.validateDraft(entry.request, entry.resolved, value.draft, false)
    let targetAcknowledgement: Pick<CanvasMediaWindowJournal, 'targetFingerprint'> = {}
    if (entry.resolved.availability === 'available') {
      const targetNodeId = this.target(entry)
      if (targetNodeId)
        try {
          const target = await this.dependencies.resolveSource({
            ...entry.request,
            target: { kind: 'existing', nodeId: targetNodeId },
          })
          if (target.availability === 'available')
            targetAcknowledgement = { targetFingerprint: target.targetFingerprint }
        } catch {
          // Saving authored work is not generation admission. An unavailable
          // target leaves its pin/receipt and latest serialized fingerprint intact.
        }
    }
    const saved = await this.mutate(entry.key, (latest) => {
      if (entry.closed) return canvasMediaFail('Canvas media window is closed.')
      this.entry(owner, sessionId)
      const current = latest ?? entry.journal
      if (current.draftRevision !== expected)
        return canvasMediaFail(
          'Canvas draft revision conflict. Your local edits are retained; reload the saved draft before replacing it.',
        )
      return {
        ...current,
        draft,
        draftRevision: current.draftRevision + 1,
        ...(entry.resolved.availability === 'available'
          ? { revision: entry.resolved.revision, sourceChanged: false, ...targetAcknowledgement }
          : {}),
      }
    })
    entry.observedDraftRevision = saved.draftRevision
    entry.dirty = false
    await this.publishKey(entry.key)
    return this.projection(entry)
  }
  async download(owner: number, sessionId: string): Promise<{ cancelled: boolean }> {
    const entry = this.entry(owner, sessionId),
      source = await this.verify(entry)
    return this.dependencies.exportOriginal(owner, entry.request, source, sessionId)
  }
  async submit(owner: number, sessionId: string, input: unknown): Promise<CanvasMediaSubmission> {
    const value = canvasMediaRecord(input, ['draft', 'commandId', 'expectedDraftRevision'])
    if (!canvasMediaIdentifier(value.commandId)) throw new TypeError('Invalid Canvas media command identity.')
    const entry = this.entry(owner, sessionId)
    if (entry.resolved.kind === 'video')
      return canvasMediaFail(
        'Save annotations and generate from the Canvas video editor node. Existing tasks remain queryable.',
      )
    if (entry.pending) {
      // Different payloads never silently acquire another in-flight command.
      const result = await entry.pending
      const receipt = entry.journal.commands?.[value.commandId]
      if (receipt) {
        const normalized = await this.dependencies.validateDraft(entry.request, entry.resolved, value.draft, true)
        if (receipt.fingerprint !== canvasMediaFingerprint(normalized))
          return canvasMediaFail('A Canvas generation command cannot be reused with different input.')
      }
      return result
    }
    const operation = this.runSubmission(
      entry,
      value.commandId,
      value.draft,
      this.expectedRevision(entry, value.expectedDraftRevision),
    )
    entry.pending = operation
    try {
      return await operation
    } finally {
      if (entry.pending === operation) delete entry.pending
    }
  }
  private async runSubmission(
    entry: Entry,
    commandId: string,
    input: unknown,
    expected: number,
  ): Promise<CanvasMediaSubmission> {
    // Admission faults have a proven pre-dispatch outcome. Return a receipt so
    // the child does not mistake an IPC rejection for a lost provider acceptance.
    let current: ResolvedCanvasMedia, draft: CanvasMediaWindowDraft
    try {
      current = await this.verify(entry)
      if (current.availability !== 'available' || entry.journal.sourceChanged)
        return canvasMediaFail('The original Canvas media is unavailable or changed. Your draft is retained.')
      draft = await this.dependencies.validateDraft(entry.request, current, input, true)
    } catch (error) {
      const reason = canvasVideoEditFailureReason(error)
      if (!reason) throw error
      return {
        status: 'failed',
        error: reason,
        diagnostic: canvasVideoEditDiagnostic(error, commandId),
        workflowId: entry.request.workflowId,
      }
    }
    const fingerprint = canvasMediaFingerprint(draft)
    let dispatch = false
    let replay: CanvasMediaSubmission | undefined
    const admitted = await this.mutate(entry.key, (latest) => {
      if (entry.closed) return canvasMediaFail('Canvas media window is closed.')
      this.entry(entry.owner, entry.id)
      const journal = latest ?? entry.journal
      const receipt = journal.commands?.[commandId]
      if (receipt && receipt.fingerprint !== fingerprint)
        return canvasMediaFail('A Canvas generation command cannot be reused with different input.')
      if (receipt) {
        replay = receipt.submission
        return journal
      }
      if (journal.submission && ['submitting', 'acceptance_unknown'].includes(journal.submission.status)) return journal
      if (journal.draftRevision !== expected)
        return canvasMediaFail('Canvas draft revision conflict. Save or reload the current draft before generating.')
      if (Object.keys(journal.commands ?? {}).length >= CANVAS_MEDIA_COMMAND_LIMIT)
        return canvasMediaFail(
          'Canvas command journal has reached its 2048 command limit. Existing receipts and saved drafts are retained.',
        )
      const establishedTarget = this.target(entry, journal)
      const targetNodeId = establishedTarget ?? plannedTarget(entry.key)
      const stable = canvasMediaFingerprint([entry.key, commandId]).slice(0, 40)
      const command: CanvasMediaGenerationCommand = {
        commandId: `canvas-media-run-${stable}`,
        graphCommandId: `canvas-media-graph-${stable}`,
        targetNodeId,
        targetFingerprint: establishedTarget ? journal.targetFingerprint : undefined,
        targetMustExist: !!establishedTarget,
      }
      const submission: CanvasMediaSubmission = {
        status: 'submitting',
        commandId: command.commandId,
        workflowId: entry.request.workflowId,
        ...(establishedTarget ? { nodeId: establishedTarget } : {}),
      }
      dispatch = true
      return {
        ...journal,
        draft,
        draftRevision: journal.draftRevision + 1,
        commandId,
        fingerprint,
        submission,
        commands: { ...journal.commands, [commandId]: { fingerprint, command, submission } },
      }
    })
    if (!dispatch) return clone(this.submission(entry, admitted, replay ?? admitted.submission!))
    entry.observedDraftRevision = admitted.draftRevision
    entry.dirty = false
    const command = admitted.commands![commandId]!.command
    await this.publishKey(entry.key)
    let outcome: CanvasMediaSubmission
    try {
      outcome =
        (await this.dependencies.findSubmission(entry.request, command)) ??
        (await this.dependencies.submit(entry.request, current, draft, command))
    } catch (error) {
      const known = await this.dependencies.findSubmission(entry.request, command).catch(() => undefined)
      // A proven pre-dispatch validation/conflict failure is retryable. All
      // transport/acceptance uncertainty remains locked across a restart.
      const rejected =
        error instanceof CanvasMediaWindowInputError ||
        !!(error && typeof error === 'object' && 'canvasMediaRejected' in error)
      const rejectedTarget =
        error &&
        typeof error === 'object' &&
        'canvasMediaTargetNodeId' in error &&
        typeof error.canvasMediaTargetNodeId === 'string'
          ? error.canvasMediaTargetNodeId
          : undefined
      const establishedTarget = rejectedTarget ?? known?.nodeId ?? this.target(entry, admitted)
      outcome = known?.runId
        ? known
        : {
            status: rejected ? 'failed' : 'acceptance_unknown',
            commandId: command.commandId,
            workflowId: entry.request.workflowId,
            ...(establishedTarget ? { nodeId: establishedTarget } : {}),
            ...(rejected ? { diagnostic: canvasVideoEditDiagnostic(error, command.commandId) } : {}),
            error: rejected
              ? (canvasVideoEditFailureReason(error) ??
                'Canvas generation could not start. Check source, model and conflicting node fields; your draft is retained.')
              : 'Acceptance is unknown. Recover this command; do not generate again.',
          }
    }
    outcome = this.submission(entry, entry.journal, outcome)
    const targetNodeId = outcome.nodeId ?? this.target(entry)
    let targetFingerprint = admitted.targetFingerprint
    if (targetNodeId)
      try {
        targetFingerprint = (
          await this.dependencies.resolveSource({
            ...entry.request,
            target: { kind: 'existing', nodeId: targetNodeId },
          })
        ).targetFingerprint
      } catch {}
    await this.mutate(entry.key, (latest) => {
      const journal = latest ?? admitted,
        receipt = journal.commands?.[commandId]
      if (!receipt) return journal
      this.submission(entry, journal, outcome)
      return {
        ...journal,
        ...(journal.commandId === commandId ? { submission: outcome, targetFingerprint, targetNodeId } : {}),
        commands: {
          ...journal.commands,
          [commandId]: {
            ...receipt,
            command: { ...receipt.command, ...(targetNodeId ? { targetNodeId, targetMustExist: true } : {}) },
            submission: outcome,
          },
        },
      }
    })
    await this.publishKey(entry.key)
    return clone(outcome)
  }
  async recover(owner: number, sessionId: string): Promise<CanvasMediaSubmission> {
    const entry = this.entry(owner, sessionId),
      observed = entry.journal
    const receipt = observed.commandId ? observed.commands?.[observed.commandId] : undefined
    if (!receipt || entry.pending)
      return clone(this.submission(entry, observed, observed.submission ?? { status: 'idle' }))
    const known = await this.dependencies.findSubmission(entry.request, receipt.command).catch(() => undefined)
    const outcome = this.submission(
      entry,
      observed,
      known?.runId || receipt.submission.status !== 'failed'
        ? (known ??
            (receipt.submission.status === 'submitting'
              ? { ...receipt.submission, status: 'acceptance_unknown' as const }
              : receipt.submission))
        : receipt.submission,
    )
    const commandTargetNodeId =
      outcome.nodeId ?? (receipt.command.targetMustExist ? receipt.command.targetNodeId : undefined)
    let targetFingerprint = observed.targetFingerprint
    // Query-only recovery may establish a previously private plan, but progress
    // polling is not consent to acknowledge somebody else's authored changes.
    if (commandTargetNodeId && !this.target(entry, observed))
      try {
        targetFingerprint = (
          await this.dependencies.resolveSource({
            ...entry.request,
            target: { kind: 'existing', nodeId: commandTargetNodeId },
          })
        ).targetFingerprint
      } catch {}
    const saved = await this.mutate(entry.key, (latest) => {
      const journal = latest ?? observed
      if (journal.commandId !== observed.commandId || !isDeepStrictEqual(journal.submission, observed.submission))
        return journal
      this.submission(entry, journal, outcome)
      // Re-read the editing pin inside the transaction: saveAsNew may have
      // completed while this historical query was in flight.
      const editingTarget = this.target(entry, journal)
      return {
        ...journal,
        submission: outcome,
        targetNodeId: editingTarget ?? commandTargetNodeId,
        targetFingerprint: editingTarget ? journal.targetFingerprint : targetFingerprint,
        commands: {
          ...journal.commands,
          [observed.commandId!]: {
            ...receipt,
            command: {
              ...receipt.command,
              ...(commandTargetNodeId ? { targetNodeId: commandTargetNodeId, targetMustExist: true } : {}),
            },
            submission: outcome,
          },
        },
      }
    })
    if (!entry.closed) await this.publish(entry)
    return clone(saved.submission ?? { status: 'idle' })
  }
  async cancel(owner: number, sessionId: string): Promise<CanvasMediaSubmission> {
    const entry = this.entry(owner, sessionId),
      beforeRecovery = clone(entry.journal)
    const submission = await this.recover(owner, sessionId)
    // Recovery may await an old query while another author submits a new command.
    // It is not consent to cancel that newer run, or to dispatch after session close.
    this.entry(owner, sessionId)
    if (
      entry.journal.commandId !== beforeRecovery.commandId ||
      (beforeRecovery.submission?.runId && submission.runId !== beforeRecovery.submission.runId)
    )
      return canvasMediaFail('The Canvas command receipt has a different command owner.')
    if (!submission.runId)
      return canvasMediaFail('No accepted Canvas run is available to cancel. Recover the command first.')
    const observed = clone(entry.journal),
      commandId = observed.commandId
    const captured = commandId ? observed.commands?.[commandId] : undefined
    const runId = submission.runId,
      runCommandId = captured?.command.commandId ?? submission.commandId
    if (
      (runCommandId && submission.commandId && submission.commandId !== runCommandId) ||
      (captured?.submission.runId && captured.submission.runId !== runId)
    )
      return canvasMediaFail('The Canvas command receipt has a different run owner.')
    this.submission(entry, observed, submission)
    const result = await this.dependencies.cancelSubmission(entry.request, submission)
    if (
      result.runId !== runId ||
      (runCommandId && result.commandId && result.commandId !== runCommandId) ||
      (submission.taskId && result.taskId && result.taskId !== submission.taskId)
    )
      return canvasMediaFail('The Canvas cancellation receipt has a different command or run owner.')
    const outcome = this.submission(entry, observed, {
      // A partial legacy acknowledgement may omit immutable identities, but its
      // current status/diagnostics must not inherit an old acceptance warning.
      ...(submission.commandId ? { commandId: submission.commandId } : {}),
      ...(submission.taskId ? { taskId: submission.taskId } : {}),
      ...(submission.workflowId ? { workflowId: submission.workflowId } : {}),
      ...(submission.nodeId ? { nodeId: submission.nodeId } : {}),
      ...result,
    })
    await this.mutate(entry.key, (latest) => {
      const journal = latest ?? observed,
        receipt = commandId ? journal.commands?.[commandId] : undefined
      // An accepted explicit cancellation owns only its original durable receipt.
      // It may finish after close, but cannot acquire a replacement command/draft.
      if (
        captured &&
        (!receipt ||
          receipt.fingerprint !== captured.fingerprint ||
          !isDeepStrictEqual(receipt.command, captured.command) ||
          (receipt.submission.runId && receipt.submission.runId !== runId))
      )
        return journal
      const stillLatest =
        journal.commandId === commandId &&
        journal.submission?.runId === runId &&
        (!runCommandId || !journal.submission.commandId || journal.submission.commandId === runCommandId)
      return {
        ...journal,
        ...(stillLatest ? { submission: outcome } : {}),
        ...(captured && receipt && commandId
          ? { commands: { ...journal.commands, [commandId]: { ...receipt, submission: outcome } } }
          : {}),
      }
    })
    await this.publishKey(entry.key)
    return outcome
  }
  async capture(owner: number, sessionId: string, input: unknown): Promise<VideoAnnotationFrame> {
    const value = canvasMediaRecord(input, ['source', 'timestamp']),
      entry = this.entry(owner, sessionId)
    await this.verify(entry)
    if (
      !entry.resolved.primarySource ||
      !isDeepStrictEqual(value.source, entry.resolved.primarySource) ||
      typeof value.timestamp !== 'number' ||
      !Number.isFinite(value.timestamp) ||
      value.timestamp < 0 ||
      (entry.resolved.durationSeconds !== undefined && value.timestamp > entry.resolved.durationSeconds)
    )
      return canvasMediaFail('Annotation source or timestamp does not belong to this Canvas window.')
    const frame = await this.dependencies.captureAnnotation(entry.resolved.primarySource, value.timestamp)
    if (entry.closed) return canvasMediaFail('Canvas media window is closed.')
    this.entry(owner, sessionId)
    entry.annotations.add(frame.id)
    return frame
  }
  async loadAnnotation(owner: number, sessionId: string, input: unknown): Promise<VideoAnnotationDocument> {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry)
    const document = await this.dependencies.loadAnnotation(input as VideoAnnotationDocumentRef)
    if (entry.closed || !isDeepStrictEqual(document.source, entry.resolved.primarySource))
      return canvasMediaFail('Annotation does not belong to this Canvas window.')
    this.entry(owner, sessionId)
    document.keyframes.forEach((frame) => {
      entry.annotations.add(frame.frame.id)
    })
    return document
  }
  async saveAnnotation(owner: number, sessionId: string, input: unknown): Promise<VideoAnnotationDocumentRef> {
    const entry = this.entry(owner, sessionId)
    await this.verify(entry)
    const value = canvasMediaRecord(input)
    if (
      !entry.resolved.primarySource ||
      !isDeepStrictEqual(value.source, entry.resolved.primarySource) ||
      !Array.isArray(value.keyframes) ||
      value.keyframes.some(
        (frame) =>
          !frame || typeof frame !== 'object' || !entry.annotations.has((frame as { frameId: string }).frameId),
      )
    )
      return canvasMediaFail('Annotation frames do not belong to this Canvas window.')
    return this.dependencies.saveAnnotation(input as VideoAnnotationSaveRequest)
  }

  async projectAnnotation(owner: number, sessionId: string, reference: unknown) {
    await this.loadAnnotation(owner, sessionId, reference)
    this.entry(owner, sessionId)
    if (!this.dependencies.projectAnnotation) return canvasMediaFail('Annotation projection is unavailable.')
    return this.dependencies.projectAnnotation(reference as VideoAnnotationDocumentRef)
  }
  async saveAnnotationTarget(owner: number, sessionId: string, input: unknown): Promise<AnnotationSaveReceipt> {
    const entry = this.entry(owner, sessionId),
      request = parseCanvasAnnotationTargetSave(input)
    const expected = entry.journal.draftRevision
    this.annotationSaves.set(entry.id, (this.annotationSaves.get(entry.id) ?? 0) + 1)
    entry.dirty = true
    try {
      await this.verify(entry)
      if (
        entry.resolved.kind !== 'video' ||
        !entry.resolved.primarySource ||
        !isDeepStrictEqual(request.annotation.source, entry.resolved.primarySource) ||
        request.annotation.keyframes.some((frame) => !entry.annotations.has(frame.frameId))
      )
        return canvasMediaFail('Annotation frames do not belong to this Canvas window.')
      if (!this.dependencies.saveAnnotationTarget) return canvasMediaFail('Annotation target saving is unavailable.')
      this.entry(owner, sessionId)
      const receipt = await this.dependencies.saveAnnotationTarget(
        entry.request,
        entry.resolved,
        request,
        entry.journal.draft?.kind === 'video' ? entry.journal.draft.operationDraft : undefined,
        this.target(entry),
      )
      // Node creation and recovery stay in the authoritative annotation journal;
      // this session projection never stamps that receipt into a newer editor.
      if (entry.closed) return receipt
      this.entry(owner, sessionId)
      const authoritative =
        receipt.prompt !== undefined && receipt.targetNodeId
          ? await this.dependencies
              .resolveSource({ ...entry.request, target: { kind: 'existing', nodeId: receipt.targetNodeId } })
              .catch(() => undefined)
          : undefined
      if (
        receipt.prompt !== undefined &&
        receipt.targetNodeId &&
        (authoritative?.initialDraft?.kind !== 'video' ||
          authoritative.initialDraft.operationDraft.prompt !== receipt.prompt ||
          !isDeepStrictEqual(authoritative.initialDraft.operationDraft.annotationPrompt, receipt.annotationPrompt))
      )
        return receipt
      let applied = false
      const saved = await this.mutate(entry.key, (latest) => {
        const journal = latest ?? entry.journal
        if (entry.closed || journal.draftRevision !== expected) return journal
        this.entry(owner, sessionId)
        applied = true
        const draft =
          authoritative?.initialDraft?.kind === 'video'
            ? structuredClone(authoritative.initialDraft)
            : journal.draft?.kind === 'video'
              ? structuredClone(journal.draft)
              : entry.resolved.initialDraft?.kind === 'video'
                ? structuredClone(entry.resolved.initialDraft)
                : undefined
        if (draft?.kind === 'video') {
          if (receipt.prompt !== undefined) draft.operationDraft.prompt = receipt.prompt
          if (receipt.annotationPrompt) draft.operationDraft.annotationPrompt = receipt.annotationPrompt
          if (receipt.materials.length) draft.operationDraft.annotationDocument = receipt.document
          else delete draft.operationDraft.annotationDocument
        }
        return {
          ...journal,
          ...(draft ? { draft } : {}),
          targetNodeId: receipt.targetNodeId,
          draftRevision: journal.draftRevision + 1,
        }
      })
      if (applied && !entry.closed) {
        entry.observedDraftRevision = saved.draftRevision
        entry.dirty = false
        await this.publishKey(entry.key)
      }
      return receipt
    } finally {
      const count = (this.annotationSaves.get(entry.id) ?? 1) - 1
      if (count) this.annotationSaves.set(entry.id, count)
      else this.annotationSaves.delete(entry.id)
    }
  }
  close(owner: number, sessionId: string): void {
    const entry = this.entry(owner, sessionId)
    entry.closed = true
    this.entries.delete(entry.id)
    releaseMediaSessionResource(entry.id)
    this.annotationSaves.delete(entry.id)
  }
  requestClose(owner: number, sessionId: string): void {
    this.close(owner, sessionId)
  }
  closeOwner(owner: number): void {
    this.retiredOwners.add(owner)
    for (const entry of [...this.entries.values()])
      if (entry.owner === owner) {
        entry.closed = true
        this.entries.delete(entry.id)
        this.annotationSaves.delete(entry.id)
        releaseMediaSessionResource(entry.id)
      }
  }
  dispose(): void {
    this.disposed = true
    for (const entry of [...this.entries.values()]) this.closeOwner(entry.owner)
  }
}
