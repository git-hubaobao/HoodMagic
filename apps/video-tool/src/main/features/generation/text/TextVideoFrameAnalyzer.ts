import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep, toNamespacedPath } from 'node:path'
import { textGenerationInputLimits, type WorkflowTextVideoAttachment } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { inspectMp4Video } from '../../../assets/VideoInputMediaFacts'
import { bundledVideoTranscoder } from '../../../videos/videoPreviewProxy'

export const textVideoFrameLimits = Object.freeze({
  maxInputBytes: textGenerationInputLimits.maxVideoBytes,
  maxDurationSeconds: textGenerationInputLimits.maxMediaDurationSeconds,
  maxSamplingSeconds: textGenerationInputLimits.maxVideoSampleSeconds,
  maxFrames: textGenerationInputLimits.maxVideoFrames,
  maxFrameBytes: 4 * 1024 * 1024,
  maxTotalFrameBytes: 16 * 1024 * 1024,
  maxFrameDimension: 1280,
  maxInputPixels: 36_000_000,
  timeoutMs: 60_000,
  maxConcurrentAnalyses: 2,
  maxQueuedAnalyses: 4,
})

export type TextVideoFrameOptions = Readonly<{
  startSeconds?: number
  endSeconds?: number
  maxFrames?: number
  signal?: AbortSignal
}>
export type TextVideoFacts = Readonly<{ durationSeconds: number; width: number; height: number }>
export type TextVideoFrameAnalysis = Readonly<{
  kind: 'video'
  frames: readonly Readonly<{ bytes: Uint8Array; mimeType: 'image/jpeg'; timestampSeconds: number }>[]
  durationSeconds: number
  sampling: Readonly<{ startSeconds: number; endSeconds: number; requestedFrames: number; extractedFrames: number }>
  startSeconds: number
  endSeconds: number
  method: 'frame-analysis'
  audioAnalyzed: false
  limits: typeof textVideoFrameLimits
  limitations: readonly string[]
}>
export class TextVideoFrameAnalyzerError extends Error {
  constructor(
    readonly code:
      | 'text_video_input_invalid'
      | 'text_video_input_limit'
      | 'text_video_sampling_invalid'
      | 'text_video_sampling_limit'
      | 'text_video_frame_limit'
      | 'text_video_frame_unavailable'
      | 'text_video_cancelled'
      | 'text_video_timeout'
      | 'text_video_processing_busy'
      | 'text_video_transcoder_unavailable'
      | 'text_video_temporary_directory_invalid',
    options?: ErrorOptions,
  ) {
    super(code, options)
    this.name = 'TextVideoFrameAnalyzerError'
  }
}

type Dependencies = Readonly<{ temporaryDirectory: string; transcoder?: string }>
const defaultTemporaryDirectory = (): string => {
  const cwd = process.cwd()
  const root = basename(cwd) === 'video-tool' && basename(dirname(cwd)) === 'apps' ? resolve(cwd, '..', '..') : cwd
  return resolve(root, 'tmp', 'text-video-frames')
}
const fail = (code: TextVideoFrameAnalyzerError['code']): never => {
  throw new TextVideoFrameAnalyzerError(code)
}
const cancelled = (signal?: AbortSignal): void => {
  if (signal?.aborted) fail('text_video_cancelled')
}
const contained = (root: string, path: string): boolean => {
  const rel = relative(root, path)
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}
const assertBytes = (bytes: Uint8Array): void => {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 16) fail('text_video_input_invalid')
  if (bytes.byteLength > textVideoFrameLimits.maxInputBytes) fail('text_video_input_limit')
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 4096))
  if (
    header.toString('ascii', 4, 8) !== 'ftyp' &&
    !(header.readUInt32BE(0) === 0x1a45dfa3 && header.includes(Buffer.from('webm')))
  )
    fail('text_video_input_invalid')
}

/**
 * Main creates the input file from bytes. No source path, URL, or Renderer
 * filename is ever supplied to ffmpeg. Only local file and output pipe
 * protocols are allowed, so playlist/network references fail closed.
 */
