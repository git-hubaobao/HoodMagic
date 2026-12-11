import type { AssetItem } from '@hoodmagic/video-core'
import { normalizeManagedContentPreviewUrl, parseManagedContentLocator } from './workbench/managedContentLocator'

/** Display-only allowlist. Asset identity, file paths and authenticated URLs are never image sources. */
export const safeAssetPreviewUrl = (value: string | undefined): string | undefined => {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.username || url.password) return undefined
    if (parseManagedContentLocator(value)) return normalizeManagedContentPreviewUrl(value)
    if (/^(hoodmagic-image|hoodmagic-media):$/.test(url.protocol)) return value
    if (url.protocol !== 'https:') return undefined
    for (const key of url.searchParams.keys()) {
      if (/token|auth|signature|credential|api.?key|x-amz|x-oss|x-tos|sign|secret/i.test(key)) return undefined
    }
    return value
  } catch {
    return undefined
  }
}

export const assetPreviewProjection = (asset: AssetItem) => ({
  // Only Main's url projection (or a managed protocol), never a public assetUrl fallback.
  previewUrl:
    asset.originalAvailability === 'missing' ? undefined : safeAssetPreviewUrl(asset.url) ??
    (/^hoodmagic-(image|media|workbench):\/\//.test(asset.assetUrl) ? safeAssetPreviewUrl(asset.assetUrl) : undefined),
  thumbnailUrl: asset.originalAvailability === 'missing' ? undefined : safeAssetPreviewUrl(asset.thumbnailUrl),
  previewState: asset.previewState,
  originalAvailability: asset.originalAvailability ?? 'unknown',
  durationSeconds: Number.isFinite(asset.videoInputMediaFacts?.durationSeconds) && (asset.videoInputMediaFacts?.durationSeconds ?? -1) >= 0
    ? asset.videoInputMediaFacts?.durationSeconds : undefined,
})
