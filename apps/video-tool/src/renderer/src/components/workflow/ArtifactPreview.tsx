import type { PreviewLocator, PreviewUnavailableReason } from '@hoodmagic/video-core'
import { CircleAlert, Film, Image as ImageIcon, Volume2 } from 'lucide-react'
import { type MouseEventHandler, type ReactElement, useContext, useState } from 'react'
import { CanvasNodeVideoPlayer } from './CanvasNodeVideoPlayer'
import { CompactAudioPlayer } from './CompactAudioPlayer'
import { CanvasNodeVideoPlaybackContext } from './canvasNodeVideoPlayback'
import { LazyImagePreview, LazyVideoPreview } from './LazyMediaPreview'

export type ArtifactPreviewFailureReason = PreviewUnavailableReason | 'media_load_failed'

export type CanvasArtifactPreviewState = 'empty' | 'loading' | 'status'

export type CanvasArtifactPreviewStateInput = Readonly<{
  locator: PreviewLocator
  hasAttemptedRun: boolean
  hasSelectedOutput: boolean
  loading?: boolean
  missing?: boolean
}>

export type ArtifactPreviewLabels = Readonly<
  { unavailable: string } & Partial<Record<ArtifactPreviewFailureReason, string>>
>

export type ArtifactPreviewError = Readonly<{
  code: 'artifact_preview_load_failed'
  mediaType: ArtifactPreviewProps['mediaType']
  locatorKind: PreviewLocator['kind']
  locatorSource?: 'local' | 'cache' | 'remote' | 'snapshot'
}>

export const resolveArtifactPreviewLabel = (
  locator: PreviewLocator,
  mediaFailed: boolean,
  labels: ArtifactPreviewLabels,
): string => {
  const reason = mediaFailed ? 'media_load_failed' : locator.kind === 'unavailable' ? locator.reason : undefined
  return (reason ? labels[reason] : undefined) ?? labels.unavailable
}

export const resolveCanvasArtifactPreviewState = ({
  locator,
  hasAttemptedRun,
  hasSelectedOutput,
  loading = false,
  missing = false,
}: CanvasArtifactPreviewStateInput): CanvasArtifactPreviewState | undefined => {
  if (loading) return 'loading'
  if (locator.kind === 'url') return undefined
  return locator.kind === 'unavailable' &&
    locator.reason === 'no_output_locator' &&
    !hasAttemptedRun &&
    !hasSelectedOutput &&
    !missing
    ? 'empty'
    : 'status'
}

export const createArtifactPreviewError = (
  locator: PreviewLocator,
  mediaType: ArtifactPreviewProps['mediaType'],
): ArtifactPreviewError => ({
  code: 'artifact_preview_load_failed',
  mediaType,
  locatorKind: locator.kind,
  ...(locator.kind === 'url' ? { locatorSource: locator.source } : {}),
})

export type ArtifactPreviewProps = Readonly<{
  locator: PreviewLocator
  mediaType: 'image' | 'video' | 'audio'
  label: string
  imageFit?: 'contain' | 'cover'
  language?: 'zh' | 'en'
  audioCompact?: boolean
  unavailableLabel: string
  reasonLabels?: Partial<Record<ArtifactPreviewFailureReason, string>>
  className?: string
  state?: 'missing'
  presentation?: 'canvas'
  canvasState?: CanvasArtifactPreviewState
  loading?: boolean
  onDoubleClick?: MouseEventHandler<HTMLVideoElement>
  onMediaError?: (error: ArtifactPreviewError) => void
  onVideoDimensions?: (dimensions: Readonly<{ width: number; height: number }>) => void
}>

const CanvasEmptyIcon = ({ mediaType }: Pick<ArtifactPreviewProps, 'mediaType'>): ReactElement => {
  const Icon = mediaType === 'image' ? ImageIcon : mediaType === 'video' ? Film : Volume2
  return <Icon aria-hidden="true" size={28} />
}

