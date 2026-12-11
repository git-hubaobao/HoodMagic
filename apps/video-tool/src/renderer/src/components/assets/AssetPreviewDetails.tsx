import type { AssetItem } from '@hoodmagic/video-core'
import { type JSX, useState } from 'react'
import { assetPreviewProjection } from '../../../../shared/assetPreviewProjection'

/** One explicitly requested player at a time, never background thumbnail decoding. */
export function AssetPreviewDetails({
  asset,
  language,
  initiallyOpen = false,
}: {
  asset: AssetItem
  language: 'zh' | 'en'
  initiallyOpen?: boolean
}): JSX.Element | null {
  const [openedId, setOpenedId] = useState<string | undefined>(initiallyOpen ? asset.id : undefined)
  const [failedId, setFailedId] = useState<string>()
  const { previewUrl } = assetPreviewProjection(asset)
  if (!previewUrl || asset.originalAvailability === 'missing' || asset.status !== 'Active') return null
  const opened = openedId === asset.id
  return (
    <div className="canvas-asset-preview-detail">
      <button
        type="button"
        aria-expanded={opened}
        onClick={() => {
          setOpenedId(opened ? undefined : asset.id)
          setFailedId(undefined)
        }}
      >
        {language === 'zh' ? '预览' : 'Preview'} · {asset.name}
      </button>
      {opened && failedId === asset.id ? (
        <output>{language === 'zh' ? '预览暂不可用' : 'Preview temporarily unavailable'}</output>
      ) : opened && asset.assetType === 'Image' ? (
        <img alt={asset.name} src={previewUrl} onError={() => setFailedId(asset.id)} />
      ) : opened && asset.assetType === 'Video' ? (
        // biome-ignore lint/a11y/useMediaCaption: Imported assets have no caption projection; do not invent caption tracks.
        <video src={previewUrl} controls preload="metadata" onError={() => setFailedId(asset.id)} />
      ) : opened ? (
        // biome-ignore lint/a11y/useMediaCaption: Imported assets have no caption projection; do not invent caption tracks.
        <audio src={previewUrl} controls preload="metadata" onError={() => setFailedId(asset.id)} />
      ) : null}
    </div>
  )
}
