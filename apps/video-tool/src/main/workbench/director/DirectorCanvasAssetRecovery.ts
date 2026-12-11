import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import type { AssetItem } from '@hoodmagic/video-core'
import type { VideoToolDataStore } from '../../videoToolDataStore'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { CanvasAssetIntegrityError } from '../../features/generation/canvas/CanvasAssetIntegrityError'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'

/** Recover only a registered Director publication, never a renderer supplied path.
 * Its previous scoped file remains in place so historical references keep working. */
export async function recoverRegisteredDirectorCanvasAsset(asset: AssetItem, d: {
  library: WorkbenchLibraryService
  dataStore: Pick<VideoToolDataStore, 'transact'>
  localAssetDirectory: string
}): Promise<AssetItem> {
  const invalid = () => new CanvasAssetIntegrityError('asset_identity_invalid')
  const path = asset.localFilePath && resolve(asset.localFilePath)
  const segments = path ? relative(resolve(d.localAssetDirectory), path).split(sep) : []
  if (!asset.directorExportId || asset.sourceType !== 'local_file' || asset.libraryKind !== 'local' ||
    !path || segments.length !== 3 || segments[0] !== 'director' || !/^[a-f0-9]{64}$/u.test(segments[1]!) ||
    !/^(?:director-asset-[a-f0-9]{40}|artifact-[a-f0-9]{32})$/u.test(asset.id) ||
    basename(path) !== `${asset.id}.${asset.assetType === 'Image' ? 'png' : 'mp4'}` ||
    !/^[a-f0-9]{64}$/u.test(asset.contentHash ?? '') || !Number.isSafeInteger(asset.sizeBytes) || !asset.sizeBytes)
    throw invalid()
  await d.library.initialize()
  const store = d.library.dependencies.store
  const output = await store.workbench({ type: 'getDirectorOutput', input: { exportId: asset.directorExportId } })
  const source = await store.workbench({ type: 'findSource', input: { source: { kind: 'director_export', exportId: asset.directorExportId } } })
  if (!output || !source || output.snapshot.kind !== (asset.assetType === 'Image' ? 'image' : 'video')) throw invalid()
  const original = await d.library.managed.resolve(output.contentId)
  if (original.content.sha256 !== asset.contentHash || original.content.sizeBytes !== asset.sizeBytes ||
    original.content.contentKind !== output.snapshot.kind) throw invalid()
  // Existing scoped bytes must still match. A genuinely missing cache can be
  // reconstructed from the retained original, but damaged bytes are rejected.
  try {
    for (const directory of [join(d.localAssetDirectory, 'director'), join(d.localAssetDirectory, 'director', segments[1]!)]) {
      const entry = await lstat(directory)
      if (!entry.isDirectory() || entry.isSymbolicLink()) throw invalid()
    }
    const entry = await lstat(path)
    if (!entry.isFile() || entry.isSymbolicLink()) throw invalid()
    const bytes = await readBoundedRegularFile(path, asset.sizeBytes!)
    if (bytes.byteLength !== asset.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== asset.contentHash) throw invalid()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const preparedPath = join(d.localAssetDirectory, basename(path))
  await publishPreparedProjectFile(d.library.dependencies.dataDirectory, preparedPath, {
    filePath: original.filePath, sha256: original.content.sha256, sizeBytes: original.content.sizeBytes,
  })
  let prepared: AssetItem | undefined
  await d.dataStore.transact(data => {
    const current = data.assetCache.items.find(item => item.id === asset.id)
    if (!current || current.localFilePath !== asset.localFilePath || current.directorExportId !== asset.directorExportId ||
      current.contentHash !== asset.contentHash || current.sizeBytes !== asset.sizeBytes || current.assetType !== asset.assetType ||
      current.sourceType !== asset.sourceType || current.status !== asset.status) throw invalid()
    prepared = { ...current, localFilePath: preparedPath, fileName: basename(preparedPath) }
    return { ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(item => item.id === asset.id ? prepared! : item) } }
  })
  return prepared!
}
