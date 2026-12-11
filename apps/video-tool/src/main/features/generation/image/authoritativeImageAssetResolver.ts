import type { ImageArtifact } from '@hoodmagic/image-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { getAssetLibraryKind, type AssetItem, type AssetProviderConfig } from '@hoodmagic/video-core'

import type { AuthoritativeImageAssetInput } from './ImageGenerationRequestPreparer'

type AuthoritativeImageAssetResolverDependencies = Readonly<{
  readData(): Promise<VideoToolData>
  lookupOwnedArtifact(assetId: string): Promise<ImageArtifact | undefined>
  resolveAssetConfig?(): Promise<AssetProviderConfig>
  getRemoteAsset?(config: AssetProviderConfig, assetId: string): Promise<AssetItem>
  isLocalAsset(asset: AssetItem): boolean
}>

const SHA256 = /^[a-f0-9]{64}$/u
const IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

const exactIdentity = (contentHash: string | undefined): string | undefined =>
  typeof contentHash === 'string' && SHA256.test(contentHash) ? `sha256:${contentHash}` : undefined

const safeStableHttpsUrl = (value: string): string | undefined => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && url.hostname
      ? url.toString()
      : undefined
  } catch {
    return undefined
  }
}

const imageMimeType = (value: string | undefined): AuthoritativeImageAssetInput['mimeType'] | undefined =>
  value && IMAGE_MIME_TYPES.has(value) ? (value as AuthoritativeImageAssetInput['mimeType']) : undefined

const verifiedPublicRemoteImage = (
  asset: AssetItem | undefined,
  assetId: string,
): AuthoritativeImageAssetInput | undefined => {
  if (!asset || asset.id !== assetId) return undefined
  const contentHash = asset.contentHash
  const contentIdentity = exactIdentity(contentHash)
  const remoteUrl = safeStableHttpsUrl(asset.assetUrl)
  const mimeType = imageMimeType(asset.mimeType)
  const sizeBytes = asset.sizeBytes
  if (
    asset.assetType !== 'Image' ||
    asset.status !== 'Active' ||
    asset.sourceType !== 'remote' ||
    getAssetLibraryKind(asset) !== 'public_url' ||
    typeof contentHash !== 'string' ||
    !contentIdentity ||
    !remoteUrl ||
    !mimeType ||
    sizeBytes === undefined ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0
  ) {
    return undefined
  }
  return {
    id: asset.id,
    name: asset.name,
    assetType: 'Image',
    status: 'Active',
    contentIdentity,
    contentHash,
    mimeType,
    sizeBytes,
    remoteUrl,
  }
}

/**
 * Resolves image assets through their authoritative identity rather than a
 * renderer locator. Local assets keep their owned artifact; remote assets are
 * reduced to the minimum transport information required by the staging layer.
 */
export const createAuthoritativeImageAssetResolver = (
  dependencies: AuthoritativeImageAssetResolverDependencies,
): ((assetId: string) => Promise<AuthoritativeImageAssetInput | undefined>) => {
  return async (assetId) => {
    const data = await dependencies.readData()
    const cached = data.assetCache.items.find((candidate) => candidate.id === assetId)
    if (cached && dependencies.isLocalAsset(cached)) {
      const ownedArtifact = await dependencies.lookupOwnedArtifact(assetId)
      const contentHash = cached.contentHash
      const contentIdentity = exactIdentity(contentHash)
      const mimeType = imageMimeType(cached.mimeType)
      const sizeBytes = cached.sizeBytes
      return ownedArtifact &&
        cached.assetType === 'Image' &&
        cached.status === 'Active' &&
        contentHash &&
        contentIdentity &&
        ownedArtifact.contentHash === contentHash &&
        ownedArtifact.contentIdentity === contentIdentity
        ? {
            id: assetId,
            name: cached.name,
            assetType: 'Image',
            status: 'Active',
            contentIdentity,
            contentHash,
            ...(mimeType ? { mimeType } : {}),
            ...(sizeBytes && sizeBytes > 0 ? { sizeBytes } : {}),
            ownedArtifact,
          }
        : undefined
    }
    const cachedRemote = verifiedPublicRemoteImage(cached, assetId)
    if (cachedRemote) return cachedRemote
    return undefined
  }
}
