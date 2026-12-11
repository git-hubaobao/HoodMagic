import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { lstat, mkdir, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { MediaArtifactLocation } from '../media/registerMediaArtifactProtocol'

const require = createRequire(import.meta.url)
export const bundledVideoTranscoder = (): string =>
  require.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe').replace(/app\.asar([\\/])/u, 'app.asar.unpacked$1')

const pending = new Map<string, Promise<MediaArtifactLocation>>()
const regular = async (path: string): Promise<boolean> => {
  const stat = await lstat(path).catch(() => undefined)
  return !!stat?.isFile() && !stat.isSymbolicLink() && stat.size > 0
}

/** Local, derived preview only. Original media remains the export and generation source. */
export const resolveVideoPreview = async (original: MediaArtifactLocation): Promise<MediaArtifactLocation> => {
  if (original.mimeType !== 'video/quicktime') return original
  const stat = await lstat(original.filePath)
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('video_preview_source_invalid')
  const identity = createHash('sha256').update(`${original.filePath}:${stat.size}:${stat.mtimeMs}`).digest('hex')
  const directory = join(dirname(original.filePath), 'previews')
  await mkdir(directory, { recursive: true })
  const directoryInfo = await lstat(directory)
  if (
    !directoryInfo.isDirectory() ||
    directoryInfo.isSymbolicLink() ||
    (await realpath(directory)) !== join(await realpath(dirname(original.filePath)), 'previews')
  )
    throw new Error('video_preview_directory_invalid')
  const target = join(directory, `${identity}.mp4`)
  const result = { filePath: target, mimeType: 'video/mp4' }
  if (await regular(target)) return result
  const existing = pending.get(identity)
  if (existing) return existing
  const operation = (async () => {
    const temporary = join(directory, `${identity}-${randomUUID()}.mp4`)
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          bundledVideoTranscoder(),
          [
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'error',
            '-protocol_whitelist',
            'file',
            '-i',
            original.filePath,
            '-map',
            '0:v:0',
            '-map',
            '0:a?',
            '-c:v',
            'libx264',
            '-pix_fmt',
            'yuv420p',
            '-preset',
            'fast',
            '-crf',
            '20',
            '-c:a',
            'aac',
            '-movflags',
            '+faststart',
            '-n',
            temporary,
          ],
          { windowsHide: true, stdio: 'ignore', shell: false },
        )
        const timeout = setTimeout(() => {
          child.kill()
          reject(new Error('video_preview_timeout'))
        }, 10 * 60_000)
        child.once('error', () => {
          clearTimeout(timeout)
          reject(new Error('video_preview_failed'))
        })
        child.once('exit', (code) => {
          clearTimeout(timeout)
          code === 0 ? resolve() : reject(new Error('video_preview_failed'))
        })
      })
      if (!(await regular(temporary))) throw new Error('video_preview_invalid')
      await rename(temporary, target)
      return result
    } finally {
      await unlink(temporary).catch(() => undefined)
    }
  })()
  pending.set(identity, operation)
  try {
    return await operation
  } finally {
    pending.delete(identity)
  }
}
