import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { type JSX, type ReactNode, type SyntheticEvent, useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { getVideoToolApi } from '../../api'
import type { AudioWaveformSource } from '../../../../shared/ipc/audioGeneration'
import './compactAudioPlayer.css'

const stopControlEvent = (event: SyntheticEvent): void => event.stopPropagation()
const controlEvents = {
  onPointerDown: stopControlEvent,
  onMouseDown: stopControlEvent,
  onClick: stopControlEvent,
  onDoubleClick: stopControlEvent,
  onKeyDown: stopControlEvent,
  onKeyUp: stopControlEvent,
}

let activeMedia: HTMLAudioElement | undefined
type ChatMediaPlaybackBridge = Readonly<{
  notifyChatMediaPlayback?: (intent: { playerId: string; playing: boolean }) => unknown
  onChatMediaPlayback?: (callback: (event: { playerId: string; webContentsId: number }) => void) => () => void
}>
const playbackBridge = (): ChatMediaPlaybackBridge | undefined =>
  (window as Window & { videoTool?: ChatMediaPlaybackBridge }).videoTool
export const coordinateAudioPlayback = (media: HTMLAudioElement): void => {
  if (activeMedia && activeMedia !== media) activeMedia.pause()
  activeMedia = media
}
export const releaseAudioPlayback = (media: HTMLAudioElement): void => {
  media.pause()
  if (activeMedia === media) activeMedia = undefined
}
export const formatAudioTime = (seconds: number): string =>
  Number.isFinite(seconds) && seconds >= 0
    ? `${Math.floor(seconds / 60)
        .toString()
        .padStart(2, '0')}:${Math.floor(seconds % 60)
        .toString()
        .padStart(2, '0')}`
    : '--:--'

export const CompactAudioPlayer = ({
  src,
  label,
  language = 'zh',
  compact = false,
  className = '',
  variant = 'canvas',
  title,
  actions,
  waveformAssetId,
}: Readonly<{
  src: string
  label: string
  language?: 'zh' | 'en'
  compact?: boolean
  className?: string
  /** Chat changes presentation only; Canvas keeps its existing control geometry. */
  variant?: 'canvas' | 'chat'
  title?: string
  actions?: ReactNode
  /** Main resolves the exact persisted asset original; never pass a local path. */
  waveformAssetId?: string
}>): JSX.Element => {
  const host = useRef<HTMLDivElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const waveform = useRef<HTMLDivElement>(null)
  const playerId = useRef(`audio:${crypto.randomUUID()}`)
  const mediaRevision = useRef(0)
  const requestingPlayback = useRef(false)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(Number.NaN)
  const [time, setTime] = useState(0)
  const [volume, setVolume] = useState(1)
  const [failed, setFailed] = useState(false)
  const [waveReady, setWaveReady] = useState(false)
  const copy =
    language === 'zh'
      ? {
          play: '播放',
          pause: '暂停',
          seek: '播放进度',
          volume: '音量',
          mute: '静音',
          unmute: '取消静音',
          failed: '音频无法播放，请重试或选择其他版本',
          retry: '重试播放',
        }
      : {
          play: 'Play',
          pause: 'Pause',
          seek: 'Playback position',
          volume: 'Volume',
          mute: 'Mute',
          unmute: 'Unmute',
          failed: 'Audio unavailable. Retry or choose another version.',
          retry: 'Retry playback',
        }

  useEffect(() => {
    if (!host.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry?.isIntersecting === true))
    observer.observe(host.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const bridge = playbackBridge()
    const unsubscribe = bridge?.onChatMediaPlayback?.((event) => {
      if (event.playerId !== playerId.current) audio.current?.pause()
    })
    return () => {
      unsubscribe?.()
      void Promise.resolve(bridge?.notifyChatMediaPlayback?.({ playerId: playerId.current, playing: false })).catch(
        () => {},
      )
    }
  }, [])

  const notifyPlayback = (next: boolean) => {
    void Promise.resolve(
      playbackBridge()?.notifyChatMediaPlayback?.({
        playerId: playerId.current,
        playing: next,
      }),
    ).catch(() => {})
  }

  useEffect(() => {
    const media = audio.current
    if (!media || !visible) return
    mediaRevision.current++
    media.src = src
    media.load()
    setFailed(false)
    setTime(0)
    setDuration(Number.NaN)
    return () => {
      mediaRevision.current++
      releaseAudioPlayback(media)
      media.removeAttribute('src')
      media.load()
    }
  }, [src, visible])

  useEffect(() => {
    let disposed = false
    let wave: WaveSurfer | undefined
    setWaveReady(false)
    const id = /^hoodmagic-media:\/\/artifact\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/u.exec(src)?.[1]
    const source: AudioWaveformSource | undefined = waveformAssetId ? { kind: 'asset', assetId: waveformAssetId } : id
    if (!visible || !source) return
    void getVideoToolApi()
      ?.getAudioWaveform?.(source)
      .then((result) => {
        if (disposed || result.status !== 'ready' || !audio.current || !waveform.current) return
        // Real, bounded Main-generated peaks: WaveSurfer never fetches or decodes the source.
        const styles = getComputedStyle(host.current as HTMLElement)
        wave = WaveSurfer.create({
          container: waveform.current,
          media: audio.current,
          peaks: [Array.from(result.peaks)],
          duration: result.duration,
          height: variant === 'chat' ? 20 : compact ? 28 : 38,
          waveColor: styles.getPropertyValue('--muted').trim() || '#777',
          progressColor: styles.getPropertyValue('--primary').trim() || '#70b594',
          cursorWidth: 0,
          barWidth: 2,
          barGap: 2,
          barRadius: 1,
          interact: false,
          dragToSeek: false,
          normalize: false,
        })
        wave.on('error', () => {
          if (!disposed) setWaveReady(false)
        })
        setWaveReady(true)
      })
      .catch(() => {
        if (!disposed) setWaveReady(false)
      })
    return () => {
      disposed = true
      wave?.destroy()
    }
  }, [src, visible, compact, variant, waveformAssetId])

  const toggle = async (): Promise<void> => {
    const media = audio.current
    if (!media || requestingPlayback.current) return
    if (!media.paused) {
      media.pause()
      return
    }
    requestingPlayback.current = true
    const revision = mediaRevision.current
    try {
      if (failed) {
        media.load()
        setFailed(false)
      }
      if (media.ended) media.currentTime = 0
      coordinateAudioPlayback(media)
      await media.play()
      if (revision !== mediaRevision.current || audio.current !== media) releaseAudioPlayback(media)
    } catch {
      if (revision === mediaRevision.current) {
        setFailed(true)
        setPlaying(false)
      }
    } finally {
      requestingPlayback.current = false
    }
  }
  const knownDuration = Number.isFinite(duration) && duration > 0
  return (
    // biome-ignore lint/a11y/useSemanticElements: Media control group is not a form fieldset.
    <div
      role="group"
      ref={host}
      aria-label={label}
      className={`compact-audio-player ${className}`}
      data-compact={compact}
      data-variant={variant}
    >
      {/* Generated audio has no captions track. */}
      {/* biome-ignore lint/a11y/useMediaCaption: Audio-only generated artifact. */}
      <audio
        ref={audio}
        preload="metadata"
        hidden
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onPlay={(event) => {
          coordinateAudioPlayback(event.currentTarget)
          setPlaying(true)
          setFailed(false)
          notifyPlayback(true)
        }}
        onPause={() => {
          setPlaying(false)
          notifyPlayback(false)
        }}
        onEnded={() => {
          setPlaying(false)
          notifyPlayback(false)
        }}
        onError={() => {
          setFailed(true)
          setPlaying(false)
          notifyPlayback(false)
        }}
      />
      {variant === 'chat' ? (
        <div className="compact-audio-player__heading">
          <strong className="compact-audio-player__title">{title ?? label}</strong>
          {actions ? <div className="compact-audio-player__actions">{actions}</div> : null}
        </div>
      ) : null}
      <div className="compact-audio-player__main">
        <button
          type="button"
          className="compact-audio-player__play nodrag nopan"
          {...controlEvents}
          aria-label={failed ? copy.retry : playing ? copy.pause : copy.play}
          onClick={(event) => {
            event.stopPropagation()
            void toggle()
          }}
        >
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <div className="compact-audio-player__timeline">
          <div ref={waveform} className="compact-audio-player__wave" data-ready={waveReady} aria-hidden="true" />
          <input
            type="range"
            className="nodrag nopan nowheel"
            {...controlEvents}
            aria-label={copy.seek}
            min={0}
            max={knownDuration ? duration : 1}
            step={0.01}
            value={knownDuration ? Math.min(time, duration) : 0}
            disabled={!knownDuration}
            onChange={(event) => {
              if (audio.current && knownDuration) {
                audio.current.currentTime = Number(event.target.value)
                setTime(Number(event.target.value))
              }
            }}
          />
        </div>
      </div>
      <div className="compact-audio-player__details">
        <span className="compact-audio-player__time">
          {formatAudioTime(time)} / {formatAudioTime(duration)}
        </span>
        <button
          type="button"
          className="nodrag nopan"
          {...controlEvents}
          aria-label={volume === 0 ? copy.unmute : copy.mute}
          onClick={(event) => {
            event.stopPropagation()
            const next = volume === 0 ? 1 : 0
            setVolume(next)
            if (audio.current) audio.current.volume = next
          }}
        >
          {volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />}
        </button>
        <input
          type="range"
          className="nodrag nopan nowheel"
          {...controlEvents}
          aria-label={copy.volume}
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(event) => {
            const next = Number(event.target.value)
            setVolume(next)
            if (audio.current) audio.current.volume = next
          }}
        />
      </div>
      {failed ? <output className="compact-audio-player__error">{copy.failed}</output> : null}
    </div>
  )
}
