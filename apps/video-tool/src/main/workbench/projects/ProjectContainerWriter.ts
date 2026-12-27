import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import { link, lstat, mkdir, open, realpath, rename, rm, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import * as yazl from 'yazl'
import { retryAtomicJsonRename } from '../../persistence/atomicJson'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { pathInside, ProjectContainerPathIndex, projectContainerLimits, requireArchiveSize, type ProjectContainerOptions } from './ProjectContainerPaths'

export type ProjectWriteEntry = Readonly<{
  path: string; sizeBytes: number; sha256: string
  source: Readonly<{ kind: 'file'; filePath: string } | { kind: 'bytes'; bytes: Uint8Array }>
}>
export type ProjectContainerWriteRequest = Readonly<{
  destination: string; format: 'folder' | 'zip'; entries: readonly ProjectWriteEntry[]
  protectedDataDirectory: string; forceZip64?: boolean
  /** Main checkpoint guard, after fsync but before replacing the last good file. */
  beforePublish?(staging: string): Promise<void>
  createOnly?: boolean
}> & ProjectContainerOptions
const signature = (info: Stats | undefined): string => info ? `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` : 'absent'
const absent = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const optionalStat = async (path: string): Promise<Stats | undefined> => { try { return await lstat(path) } catch (error) { if (absent(error)) return undefined; throw error } }

/** Snapshot-bound originals are streamed; a partial export never replaces a previous export. */
export async function writeProjectContainer(request: ProjectContainerWriteRequest): Promise<{ entries: number; bytes: number }> {
  const limits = projectContainerLimits(request.limits), signal = request.signal
  signal?.throwIfAborted()
  if (!['folder', 'zip'].includes(request.format) || !isAbsolute(request.destination) || /[\u0000-\u001f]/u.test(request.destination)) throw new WorkbenchInputError('invalid_project_destination', 'Choose a project destination with the native file picker.')
  const parent = await realpath(dirname(request.destination)), destination = join(parent, basename(request.destination))
  const protectedRoot = await realpath(request.protectedDataDirectory).catch((error) => { if (absent(error)) return resolve(request.protectedDataDirectory); throw error })
  if (pathInside(protectedRoot, destination)) throw new WorkbenchInputError('unsafe_export_target', 'Save project exports outside the application data directory.')
  const previous = await optionalStat(destination)
  if (request.createOnly && (previous || request.format !== 'zip')) throw new WorkbenchInputError('project_destination_exists', 'Choose a new project file.')
  if (previous && (request.format === 'folder' || !previous.isFile() || previous.isSymbolicLink())) throw new WorkbenchInputError('project_destination_exists', 'Choose a new project folder or a regular archive file.')
  const index = new ProjectContainerPathIndex(limits)
  let totalBytes = 0
  const entries = request.entries.map((entry) => {
    const path = index.add(entry.path, false)
    requireArchiveSize(entry.sizeBytes, path.endsWith('.json') ? limits.jsonBytes : limits.fileBytes)
    totalBytes += entry.sizeBytes; requireArchiveSize(totalBytes, limits.totalBytes)
    if (!/^[a-f0-9]{64}$/u.test(entry.sha256)) throw new WorkbenchInputError('invalid_project_digest', 'Each project file requires a verified SHA-256 digest.')
    if (entry.source.kind === 'bytes' && (!(entry.source.bytes instanceof Uint8Array) || entry.source.bytes.byteLength !== entry.sizeBytes || entry.sizeBytes > limits.jsonBytes)) throw new WorkbenchInputError('invalid_project_payload', 'In-memory project documents must match their bounded recorded size.')
    return { ...entry, path }
  }).sort((left, right) => left.path === 'manifest.json' ? 1 : right.path === 'manifest.json' ? -1 : left.path.localeCompare(right.path, 'en'))
  if (!entries.some((entry) => entry.path === 'manifest.json')) throw new WorkbenchInputError('project_manifest_missing', 'A project export requires manifest.json.')
  const staging = join(parent, `.hoodmagic-project-${randomUUID()}.part`)
  const activeStreams = new Set<Readable>()
  let copied = 0, completed = 0, owned = false
  const originalStream = (entry: ProjectWriteEntry): Readable => {
    const stream = Readable.from((async function* () {
      signal?.throwIfAborted()
      const expected = entry.source.kind === 'file' ? await lstat(entry.source.filePath) : undefined
      if (expected && (!expected.isFile() || expected.isSymbolicLink() || expected.size !== entry.sizeBytes)) throw new WorkbenchInputError('project_source_changed', 'An original changed before export. The previous export is unchanged.')
      if (entry.source.kind === 'file' && await realpath(entry.source.filePath) === destination) throw new WorkbenchInputError('unsafe_export_target', 'The project archive cannot replace one of its source files.')
      const input = entry.source.kind === 'file' ? createReadStream(entry.source.filePath, { highWaterMark: 64 * 1024 }) : Readable.from([entry.source.bytes])
      const digest = createHash('sha256')
      let actual = 0
      try {
        for await (const value of input) {
          signal?.throwIfAborted()
          const chunk = value as Uint8Array
          actual += chunk.byteLength; copied += chunk.byteLength
          if (actual > entry.sizeBytes || copied > totalBytes) throw new WorkbenchInputError('project_source_changed', 'An original expanded beyond its accepted export size.')
          digest.update(chunk)
          yield chunk
        }
      } finally { input.destroy() }
      if (actual !== entry.sizeBytes || digest.digest('hex') !== entry.sha256 || (entry.source.kind === 'file' && signature(expected) !== signature(await lstat(entry.source.filePath)))) throw new WorkbenchInputError('project_source_changed', 'An original failed its final size, hash or file-identity check.')
      completed += 1
      request.onProgress?.({ phase: 'writing', entries: completed, bytes: copied, totalBytes })
    })(), { objectMode: false, highWaterMark: 64 * 1024 })
    activeStreams.add(stream)
    stream.once('close', () => { activeStreams.delete(stream) })
    return stream
  }
  try {
    if (request.format === 'folder') {
      await mkdir(staging, { mode: 0o700 }); owned = true
      for (const entry of entries) {
        signal?.throwIfAborted()
        const target = join(staging, entry.path)
        await mkdir(dirname(target), { recursive: true, mode: 0o700 })
        await pipeline(originalStream(entry), createWriteStream(target, { flags: 'wx', mode: 0o600 }), ...(signal ? [{ signal }] : []))
        const handle = await open(target, 'r+')
        try { await handle.sync() } finally { await handle.close() }
      }
    } else {
      const archive = new yazl.ZipFile()
      // yazl exposes a Node PassThrough; its declaration uses the older NodeJS stream interface.
      const archiveOutput = archive.outputStream as Readable
      const output = createWriteStream(staging, { flags: 'wx', mode: 0o600 })
      output.once('open', () => { owned = true })
      let archiveBytes = 0
      const limiter = new Transform({ transform(chunk: Buffer, _encoding, next) {
        archiveBytes += chunk.byteLength
        if (archiveBytes > limits.archiveBytes) return next(new WorkbenchInputError('archive_size_limit', 'The project archive exceeds its supported size.'))
        next(null, chunk)
      } })
      const fail = (error: Error) => { archiveOutput.destroy(error); for (const stream of activeStreams) stream.destroy(error) }
      archive.on('error', fail)
      const writing = pipeline(archiveOutput, limiter, output, ...(signal ? [{ signal }] : []))
      // Attach a rejection handler before adding entries; lazy callbacks may fail synchronously.
      void writing.catch(() => {})
      try {
        for (const entry of entries) {
          archive.addReadStreamLazy(entry.path, { size: entry.sizeBytes, mode: 0o100600, mtime: new Date('2020-01-01T00:00:00.000Z'), compress: false }, (callback) => {
            try { const stream = originalStream(entry); stream.once('error', fail); callback(null, stream) }
            catch (error) { (callback as (error: Error, stream?: Readable) => void)(error instanceof Error ? error : new Error('The project source could not be opened.')) }
          })
        }
        archive.end({ comment: '', forceZip64Format: request.forceZip64 === true })
        await writing
      } catch (error) { fail(error instanceof Error ? error : new Error('Project archive writing failed.')); await writing.catch(() => {}); throw error }
      finally { archive.removeListener('error', fail) }
      const handle = await open(staging, 'r+')
      try { await handle.sync() } finally { await handle.close() }
    }
    signal?.throwIfAborted()
    if (completed !== entries.length || copied !== totalBytes) throw new WorkbenchInputError('project_export_incomplete', 'Not all accepted project files were exported.')
    await request.beforePublish?.(staging)
    // A scanner may hold a newly flushed directory on Windows. Re-check the
    // destination on *every* retry: a competing writer may have won meanwhile.
    await retryAtomicJsonRename(staging, destination, { renameOperation: async (part, target) => {
      signal?.throwIfAborted()
      if (signature(previous) !== signature(await optionalStat(target))) throw new WorkbenchInputError('export_target_changed', 'The destination changed during export and was not replaced.')
      if (request.createOnly) await link(part, target)
      else { await rename(part, target); owned = false }
    } })
    return { entries: completed, bytes: copied }
  } finally {
    for (const stream of activeStreams) stream.destroy()
    if (owned) {
      if (request.format === 'folder') await rm(staging, { recursive: true, force: true })
      else await unlink(staging).catch((error) => { if (!absent(error)) throw error })
    }
  }
}