export class TextVideoFrameAnalyzer {
  private active = 0
  private readonly waiting: Array<{ start: () => void }> = []
  private readonly dependencies: Dependencies
  constructor(dependencies: Dependencies | string = defaultTemporaryDirectory()) {
    this.dependencies = typeof dependencies === 'string' ? { temporaryDirectory: dependencies } : dependencies
  }

  async inspect(bytes: Uint8Array, options: Readonly<{ signal?: AbortSignal }> = {}): Promise<TextVideoFacts> {
    return this.withInput(bytes, options.signal, async (path, deadline, snapshot) =>
      this.inspectFile(path, deadline, options.signal, snapshot),
    )
  }

  async analyze(
    bytes: Uint8Array,
    input: TextVideoFrameOptions | WorkflowTextVideoAttachment = {},
    signal?: AbortSignal,
  ): Promise<TextVideoFrameAnalysis> {
    const options: TextVideoFrameOptions =
      'processing' in input
        ? { ...input.processing, ...(signal ? { signal } : {}) }
        : { ...input, ...(signal ? { signal } : {}) }
    if ('processing' in input && (input.kind !== 'video' || input.processing.mode !== 'frame-analysis'))
      fail('text_video_sampling_invalid')
    // Reject invalid controls before allocating a file or starting a process.
    if (
      (options.startSeconds !== undefined && (!Number.isFinite(options.startSeconds) || options.startSeconds < 0)) ||
      (options.endSeconds !== undefined && (!Number.isFinite(options.endSeconds) || options.endSeconds <= 0)) ||
      (options.maxFrames !== undefined &&
        (!Number.isSafeInteger(options.maxFrames) || options.maxFrames < 1 || options.maxFrames > this.maxFrames()))
    )
      fail('text_video_sampling_invalid')
    return this.withInput(bytes, options.signal, async (path, deadline, snapshot) => {
      const facts = await this.inspectFile(path, deadline, options.signal, snapshot)
      const start = options.startSeconds ?? 0
      const end = options.endSeconds ?? facts.durationSeconds
      const count = options.maxFrames ?? this.maxFrames()
      if (start >= end || end > facts.durationSeconds) fail('text_video_sampling_invalid')
      if (end - start > textVideoFrameLimits.maxSamplingSeconds) fail('text_video_sampling_limit')
      const frames: TextVideoFrameAnalysis['frames'][number][] = []
      let totalBytes = 0
      for (let index = 0; index < count; index++) {
        cancelled(options.signal)
        const requested = start + ((end - start) * index) / count
        const extracted = await this.run(
          [
            '-copyts',
            '-ss',
            requested.toFixed(6),
            '-i',
            toNamespacedPath(path),
            '-map',
            '0:v:0',
            '-an',
            '-sn',
            '-dn',
            '-vf',
            `select=gte(t\\,${requested.toFixed(6)})*lt(t\\,${end.toFixed(6)}),showinfo,scale=w='min(${textVideoFrameLimits.maxFrameDimension},iw)':h='min(${textVideoFrameLimits.maxFrameDimension},ih)':force_original_aspect_ratio=decrease`,
            '-frames:v',
            '1',
            '-vsync',
            '0',
            '-threads',
            '1',
            '-q:v',
            '3',
            '-f',
            'image2pipe',
            '-vcodec',
            'mjpeg',
            'pipe:1',
          ],
          deadline,
          options.signal,
        )
        const timestamp = Number(/\bn:\s*0\s+pts:\s*\S+\s+pts_time:([\d.e+-]+)/u.exec(extracted.stderr)?.[1])
        if (
          !Number.isFinite(timestamp) ||
          timestamp < requested - 0.00001 ||
          timestamp < start ||
          timestamp >= end ||
          !extracted.bytes.length
        )
          fail('text_video_frame_unavailable')
        const metadata = await sharp(extracted.bytes, {
          limitInputPixels: textVideoFrameLimits.maxInputPixels,
          failOn: 'error',
        }).metadata()
        if (
          metadata.format !== 'jpeg' ||
          !metadata.width ||
          !metadata.height ||
          Math.max(metadata.width, metadata.height) > textVideoFrameLimits.maxFrameDimension
        )
          fail('text_video_frame_unavailable')
        // Short/low-frame-rate clips may resolve several sampling points to
        // the same decoded frame. Report the actual count without duplicating it.
        if (frames.some((frame) => frame.timestampSeconds === timestamp)) continue
        totalBytes += extracted.bytes.length
        if (totalBytes > textVideoFrameLimits.maxTotalFrameBytes) fail('text_video_frame_limit')
        frames.push(Object.freeze({ bytes: extracted.bytes, mimeType: 'image/jpeg', timestampSeconds: timestamp }))
      }
      cancelled(options.signal)
      if (!frames.length) fail('text_video_frame_unavailable')
      return Object.freeze({
        kind: 'video',
        frames: Object.freeze(frames),
        durationSeconds: facts.durationSeconds,
        sampling: Object.freeze({
          startSeconds: start,
          endSeconds: end,
          requestedFrames: count,
          extractedFrames: frames.length,
        }),
        startSeconds: start,
        endSeconds: end,
        method: 'frame-analysis',
        audioAnalyzed: false,
        limits: textVideoFrameLimits,
        limitations: Object.freeze([
          'Only sampled video images are analyzed; audio is not decoded or transcribed.',
          'Unsampled motion, events between frames, and fine details outside the resized images may be missed.',
        ]),
      })
    })
  }

