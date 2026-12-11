import { type AssetItem, type AssetType, type CanvasMediaKind, getAssetLibraryKind } from '@hoodmagic/video-core'

import { downloadSafeRemoteImage } from '../images/safeRemoteImageDownload'
import { validateImageBinary } from '../images/validateImageBinary'

type MainVideoStaticAssetIdentityData = Readonly<{
  assetCache: Readonly<{ items: readonly AssetItem[] }>
}>

type MainVideoStaticAssetIdentityRequest = Readonly<{
  workflowId: string
  assetId: string
  mediaKind: Exclude<CanvasMediaKind, 'text'>
}>

const assetTypeForVideoReference = (mediaKind: 'image' | 'video' | 'audio'): AssetType =>
  mediaKind === 'image' ? 'Image' : mediaKind === 'video' ? 'Video' : 'Audio'

const canonicalContentIdentity = (contentHash: unknown): string | undefined =>
  typeof contentHash === 'string' && /^[a-f0-9]{64}$/u.test(contentHash) ? `sha256:${contentHash}` : undefined

/**
 * Resolves a graph asset through Main-owned local bytes only. Renderer locators
 * and claimed hashes must never become a durable V2 video input identity.
 */
export const createMainVideoStaticAssetContentIdentityResolver =
  (
    readData: () => Promise<MainVideoStaticAssetIdentityData>,
  ): ((input: MainVideoStaticAssetIdentityRequest) => Promise<string | undefined>) =>
  async ({ assetId, mediaKind }) => {
    const asset = (await readData()).assetCache.items.find((candidate) => candidate.id === assetId)
    if (
      !asset ||
      asset.assetType !== assetTypeForVideoReference(mediaKind) ||
      asset.status !== 'Active' ||
      getAssetLibraryKind(asset) !== 'local' ||
      !asset.localFilePath
    ) {
      return undefined
    }
    return canonicalContentIdentity(asset.contentHash)
  }

export const workflowImageRemoteDependencies = Object.freeze({
  downloadSafeRemoteImage,
  validateImageBinary,
})
