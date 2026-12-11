import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { type JSX, useContext, useEffect, useId, useRef, useState } from 'react'
import { getVideoToolApi } from '../../api'
import { activeModalRoot } from '../../hooks/modalBackground'
import {
  CanvasNodeVideoPlaybackContext,
  hasCanvasSelectionModifier,
  isolateCanvasPlaybackControl,
  isCanvasMaterialKeyboardCommand,
} from './canvasNodeVideoPlayback'
import './canvas-node-video-player.css'

export type CanvasNodeVideoPlayerProps = Readonly<{
  src: string
  label: string
  language: 'zh' | 'en'
  className?: string | undefined
  identity?: string | undefined
  onMediaError?: (() => void) | undefined
  onVideoDimensions?: ((dimensions: Readonly<{ width: number; height: number }>) => void) | undefined
}>

const localPlaybackEvent = 'hoodmagic:canvas-node-video-playback'
const hoverPlaybackEvent = 'hoodmagic:canvas-node-video-hover'
export const formatCanvasVideoTime = (value: number): string => {
  if (!Number.isFinite(value) || value < 0) return '--:--'
  const seconds = Math.floor(value)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * One native decoder per node + actual media identity. The enclosing preview
 * owns expansion/editing; this component cannot open a window or submit a task.
 */
export function CanvasNodeVideoPlayer(props: CanvasNodeVideoPlayerProps): JSX.Element {
  const owner = useContext(CanvasNodeVideoPlaybackContext)
  return <CanvasNodeVideoPlayerInstance key={JSON.stringify([owner?.identity, props.identity, props.src])} {...props} />
}

function CanvasNodeVideoPlayerInstance({
  src,
  label,
  language,
  className,
  onMediaError,
  onVideoDimensions,
}: CanvasNodeVideoPlayerProps): JSX.Element {
  const owner = useContext(CanvasNodeVideoPlaybackContext)
  const uniqueId = useId()
  // Opaque, bounded and compatible with the existing Main identifier validator.
  const playerId = `canvas-node-video:${uniqueId.replace(/[^A-Za-z0-9._:-]/gu, '')}`
  const host = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const lifetime = useRef({ alive: false, epoch: 0, wantsPlay: false, pending: false, hovering: false, manualPause: false, automatic: false })
  const callbacks = useRef({ onMediaError, onVideoDimensions })
  callbacks.current = { onMediaError, onVideoDimensions }
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [adjacent, setAdjacent] = useState(false)
  const [narrow, setNarrow] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(Number.NaN)
  const [failure, setFailure] = useState<'play' | 'decode'>()
  const pauseRef = useRef<() => void>(() => undefined)
  const tr = (zh: string, en: string) => (language === 'zh' ? zh : en)
  const notifyStopped = (): void => {
    void getVideoToolApi()
      ?.notifyCanvasMediaPlayback?.({ playerId, playing: false })
      .catch(() => undefined)
  }
  const stop = (): void => {
    lifetime.current.epoch += 1
    lifetime.current.wantsPlay = false
    lifetime.current.pending = false
    videoRef.current?.pause()
    if (lifetime.current.alive) setPlaying(false)
    notifyStopped()
  }
  pauseRef.current = stop

  useEffect(() => {
    const video = videoRef.current
    const element = host.current
    if (!video || !element) return
    lifetime.current.alive = true
    const pauseOther = (event: { playerId: string }): void => {
      if (event.playerId !== playerId) pauseRef.current()
    }
    const pauseLocal = (event: Event): void => {
      pauseOther((event as CustomEvent<{ playerId: string }>).detail)
    }
    const pauseHover = (event: Event): void => {
      if (lifetime.current.automatic && (event as CustomEvent<{ playerId: string }>).detail.playerId !== playerId) pauseRef.current()
    }
    const interruptHover = (): void => { if (lifetime.current.automatic) pauseRef.current() }
    const gesture = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest('.canvas-node-video-player__controls') === element.querySelector('.canvas-node-video-player__controls')) {
        // Seeking interrupts this hover's automatic playback, while an
        // explicitly started player keeps the native seek-and-play behavior.
        if (event.target.closest('[data-canvas-video-control="seek"]')) interruptHover()
        return
      }
      interruptHover()
    }
    const node = element.closest('.react-flow__node') ?? element
    const enter = (event: Event): void => {
      const pointer = event as PointerEvent
      lifetime.current.hovering = true
      lifetime.current.manualPause = false
      if (pointer.buttons || pointer.ctrlKey || pointer.metaKey || pointer.shiftKey || activeModalRoot(document)) return
      void startRef.current(true)
    }
    const leave = (): void => { lifetime.current.hovering = false; pauseRef.current() }
    node.addEventListener('pointerenter', enter)
    node.addEventListener('pointerleave', leave)
    document.addEventListener('pointerdown', gesture, true)
    window.addEventListener('blur', interruptHover)
    const modalObserver = new MutationObserver(() => { if (element.closest('[inert]')) interruptHover() })
    modalObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['inert'] })
    const unsubscribe = getVideoToolApi()?.onCanvasMediaPlayback?.(pauseOther)
    const unregister = owner?.registerPause(() => pauseRef.current())
    window.addEventListener(localPlaybackEvent, pauseLocal)
    window.addEventListener(hoverPlaybackEvent, pauseHover)
    const intersection =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting === true))
    intersection?.observe(element)
    // contentRect uses local CSS pixels, not the zoomed screen hit rectangle.
    const resize =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(([entry]) => {
            if (entry) {
              setNarrow(entry.contentRect.width < 112)
              setAdjacent(entry.contentRect.width < 112 || entry.contentRect.height < 104)
            }
          })
    resize?.observe(element)
    return () => {
      lifetime.current.alive = false
      pauseRef.current()
      unsubscribe?.()
      unregister?.()
      intersection?.disconnect()
      resize?.disconnect()
      window.removeEventListener(localPlaybackEvent, pauseLocal)
      window.removeEventListener(hoverPlaybackEvent, pauseHover)
      node.removeEventListener('pointerenter', enter)
      node.removeEventListener('pointerleave', leave)
      document.removeEventListener('pointerdown', gesture, true)
      window.removeEventListener('blur', interruptHover)
      modalObserver.disconnect()
      video.removeAttribute('src')
      video.load()
    }
  }, [owner, playerId])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (!visible) {
      pauseRef.current()
    } else if (video.getAttribute('src') !== src) video.setAttribute('src', src)
    // Preserve decoder and currentTime on viewport exits. Identity replacement
    // still remounts the player and releases the original decoder.
  }, [visible, src])

  const startRef = useRef<(automatic: boolean) => Promise<void>>(async () => undefined)
  const start = async (automatic: boolean): Promise<void> => {
    const video = videoRef.current
    const state = lifetime.current
    if (!video || !state.alive || !visible || failure === 'decode' || state.pending || (automatic && (!state.hovering || state.manualPause))) return
    const epoch = ++state.epoch
    state.wantsPlay = true
    state.pending = true
    state.automatic = automatic
    if (automatic) { video.muted = true; setMuted(true) }
    setFailure(undefined)
    try {
      // Pause other native windows before starting sound, not after play().
      // Silent hover coordinates only other silent previews; audible/manual
      // playback retains the existing Main media ownership contract.
      window.dispatchEvent(new CustomEvent(hoverPlaybackEvent, { detail: { playerId } }))
      if (!automatic) {
        window.dispatchEvent(new CustomEvent(localPlaybackEvent, { detail: { playerId } }))
        await getVideoToolApi()?.notifyCanvasMediaPlayback?.({ playerId, playing: true })
      }
      if (!state.alive || epoch !== state.epoch || !state.wantsPlay || videoRef.current !== video) return
      if (video.ended) video.currentTime = 0
      await video.play()
      // An earlier play() can settle after leave + re-enter started a newer
      // play on the same decoder. Only retire the decoder when there is no
      // current playback intent; a stale completion must not pause that newer run.
      if (!state.alive || videoRef.current !== video || !state.wantsPlay) video.pause()
    } catch {
      if (state.alive && epoch === state.epoch && videoRef.current === video) {
        stop()
        if (!automatic) setFailure('play')
      }
    } finally {
      if (epoch === state.epoch) state.pending = false
    }
  }
  startRef.current = start
  const toggle = async (): Promise<void> => {
    const state = lifetime.current
    if (state.pending || !videoRef.current?.paused) { state.manualPause = true; stop(); return }
    state.manualPause = false
    await start(false)
  }
  const validDuration = Number.isFinite(duration) && duration > 0
  const time = `${formatCanvasVideoTime(currentTime)} / ${formatCanvasVideoTime(duration)}`
  return (
    <div
      ref={host}
      className="canvas-node-video-player"
      data-adjacent-controls={adjacent}
      data-narrow-controls={narrow}
      data-player-id={playerId}
      data-playing={playing}
    >
      <div className="canvas-node-video-player__media">
      {/* biome-ignore lint/a11y/useMediaCaption: User/generated media has no authored captions; do not fabricate tracks. */}
      <video
        ref={videoRef}
        aria-label={label}
        className={className}
        style={{ objectFit: 'contain', height: '100%', width: '100%' }}
        draggable={false}
        playsInline
        preload="metadata"
        muted={muted}
        src={src}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget
          if (!lifetime.current.alive || video !== videoRef.current) return
          setDuration(video.duration)
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            callbacks.current.onVideoDimensions?.({ width: video.videoWidth, height: video.videoHeight })
          }
        }}
        onDurationChange={(event) => {
          if (lifetime.current.alive) setDuration(event.currentTarget.duration)
        }}
        onTimeUpdate={(event) => {
          if (lifetime.current.alive) setCurrentTime(event.currentTarget.currentTime)
        }}
        onPlay={() => {
          if (!lifetime.current.alive || !lifetime.current.wantsPlay) {
            videoRef.current?.pause()
            return
          }
          setPlaying(true)
        }}
        onPause={() => {
          if (lifetime.current.alive) stop()
        }}
        onEnded={() => {
          if (lifetime.current.alive) stop()
        }}
        onVolumeChange={(event) => {
          if (lifetime.current.alive) setMuted(event.currentTarget.muted)
        }}
        onError={() => {
          if (!lifetime.current.alive) return
          stop()
          setFailure('decode')
          callbacks.current.onMediaError?.()
        }}
      />
      </div>
      <fieldset
        className="nodrag nowheel canvas-node-video-player__controls"
        aria-label={tr('视频播放控制', 'Video playback controls')}
        onClick={isolateCanvasPlaybackControl}
        onDoubleClick={isolateCanvasPlaybackControl}
        onPointerDown={isolateCanvasPlaybackControl}
        onPointerUp={isolateCanvasPlaybackControl}
        onWheel={isolateCanvasPlaybackControl}
        onKeyUp={isolateCanvasPlaybackControl}
        onKeyDown={(event) => {
          if (hasCanvasSelectionModifier(event) || event.nativeEvent.isComposing || isCanvasMaterialKeyboardCommand(event)) return
          event.stopPropagation()
          if (event.key === ' ' && event.target instanceof HTMLInputElement) {
            event.preventDefault()
            void toggle()
          }
        }}
      >
        <div className="canvas-node-video-player__transport">
          <button
            type="button"
            className="nodrag nowheel canvas-node-video-player__button canvas-node-video-player__play"
            data-canvas-video-control="play-pause"
            aria-label={playing ? tr('暂停视频', 'Pause video') : tr('播放视频', 'Play video')}
            title={playing ? tr('暂停视频', 'Pause video') : tr('播放视频', 'Play video')}
            disabled={failure === 'decode'}
            onClick={(event) => {
              if (hasCanvasSelectionModifier(event)) return
              event.stopPropagation()
              void toggle()
            }}
          >
            {playing ? <Pause aria-hidden="true" size={18} /> : <Play aria-hidden="true" size={18} />}
          </button>
          <span className="canvas-node-video-player__time" title={time}>
            {time}
          </span>
          <button
            type="button"
            className="nodrag nowheel canvas-node-video-player__button"
            data-canvas-video-control="mute"
            aria-label={muted ? tr('取消静音', 'Unmute video') : tr('静音视频', 'Mute video')}
            aria-pressed={muted}
            title={muted ? tr('取消静音', 'Unmute video') : tr('静音视频', 'Mute video')}
            onClick={(event) => {
              if (hasCanvasSelectionModifier(event)) return
              event.stopPropagation()
              if (videoRef.current) videoRef.current.muted = !videoRef.current.muted
              if (videoRef.current && !videoRef.current.muted && !videoRef.current.paused) {
                lifetime.current.automatic = false
                window.dispatchEvent(new CustomEvent(localPlaybackEvent, { detail: { playerId } }))
                void getVideoToolApi()?.notifyCanvasMediaPlayback?.({ playerId, playing: true }).catch(() => undefined)
              }
            }}
          >
            {muted ? <VolumeX aria-hidden="true" size={16} /> : <Volume2 aria-hidden="true" size={16} />}
          </button>
        </div>
        <input
          type="range"
          className="nodrag nowheel canvas-node-video-player__progress"
          data-canvas-video-control="seek"
          aria-label={tr('视频播放进度', 'Video playback position')}
          aria-valuetext={time}
          title={time}
          min={0}
          max={validDuration ? duration : 1}
          step={0.05}
          value={validDuration ? Math.min(currentTime, duration) : 0}
          disabled={!validDuration || failure === 'decode'}
          onChange={(event) => {
            if (!videoRef.current || !validDuration) return
            const next = Math.max(0, Math.min(duration, Number(event.currentTarget.value)))
            videoRef.current.currentTime = next
            setCurrentTime(next)
          }}
        />
      </fieldset>
      {failure ? (
        <output className="canvas-node-video-player__failure" role="alert">
          {failure === 'decode'
            ? tr(
                '视频预览不可用，请检查原件或切换版本。',
                'Video preview unavailable. Check the original or select another version.',
              )
            : tr('无法播放视频，请再次点击播放重试。', 'Could not play this video. Press Play to retry.')}
        </output>
      ) : null}
    </div>
  )
}
