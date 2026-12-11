import { basename, extname, join } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import type { AssetItem } from '@hoodmagic/video-core'
import type { LibraryOriginalSelection } from '../../../shared/workbench/libraryContracts'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'
import type { WorkbenchLibraryService } from './WorkbenchLibraryService'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'

/** The user selects a registered placement. Main verifies and caches that exact original. */
export async function prepareLibraryAsset(
  library: WorkbenchLibraryService,
  input: LibraryOriginalSelection,
  transact: ((update: (data: VideoToolData) => VideoToolData) => Promise<unknown>) | undefined,
): Promise<AssetItem> {
  if (!libraryRecord(input) || Object.keys(input).some(key => !['entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision'].includes(key)) || !Number.isSafeInteger(input.expectedEntryRevision) || input.expectedEntryRevision < 1 || !Number.isSafeInteger(input.expectedPlacementRevision) || input.expectedPlacementRevision < 0)
    throw new WorkbenchInputError('invalid_library_selection', 'Select a current registered library original.')
  if (!transact) throw new WorkbenchInputError('library_adoption_unavailable', 'Library adoption is unavailable.')
  const entryId = libraryIdentity(input.entryId), placementId = libraryIdentity(input.placementId)
  await library.initialize()
  const original = await library.sources.resolveSelection(entryId, placementId, input.expectedEntryRevision, input.expectedPlacementRevision)
  if (!('filePath' in original) || !['image', 'video', 'audio'].includes(original.entry.contentKind))
    throw new WorkbenchInputError('library_media_required', 'Select an image, video or audio original.')
  const imported = await library.managed.importFile(original.filePath, { originalName: original.originalName })
  const content = imported.content
  const mediaFacts = await inspectVideoInputFile(original.filePath, content.contentKind === 'image' ? 'Image' : content.contentKind === 'video' ? 'Video' : 'Audio')
  if (mediaFacts.mimeType !== content.mimeType || mediaFacts.sizeBytes !== content.sizeBytes)
    throw new WorkbenchInputError('library_content_mismatch', 'The selected media no longer matches its registered original.')
  const current = await library.sources.requireEntry(entryId)
  const placement = current.placements.find(item => item.id === placementId && !item.deletedAt)
  if (!placement || placement.revision !== input.expectedPlacementRevision || current.entry.revision !== input.expectedEntryRevision || content.contentKind !== current.entry.contentKind)
    throw new WorkbenchInputError('library_selection_changed', 'The selected original changed while it was prepared.')
  const assetId = `artifact-${workbenchFingerprint({ entryId, placementId, contentId: content.id }).slice(0, 32)}`
  const source = current.entry.source
  const recordedOrigin = source.kind === 'legacy_asset' ? (await library.dependencies.readData()).assetCache.items.find(asset => asset.id === source.assetId)?.libraryOrigin : undefined
  const fileName = assetId + extname(content.id), filePath = join(library.dependencies.dataDirectory, 'local-assets', fileName)
  await publishPreparedProjectFile(library.dependencies.dataDirectory, filePath, { filePath: original.filePath, sha256: content.sha256, sizeBytes: content.sizeBytes })
  const url = `${content.contentKind === 'image' ? 'hoodmagic-image' : 'hoodmagic-media'}://artifact/${assetId}`
  const asset: AssetItem = {
    id: assetId, name: current.entry.title, assetType: content.contentKind === 'image' ? 'Image' : content.contentKind === 'video' ? 'Video' : 'Audio', status: 'Active',
    assetUrl: url, url, libraryKind: 'local', sourceType: 'local_file', localFilePath: filePath, fileName: basename(filePath),
    mimeType: content.mimeType, contentHash: content.sha256, sizeBytes: content.sizeBytes, createdAt: current.entry.createdAt, updatedAt: current.entry.updatedAt,
    librarySelection: { entryId, placementId, origin: placement.scope.kind, ...(placement.scope.kind === 'cloud' ? { connectionId: placement.scope.connectionId } : {}) },
    libraryOrigin: recordedOrigin ?? placement.scope.kind,
    ...(source.kind === 'director_export' ? { directorExportId: source.exportId } : {}),
    videoInputMediaFacts: mediaFacts,
    ...(current.entry.width === undefined ? {} : { width: current.entry.width }), ...(current.entry.height === undefined ? {} : { height: current.entry.height }),
    originalAvailability: 'available',
  }
  await library.sources.requireSelection(entryId, placementId, input.expectedEntryRevision, input.expectedPlacementRevision)
  await transact(data => {
    const previous = data.assetCache.items.find(item => item.id === asset.id)
    if (previous && (previous.contentHash !== asset.contentHash || previous.librarySelection?.placementId !== placementId))
      throw new WorkbenchInputError('content_identity_conflict', 'The prepared asset identity belongs to another original.')
    return { ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items.filter(item => item.id !== asset.id), asset] } }
  })
  await library.dependencies.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: entryId, referenceId: `adopted:${placementId}`, contentId: content.id } })
  const { localFilePath: _privatePath, ...safe } = asset
  return safe
}
