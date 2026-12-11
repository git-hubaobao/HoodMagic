import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, type Stats } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm } from 'node:fs/promises'
import { dirname, join, resolve, toNamespacedPath } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import * as yauzl from 'yauzl'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { pathInside, ProjectContainerPathIndex, projectContainerLimits, PROJECT_CONTAINER_LIMITS, requireArchiveSize, type ProjectContainerOptions } from './ProjectContainerPaths'

export type StagedProjectFile = Readonly<{ path: string; filePath: string; sizeBytes: number; sha256: string }>
export type StagedProjectContainer = Readonly<{ directory: string; format: 'folder' | 'zip'; files: ReadonlyMap<string, StagedProjectFile>; totalBytes: number; dispose(): Promise<void> }>
const identity = (info: Stats): string => `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`

/** No network, extracted script execution, or application publication occurs in this reader. */
export async function stageProjectContainer(sourcePath: string, stagingRoot: string, options: ProjectContainerOptions = {}): Promise<StagedProjectContainer> {
  const limits = projectContainerLimits(options.limits), signal = options.signal
  signal?.throwIfAborted()
  const sourceInfo = await lstat(sourcePath)
  if (sourceInfo.isSymbolicLink() || (!sourceInfo.isFile() && !sourceInfo.isDirectory())) throw new WorkbenchInputError('unsafe_project_source', 'Choose a regular project archive or folder, not a symbolic link.')
  const canonicalSource = await realpath(sourcePath)
  await mkdir(stagingRoot, { recursive: true, mode: 0o700 })
  const rootInfo = await lstat(stagingRoot)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new WorkbenchInputError('unsafe_staging_directory', 'The project staging directory is not a regular directory.')
  const root = await realpath(stagingRoot)
  if (sourceInfo.isDirectory() && pathInside(canonicalSource, root)) throw new WorkbenchInputError('recursive_project_source', 'The project folder cannot contain its own import staging directory.')
  // Windows mkdtemp does not accept a > MAX_PATH ordinary prefix even though
  // Node's other file APIs do. Namespacing changes only the native spelling;
  // canonicalize back before all existing containment and identity checks.
  const directory = await realpath(await mkdtemp(toNamespacedPath(join(root, 'project-import-'))))
  const files = new Map<string, StagedProjectFile>(), paths = new ProjectContainerPathIndex(limits)
  let totalBytes = 0, declaredBytes = 0, entries = 0, disposed = false
  const dispose = async () => { if (disposed) return; disposed = true; await rm(directory, { recursive: true, force: true }) }
  const copy = async (path: string, size: number, stream: Readable): Promise<void> => {
    signal?.throwIfAborted()
    requireArchiveSize(size, path.endsWith('.json') ? limits.jsonBytes : limits.fileBytes)
    declaredBytes += size; requireArchiveSize(declaredBytes, limits.totalBytes)
    const filePath = join(directory, path)
    if (!pathInside(directory, filePath)) throw new WorkbenchInputError('unsafe_archive_path', 'The archive destination is outside staging.')
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 })
    let actual = 0
    const digest = createHash('sha256')
    const meter = new Transform({ transform(chunk: Buffer, _encoding, next) {
      actual += chunk.byteLength; totalBytes += chunk.byteLength
      if (actual > size || totalBytes > limits.totalBytes) return next(new WorkbenchInputError('archive_size_mismatch', 'An archive entry expanded beyond its recorded size.'))
      digest.update(chunk); next(null, chunk)
    } })
    try { await pipeline(stream, meter, createWriteStream(filePath, { flags: 'wx', mode: 0o600 }), ...(signal ? [{ signal }] : [])) }
    finally { stream.destroy() }
    if (actual !== size) throw new WorkbenchInputError('archive_size_mismatch', 'An archive entry did not match its recorded size.')
    const handle = await open(filePath, 'r+')
    try { await handle.sync() } finally { await handle.close() }
    files.set(path, { path, filePath, sizeBytes: actual, sha256: digest.digest('hex') })
    options.onProgress?.({ phase: 'copying', entries: ++entries, bytes: totalBytes })
  }
  try {
    if (sourceInfo.isDirectory()) {
      const manifest = await lstat(join(canonicalSource, 'manifest.json')).catch(() => undefined)
      if (!manifest?.isFile() || manifest.isSymbolicLink()) throw new WorkbenchInputError('project_manifest_missing', 'The selected folder does not contain a regular manifest.json file.')
      requireArchiveSize(manifest.size, limits.jsonBytes)
      const visit = async (parent: string, prefix: string): Promise<void> => {
        signal?.throwIfAborted()
        const parentInfo = await lstat(parent), canonicalParent = await realpath(parent)
        if (!parentInfo.isDirectory() || parentInfo.isSymbolicLink() || !pathInside(canonicalSource, canonicalParent)) throw new WorkbenchInputError('unsafe_project_source', 'A project folder changed into a symbolic link or left the selected directory.')
        const children = (await readdir(parent, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))
        for (const child of children) {
          const original = join(parent, child.name), info = await lstat(original)
          const path = paths.add(`${prefix}${child.name}`, info.isDirectory())
          if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || !pathInside(canonicalSource, await realpath(original))) throw new WorkbenchInputError('unsafe_project_source', 'Project folders may not contain symbolic links, junctions or special files.')
          if (info.isDirectory()) await visit(original, `${path}/`)
          else {
            await copy(path, info.size, createReadStream(original))
            if (identity(info) !== identity(await lstat(original)) || !pathInside(canonicalSource, await realpath(original))) throw new WorkbenchInputError('project_source_changed', 'A project file changed during inspection. Nothing was imported.')
          }
        }
      }
      await visit(canonicalSource, '')
    } else {
      requireArchiveSize(sourceInfo.size, limits.archiveBytes)
      const zip = await yauzl.openPromise(canonicalSource, { autoClose: false, lazyEntries: true, decodeStrings: true, strictFileNames: true, validateEntrySizes: true })
      let current: Readable | undefined, fatal: Error | undefined
      const zipError = (error: Error) => { fatal = error; current?.destroy(error) }
      zip.on('error', zipError)
      const cancel = () => { current?.destroy(new WorkbenchInputError('project_import_cancelled', 'Project inspection was cancelled.')); zip.close() }
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        requireArchiveSize(zip.entryCount, limits.entries)
        const found: { entry: yauzl.Entry; path: string }[] = []
        for await (const entry of zip.eachEntry()) {
          signal?.throwIfAborted()
          if (fatal) throw fatal
          const isDirectory = entry.fileName.endsWith('/'), path = paths.add(entry.fileName, isDirectory)
          const fileType = (entry.externalFileAttributes >>> 16) & 0xf000
          if ((fileType !== 0 && fileType !== (isDirectory ? 0x4000 : 0x8000)) || (entry.externalFileAttributes & 0x400) !== 0 || entry.isEncrypted() || ![0, 8].includes(entry.compressionMethod)) throw new WorkbenchInputError('unsupported_archive_entry', 'Project archives may contain only unencrypted regular files and directories.')
          requireArchiveSize(entry.uncompressedSize, isDirectory ? 0 : path.endsWith('.json') ? limits.jsonBytes : limits.fileBytes)
          requireArchiveSize(entry.compressedSize, limits.archiveBytes)
          if (entry.uncompressedSize > 1024 ** 2 && entry.uncompressedSize > Math.max(1, entry.compressedSize) * limits.compressionRatio) throw new WorkbenchInputError('archive_compression_limit', 'An archive entry has an excessive decompression ratio.')
          if (!isDirectory) found.push({ entry, path })
        }
        const manifest = found.find((item) => item.path === 'manifest.json')
        if (!manifest) throw new WorkbenchInputError('project_manifest_missing', 'The archive does not contain manifest.json.')
        requireArchiveSize(found.reduce((sum, item) => sum + item.entry.uncompressedSize, 0), limits.totalBytes)
        found.sort((left, right) => left.path === 'manifest.json' ? -1 : right.path === 'manifest.json' ? 1 : left.path.localeCompare(right.path, 'en'))
        for (const { entry, path } of found) {
          signal?.throwIfAborted(); if (fatal) throw fatal
          current = await zip.openReadStreamPromise(entry)
          await copy(path, entry.uncompressedSize, current)
          current = undefined
        }
      } finally {
        signal?.removeEventListener('abort', cancel)
        current?.destroy()
        if (zip.isOpen) await new Promise<void>((resolveClose) => { zip.once('close', resolveClose); zip.close() })
        zip.removeListener('error', zipError)
      }
      if (identity(sourceInfo) !== identity(await lstat(sourcePath)) || await realpath(sourcePath) !== canonicalSource) throw new WorkbenchInputError('project_source_changed', 'The archive changed during inspection. Nothing was imported.')
    }
    if (!files.has('manifest.json')) throw new WorkbenchInputError('project_manifest_missing', 'The project does not contain manifest.json.')
    options.onProgress?.({ phase: 'verifying', entries, bytes: totalBytes, totalBytes })
    return Object.freeze({ directory, format: sourceInfo.isDirectory() ? 'folder' : 'zip', files, totalBytes, dispose })
  } catch (error) { await dispose(); throw error }
}

export async function readStagedProjectJson(container: Pick<StagedProjectContainer, 'files'>, path: string, maxBytes = PROJECT_CONTAINER_LIMITS.jsonBytes): Promise<unknown> {
  const file = container.files.get(path)
  if (!file) throw new WorkbenchInputError('project_dependency_missing', 'A required project document is missing.')
  requireArchiveSize(file.sizeBytes, maxBytes)
  const bytes = await readFile(file.filePath)
  if (bytes.length !== file.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new WorkbenchInputError('project_content_changed', 'The staged project content changed after inspection.')
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown }
  catch { throw new WorkbenchInputError('invalid_project_json', 'A project document is not valid UTF-8 JSON.') }
}
