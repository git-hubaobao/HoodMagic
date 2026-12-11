import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { lstat, open, readFile } from 'node:fs/promises'
import type { Writable } from 'node:stream'
import { DirectorInputError, directorNumber } from '../../../shared/workbench/directorValidation'
import { inspectMp4Video } from '../../assets/VideoInputMediaFacts'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'

export type DirectorEncoderSpec = Readonly<{ width: number; height: number; fps: 24 | 30; frameCount: number }>
export type DirectorEncodingFacts = Readonly<{ width: number; height: number; fps: number; frameCount: number; durationSeconds: number; sizeBytes: number }>
export type DirectorFrameSink = Readonly<{ writeFrame(frameIndex: number, pixels: Uint8Array): Promise<void>; finish(): Promise<void>; cancel(): Promise<void>; readonly framesWritten: number; readonly maxPendingFrames: number }>
const MAX_ENCODED_BYTES = 256 * 1024 ** 2

export function validateDirectorEncoderSpec(spec: DirectorEncoderSpec): number {
  directorNumber(spec.width, 2, 1920, true); directorNumber(spec.height, 2, 1920, true)
  if (spec.width % 2 || spec.height % 2 || spec.width * spec.height > 1920 * 1080 || spec.fps !== 24 && spec.fps !== 30) throw new DirectorInputError('director_encoder_spec_invalid', 'The video dimensions or frame rate are unsupported.')
  directorNumber(spec.frameCount, 1, spec.fps * 60, true)
  return spec.width * spec.height * 4
}
export function directorEncoderArguments(spec: DirectorEncoderSpec, output: string): string[] {
  validateDirectorEncoderSpec(spec)
  return ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
    '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${spec.width}x${spec.height}`, '-framerate', String(spec.fps), '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', '-colorspace', 'bt709', '-color_range', 'tv',
    '-r', String(spec.fps), '-frames:v', String(spec.frameCount), '-movflags', '+faststart', '-n', output]
}

/** Exactly one write may be in flight. The caller asks the isolated renderer for
 * the next frame only after this write's callback; neither side buffers a movie. */
export class DirectorRawVideoEncoder implements DirectorFrameSink {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly closed: Promise<{ code: number | null; error?: Error }>
  private readonly expectedBytes: number
  private pending = false
  private ending = false
  private cancelled = false
  private failure: Error | undefined
  private settled = false
  private count = 0
  private maxPending = 0
  private readonly onAbort: () => void
  private readonly deadline: ReturnType<typeof setTimeout>

