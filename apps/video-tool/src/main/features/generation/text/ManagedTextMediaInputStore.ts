import { createHash, randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  sanitizeTextAttachments,
  textGenerationInputLimits,
  type WorkflowTextAudioAttachment,
  type WorkflowTextVideoAttachment,
} from '@hoodmagic/video-core'
import { parseBuffer } from 'music-metadata'
import { TextVideoFrameAnalyzer, TextVideoFrameAnalyzerError } from './TextVideoFrameAnalyzer'

export type ManagedTextMediaInputDescriptor = WorkflowTextVideoAttachment | WorkflowTextAudioAttachment
type Kind = ManagedTextMediaInputDescriptor['kind']
const hashPattern = /^[a-f0-9]{64}$/u
const maxBytes = (kind: Kind): number =>
  kind === 'video' ? textGenerationInputLimits.maxVideoBytes : textGenerationInputLimits.maxAudioBytes
const contained = (root: string, candidate: string): boolean => {
  const path = relative(root, candidate)
  return !!path && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}
const same = (a: Stats, b: Stats): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs
const codeOf = (error: unknown): unknown =>
  error && typeof error === 'object' && 'code' in error ? error.code : undefined
const cancelIfRequested = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new TextVideoFrameAnalyzerError('text_video_cancelled')
}
const preservesAnalyzerControlError = (error: unknown): boolean =>
  error instanceof TextVideoFrameAnalyzerError &&
  (error.code === 'text_video_processing_busy' || error.code === 'text_video_cancelled')

