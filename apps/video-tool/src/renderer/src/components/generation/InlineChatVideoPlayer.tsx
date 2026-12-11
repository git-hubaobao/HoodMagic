import type { InterfaceLanguage } from '@hoodmagic/storage'
import { Maximize2, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { getVideoToolApi } from '../../api'
import { PopoverSurface } from '../PopoverSurface'
import { type ChatMediaDimensions, getChatMediaGeometry } from './chatMediaGeometry'
import './generation-message-compact.css'

export type InlineChatVideoPlayerProps = Readonly<{
  taskId: string
  src: string
  language: InterfaceLanguage
  requestedRatio?: string | undefined
  dimensions?: ChatMediaDimensions | undefined
  availableWidth?: number | undefined
  resultActions?: ReactNode
  onOpenPreview: () => void
}>

export const formatChatVideoTime = (value: number): string => {
  if (!Number.isFinite(value) || value < 0) return '--:--'
  const seconds = Math.floor(value)
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

const localPlaybackEvent = 'hoodmagic:chat-inline-video-playback'
const notifyPlayback = (playerId: string, playing: boolean): void => {
  if (playing) window.dispatchEvent(new CustomEvent(localPlaybackEvent, { detail: { playerId } }))
  void Promise.resolve(getVideoToolApi()?.notifyChatMediaPlayback?.({ playerId, playing })).catch(() => undefined)
}

/** Original media playback stays inline; opening a desktop window is a separate, identity-owned action. */
export function InlineChatVideoPlayer({
  taskId,
  src,
  language,
  requestedRatio,
  dimensions,
  availableWidth,
  resultActions,
  onOpenPreview,
}: InlineChatVideoPlayerProps) {
  const tr = (zh: string, en: string) => (language === 'zh' ? zh : en)
  const uniqueId = useId()
  const playerId = `chat-video:${taskId}:${uniqueId}`
  const videoRef = useRef<HTMLVideoElement>(null)
  const volumeAnchor = useRef<HTMLButtonElement>(null)
  const volumePanel = useRef<HTMLDivElement>(null)
  const epoch = useRef(0)
  const volumeSettings = useRef({ volume: 1, muted: false })
  const [decodedDimensions, setDecodedDimensions] = useState<ChatMediaDimensions>()
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(Number.NaN)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [volumeOpen, setVolumeOpen] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [playFailed, setPlayFailed] = useState(false)
  const geometry = getChatMediaGeometry({
    dimensions,
    decodedDimensions,
    requestedRatio,
    defaultRatio: '16:9',
    availableWidth,
  })
  const adjacentActions = geometry.width < 88 || geometry.height < 48
  // src is a Main-issued resource locator, not task identity. Only a new
  // recovery locator replaces the decoder; no Renderer cache-busting query.
  useEffect(() => {
    epoch.current += 1
    const video = videoRef.current
    if (!video || video.getAttribute('src') !== src) return
    setDecodedDimensions(undefined)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(Number.NaN)
    setPreviewFailed(false)
    setPlayFailed(false)
    video.volume = volumeSettings.current.volume
    video.muted = volumeSettings.current.muted
    const pauseOther = (event: { playerId: string }) => {
      if (event.playerId !== playerId) video?.pause()
    }
    const pauseLocal = (event: Event) => pauseOther((event as CustomEvent<{ playerId: string }>).detail)
    const unsubscribe = getVideoToolApi()?.onChatMediaPlayback?.(pauseOther)
    window.addEventListener(localPlaybackEvent, pauseLocal)
    return () => {
      epoch.current += 1
      video?.pause()
      notifyPlayback(playerId, false)
      unsubscribe?.()
      window.removeEventListener(localPlaybackEvent, pauseLocal)
    }
  }, [src, playerId])
  useEffect(() => {
    if (!volumeOpen) return
    const frame = requestAnimationFrame(() => volumePanel.current?.querySelector<HTMLInputElement>('input')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [volumeOpen])

  const togglePlayback = async () => {
    const video = videoRef.current
    if (!video) return
    if (!video.paused) {
      video.pause()
      return
    }
    const generation = epoch.current
    setPlayFailed(false)
    try {
      await video.play()
    } catch {
      if (generation === epoch.current && videoRef.current === video) setPlayFailed(true)
    }
  }
  const openPreview = () => {
    videoRef.current?.pause()
    setVolumeOpen(false)
    onOpenPreview()
  }
  const validDuration = Number.isFinite(duration) && duration > 0
  const playbackTime = `${formatChatVideoTime(currentTime)} / ${formatChatVideoTime(duration)}`
  return (
    <figure
      className="chat-inline-video"
      data-player-id={playerId}
      data-compact-controls={geometry.width < 300}
      data-actions-placement={adjacentActions ? 'adjacent' : 'overlay'}
      data-detached-controls={geometry.width < 180}
      style={
        { '--chat-media-width': `${geometry.width}px`, '--chat-media-height': `${geometry.height}px` } as CSSProperties
      }
    >
      <div className="chat-inline-video__media">
        {/* biome-ignore lint/a11y/useMediaCaption: Generated video suppliers do not provide caption tracks; do not fabricate them. */}
        <video
          key={src}
          ref={videoRef}
          aria-label={tr('生成的视频', 'Generated video')}
          className="video-preview result-video-card"
          playsInline
          preload="metadata"
          src={src}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget
            if (video !== videoRef.current) return
            setDecodedDimensions({ width: video.videoWidth, height: video.videoHeight })
            setDuration(video.duration)
            setPreviewFailed(false)
          }}
          onDurationChange={(event) => {
            if (event.currentTarget === videoRef.current) setDuration(event.currentTarget.duration)
          }}
          onTimeUpdate={(event) => {
            if (event.currentTarget === videoRef.current) setCurrentTime(event.currentTarget.currentTime)
          }}
          onVolumeChange={(event) => {
            if (event.currentTarget !== videoRef.current) return
            volumeSettings.current = { volume: event.currentTarget.volume, muted: event.currentTarget.muted }
            setVolume(event.currentTarget.volume)
            setMuted(event.currentTarget.muted)
          }}
          onPlay={(event) => {
            if (event.currentTarget !== videoRef.current) return
            setPlaying(true)
            notifyPlayback(playerId, true)
          }}
          onPause={(event) => {
            if (event.currentTarget !== videoRef.current) return
            setPlaying(false)
            notifyPlayback(playerId, false)
          }}
          onEnded={(event) => {
            if (event.currentTarget !== videoRef.current) return
            setPlaying(false)
            notifyPlayback(playerId, false)
          }}
          onError={(event) => {
            if (event.currentTarget === videoRef.current) setPreviewFailed(true)
          }}
        />
      </div>
      {resultActions ? <div className="generation-media-actions">{resultActions}</div> : null}
      <div className="chat-inline-video__controls">
        <div className="chat-inline-video__control-row">
          <button
            type="button"
            className="chat-inline-video__button"
            aria-label={playing ? tr('暂停视频', 'Pause video') : tr('播放视频', 'Play video')}
            title={playing ? tr('暂停视频', 'Pause video') : tr('播放视频', 'Play video')}
            disabled={previewFailed}
            onClick={() => void togglePlayback()}
          >
            {playing ? <Pause aria-hidden="true" size={16} /> : <Play aria-hidden="true" size={16} />}
          </button>
          <span className="chat-inline-video__time" title={playbackTime}>
            {playbackTime}
          </span>
          <button
            type="button"
            className="chat-inline-video__button chat-inline-video__preview"
            aria-label={tr('打开预览', 'Open preview')}
            title={tr('打开预览', 'Open preview')}
            onClick={openPreview}
          >
            <Maximize2 aria-hidden="true" size={16} />
            <span>{tr('打开预览', 'Open preview')}</span>
          </button>
          <button
            ref={volumeAnchor}
            type="button"
            className="chat-inline-video__button"
            aria-label={tr('视频音量', 'Video volume')}
            title={tr('视频音量', 'Video volume')}
            aria-expanded={volumeOpen}
            aria-haspopup="dialog"
            onClick={() => setVolumeOpen((value) => !value)}
          >
            {muted || volume === 0 ? (
              <VolumeX aria-hidden="true" size={16} />
            ) : (
              <Volume2 aria-hidden="true" size={16} />
            )}
          </button>
        </div>
        <div className="chat-inline-video__control-row">
          <input
            type="range"
            className="chat-inline-video__progress"
            aria-label={tr('视频播放进度', 'Video playback position')}
            aria-valuetext={`${formatChatVideoTime(currentTime)} / ${formatChatVideoTime(duration)}`}
            min={0}
            max={validDuration ? duration : 1}
            step={0.05}
            value={validDuration ? Math.min(currentTime, duration) : 0}
            disabled={!validDuration || previewFailed}
            onChange={(event) => {
              if (!videoRef.current || !validDuration) return
              const time = Number(event.currentTarget.value)
              videoRef.current.currentTime = time
              setCurrentTime(time)
            }}
          />
        </div>
      </div>
      {volumeOpen ? (
        <PopoverSurface
          anchor={volumeAnchor}
          panelRef={volumePanel}
          role="dialog"
          label={tr('视频音量', 'Video volume')}
          className="chat-inline-video__volume"
          onClose={() => setVolumeOpen(false)}
        >
          <button
            type="button"
            className="chat-inline-video__button"
            aria-label={muted ? tr('取消静音', 'Unmute video') : tr('静音视频', 'Mute video')}
            onClick={() => {
              if (videoRef.current) videoRef.current.muted = !videoRef.current.muted
            }}
          >
            {muted ? <VolumeX aria-hidden="true" size={16} /> : <Volume2 aria-hidden="true" size={16} />}
          </button>
          <input
            type="range"
            aria-label={tr('视频音量', 'Video volume')}
            aria-valuetext={`${Math.round(volume * 100)}%`}
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(event) => {
              if (!videoRef.current) return
              videoRef.current.volume = Number(event.currentTarget.value)
              videoRef.current.muted = false
            }}
          />
        </PopoverSurface>
      ) : null}
      {previewFailed || playFailed ? (
        <output className="chat-inline-video__failure" aria-live="polite">
          {tr(
            '视频无法播放，仍可打开预览或下载原件。',
            'Video cannot play here. Preview and original download remain available.',
          )}
        </output>
      ) : null}
    </figure>
  )
}
