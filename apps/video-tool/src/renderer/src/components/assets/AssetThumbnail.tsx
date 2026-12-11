import type { AssetType } from '@hoodmagic/video-core'
import { Image as ImageIcon, LoaderCircle, Video, Volume2 } from 'lucide-react'
import { type CSSProperties, type JSX, useState } from 'react'
import { safeAssetPreviewUrl } from '../../../../shared/assetPreviewProjection'
import './asset-thumbnail.css'

export type AssetThumbnailState = 'loading' | 'ready' | 'preview_failed' | 'missing' | 'processing' | 'unavailable'
export type AssetThumbnailProps = Readonly<{
  mediaType: AssetType
  name: string
  /** Image preview or video poster only. This component never mounts a video/audio player. */
  previewUrl?: string | undefined
  state?: AssetThumbnailState | undefined
  language?: 'zh' | 'en' | undefined
  size?: number | undefined
  fit?: 'cover' | 'contain' | undefined
  className?: string | undefined
  onStateChange?: ((state: AssetThumbnailState) => void) | undefined
}>

export const assetThumbnailStateLabel = (state: AssetThumbnailState, language: 'zh' | 'en'): string =>
  (language === 'zh'
    ? {
        loading: '预览加载中',
        ready: '',
        preview_failed: '预览暂不可用',
        missing: '原件缺失',
        processing: '素材处理中',
        unavailable: '暂无预览',
      }
    : {
        loading: 'Loading preview',
        ready: '',
        preview_failed: 'Preview temporarily unavailable',
        missing: 'Original missing',
        processing: 'Asset processing',
        unavailable: 'No preview',
      })[state]

export function AssetThumbnail({
  mediaType,
  name,
  previewUrl,
  state,
  language = 'zh',
  size = 64,
  fit = 'cover',
  className = '',
  onStateChange,
}: AssetThumbnailProps): JSX.Element {
  const src = mediaType === 'Audio' ? undefined : safeAssetPreviewUrl(previewUrl)
  const [load, setLoad] = useState<{ src: string | undefined; state: AssetThumbnailState }>({ src, state: 'loading' })
  const effective =
    state && state !== 'ready' ? state : !src ? 'unavailable' : load.src === src ? load.state : 'loading'
  const Icon = mediaType === 'Image' ? ImageIcon : mediaType === 'Video' ? Video : Volume2
  const label = assetThumbnailStateLabel(effective, language)
  const setLoaded = (next: AssetThumbnailState) => {
    setLoad({ src, state: next })
    onStateChange?.(next)
  }
  return (
    <span
      className={`asset-thumbnail ${className}`}
      data-preview-state={effective}
      style={{ '--asset-thumbnail-size': `${size}px`, '--asset-thumbnail-fit': fit } as CSSProperties}
    >
      {src && (effective === 'loading' || effective === 'ready') ? (
        <img
          key={src}
          alt={name}
          src={src}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded('ready')}
          onError={() => setLoaded('preview_failed')}
        />
      ) : null}
      {effective !== 'ready' ? (
        <output className="asset-thumbnail__fallback" aria-label={label}>
          {effective === 'preview_failed' ? null : effective === 'loading' || effective === 'processing' ? (
            <LoaderCircle aria-hidden="true" size={18} />
          ) : (
            <Icon aria-hidden="true" size={20} />
          )}
          <small>{effective === 'preview_failed' ? (language === 'zh' ? '预览不可用' : 'No preview') : label}</small>
        </output>
      ) : null}
    </span>
  )
}
