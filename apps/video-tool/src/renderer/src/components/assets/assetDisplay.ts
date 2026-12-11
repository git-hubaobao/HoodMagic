import { getAssetLibraryKind, type AssetItem } from '@hoodmagic/video-core'
import { assetPreviewProjection } from '../../../../shared/assetPreviewProjection'
import type { AssetThumbnailState } from './AssetThumbnail'

export const assetDisplayName = (name: string): string =>
  name.replace(/^(?:generation|generated|artifact)[-_](?:[a-f0-9]{24,}|[a-f0-9-]{36})[-_]?/i, '') || name

export const assetSelectionDisabledReason = (
  asset: AssetItem,
  language: 'zh' | 'en',
  allowLocal = true,
): string | undefined => {
  if (asset.originalAvailability === 'missing')
    return language === 'zh' ? '原件缺失，请重新导入' : 'Original missing. Import it again.'
  if (asset.status !== 'Active')
    return asset.status === 'Processing'
      ? language === 'zh'
        ? '素材处理中'
        : 'Asset processing'
      : language === 'zh'
        ? '素材不可用'
        : 'Asset unavailable'
  if (!allowLocal && getAssetLibraryKind(asset) === 'local')
    return language === 'zh' ? '此视频输入需要云端素材' : 'This video input requires a cloud asset.'
  return undefined
}

export const assetThumbnailProps = (asset: AssetItem) => {
  const projection = assetPreviewProjection(asset)
  const state: AssetThumbnailState | undefined =
    asset.originalAvailability === 'missing'
      ? 'missing'
      : asset.status === 'Processing'
        ? 'processing'
        : asset.status !== 'Active'
          ? 'unavailable'
          : projection.previewState === 'failed' || projection.previewState === 'unreadable'
            ? 'preview_failed'
            : undefined
  return {
    mediaType: asset.assetType,
    name: asset.name,
    previewUrl:
      asset.assetType === 'Image'
        ? (projection.thumbnailUrl ?? projection.previewUrl)
        : asset.assetType === 'Video'
          ? projection.thumbnailUrl
          : undefined,
    state,
  }
}

export const assetDurationLabel = (asset: AssetItem): string | undefined => {
  const seconds = assetPreviewProjection(asset).durationSeconds
  return assetDurationSecondsLabel(seconds)
}

export const assetDurationSecondsLabel = (seconds: number | undefined): string | undefined => {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return undefined
  const total = Math.floor(seconds), hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    : `${minutes}:${String(total % 60).padStart(2, '0')}`
}
