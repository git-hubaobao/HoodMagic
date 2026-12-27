export type AssetType = 'Image' | 'Video' | 'Audio'

/** Credentials and endpoint required by the standalone asset-library API. */
export type AssetProviderConfig = {
  baseUrl: string
  apiKey: string
}

export type AssetStatus = 'Processing' | 'Active' | 'Failed' | 'Unknown'

export type AssetSourceType = 'remote' | 'local_file'

/**
 * The three deliberately separate asset transports supported by HoodMagic.
 *
 * - local: private bytes owned by this desktop app; usable by image workflows.
 * - public_url: object-storage media addressable by Seedance without Ark ingestion.
 * - virtual_human: legacy asset-library media, referenced as asset://<id>.
 *   This library kind does not establish official Ark account authorization or readiness.
 */
export type AssetLibraryKind = 'local' | 'public_url' | 'virtual_human'

export type AssetGroup = {
  id: number
  name: string
  groupName?: string
  isDefault?: boolean
  assetCount?: number
  libraryKind?: AssetLibraryKind
}

export type VideoReferenceMediaMetadata = Readonly<{
  mimeType: string
  sizeBytes: number
  width?: number
  height?: number
  durationSeconds?: number
  framesPerSecond?: number
  codec?: string
}>

export type AssetItem = {
  /** Main-only staging marker. Library queries hide this asset until the import receipt commits. */
  pendingProjectImportId?: string
  /** Main-only retention identity. Equal bytes never merge independently owned Canvas inputs. */
  localAssetOwner?: Readonly<{
    kind: 'canvas_input'
    workspaceItemId: string
    operationId: string
    dependencyKey: string
  }>
  /** Main-measured input facts, bound to contentHash; never an output resolution claim. */
  videoInputMediaFacts?: VideoReferenceMediaMetadata
  /** Main-owned immutable local scene export identity; never an upstream task ID. */
  directorExportId?: string
  directorStage?: Readonly<{
    sourceKind: 'director_stage'; sceneId: string; shotId: string; cameraId: string
    sourceRevision: number; exportId: string; contentId: string; mediaType: 'image' | 'video'
    width: number; height: number; durationSeconds: number; contentHash: string; previewUrl: string
  }>
  /** Registered library origin survives preparing a local cache for generation. */
  librarySelection?: Readonly<{ entryId: string; placementId: string; origin: 'local' | 'cloud'; connectionId?: string }>
  /** Recorded original provenance only; carries no connection or remote selection authority. */
  libraryOrigin?: 'local' | 'cloud'
  id: string
  name: string
  url?: string
  /** Safe display projections from Main; never generation identity or persisted file paths. */
  thumbnailUrl?: string
  /** Ephemeral Main projection; cover failure never changes original availability. */
  previewState?: 'ready' | 'failed' | 'missing' | 'unreadable' | 'unverified' | 'unsupported' | 'remote'
  originalAvailability?: 'available' | 'missing' | 'unknown'
  assetUrl: string
  assetType: AssetType
  status: AssetStatus
  groupId?: number
  createdAt?: string
  updatedAt?: string
  error?: string
  sourceType?: AssetSourceType
  localFilePath?: string
  fileName?: string
  mimeType?: string
  sizeBytes?: number
  importedAt?: string
  libraryKind?: AssetLibraryKind
  contentHash?: string
  width?: number
  height?: number
  objectStorageVendor?: string
  objectStorageBucket?: string
  objectStorageConnectionId?: string
  objectStorageKey?: string
  projectName?: string
  rawStatus?: string
}

export type AssetListRequest = {
  groupId?: number
  pageNumber?: number
  pageSize?: number
  libraryKind?: AssetLibraryKind | 'all'
}

export type RejectedAssetItem = {
  index: number
  reason: string
  safeSummary: unknown
}

export type AssetCacheMetadata = {
  source: 'memory' | 'persistent' | 'network' | 'offline_snapshot'
  offlineSnapshot: boolean
  fetchedAt: string
  contractVersion: string
}

export type AssetGroupListResult = {
  groups: AssetGroup[]
  cache: AssetCacheMetadata
}

export type AssetListResult = {
  items: AssetItem[]
  rejectedItems: RejectedAssetItem[]
  totalCount: number
  pageNumber: number
  pageSize: number
  cache?: AssetCacheMetadata
}

export type CreateAssetRequest = {
  url: string
  assetType: AssetType
  name: string
  groupId: number
  projectName?: string
}

export type ImportLocalAssetsRequest = {
  groupId?: number
  assetType?: AssetType
  allowMultiple?: boolean
}

export type LocalAssetImportResult = {
  cancelled: boolean
  items: AssetItem[]
}

export const getAssetLibraryKind = (asset: Pick<AssetItem, 'libraryKind' | 'sourceType'>): AssetLibraryKind => {
  if (asset.libraryKind === 'local' || asset.libraryKind === 'public_url' || asset.libraryKind === 'virtual_human') {
    return asset.libraryKind
  }
  return asset.sourceType === 'local_file' ? 'local' : 'virtual_human'
}

export const getAssetGroupLibraryKind = (group: Pick<AssetGroup, 'libraryKind'>): AssetLibraryKind =>
  group.libraryKind === 'local' || group.libraryKind === 'public_url' || group.libraryKind === 'virtual_human'
    ? group.libraryKind
    : 'virtual_human'

export const isVideoGenerationAsset = (asset: Pick<AssetItem, 'libraryKind' | 'sourceType' | 'status'>): boolean =>
  asset.status === 'Active' && getAssetLibraryKind(asset) !== 'local'

export type LocalAssetUploadPlan =
  | {
      ok: true
    }
  | {
      ok: false
      code: 'local_file_requires_public_url'
      message: string
    }
