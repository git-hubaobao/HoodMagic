import {
  immutableJsonSnapshot,
  type GenerationArtifact,
  type GenerationUnitOfWorkFactory,
  type JsonObject,
} from '@hoodmagic/generation-core'
import type { AssetItem, AssetType } from '@hoodmagic/video-core'

export type CanvasUploadedAssetArtifactMetadata = Readonly<{
  assetId: string
  assetType: AssetType
  contentHash: string
  width?: number
  height?: number
  mimeType?: string
  sizeBytes?: number
  sourceKind: 'asset'
}>

export type CanvasUploadedAssetArtifactNormalization =
  | Readonly<{ kind: 'not_uploaded_asset'; artifact: GenerationArtifact }>
  | Readonly<{ kind: 'normalized'; artifact: GenerationArtifact; changed: boolean }>
  | Readonly<{
      kind: 'quarantined'
      artifact: GenerationArtifact
      code: 'asset_identity_invalid' | 'asset_metadata_invalid' | 'asset_unavailable'
    }>

const validHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)

const nonBlankString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

const safeSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const positiveDimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

const mediaKindForAssetType = (assetType: AssetType): Exclude<GenerationArtifact['mediaKind'], 'text'> =>
  assetType === 'Image' ? 'image' : assetType === 'Video' ? 'video' : 'audio'

const assetMetadata = (metadata: JsonObject): Readonly<Record<string, unknown>> =>
  metadata as Readonly<Record<string, unknown>>

const immutableMetadata = (metadata: CanvasUploadedAssetArtifactMetadata): JsonObject => immutableJsonSnapshot(metadata)

/**
 * Creates the only durable metadata shape allowed for an uploaded-source
 * baseline. The caller supplies Main-verified identity; no Renderer field is
 * used to derive it.
 */
export const uploadedAssetArtifactMetadataFor = (
  asset: Pick<AssetItem, 'id' | 'assetType' | 'width' | 'height' | 'mimeType' | 'sizeBytes'>,
  contentHash: string,
): JsonObject => {
  if (!asset.id.trim() || !validHash(contentHash)) throw new Error('Canvas uploaded asset metadata is invalid.')
  if (asset.assetType === 'Image' && (!positiveDimension(asset.width) || !positiveDimension(asset.height))) {
    throw new Error('Canvas uploaded asset image dimensions are invalid.')
  }
  if (asset.mimeType !== undefined && !asset.mimeType.trim())
    throw new Error('Canvas uploaded asset MIME type is invalid.')
  if (asset.sizeBytes !== undefined && !safeSize(asset.sizeBytes)) {
    throw new Error('Canvas uploaded asset size is invalid.')
  }
  return immutableMetadata({
    assetId: asset.id,
    assetType: asset.assetType,
    contentHash,
    ...(asset.assetType === 'Image' ? { width: asset.width, height: asset.height } : {}),
    ...(asset.mimeType ? { mimeType: asset.mimeType } : {}),
    ...(asset.sizeBytes === undefined ? {} : { sizeBytes: asset.sizeBytes }),
    sourceKind: 'asset',
  })
}

/**
 * Validates the creation-time adoption contract before a run or Artifact is
 * persisted. It deliberately does not accept a hash inferred from a locator.
 */
export const assertUploadedAssetArtifactMetadata = (
  input: Readonly<{
    assetId: string
    mediaKind: Exclude<GenerationArtifact['mediaKind'], 'text'>
    contentIdentity: string
    metadata: JsonObject
  }>,
): void => {
  const metadata = assetMetadata(input.metadata)
  const assetId = nonBlankString(metadata.assetId)
  const assetType = metadata.assetType
  const contentHash = metadata.contentHash
  const sourceKind = metadata.sourceKind
  if (
    assetId !== input.assetId ||
    (assetType !== 'Image' && assetType !== 'Video' && assetType !== 'Audio') ||
    mediaKindForAssetType(assetType) !== input.mediaKind ||
    !validHash(contentHash) ||
    sourceKind !== 'asset' ||
    input.contentIdentity !== `sha256:${contentHash}`
  ) {
    throw new Error('Canvas uploaded asset metadata is invalid.')
  }
  if (metadata.mimeType !== undefined && !nonBlankString(metadata.mimeType)) {
    throw new Error('Canvas uploaded asset metadata is invalid.')
  }
  if (metadata.sizeBytes !== undefined && !safeSize(metadata.sizeBytes)) {
    throw new Error('Canvas uploaded asset metadata is invalid.')
  }
  if (input.mediaKind === 'image' && (!positiveDimension(metadata.width) || !positiveDimension(metadata.height))) {
    throw new Error('Canvas uploaded asset image dimensions are invalid.')
  }
  if (
    input.mediaKind !== 'image' &&
    ((metadata.width !== undefined && !positiveDimension(metadata.width)) ||
      (metadata.height !== undefined && !positiveDimension(metadata.height)))
  ) {
    throw new Error('Canvas uploaded asset metadata is invalid.')
  }
}

