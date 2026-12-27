import { type AssetItem, getAssetLibraryKind } from '@hoodmagic/video-core'
import { toControlledImageArtifactUrl } from '../../images/registerImageArtifactProtocol'
import { toControlledMediaArtifactUrl } from '../registerMediaArtifactProtocol'

/** Explicit fields only: raw paths, hashes, storage URLs and importer diagnostics stay in Main. */
export function projectCanvasMediaWindowAsset(asset: AssetItem): AssetItem {
  const facts = asset.videoInputMediaFacts
  const libraryKind = getAssetLibraryKind(asset)
  return {
    id: asset.id,
    name: asset.name,
    assetType: asset.assetType,
    status: asset.status,
    libraryKind,
    // The shared reference selector uses IDs/names, not remote thumbnails. Keep
    // cloud/Volcano selectable without exposing a provider or signed HTTP URL.
    // Main resolves the original transport from referenceAssetIds on submission.
    assetUrl:
      libraryKind !== 'local'
        ? `asset://${asset.id}`
        : asset.assetType === 'Image'
          ? toControlledImageArtifactUrl(asset.id)
          : toControlledMediaArtifactUrl(asset.id),
    ...(asset.createdAt !== undefined ? { createdAt: asset.createdAt } : {}),
    ...(asset.updatedAt !== undefined ? { updatedAt: asset.updatedAt } : {}),
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
    ...(facts
      ? {
          videoInputMediaFacts: {
            mimeType: facts.mimeType,
            sizeBytes: facts.sizeBytes,
            ...(facts.width !== undefined ? { width: facts.width } : {}),
            ...(facts.height !== undefined ? { height: facts.height } : {}),
            ...(facts.durationSeconds !== undefined ? { durationSeconds: facts.durationSeconds } : {}),
            ...(facts.framesPerSecond !== undefined ? { framesPerSecond: facts.framesPerSecond } : {}),
            ...(facts.codec !== undefined ? { codec: facts.codec } : {}),
          },
        }
      : {}),
  }
}

export function projectCanvasMediaWindowReferenceAssets(items: readonly AssetItem[]): AssetItem[] {
  return items.filter((asset) => asset.status === 'Active').map(projectCanvasMediaWindowAsset)
}
