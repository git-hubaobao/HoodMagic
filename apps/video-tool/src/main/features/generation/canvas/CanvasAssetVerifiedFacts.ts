import type { AssetItem } from '@hoodmagic/video-core'

import type { VideoToolDataStore } from '../../../videoToolDataStore'

export type VerifiedCanvasAssetFacts = Readonly<{
  contentHash: string
  mimeType?: string
  sizeBytes?: number
  width?: number
  height?: number
}>

export type CanvasAssetExpectedIdentity = Readonly<{
  assetType: AssetItem['assetType']
  status: AssetItem['status']
  sourceType: AssetItem['sourceType']
  libraryKind: AssetItem['libraryKind']
  assetUrl: string
  localFilePath: string | undefined
  objectStorageVendor: string | undefined
  objectStorageBucket: string | undefined
  objectStorageKey: string | undefined
  objectStorageConnectionId?: string | undefined
}>

export type PersistVerifiedCanvasAssetFactsRequest = Readonly<{
  assetId: string
  expectedIdentity: CanvasAssetExpectedIdentity
  facts: VerifiedCanvasAssetFacts
}>

export type CanvasAssetVerifiedFactsStore = Readonly<{
  persistVerifiedFacts: (request: PersistVerifiedCanvasAssetFactsRequest) => Promise<AssetItem>
}>

export class CanvasAssetVerifiedFactsConflictError extends Error {
  constructor() {
    super('asset_identity_invalid')
    this.name = 'CanvasAssetVerifiedFactsConflictError'
  }
}

const SHA256 = /^[a-f0-9]{64}$/u

export const isVerifiedCanvasContentHash = (value: unknown): value is string =>
  typeof value === 'string' && SHA256.test(value)

const isSafeSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const isPositiveDimension = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

const isMimeType = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

export const canvasAssetExpectedIdentity = (asset: AssetItem): CanvasAssetExpectedIdentity =>
  Object.freeze({
    assetType: asset.assetType,
    status: asset.status,
    sourceType: asset.sourceType,
    libraryKind: asset.libraryKind,
    assetUrl: asset.assetUrl,
    localFilePath: asset.localFilePath,
    objectStorageVendor: asset.objectStorageVendor,
    objectStorageConnectionId: asset.objectStorageConnectionId,
    objectStorageBucket: asset.objectStorageBucket,
    objectStorageKey: asset.objectStorageKey,
  })

export const hasCompleteCanvasImageFacts = (asset: AssetItem): boolean =>
  asset.assetType === 'Image' &&
  isVerifiedCanvasContentHash(asset.contentHash) &&
  isMimeType(asset.mimeType) &&
  isSafeSize(asset.sizeBytes) &&
  isPositiveDimension(asset.width) &&
  isPositiveDimension(asset.height)

export const hasCompleteCanvasAssetFacts = (asset: AssetItem): boolean =>
  asset.assetType === 'Image'
    ? hasCompleteCanvasImageFacts(asset)
    : isVerifiedCanvasContentHash(asset.contentHash) && isMimeType(asset.mimeType) && isSafeSize(asset.sizeBytes)

const assertFacts = (assetType: AssetItem['assetType'], facts: VerifiedCanvasAssetFacts): void => {
  if (
    !isVerifiedCanvasContentHash(facts.contentHash) ||
    (facts.mimeType !== undefined && !isMimeType(facts.mimeType))
  ) {
    throw new CanvasAssetVerifiedFactsConflictError()
  }
  if (facts.sizeBytes !== undefined && !isSafeSize(facts.sizeBytes)) {
    throw new CanvasAssetVerifiedFactsConflictError()
  }
  const includesWidth = facts.width !== undefined
  const includesHeight = facts.height !== undefined
  if (
    includesWidth !== includesHeight ||
    (includesWidth &&
      (assetType !== 'Image' || !isPositiveDimension(facts.width) || !isPositiveDimension(facts.height)))
  ) {
    throw new CanvasAssetVerifiedFactsConflictError()
  }
}

const sameIdentity = (asset: AssetItem, expected: CanvasAssetExpectedIdentity): boolean =>
  asset.assetType === expected.assetType &&
  asset.status === expected.status &&
  asset.sourceType === expected.sourceType &&
  asset.libraryKind === expected.libraryKind &&
  asset.assetUrl === expected.assetUrl &&
  asset.localFilePath === expected.localFilePath &&
  asset.objectStorageVendor === expected.objectStorageVendor &&
  asset.objectStorageConnectionId === expected.objectStorageConnectionId &&
  asset.objectStorageBucket === expected.objectStorageBucket &&
  asset.objectStorageKey === expected.objectStorageKey

const factsConflict = (asset: AssetItem, facts: VerifiedCanvasAssetFacts): boolean =>
  (asset.contentHash !== undefined && asset.contentHash !== facts.contentHash) ||
  (asset.mimeType !== undefined && facts.mimeType !== undefined && asset.mimeType !== facts.mimeType) ||
  (asset.sizeBytes !== undefined && facts.sizeBytes !== undefined && asset.sizeBytes !== facts.sizeBytes) ||
  (asset.width !== undefined && facts.width !== undefined && asset.width !== facts.width) ||
  (asset.height !== undefined && facts.height !== undefined && asset.height !== facts.height)

/**
 * Performs the one allowed mutable asset-fact transition. The transaction
 * checks the asset's non-fact identity again, refuses conflicts, and returns
 * the record actually persisted rather than a caller-created snapshot.
 */
export const createMainCanvasAssetVerifiedFactsStore = (
  dataStore: Pick<VideoToolDataStore, 'transact'>,
): CanvasAssetVerifiedFactsStore => ({
  persistVerifiedFacts: async ({ assetId, expectedIdentity, facts }): Promise<AssetItem> => {
    let persisted: AssetItem | undefined
    await dataStore.transact((data) => {
      const asset = data.assetCache.items.find((candidate) => candidate.id === assetId)
      if (!asset || !sameIdentity(asset, expectedIdentity)) throw new CanvasAssetVerifiedFactsConflictError()
      assertFacts(asset.assetType, facts)
      if (factsConflict(asset, facts)) throw new CanvasAssetVerifiedFactsConflictError()

      const updates: Partial<AssetItem> = {
        ...(asset.contentHash === undefined ? { contentHash: facts.contentHash } : {}),
        ...(asset.mimeType === undefined && facts.mimeType !== undefined ? { mimeType: facts.mimeType } : {}),
        ...(asset.sizeBytes === undefined && facts.sizeBytes !== undefined ? { sizeBytes: facts.sizeBytes } : {}),
        ...(asset.width === undefined && facts.width !== undefined ? { width: facts.width } : {}),
        ...(asset.height === undefined && facts.height !== undefined ? { height: facts.height } : {}),
      }
      if (Object.keys(updates).length === 0) {
        persisted = asset
        return data
      }

      const updatedAt = new Date().toISOString()
      const updated = Object.freeze({ ...asset, ...updates, updatedAt })
      persisted = updated
      return {
        ...data,
        assetCache: {
          ...data.assetCache,
          items: data.assetCache.items.map((candidate) => (candidate.id === assetId ? updated : candidate)),
          updatedAt,
        },
      }
    })
    if (!persisted) throw new CanvasAssetVerifiedFactsConflictError()
    return persisted
  },
})
