import type { InterfaceLanguage } from '@hoodmagic/storage'
import { Brush, Download, Minus, Plus, RotateCcw, X } from 'lucide-react'
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  type RefObject,
  useEffect,
  useContext,
  useRef,
  useState,
} from 'react'
import { getCopy } from '../../i18n'
import type { MediaViewerItem } from './MediaViewer'
import { initialMediaViewerTransform, type MediaViewerTransform, zoomMediaViewerAtPoint } from './MediaViewerTransform'
import './MediaViewer.css'
import { MediaWorkspaceAppVideoControls, MediaWorkspaceVideoControls } from '../../features/mediaWorkspace/MediaWorkspaceVideoControls'

type DragState = { pointerId: number; clientX: number; clientY: number; originX: number; originY: number }

/** Content only: Chat and Canvas share the App workspace while retaining their own controllers. */
export function MediaViewerContent({
  item,
  language,
  titleId,
  onClose,
  closeRef,
  onEdit,
  onDownload,
  downloadBusy = false,
  editDisabled = false,
  editDisabledReason,
  status,
  autoPlay = false,
  onPlaybackChange,
  pausePlaybackSignal,
  onMediaError,
  onMediaLoaded,
  reloadSignal,
  viewIdentity,
  dismissOnStageClick = false,
}: {
  item: MediaViewerItem
  language: InterfaceLanguage
  titleId?: string
  onClose?: (() => void) | undefined
  closeRef?: RefObject<HTMLButtonElement | null>
  onEdit?: (() => void) | undefined
  onDownload?: (() => void) | undefined
  downloadBusy?: boolean
  editDisabled?: boolean
  editDisabledReason?: string | undefined
  status?: ReactNode
  autoPlay?: boolean
  onPlaybackChange?: ((playing: boolean) => void) | undefined
  pausePlaybackSignal?: number
  onMediaError?: (() => void) | undefined
  onMediaLoaded?: (() => void) | undefined
  reloadSignal?: number
  /** Resource cache keys can change without replacing the window's business source. */
  viewIdentity?: string
  dismissOnStageClick?: boolean
}) {
  const copy = getCopy(language).generate.messageStream.mediaViewer
  const zh = language === 'zh'
  const appVideoControls = useContext(MediaWorkspaceAppVideoControls) && item.kind === 'video'
  const [transform, setTransform] = useState<MediaViewerTransform>(initialMediaViewerTransform)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<DragState | undefined>(undefined)
  const video = useRef<HTMLVideoElement>(null)
  const playbackCallback = useRef(onPlaybackChange)
  playbackCallback.current = onPlaybackChange
  const mediaIdentity = viewIdentity ?? item.src
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new media identity resets view gestures, independently of its dimensions.
  useEffect(() => {
    setTransform(initialMediaViewerTransform)
    drag.current = undefined
    setDragging(false)
  }, [mediaIdentity])
  useEffect(() => {
    if (pausePlaybackSignal !== undefined) video.current?.pause()
  }, [pausePlaybackSignal])
  // biome-ignore lint/correctness/useExhaustiveDependencies: A recovery key replaces only the media element; pause and release the previous player.
  useEffect(() => {
    const player = video.current
    return () => {
      player?.pause()
      playbackCallback.current?.(false)
    }
  }, [reloadSignal])
  const reset = () => {
    drag.current = undefined
    setDragging(false)
    setTransform(initialMediaViewerTransform)
  }
  const wheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (item.kind !== 'image') return
    event.preventDefault()
    const bounds = event.currentTarget.getBoundingClientRect()
    const point = {
      x: event.clientX - bounds.left - bounds.width / 2,
      y: event.clientY - bounds.top - bounds.height / 2,
    }
    setTransform((current) =>
      zoomMediaViewerAtPoint(
        current,
        current.scale * Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0015)),
        point,
      ),
    )
  }
  const pointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (item.kind !== 'image' || transform.scale <= 1 || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      originX: transform.x,
      originY: transform.y,
    }
    setDragging(true)
  }
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (current?.pointerId !== event.pointerId) return
    setTransform((value) => ({
      ...value,
      x: current.originX + event.clientX - current.clientX,
      y: current.originY + event.clientY - current.clientY,
    }))
  }
  const pointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = undefined
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }
  return (
    <section className={`media-preview${appVideoControls ? ' media-preview--app-video' : ''}`} aria-label={item.alt}
      onKeyDownCapture={appVideoControls ? event => {
        if (event.key === 'Escape' && event.currentTarget.ownerDocument.fullscreenElement === event.currentTarget)
          event.stopPropagation()
      } : undefined}>
      <header className="media-preview__toolbar">
        <div className="media-preview__heading">
          <strong id={titleId} title={item.alt}>
            {item.alt || (item.kind === 'image' ? copy.imageTitle : copy.videoTitle)}
          </strong>
          {item.kind === 'image' ? (
            <output aria-live="polite" title={zh ? '相对适应视图的倍率' : 'Zoom relative to the fitted view'}>
              {Math.round(transform.scale * 100)}%
            </output>
          ) : null}
        </div>
        <div className="media-preview__actions">
          {onEdit ? (
            <button type="button" onClick={onEdit} disabled={editDisabled} title={editDisabledReason}>
              <Brush size={16} aria-hidden="true" />
              <span>{item.kind === 'image' ? copy.maskedEdit.open : zh ? '编辑视频' : 'Edit video'}</span>
            </button>
          ) : null}
          {item.kind === 'image' ? (
            <div className="media-preview__view-actions">
              <button
                type="button"
                aria-label={copy.zoomOut}
                title={copy.zoomOut}
                disabled={transform.scale <= 1}
                onClick={() =>
                  setTransform((value) => zoomMediaViewerAtPoint(value, value.scale / 1.25, { x: 0, y: 0 }))
                }
              >
                <Minus size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={copy.zoomIn}
                title={copy.zoomIn}
                disabled={transform.scale >= 8}
                onClick={() =>
                  setTransform((value) => zoomMediaViewerAtPoint(value, value.scale * 1.25, { x: 0, y: 0 }))
                }
              >
                <Plus size={16} aria-hidden="true" />
              </button>
              <button type="button" aria-label={copy.reset} title={copy.reset} onClick={reset}>
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {onDownload ? (
            <button type="button" className="media-preview__download" disabled={downloadBusy} onClick={onDownload}>
              <Download size={16} aria-hidden="true" />
              <span>
                {downloadBusy
                  ? zh
                    ? '正在下载…'
                    : 'Downloading…'
                  : item.kind === 'image'
                    ? zh
                      ? '下载图片'
                      : 'Download image'
                    : zh
                      ? '下载视频'
                      : 'Download video'}
              </span>
            </button>
          ) : null}
          {onClose ? (
            <button type="button" aria-label={copy.close} title={copy.close} onClick={onClose} ref={closeRef}>
              <X size={18} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {status ? <div className="media-preview__status">{status}</div> : null}
      </header>
      <div
        className={`media-preview__stage${transform.scale > 1 ? ' is-draggable' : ''}${dragging ? ' is-dragging' : ''}`}
        onWheel={wheel}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onDoubleClick={item.kind === 'image' ? reset : undefined}
        onClick={
          dismissOnStageClick
            ? (event) => {
                if (event.target === event.currentTarget) onClose?.()
              }
            : undefined
        }
        onKeyDown={
          dismissOnStageClick
            ? (event) => {
                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  onClose?.()
                }
              }
            : undefined
        }
        role="application"
        aria-label={item.alt}
      >
        {item.kind === 'image' ? (
          <img
            key={reloadSignal}
            className="media-preview__image"
            src={item.src}
            alt={item.alt}
            draggable={false}
            onError={onMediaError}
            onLoad={onMediaLoaded}
            style={{ transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})` }}
          />
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: User media has no caption sidecar.
          <video
            key={reloadSignal}
            className="media-preview__video"
            ref={video}
            src={item.src}
            aria-label={item.alt}
            controls={!appVideoControls}
            tabIndex={appVideoControls ? 0 : undefined}
            playsInline
            preload="metadata"
            autoPlay={autoPlay}
            onError={onMediaError}
            onLoadedData={onMediaLoaded}
            onPlay={() => playbackCallback.current?.(true)}
            onPause={() => playbackCallback.current?.(false)}
            onEnded={() => playbackCallback.current?.(false)}
          />
        )}
      </div>
      {appVideoControls ? <MediaWorkspaceVideoControls videoRef={video}
        identity={`${item.src}:${reloadSignal ?? 0}`} language={language} /> : null}
    </section>
  )
}