  private maxFrames(): number {
    return textVideoFrameLimits.maxFrames
  }

  private async inspectFile(
    path: string,
    deadline: number,
    signal?: AbortSignal,
    bytes?: Buffer,
  ): Promise<TextVideoFacts> {
    const { stderr } = await this.run(
      [
        '-i',
        toNamespacedPath(path),
        '-map',
        '0:v:0',
        '-an',
        '-sn',
        '-dn',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-f',
        'null',
        'pipe:1',
      ],
      deadline,
      signal,
    )
    const duration = /Duration:\s*(\d+):(\d+):([\d.]+)/u.exec(stderr)
    const dimensions = /Stream[^\r\n]*Video:[^\r\n]*?\b(\d{1,5})x(\d{1,5})\b/u.exec(stderr)
    let seconds = duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : NaN
    // Container duration can include audio encoder padding. Prefer the actual
    // ISO-BMFF video track duration so visual sampling never targets that tail.
    if (bytes?.toString('ascii', 4, 8) === 'ftyp') {
      try {
        const trackDuration = inspectMp4Video(bytes).durationSeconds
        // Legal fragmented MP4 uses an empty mdhd/stts in moov; ffmpeg derives
        // its duration from moof fragments instead. Do not replace that with 0.
        if (trackDuration !== undefined && Number.isFinite(trackDuration) && trackDuration > 0) seconds = trackDuration
      } catch (error) {
        throw new TextVideoFrameAnalyzerError('text_video_input_invalid', { cause: error })
      }
    }
    const width = Number(dimensions?.[1])
    const height = Number(dimensions?.[2])
    if (!Number.isFinite(seconds) || seconds <= 0 || !width || !height) fail('text_video_input_invalid')
    if (seconds > textVideoFrameLimits.maxDurationSeconds || width * height > textVideoFrameLimits.maxInputPixels)
      fail('text_video_input_limit')
    return Object.freeze({ durationSeconds: seconds, width, height })
  }