  constructor(private readonly spec: DirectorEncoderSpec, output: string, private readonly signal?: AbortSignal, executable = bundledVideoTranscoder()) {
    this.expectedBytes = validateDirectorEncoderSpec(spec)
    signal?.throwIfAborted()
    this.child = spawn(executable, directorEncoderArguments(spec, output), { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
    // Consume, but do not expose arbitrary encoder stderr or file paths over IPC.
    this.child.stdout.resume(); this.child.stderr.resume()
    this.closed = new Promise((resolve) => {
      this.child.once('error', () => { this.failure = new DirectorInputError('director_encoder_unavailable', 'The bundled video encoder could not be started.') })
      this.child.once('close', (code) => { this.settled = true; resolve({ code, ...(this.failure ? { error: this.failure } : {}) }) })
    })
    this.child.stdin.on('error', () => { this.failure ??= new DirectorInputError('director_encoder_failed', 'The video encoder stopped accepting frames.') })
    this.onAbort = () => { void this.cancel() }
    signal?.addEventListener('abort', this.onAbort, { once: true })
    // Bounded resource lifetime, not a timing source. Frame timestamps remain exact.
    this.deadline = setTimeout(() => { this.failure = new DirectorInputError('director_encoder_timeout', 'The export exceeded the encoder time limit.'); void this.cancel() }, 10 * 60_000)
    this.deadline.unref?.()
  }
  get framesWritten(): number { return this.count }
  get maxPendingFrames(): number { return this.maxPending }
  async writeFrame(frameIndex: number, pixels: Uint8Array): Promise<void> {
    if (this.cancelled || this.ending || this.settled || this.failure) throw this.failure ?? new DirectorInputError('director_export_cancelled', 'The export is no longer accepting frames.')
    this.signal?.throwIfAborted()
    if (this.pending) throw new DirectorInputError('director_frame_backpressure', 'Wait for the previous frame before submitting another.')
    if (frameIndex !== this.count || frameIndex >= this.spec.frameCount || !(pixels instanceof Uint8Array) || pixels.byteLength !== this.expectedBytes) throw new DirectorInputError('director_frame_invalid', 'The exported frame identity, order or dimensions are invalid.')
    this.pending = true; this.maxPending = Math.max(this.maxPending, 1)
    try {
      const bytes = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength)
      await writeBoundedFrame(this.child.stdin, bytes)
      this.count += 1
    } finally { this.pending = false }
  }
  async finish(): Promise<void> {
    if (this.cancelled || this.failure) throw this.failure ?? new DirectorInputError('director_export_cancelled', 'The video export was cancelled.')
    if (this.pending || this.count !== this.spec.frameCount || this.ending) throw new DirectorInputError('director_frame_sequence_incomplete', 'The encoded frame sequence is incomplete or still being written.')
    this.ending = true; this.child.stdin.end()
    const result = await this.closed
    this.release()
    if (this.cancelled || this.signal?.aborted) throw this.failure ?? new DirectorInputError('director_export_cancelled', 'The video export was cancelled.')
    if (result.code !== 0 || result.error) throw result.error ?? new DirectorInputError('director_encoder_failed', 'The video encoder did not complete the export.')
  }
  async cancel(): Promise<void> {
    this.cancelled = true
    if (!this.settled) { this.child.stdin.destroy(); this.child.kill() }
    const force = setTimeout(() => { if (!this.settled) this.child.kill('SIGKILL') }, 2000); force.unref?.()
    try { await this.closed } finally { clearTimeout(force); this.release() }
  }
  private release(): void { clearTimeout(this.deadline); this.signal?.removeEventListener('abort', this.onAbort) }
}

export const writeBoundedFrame = (stream: Writable, bytes: Uint8Array): Promise<void> => new Promise((resolve, reject) => {
  stream.write(bytes, (error) => error ? reject(new DirectorInputError('director_encoder_failed', 'The encoder frame write failed.')) : resolve())
})

/** Decode the completed file with the very same shipped executable; counting
 * accepted input writes is not sufficient evidence of a playable N-frame file. */
export async function verifyDirectorVideo(filePath: string, spec: DirectorEncoderSpec, signal?: AbortSignal, executable = bundledVideoTranscoder()): Promise<DirectorEncodingFacts> {
  validateDirectorEncoderSpec(spec); signal?.throwIfAborted()
  const info = await lstat(filePath)
  if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > MAX_ENCODED_BYTES) throw new DirectorInputError('director_output_invalid', 'The encoded output is missing, unsafe or too large.')
  const media = inspectMp4Video(await readFile(filePath))
  const duration = spec.frameCount / spec.fps
  if (media.width !== spec.width || media.height !== spec.height || !['avc1', 'avc3'].includes(media.codec ?? '') || Math.abs((media.framesPerSecond ?? 0) - spec.fps) > 0.001 || Math.abs((media.durationSeconds ?? 0) - duration) > 1 / spec.fps / 10) throw new DirectorInputError('director_output_mismatch', 'The encoded output does not match its frozen dimensions, frame rate or duration.')
  let frames = 0, residual = '', invalidProgress = false, error: Error | undefined
  const child = spawn(executable, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-threads', '2', '-i', filePath, '-map', '0:v:0', '-an', '-progress', 'pipe:1', '-f', 'null', '-'], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stderr.resume()
  child.stdout.setEncoding('utf8'); child.stdout.on('data', (text: string) => {
    residual += text
    if (residual.length > 16384) { invalidProgress = true; child.kill(); return }
    const lines = residual.split(/\r?\n/u); residual = lines.pop() ?? ''
    for (const line of lines) { const match = /^frame=(\d+)$/u.exec(line); if (match) frames = Number(match[1]) }
  })
  const abort = () => { child.kill() }, timeout = setTimeout(abort, 120_000)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    const code = await new Promise<number | null>((resolve) => { child.once('error', () => { error = new DirectorInputError('director_encoder_unavailable', 'The video verifier could not start.') }); child.once('close', resolve) })
    signal?.throwIfAborted()
    if (error) throw error
    if (code !== 0 || invalidProgress || frames !== spec.frameCount) throw new DirectorInputError('director_output_decode_failed', 'The completed video did not decode to the expected number of frames.')
    const handle = await open(filePath, 'r+'); try { await handle.sync() } finally { await handle.close() }
    return { width: spec.width, height: spec.height, fps: spec.fps, frameCount: frames, durationSeconds: duration, sizeBytes: info.size }
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort) }
}
