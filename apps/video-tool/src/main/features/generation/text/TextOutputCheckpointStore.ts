import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  type CancellationSignal,
  canonicalJson,
  type GenerationRun,
  immutableJsonSnapshot,
} from '@hoodmagic/generation-core'
import { serializeJsonPathOperation } from '../../../persistence/atomicJson'
import type { DecodedTextGenerationResponse } from './TextResponseDecoder'

export interface TextOutputCheckpointStore {
  get(run: GenerationRun): Promise<DecodedTextGenerationResponse | undefined>
  put(run: GenerationRun, output: DecodedTextGenerationResponse, cancellation: CancellationSignal): Promise<void>
  getPartial?(run: GenerationRun): Promise<DecodedTextGenerationResponse | undefined>
  putPartial?(run: GenerationRun, output: DecodedTextGenerationResponse, cancellation: CancellationSignal): Promise<void>
}

const maximumCheckpointBytes = 8 * 1024 * 1024
const sha256 = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex')
const missingFile = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

export const textOutputIdentity = (run: GenerationRun): string =>
  canonicalJson({
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    commandFingerprint: run.commandFingerprint,
    mediaKind: run.mediaKind,
  })

/** Main-private, immutable write-ahead output. Never stores a credential or raw provider response. */
export class FileTextOutputCheckpointStore implements TextOutputCheckpointStore {
  readonly directory: string

  constructor(dataDirectory: string) {
    this.directory = resolve(dataDirectory, 'generation-v2', 'text-output-checkpoints')
  }
  getPartial(run: GenerationRun): Promise<DecodedTextGenerationResponse | undefined> { return this.get({ ...run, id: `${run.id}:partial` }) }
  putPartial(run: GenerationRun, output: DecodedTextGenerationResponse, cancellation: CancellationSignal): Promise<void> {
    return this.put({ ...run, id: `${run.id}:partial` }, { ...output, metadata: { ...output.metadata, completeness: 'incomplete' } }, cancellation)
  }

  async get(run: GenerationRun): Promise<DecodedTextGenerationResponse | undefined> {
    const path = this.pathFor(run)
    let handle: Awaited<ReturnType<typeof open>> | undefined
    try {
      const directory = await lstat(this.directory)
      if (!directory.isDirectory() || directory.isSymbolicLink())
        throw new Error('Text output checkpoint directory is unsafe.')
      const before = await lstat(path)
      if (!before.isFile() || before.isSymbolicLink() || before.size > maximumCheckpointBytes) {
        throw new Error('Text output checkpoint file is unsafe or oversized.')
      }
      handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      const opened = await handle.stat()
      if (
        !opened.isFile() ||
        opened.ino !== before.ino ||
        opened.dev !== before.dev ||
        opened.size > maximumCheckpointBytes
      ) {
        throw new Error('Text output checkpoint changed while opening.')
      }
      const raw = await handle.readFile('utf8')
      if (Buffer.byteLength(raw, 'utf8') > maximumCheckpointBytes)
        throw new Error('Text output checkpoint is oversized.')
      const record = immutableJsonSnapshot(JSON.parse(raw) as unknown)
      if (record.schema !== 1 || record.identity !== textOutputIdentity(run) || typeof record.sha256 !== 'string') {
        throw new Error('Text output checkpoint does not match the accepted run.')
      }
      const output = immutableJsonSnapshot(record.output)
      if (
        sha256(canonicalJson(output)) !== record.sha256 ||
        typeof output.text !== 'string' ||
        !output.text.trim() ||
        output.text.length > 1_000_000 ||
        typeof output.model !== 'string' ||
        !output.model.trim() ||
        output.model.length > 512
      ) {
        throw new Error('Text output checkpoint integrity check failed.')
      }
      return Object.freeze({ text: output.text, model: output.model, metadata: immutableJsonSnapshot(output.metadata) })
    } catch (error) {
      if (missingFile(error)) return undefined
      throw error
    } finally {
      await handle?.close()
    }
  }

  async put(
    run: GenerationRun,
    output: DecodedTextGenerationResponse,
    cancellation: CancellationSignal,
  ): Promise<void> {
    const path = this.pathFor(run)
    await serializeJsonPathOperation(path, async () => {
      cancellation.throwIfAborted()
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const directory = await lstat(this.directory)
      if (!directory.isDirectory() || directory.isSymbolicLink())
        throw new Error('Text output checkpoint directory is unsafe.')
      const safeOutput = immutableJsonSnapshot(output)
      const raw = canonicalJson({
        schema: 1,
        identity: textOutputIdentity(run),
        output: safeOutput,
        sha256: sha256(canonicalJson(safeOutput)),
      })
      if (Buffer.byteLength(raw, 'utf8') > maximumCheckpointBytes)
        throw new Error('Text output checkpoint is oversized.')
      const existing = await this.get(run)
      if (existing) {
        if (canonicalJson(immutableJsonSnapshot(existing)) !== canonicalJson(safeOutput))
          throw new Error('Text output checkpoint is immutable.')
        return
      }
      const temporary = join(this.directory, `.${randomUUID()}.tmp`)
      const handle = await open(temporary, 'wx', 0o600)
      try {
        await handle.writeFile(raw, 'utf8')
        await handle.sync()
        await handle.close()
        cancellation.throwIfAborted()
        try {
          // Atomic create-if-absent, including competing processes. Never replace another result.
          await link(temporary, path)
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
          const winner = await this.get(run)
          if (!winner || canonicalJson(immutableJsonSnapshot(winner)) !== canonicalJson(safeOutput))
            throw new Error('Text output checkpoint is immutable.')
        }
      } finally {
        await handle.close()
        await unlink(temporary)
      }
    })
  }

  private pathFor(run: GenerationRun): string {
    if (run.mediaKind !== 'text') throw new Error('Only text runs can own text output checkpoints.')
    return join(this.directory, `${sha256(`${run.workflowId}\u0000${run.id}`)}.json`)
  }
}
