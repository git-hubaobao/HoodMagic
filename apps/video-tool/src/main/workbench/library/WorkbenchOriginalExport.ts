import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import { lstat, open, realpath, rename, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { MAX_WORKBENCH_FILE_BYTES } from './ManagedContentStore'

export type OriginalExportSource = Readonly<({ filePath: string } | { text: string } | { remoteUrl: string }) & { expectedBytes?: number; expectedHash?: string }>
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const identity = (info: Stats | undefined) => info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'absent'
const contained = (directory: string, child: string): boolean => { const path = relative(directory, child); return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)) }
const optionalFile = async (filePath: string): Promise<Stats | undefined> => { try { const info = await lstat(filePath); if (!info.isFile() || info.isSymbolicLink()) throw new WorkbenchInputError('unsafe_export_target', 'The export target must be a regular file.'); return info } catch (error) { if (missing(error)) return undefined; throw error } }

/** The destination comes from the native save dialog. Publish only a fully flushed original. */
export async function exportWorkbenchOriginal(input: { source: OriginalExportSource; targetPath: string; dataDirectory: string; fetchImpl: typeof fetch; signal?: AbortSignal }): Promise<{ bytes: number; sha256: string }> {
  const { source, signal } = input
  signal?.throwIfAborted()
  if (!isAbsolute(input.targetPath) || /[\u0000-\u001f]/u.test(input.targetPath)) throw new WorkbenchInputError('unsafe_export_target', 'Choose an export destination with the file picker.')
  const directory = await realpath(dirname(input.targetPath))
  const target = join(directory, basename(input.targetPath))
  const dataDirectory = await realpath(input.dataDirectory).catch((error) => { if (missing(error)) return resolve(input.dataDirectory); throw error })
  if (contained(dataDirectory, target)) throw new WorkbenchInputError('unsafe_export_target', 'Export outside the application data directory to avoid overwriting live data.')
  const previous = await optionalFile(target)
  let inputStream: Readable, before: Stats | undefined
  if ('filePath' in source) {
    before = await optionalFile(source.filePath)
    if (!before) throw new WorkbenchInputError('local_content_missing', 'The original file is no longer available.')
    if (await realpath(source.filePath) === target) throw new WorkbenchInputError('unsafe_export_target', 'Choose a different destination from the original file.')
    inputStream = createReadStream(source.filePath)
  } else if ('text' in source) inputStream = Readable.from([Buffer.from(source.text, 'utf8')])
  else {
    const url = new URL(source.remoteUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new WorkbenchInputError('unsafe_source_url', 'The recorded original URL is not a public HTTPS object.')
    const response = await input.fetchImpl(url, { method: 'GET', redirect: 'error', ...(signal ? { signal } : {}) })
    if (response.status !== 200 || !response.body) { await response.body?.cancel(); throw new WorkbenchInputError('download_failed', 'The original could not be downloaded from its recorded storage location.') }
    const declaredSize = Number(response.headers.get('content-length'))
    if (declaredSize > MAX_WORKBENCH_FILE_BYTES) { await response.body.cancel(); throw new WorkbenchInputError('file_size_limit', 'The remote original exceeds the file-size limit.') }
    inputStream = Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>)
  }
  const staging = join(directory, `.hoodmagic-export-${randomUUID()}.part`)
  let owned = false, bytes = 0
  const hash = createHash('sha256')
  try {
    const output = createWriteStream(staging, { flags: 'wx', mode: 0o600 })
    output.once('open', () => { owned = true })
    const limit = new Transform({ transform(chunk: Buffer, _encoding, next) {
      bytes += chunk.byteLength
      if (bytes > MAX_WORKBENCH_FILE_BYTES || (source.expectedBytes !== undefined && bytes > source.expectedBytes)) return next(new WorkbenchInputError('content_integrity_failed', 'The original exceeded its accepted size.'))
      hash.update(chunk); next(null, chunk)
    } })
    await pipeline(inputStream, limit, output, ...(signal ? [{ signal }] : []))
    const sha256 = hash.digest('hex')
    if ((source.expectedBytes !== undefined && bytes !== source.expectedBytes) || (source.expectedHash && sha256 !== source.expectedHash)) throw new WorkbenchInputError('content_integrity_failed', 'The exported original failed its size or hash check.')
    if ('filePath' in source && identity(before) !== identity(await optionalFile(source.filePath))) throw new WorkbenchInputError('source_changed', 'The original changed during export. No destination was replaced.')
    const handle = await open(staging, 'r+')
    try { await handle.sync() } finally { await handle.close() }
    signal?.throwIfAborted()
    if (identity(previous) !== identity(await optionalFile(target))) throw new WorkbenchInputError('export_target_changed', 'The destination changed during export and was not overwritten.')
    await rename(staging, target); owned = false
    return { bytes, sha256 }
  } finally {
    inputStream.destroy()
    if (owned) await unlink(staging).catch((error) => { if (!missing(error)) throw error })
  }
}
