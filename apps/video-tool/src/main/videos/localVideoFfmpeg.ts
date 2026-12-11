import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, realpath, rmdir, unlink } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, toNamespacedPath } from 'node:path'
import { bundledVideoTranscoder } from './videoPreviewProxy'

export class LocalVideoError extends Error {
  constructor(readonly code: 'cancelled' | 'source_missing' | 'source_invalid' | 'unsupported_media' | 'invalid_parameters' |
    'unsupported_sequence' | 'subtitle_font_unavailable' | 'ffmpeg_failed' | 'timeout' | 'storage_full' | 'output_failed' | 'cleanup_failed' |
    'local_media_artifact_unavailable') {
    super(code)
    this.name = 'LocalVideoError'
  }
}

export const checkLocalVideoAbort = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new LocalVideoError('cancelled')
}

// Exclude playlist/script/manifest demuxers that can open other local files.
const formats = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,flv,ogg,asf,gif,wav,mp3'
const stillDemuxers: Readonly<Record<string, string>> = {
  '.png': 'png_pipe', '.jpg': 'jpeg_pipe', '.jpeg': 'jpeg_pipe', '.webp': 'webp_pipe',
  '.bmp': 'bmp_pipe', '.tiff': 'tiff_pipe', '.tif': 'tiff_pipe',
}
export const localVideoInput = (path: string): string[] => {
  // FFmpeg otherwise chooses image2 by extension, which expands filesystem sequences.
  const still = stillDemuxers[extname(path).toLowerCase()]
  return ['-protocol_whitelist', 'file', '-format_whitelist', still ?? formats,
    ...(still ? ['-f', still] : []), '-i', toNamespacedPath(path)]
}

export const isLocalAbsolutePath = (path: string): boolean => isAbsolute(path) &&
  (process.platform !== 'win32' || (/^[a-z]:[\\/]/iu.test(path) && !path.slice(2).includes(':')))

export async function verifiedLocalVideoFile(path: string): Promise<string> {
  if (!isLocalAbsolutePath(path)) throw new LocalVideoError('source_invalid')
  try {
    const info = await lstat(path)
    const canonical = await realpath(path)
    if (!info.isFile() || info.isSymbolicLink() || !info.size || !isLocalAbsolutePath(canonical))
      throw new LocalVideoError('source_invalid')
    return canonical
  } catch (error) {
    if (error instanceof LocalVideoError) throw error
    throw new LocalVideoError(['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '') ? 'source_missing' : 'source_invalid')
  }
}

export function runLocalVideoFfmpeg(args: readonly string[], options: {
  signal?: AbortSignal | undefined
  stderrLine?: ((line: string) => void) | undefined
  timeoutMs?: number | undefined
  cwd?: string | undefined
} = {}): Promise<string> {
  const { signal, stderrLine, timeoutMs = 10 * 60_000, cwd } = options
  checkLocalVideoAbort(signal)
  return new Promise((resolve, reject) => {
    const child = spawn(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-nostats', '-n', ...args], {
      windowsHide: true, shell: false, cwd, stdio: ['ignore', 'ignore', 'pipe'],
    })
    let tail = '', pending = '', failure: LocalVideoError | undefined
    const stop = (error: LocalVideoError): void => {
      failure ??= error
      child.kill()
    }
    const abort = (): void => stop(new LocalVideoError('cancelled'))
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    const timer = setTimeout(() => stop(new LocalVideoError('timeout')), timeoutMs)
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      tail = (tail + text).slice(-65_536)
      if (!stderrLine) return
      const lines = (pending + text).split(/\r?\n/u)
      pending = (lines.pop() ?? '').slice(-8192)
      for (const line of lines) stderrLine(line)
    })
    child.once('error', () => { failure ??= new LocalVideoError('ffmpeg_failed') })
    child.once('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      if (failure) return reject(failure)
      if (code !== 0) {
        return reject(new LocalVideoError(/no space left|not enough space|disk full|disk is full/iu.test(tail)
          ? 'storage_full' : 'ffmpeg_failed'))
      }
      if (pending) stderrLine?.(pending)
      resolve(tail)
    })
  })
}

const outputError = (error: unknown): LocalVideoError => error instanceof LocalVideoError ? error
  : new LocalVideoError((error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'storage_full' : 'output_failed')

type Allocate = (name: string) => string
export type LocalVideoWriter<T> = (allocate: Allocate, scratch: Allocate) => Promise<T>

/** Private staging. An artifact is adoptable only when the operation returns successfully. */
export async function withLocalVideoOutput<T>(root: string, signal: AbortSignal | undefined,
  write: LocalVideoWriter<T>): Promise<T> {
  checkLocalVideoAbort(signal)
  let directory: string | undefined
  const files: string[] = []
  const scratch: string[] = []
  const remove = (file: string): Promise<void> => unlink(file).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code !== 'ENOENT') throw cause
  })
  try {
    if (!isLocalAbsolutePath(root)) throw new LocalVideoError('output_failed')
    await mkdir(root, { recursive: true })
    const info = await lstat(root)
    const canonical = await realpath(root)
    if (!info.isDirectory() || info.isSymbolicLink() || !isLocalAbsolutePath(canonical))
      throw new LocalVideoError('output_failed')
    checkLocalVideoAbort(signal)
    directory = await mkdtemp(join(canonical, 'local-video-'))
    const allocate = (name: string, list: string[]): string => {
      const file = join(directory!, name)
      if (!/^[a-z0-9][a-z0-9.-]*$/u.test(name) || dirname(file) !== directory || files.includes(file) || scratch.includes(file))
        throw new LocalVideoError('output_failed')
      list.push(file)
      return file
    }
    const result = await write(name => allocate(name, files), name => allocate(name, scratch))
    for (const file of scratch) await remove(file)
    checkLocalVideoAbort(signal)
    for (const file of files) {
      const info = await lstat(file)
      if (!info.isFile() || info.isSymbolicLink() || !info.size) throw new LocalVideoError('output_failed')
    }
    checkLocalVideoAbort(signal)
    return result
  } catch (error) {
    try {
      const results = await Promise.allSettled([...files, ...scratch].map(remove))
      const rejected = results.find(result => result.status === 'rejected')
      if (rejected?.status === 'rejected') throw rejected.reason
      if (directory) await rmdir(directory)
    } catch (cleanupError) {
      throw Object.assign(new LocalVideoError('cleanup_failed'), { cause: cleanupError })
    }
    throw outputError(error)
  }
}