  private async withInput<T>(
    input: Uint8Array,
    signal: AbortSignal | undefined,
    job: (path: string, deadline: number, bytes: Buffer) => Promise<T>,
  ): Promise<T> {
    cancelled(signal)
    assertBytes(input)
    if (
      this.active >= textVideoFrameLimits.maxConcurrentAnalyses &&
      this.waiting.length >= textVideoFrameLimits.maxQueuedAnalyses
    )
      fail('text_video_processing_busy')
    // Snapshot synchronously, including queued jobs. A caller may mutate its
    // buffer as soon as this method yields; queued originals must stay fixed.
    const bytes = Buffer.from(input)
    await this.acquire(signal)
    let directory: string | undefined
    try {
      cancelled(signal)
      const root = resolve(this.dependencies.temporaryDirectory)
      await mkdir(root, { recursive: true })
      cancelled(signal)
      const stat = await lstat(root)
      const canonical = await realpath(root)
      cancelled(signal)
      if (!stat.isDirectory() || stat.isSymbolicLink() || canonical.toLowerCase() !== root.toLowerCase())
        fail('text_video_temporary_directory_invalid')
      directory = await mkdtemp(join(root, 'frames-'))
      if (!contained(root, directory)) fail('text_video_temporary_directory_invalid')
      cancelled(signal)
      const path = join(directory, 'source.bin')
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600, ...(signal ? { signal } : {}) }).catch(
        (error: unknown) => {
          cancelled(signal)
          throw error
        },
      )
      cancelled(signal)
      return await job(path, Date.now() + textVideoFrameLimits.timeoutMs, bytes)
    } finally {
      try {
        if (directory && contained(resolve(this.dependencies.temporaryDirectory), resolve(directory)))
          await rm(directory, { recursive: true, force: true })
      } finally {
        this.active--
        this.waiting.shift()?.start()
      }
    }
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    cancelled(signal)
    if (this.active < textVideoFrameLimits.maxConcurrentAnalyses) {
      this.active++
      return Promise.resolve()
    }
    if (this.waiting.length >= textVideoFrameLimits.maxQueuedAnalyses) fail('text_video_processing_busy')
    return new Promise((admit, reject) => {
      const abort = (): void => {
        const index = this.waiting.indexOf(entry)
        if (index < 0) return
        this.waiting.splice(index, 1)
        signal?.removeEventListener('abort', abort)
        reject(new TextVideoFrameAnalyzerError('text_video_cancelled'))
      }
      const entry = {
        start: (): void => {
          signal?.removeEventListener('abort', abort)
          // Reserve before resolving so a newly arriving request cannot take
          // the oldest waiter's permit during the promise continuation.
          this.active++
          admit()
        },
      }
      this.waiting.push(entry)
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
    })
  }

  private run(
    args: readonly string[],
    deadline: number,
    signal?: AbortSignal,
  ): Promise<Readonly<{ bytes: Buffer; stderr: string }>> {
    cancelled(signal)
    const remaining = deadline - Date.now()
    if (remaining <= 0) fail('text_video_timeout')
    let transcoder: string
    try {
      transcoder = this.dependencies.transcoder ?? bundledVideoTranscoder()
    } catch (error) {
      throw new TextVideoFrameAnalyzerError('text_video_transcoder_unavailable', { cause: error })
    }
    return new Promise((resolveResult, reject) => {
      const child = spawn(
        transcoder,
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'info',
          '-max_alloc',
          '67108864',
          '-threads',
          '1',
          '-protocol_whitelist',
          'file,pipe',
          ...args,
        ],
        { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      const chunks: Buffer[] = []
      let size = 0
      let stderr = ''
      let failure: TextVideoFrameAnalyzerError | undefined
      const stop = (code: TextVideoFrameAnalyzerError['code']): void => {
        failure ??= new TextVideoFrameAnalyzerError(code)
        child.kill()
      }
      const abort = (): void => stop('text_video_cancelled')
      signal?.addEventListener('abort', abort, { once: true })
      const timeout = setTimeout(() => stop('text_video_timeout'), remaining)
      child.stdout.on('data', (bytes: Buffer) => {
        size += bytes.length
        if (size > textVideoFrameLimits.maxFrameBytes) stop('text_video_frame_limit')
        else chunks.push(bytes)
      })
      child.stderr.on('data', (bytes: Buffer) => {
        if (stderr.length < 200_000) stderr += bytes.toString('utf8').slice(0, 200_000 - stderr.length)
      })
      child.once('error', (error) => {
        failure ??= new TextVideoFrameAnalyzerError('text_video_transcoder_unavailable', { cause: error })
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
        if (signal?.aborted) failure ??= new TextVideoFrameAnalyzerError('text_video_cancelled')
        if (failure) reject(failure)
        else if (code !== 0) reject(new TextVideoFrameAnalyzerError('text_video_input_invalid'))
        else resolveResult({ bytes: Buffer.concat(chunks), stderr })
      })
      // An abort between the initial check and listener registration is real.
      if (signal?.aborted) abort()
    })
  }
}