export class ManagedTextMediaInputStoreError extends Error {
  constructor(
    readonly code:
      | 'managed_text_media_input_invalid'
      | 'managed_text_media_input_limit'
      | 'managed_text_media_input_missing'
      | 'managed_text_media_input_tampered'
      | 'managed_text_media_input_write_failed',
    options?: ErrorOptions,
  ) {
    super(code, options)
    this.name = 'ManagedTextMediaInputStoreError'
  }
}
const fail = (code: ManagedTextMediaInputStoreError['code']): never => {
  throw new ManagedTextMediaInputStoreError(code)
}
const safeName = (value: string): string => {
  if (typeof value !== 'string') return fail('managed_text_media_input_invalid')
  const name = basename(value.trim().replaceAll('\\', '/'))
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.length > 500 ||
    [...name].some((character) => (character.codePointAt(0) ?? 0) < 32)
  )
    return fail('managed_text_media_input_invalid')
  return name
}
/** Identify the container from bytes, never an extension or supplied MIME. */
const videoMime = (bytes: Buffer): WorkflowTextVideoAttachment['mimeType'] => {
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp')
    return bytes.toString('ascii', 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4'
  if (
    bytes.length >= 4 &&
    bytes.readUInt32BE(0) === 0x1a45dfa3 &&
    bytes.subarray(0, Math.min(4096, bytes.length)).includes(Buffer.from('webm'))
  )
    return 'video/webm'
  return fail('managed_text_media_input_invalid')
}
const audioMime = (bytes: Buffer): string => {
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav'
  if (bytes.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac'
  if (bytes.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg'
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') return 'audio/mp4'
  if (bytes.toString('ascii', 0, 3) === 'ID3') return 'audio/mpeg'
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) return 'audio/aac'
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return 'audio/mpeg'
  return fail('managed_text_media_input_invalid')
}
const normalizedMime = (mime?: string): string | undefined => {
  if (mime === undefined || mime === '' || mime === 'application/octet-stream') return undefined
  if (typeof mime !== 'string') return fail('managed_text_media_input_invalid')
  const value = (mime.split(';')[0] ?? '').trim().toLowerCase()
  return (
    (
      {
        'audio/x-wav': 'audio/wav',
        'audio/wave': 'audio/wav',
        'audio/mp3': 'audio/mpeg',
        'audio/x-m4a': 'audio/mp4',
      } as Record<string, string>
    )[value] ?? value
  )
}
const checkedDescriptor = (input: unknown): ManagedTextMediaInputDescriptor => {
  const descriptors = sanitizeTextAttachments([input])
  const descriptor = descriptors?.[0]
  if (
    !descriptor ||
    (descriptor.kind !== 'audio' && descriptor.kind !== 'video') ||
    safeName(descriptor.name) !== descriptor.name
  )
    return fail('managed_text_media_input_invalid')
  return Object.freeze({
    ...descriptor,
    processing: Object.freeze({ ...descriptor.processing }),
  }) as ManagedTextMediaInputDescriptor
}

/** Content-addressed originals owned exclusively by Main; no Renderer path API. */
export class ManagedTextMediaInputStore {
  readonly directory: string
  private readonly dataDirectory: string
  private readonly analyzer: TextVideoFrameAnalyzer
  constructor(dataDirectory: string) {
    this.dataDirectory = resolve(dataDirectory)
    this.directory = resolve(this.dataDirectory, 'generation-v2', 'text-media-inputs')
    this.analyzer = new TextVideoFrameAnalyzer(join(this.directory, 'processing'))
  }

  async put(kind: 'video', bytes: Uint8Array, name: string, mimeType?: string): Promise<WorkflowTextVideoAttachment>
  async put(kind: 'audio', bytes: Uint8Array, name: string, mimeType?: string): Promise<WorkflowTextAudioAttachment>
  async put(kind: Kind, bytes: Uint8Array, name: string, mimeType?: string): Promise<ManagedTextMediaInputDescriptor>
  async put(
    kind: Kind,
    input: Uint8Array,
    name: string,
    expectedMimeType?: string,
  ): Promise<ManagedTextMediaInputDescriptor> {
    if ((kind !== 'video' && kind !== 'audio') || !(input instanceof Uint8Array) || !input.length)
      return fail('managed_text_media_input_invalid')
    if (input.byteLength > maxBytes(kind)) return fail('managed_text_media_input_limit')
    const bytes = Buffer.from(input)
    const displayName = safeName(name)
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    await this.ensureAnchoredDirectory()
    const metadata = await this.inspect(kind, bytes, expectedMimeType)
    const identity = {
      inputId: contentHash,
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      name: displayName,
      sizeBytes: bytes.length,
    }
    const videoDuration = kind === 'video' ? (metadata.durationSeconds ?? fail('managed_text_media_input_invalid')) : 0
    const descriptor: ManagedTextMediaInputDescriptor =
      kind === 'video'
        ? Object.freeze({
            ...identity,
            kind,
            mimeType: metadata.mimeType as WorkflowTextVideoAttachment['mimeType'],
            durationSeconds: videoDuration,
            width: metadata.width ?? fail('managed_text_media_input_invalid'),
            height: metadata.height ?? fail('managed_text_media_input_invalid'),
            processing: Object.freeze({
              mode: 'frame-analysis',
              startSeconds: 0,
              endSeconds: videoDuration,
              maxFrames: textGenerationInputLimits.maxVideoFrames,
            }),
          })
        : Object.freeze({
            ...identity,
            kind,
            mimeType: metadata.mimeType,
            ...(metadata.durationSeconds === undefined ? {} : { durationSeconds: metadata.durationSeconds }),
            processing: Object.freeze({ mode: 'transcription-required' }),
          })
    const target = this.pathFor(descriptor)
    try {
      await this.read(descriptor)
      return descriptor
    } catch (error) {
      if (codeOf(error) !== 'managed_text_media_input_missing') throw error
    }
    const temporary = join(this.directory, `.${contentHash}.${randomUUID()}.tmp`)
    let handle: FileHandle | undefined
    try {
      handle = await open(temporary, 'wx', 0o600)
      await handle.writeFile(bytes)
      await handle.sync()
      await handle.close()
      handle = undefined
      await this.ensureAnchoredDirectory()
      await link(temporary, target).catch((error: unknown) => {
        if (codeOf(error) !== 'EEXIST') throw error
      })
      await this.read(descriptor)
      return descriptor
    } catch (error) {
      throw error instanceof ManagedTextMediaInputStoreError || preservesAnalyzerControlError(error)
        ? error
        : new ManagedTextMediaInputStoreError('managed_text_media_input_write_failed', { cause: error })
    } finally {
      await handle?.close().catch(() => undefined)
      await unlink(temporary).catch(() => undefined)
    }
  }

  async read(input: ManagedTextMediaInputDescriptor, signal?: AbortSignal): Promise<Uint8Array> {
    const descriptor = checkedDescriptor(input)
    const path = this.pathFor(descriptor)
    let handle: FileHandle | undefined
    try {
      cancelIfRequested(signal)
      const anchored = await this.ensureAnchoredDirectory(signal)
      cancelIfRequested(signal)
      const [pathStats, filePath] = await Promise.all([lstat(path), realpath(path)])
      cancelIfRequested(signal)
      if (!pathStats.isFile() || pathStats.isSymbolicLink() || resolve(filePath, '..') !== anchored)
        return fail('managed_text_media_input_tampered')
      handle = await open(path, 'r')
      cancelIfRequested(signal)
      const before = await handle.stat()
      cancelIfRequested(signal)
      if (!same(before, pathStats) || before.size !== descriptor.sizeBytes || before.size > maxBytes(descriptor.kind))
        return fail('managed_text_media_input_tampered')
      const bytes = Buffer.allocUnsafe(before.size)
      let offset = 0
      while (offset < bytes.length) {
        cancelIfRequested(signal)
        const result = await handle.read(bytes, offset, Math.min(bytes.length - offset, 1024 * 1024), offset)
        cancelIfRequested(signal)
        if (result.bytesRead <= 0) return fail('managed_text_media_input_tampered')
        offset += result.bytesRead
      }
      cancelIfRequested(signal)
      if (
        !same(before, await handle.stat()) ||
        !same(before, await lstat(path)) ||
        createHash('sha256').update(bytes).digest('hex') !== descriptor.contentHash
      )
        return fail('managed_text_media_input_tampered')
      cancelIfRequested(signal)
      const metadata = await this.inspect(descriptor.kind, bytes, descriptor.mimeType, signal)
      cancelIfRequested(signal)
      if (
        metadata.mimeType !== descriptor.mimeType ||
        (descriptor.durationSeconds !== undefined && metadata.durationSeconds !== descriptor.durationSeconds) ||
        (descriptor.kind === 'video' &&
          ((descriptor.width !== undefined && descriptor.width !== metadata.width) ||
            (descriptor.height !== undefined && descriptor.height !== metadata.height)))
      )
        return fail('managed_text_media_input_tampered')
      return bytes
    } catch (error) {
      if (signal?.aborted) throw new TextVideoFrameAnalyzerError('text_video_cancelled', { cause: error })
      throw error instanceof ManagedTextMediaInputStoreError || preservesAnalyzerControlError(error)
        ? error
        : new ManagedTextMediaInputStoreError(
            codeOf(error) === 'ENOENT' ? 'managed_text_media_input_missing' : 'managed_text_media_input_tampered',
            { cause: error },
          )
    } finally {
      await handle?.close().catch(() => undefined)
    }
  }

  private pathFor(descriptor: Pick<ManagedTextMediaInputDescriptor, 'kind' | 'inputId'>): string {
    if (!hashPattern.test(descriptor.inputId) || !['audio', 'video'].includes(descriptor.kind))
      return fail('managed_text_media_input_invalid')
    const path = resolve(this.directory, `${descriptor.inputId}.${descriptor.kind}`)
    if (!contained(this.directory, path) || resolve(path, '..') !== this.directory)
      return fail('managed_text_media_input_invalid')
    return path
  }

  private async ensureAnchoredDirectory(signal?: AbortSignal): Promise<string> {
    cancelIfRequested(signal)
    await mkdir(this.dataDirectory, { recursive: true })
    cancelIfRequested(signal)
    await mkdir(this.directory, { recursive: true })
    cancelIfRequested(signal)
    const [root, directory, info, parentInfo] = await Promise.all([
      realpath(this.dataDirectory),
      realpath(this.directory),
      lstat(this.directory),
      lstat(resolve(this.directory, '..')),
    ])
    cancelIfRequested(signal)
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      parentInfo.isSymbolicLink() ||
      !contained(root, directory) ||
      directory.toLowerCase() !== join(root, 'generation-v2', 'text-media-inputs').toLowerCase()
    )
      return fail('managed_text_media_input_tampered')
    return directory
  }

  private async inspect(
    kind: Kind,
    bytes: Buffer,
    expectedMime?: string,
    signal?: AbortSignal,
  ): Promise<Readonly<{ mimeType: string; durationSeconds?: number; width?: number; height?: number }>> {
    try {
      cancelIfRequested(signal)
      const mimeType = kind === 'video' ? videoMime(bytes) : audioMime(bytes)
      const expected = normalizedMime(expectedMime)
      if (expected && expected !== mimeType) return fail('managed_text_media_input_invalid')
      if (kind === 'video') {
        const metadata = await this.analyzer.inspect(bytes, signal ? { signal } : {})
        cancelIfRequested(signal)
        return { mimeType, ...metadata }
      }
      const metadata = await parseBuffer(bytes, { mimeType, size: bytes.length }, { duration: true, skipCovers: true })
      cancelIfRequested(signal)
      if (!metadata.format.container || !metadata.format.codec || !metadata.format.sampleRate)
        return fail('managed_text_media_input_invalid')
      const duration = metadata.format.duration
      if (
        duration !== undefined &&
        (!Number.isFinite(duration) || duration <= 0 || duration > textGenerationInputLimits.maxMediaDurationSeconds)
      )
        return fail('managed_text_media_input_limit')
      return { mimeType, ...(duration === undefined ? {} : { durationSeconds: duration }) }
    } catch (error) {
      throw error instanceof ManagedTextMediaInputStoreError || preservesAnalyzerControlError(error)
        ? error
        : new ManagedTextMediaInputStoreError(
            codeOf(error) === 'text_video_input_limit'
              ? 'managed_text_media_input_limit'
              : 'managed_text_media_input_invalid',
            { cause: error },
          )
    }
  }
}
