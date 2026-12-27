import { createContext, type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { formatChatVideoTime } from '../../components/generation/InlineChatVideoPlayer'

/** Only the shared workspace opts in; ordinary media viewers retain their contract. */
export const MediaWorkspaceAppVideoControls = createContext(false)

export async function toggleMediaPreviewPlayback(video: HTMLVideoElement | null): Promise<void> {
  if (!video) return
  if (video.paused) await video.play()
  else video.pause()
}

export function handleMediaPreviewPlaybackKey(event: Pick<KeyboardEvent,
  'key' | 'isComposing' | 'keyCode' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'defaultPrevented' | 'preventDefault'>,
  toggle: () => void,
): void {
  if (event.key !== ' ' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
    event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return
  event.preventDefault()
  if (!event.repeat) toggle()
}

/** Same transport layout, controls and semantic styles as the App's inline player.
 * Playback notifications remain with the parent Chat/Canvas controller. */
export function MediaWorkspaceVideoControls({ videoRef, identity, language }: {
  videoRef: RefObject<HTMLVideoElement | null>; identity: string; language: 'zh' | 'en'
}) {
  const tr = (zh: string, en: string) => language === 'zh' ? zh : en
  const [state, setState] = useState({ playing: false, time: 0, duration: Number.NaN, muted: false, volume: 1, failed: false })
  const [playFailed, setPlayFailed] = useState(false)
  const [fullscreenFailed, setFullscreenFailed] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const epoch = useRef(0)
  const lastVolume = useRef(1)
  const preferred = useRef<{ volume: number; muted: boolean } | undefined>(undefined)
  const attemptPlayback = useCallback(() => {
    const video = videoRef.current, captured = epoch.current
    setPlayFailed(false)
    void toggleMediaPreviewPlayback(video).catch(() => {
      if (captured === epoch.current && video === videoRef.current) setPlayFailed(true)
    })
  }, [videoRef])
  // biome-ignore lint/correctness/useExhaustiveDependencies: A recovery identity replaces the video element; detach its listeners and invalidate late play failures.
  useEffect(() => {
    epoch.current += 1
    const video = videoRef.current
    if (!video) return
    if (preferred.current) {
      video.volume = preferred.current.volume
      video.muted = preferred.current.muted
    }
    const update = () => {
      if (video.volume > 0) lastVolume.current = video.volume
      preferred.current = { volume: video.volume, muted: video.muted }
      setState({
      playing: !video.paused && !video.ended, time: video.currentTime, duration: video.duration,
      muted: video.muted || video.volume === 0, volume: video.volume, failed: !!video.error,
      })
    }
    const events = ['loadedmetadata', 'durationchange', 'timeupdate', 'volumechange', 'play', 'pause', 'ended', 'error']
    for (const event of events) video.addEventListener(event, update)
    const keyDown = (event: KeyboardEvent) => handleMediaPreviewPlaybackKey(event, attemptPlayback)
    video.addEventListener('keydown', keyDown)
    const updateFullscreen = () => setFullscreen(video.ownerDocument.fullscreenElement === video.closest('.media-preview'))
    video.ownerDocument.addEventListener('fullscreenchange', updateFullscreen)
    setPlayFailed(false); setFullscreenFailed(false); update()
    updateFullscreen()
    return () => {
      epoch.current += 1
      for (const event of events) video.removeEventListener(event, update)
      video.removeEventListener('keydown', keyDown)
      video.ownerDocument.removeEventListener('fullscreenchange', updateFullscreen)
    }
  }, [videoRef, identity, attemptPlayback])
  const validDuration = Number.isFinite(state.duration) && state.duration > 0
  const time = `${formatChatVideoTime(state.time)} / ${formatChatVideoTime(state.duration)}`
  return (
    <div className="chat-inline-video__controls" data-media-workspace-video-controls>
      <div className="chat-inline-video__control-row">
        <button type="button" className="chat-inline-video__button" disabled={state.failed}
          aria-label={state.playing ? tr('暂停视频', 'Pause video') : tr('播放视频', 'Play video')}
          onClick={attemptPlayback}>
          {state.playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </button>
        <span className="chat-inline-video__time" title={time}>{time}</span>
        <button type="button" className="chat-inline-video__button"
          aria-label={fullscreen ? tr('退出视频全屏', 'Exit video fullscreen') : tr('视频全屏', 'Video fullscreen')}
          onClick={() => {
            const video = videoRef.current, surface = video?.closest<HTMLElement>('.media-preview')
            if (!video || !surface) return
            const captured = epoch.current
            setFullscreenFailed(false)
            const request = video.ownerDocument.fullscreenElement ? video.ownerDocument.exitFullscreen() : surface.requestFullscreen()
            void request.catch(() => {
              if (captured === epoch.current && video === videoRef.current && surface.isConnected)
                setFullscreenFailed(true)
            })
          }}>
          {fullscreen ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
        </button>
        <button type="button" className="chat-inline-video__button" disabled={state.failed}
          aria-label={state.muted ? tr('取消静音视频', 'Unmute video') : tr('静音视频', 'Mute video')}
          aria-pressed={state.muted} onClick={() => {
            const video = videoRef.current
            if (!video) return
            if (video.muted || video.volume === 0) {
              video.muted = false
              if (video.volume === 0) video.volume = lastVolume.current
            } else video.muted = true
          }}>
          {state.muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
        </button>
        <input type="range" min={0} max={100} step={1} value={state.muted ? 0 : Math.round(state.volume * 100)}
          style={{ width: 'clamp(48px, 10vw, 100px)', minWidth: 32, accentColor: 'currentColor' }}
          aria-label={tr('视频音量','Video volume')} aria-valuetext={(state.muted ? 0 : Math.round(state.volume * 100)) + '%'}
          disabled={state.failed} onChange={event => {
            const video = videoRef.current
            if (!video) return
            video.volume = Number(event.currentTarget.value) / 100
            video.muted = video.volume === 0
          }}/>
      </div>
      <div className="chat-inline-video__control-row">
        <input type="range" className="chat-inline-video__progress" aria-label={tr('视频播放进度', 'Video playback position')}
          aria-valuetext={time} min={0} max={validDuration ? state.duration : 1} step={0.05}
          value={validDuration ? Math.min(state.time, state.duration) : 0} disabled={!validDuration || state.failed}
          onChange={event => {
            if (videoRef.current && validDuration) videoRef.current.currentTime = Number(event.currentTarget.value)
          }} />
      </div>
      {playFailed ? <p role="alert">{tr('视频播放失败，请重试。', 'Video playback failed. Try again.')}</p> : null}
      {fullscreenFailed ? <p role="alert">{tr('视频全屏未能开启，请重试。', 'Video fullscreen could not be opened. Try again.')}</p> : null}
    </div>
  )
}