export const ArtifactPreview = ({
  locator,
  mediaType,
  imageFit,
  language = 'zh',
  audioCompact = false,
  label,
  unavailableLabel,
  reasonLabels,
  className,
  state,
  presentation,
  canvasState,
  loading = false,
  onDoubleClick,
  onMediaError,
  onVideoDimensions,
}: ArtifactPreviewProps): ReactElement => {
  const playbackOwner = useContext(CanvasNodeVideoPlaybackContext)
  const locatorKey = JSON.stringify([playbackOwner?.identity, locator.kind === 'url' ? locator.url : locator.kind])
  const [failedLocatorKey, setFailedLocatorKey] = useState<string>()
  const mediaFailed = failedLocatorKey === locatorKey

  if (locator.kind !== 'url' || mediaFailed) {
    const reason = mediaFailed ? 'media_load_failed' : locator.kind === 'unavailable' ? locator.reason : 'not_media'
    const resolvedLabel = resolveArtifactPreviewLabel(locator, mediaFailed, {
      unavailable: unavailableLabel,
      ...reasonLabels,
    })
    const resolvedCanvasState =
      presentation === 'canvas' ? (loading ? 'loading' : mediaFailed ? 'status' : (canvasState ?? 'status')) : undefined
    if (resolvedCanvasState === 'loading') {
      return (
        <output
          aria-label={label}
          className={`workflow-media-placeholder workflow-media-placeholder--canvas${className ? ` ${className}` : ''}`}
          data-preview-state="loading"
          role="img"
        />
      )
    }
    if (resolvedCanvasState === 'empty') {
      return (
        <output
          aria-label={label}
          className={`workflow-media-placeholder workflow-media-placeholder--canvas${className ? ` ${className}` : ''}`}
          data-canvas-state={state}
          data-preview-reason={reason}
          data-preview-state="empty"
          role="img"
        >
          <CanvasEmptyIcon mediaType={mediaType} />
        </output>
      )
    }
    if (resolvedCanvasState === 'status') {
      return (
        <output
          aria-label={resolvedLabel}
          className={`workflow-media-placeholder workflow-media-placeholder--canvas${className ? ` ${className}` : ''}`}
          data-canvas-state={state}
          data-preview-reason={reason}
          data-preview-state="status"
          title={resolvedLabel}
        >
          <CircleAlert aria-hidden="true" size={14} />
          <span className="workflow-media-placeholder__status">{resolvedLabel}</span>
        </output>
      )
    }
    return (
      <output className={className} data-canvas-state={state} data-preview-reason={reason}>
        {resolvedLabel}
      </output>
    )
  }

  const handleError = (): void => {
    setFailedLocatorKey(locatorKey)
    const error = createArtifactPreviewError(locator, mediaType)
    if (onMediaError) onMediaError(error)
    else console.warn('[artifact-preview]', error)
  }
  const previewClassName = `${className ?? ''}${loading ? `${className ? ' ' : ''}workflow-artifact-preview--loading-background` : ''}`
  if (mediaType === 'image') {
    return (
      <LazyImagePreview
        {...(imageFit ? { style: { objectFit: imageFit } } : {})}
        alt={label}
        className={previewClassName || undefined}
        draggable={false}
        onError={handleError}
        src={locator.url}
      />
    )
  }
  if (mediaType === 'video') {
    if (presentation === 'canvas' || playbackOwner) {
      return (
        <CanvasNodeVideoPlayer
          src={locator.url}
          label={label}
          language={language}
          className={previewClassName || undefined}
          onMediaError={handleError}
          onVideoDimensions={onVideoDimensions}
        />
      )
    }
    return (
      <LazyVideoPreview
        key={locator.url}
        style={{ objectFit: 'contain' }}
        aria-label={label}
        className={previewClassName || undefined}
        muted
        onDoubleClick={onDoubleClick}
        onError={handleError}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget
          if (video.isConnected && video.currentSrc === locator.url && video.videoWidth > 0 && video.videoHeight > 0) {
            onVideoDimensions?.({ width: video.videoWidth, height: video.videoHeight })
          }
        }}
        playsInline
        preload="metadata"
        src={locator.url}
        controls
        draggable={false}
      />
    )
  }
  return (
    <CompactAudioPlayer
      key={locator.url}
      label={label}
      language={language}
      compact={audioCompact}
      className={previewClassName}
      src={locator.url}
    />
  )
}