const quarantined = (
  artifact: GenerationArtifact,
  code: Extract<CanvasUploadedAssetArtifactNormalization, { kind: 'quarantined' }>['code'],
): CanvasUploadedAssetArtifactNormalization =>
  Object.freeze({
    kind: 'quarantined' as const,
    code,
    artifact: Object.freeze({ ...artifact, availability: 'quarantined' as const }),
  })

/**
 * Lazy normalizes historical uploaded_asset baselines against the current
 * Main-owned AssetItem. It changes only metadata or availability; identifiers,
 * selections, runs and workflow state are never rewritten.
 */
export const normalizeUploadedAssetArtifact = (
  artifact: GenerationArtifact,
  asset: AssetItem | undefined,
): CanvasUploadedAssetArtifactNormalization => {
  if (artifact.origin !== 'uploaded_asset') return Object.freeze({ kind: 'not_uploaded_asset', artifact })
  if (artifact.role !== 'uploaded_asset') return quarantined(artifact, 'asset_metadata_invalid')
  if (!asset || asset.status !== 'Active') return quarantined(artifact, 'asset_unavailable')
  if (!validHash(asset.contentHash) || artifact.contentIdentity !== `sha256:${asset.contentHash}`) {
    return quarantined(artifact, 'asset_identity_invalid')
  }
  if (mediaKindForAssetType(asset.assetType) !== artifact.mediaKind)
    return quarantined(artifact, 'asset_metadata_invalid')
  if (asset.assetType === 'Image' && (!positiveDimension(asset.width) || !positiveDimension(asset.height))) {
    return quarantined(artifact, 'asset_metadata_invalid')
  }

  const metadata = assetMetadata(artifact.metadata)
  if (nonBlankString(metadata.assetId) !== asset.id || metadata.assetType !== asset.assetType) {
    return quarantined(artifact, 'asset_metadata_invalid')
  }
  if (metadata.contentHash !== undefined && metadata.contentHash !== asset.contentHash) {
    return quarantined(artifact, 'asset_identity_invalid')
  }
  if (metadata.sourceKind !== undefined && metadata.sourceKind !== 'asset') {
    return quarantined(artifact, 'asset_metadata_invalid')
  }
  if (
    (metadata.mimeType !== undefined && metadata.mimeType !== asset.mimeType) ||
    (metadata.sizeBytes !== undefined && metadata.sizeBytes !== asset.sizeBytes)
  ) {
    return quarantined(artifact, 'asset_metadata_invalid')
  }
  if (
    (metadata.width !== undefined && metadata.width !== asset.width) ||
    (metadata.height !== undefined && metadata.height !== asset.height)
  ) {
    return quarantined(artifact, 'asset_metadata_invalid')
  }

  const normalizedMetadata = uploadedAssetArtifactMetadataFor(asset, asset.contentHash)
  const changed = JSON.stringify(normalizedMetadata) !== JSON.stringify(artifact.metadata)
  return Object.freeze({
    kind: 'normalized' as const,
    changed,
    artifact: changed ? Object.freeze({ ...artifact, metadata: normalizedMetadata }) : artifact,
  })
}

/**
 * Persists only the safe effects of lazy normalization. It is intentionally
 * scoped to the existing artifact owner and uses content identity as a CAS
 * guard, leaving Run, Selection and Workflow records untouched.
 */
export const normalizePersistedUploadedAssetArtifact = async (
  store: Pick<GenerationUnitOfWorkFactory, 'transact'>,
  artifact: GenerationArtifact,
  asset: AssetItem | undefined,
): Promise<CanvasUploadedAssetArtifactNormalization> => {
  const initial = normalizeUploadedAssetArtifact(artifact, asset)
  if (initial.kind === 'not_uploaded_asset') return initial
  return store.transact(artifact.workflowId, async (unitOfWork) => {
    const current = await unitOfWork.getArtifact(artifact.id)
    if (!current || current.runId !== artifact.runId || current.workflowId !== artifact.workflowId) {
      return quarantined(artifact, 'asset_unavailable')
    }
    const normalized = normalizeUploadedAssetArtifact(current, asset)
    if (
      normalized.kind === 'not_uploaded_asset' ||
      (normalized.kind === 'normalized' && !normalized.changed) ||
      (normalized.kind === 'quarantined' && current.availability === 'quarantined')
    ) {
      return normalized
    }
    const persisted = await unitOfWork.replaceArtifactMetadata(current.id, current.contentIdentity, {
      availability: normalized.artifact.availability,
      metadata: normalized.artifact.metadata,
    })
    return Object.freeze({ ...normalized, artifact: persisted })
  })
}
