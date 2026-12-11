import { DEFAULT_EDIT_SETTINGS, DEFAULT_EDIT_TRANSFORM, editSequenceClipEnd, type EditPictureTransform, type EditSequence, type EditSequenceClip } from '@hoodmagic/video-core'
import { Maximize, Pause, Play, StepBack, StepForward, Volume2 } from 'lucide-react'
import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref, type RefObject, type SyntheticEvent } from 'react'
import { MonitorMoveHandle } from './MonitorMoveHandle'
import { createSequencePreviewEngine, type SequencePreviewSnapshot } from './sequencePreviewEngine'
import { previewDuration, previewStep, type PreviewKind } from './sequencePreviewModel'
import './sequence-monitor.css'

export type SequenceMonitorSource = { kind: PreviewKind; name?: string } & (
  { url: string; status?: 'ready' } | { status: 'loading' | 'unavailable' }
)
export type SequenceMonitorHandle = { seek: (ms: number) => void; toggle: () => void; pause: () => void; step: (direction: -1 | 1) => void }
type SourcePlayback = { position: number; duration: number; playing: boolean; loading: boolean; error: boolean }
const emptySource: SourcePlayback = { position: 0, duration: 0, playing: false, loading: true, error: false }
export type SequenceMonitorProps = {
  ref?: Ref<SequenceMonitorHandle>
  sequence: EditSequence
  /** Main-approved URLs indexed by sequence clip ID (not asset ID). */
  sources?: ReadonlyMap<string, string> | undefined
  language: 'en' | 'zh'
  editInProgress?: boolean
  originalStatus?: 'reading' | 'unavailable' | undefined
  onPositionChange?: (ms: number) => void
  projectLabel?: string | undefined
  source?: SequenceMonitorSource | undefined
  onReturnToProject?: () => void
  initialPosition?: number
  onPlayingChange?: (playing: boolean) => void
  pictureEdit?: { clip: EditSequenceClip; commit: (transform: EditPictureTransform) => void } | undefined
}

const formatTime = (ms: number) => {
  const min = Math.floor(ms / 60000)
  const sec = Math.floor(ms / 1000) % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
}

function SourcePicture({ source, media, language, volume, onState }: {
  source: Extract<SequenceMonitorSource, { url: string }>; media: RefObject<HTMLMediaElement | null>; language: 'en' | 'zh'
  volume: number; onState: (state: SourcePlayback) => void
}) {
  useLayoutEffect(() => {
    if (media.current) media.current.volume = volume
  }, [media, volume])
  useLayoutEffect(() => {
    const element = media.current
    onState(emptySource)
    return () => element?.pause()
  }, [media, onState])
  const bind = (element: HTMLMediaElement | null) => { media.current = element }
  const read = (element: HTMLMediaElement, loading: boolean) => onState({
    position: Math.floor(element.currentTime * 1000),
    duration: Number.isFinite(element.duration) ? Math.floor(element.duration * 1000) : 0,
    playing: !element.paused && !element.ended, loading, error: Boolean(element.error),
  })
  const events = {
    onLoadedMetadata: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, true),
    onLoadedData: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, false),
    onTimeUpdate: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, event.currentTarget.readyState < 2),
    onPlaying: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, false),
    onWaiting: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, true),
    onPause: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, false),
    onEnded: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, false),
    onError: (event: SyntheticEvent<HTMLMediaElement>) => read(event.currentTarget, false),
  }
  return source.kind === 'image' ? <img src={source.url} alt={source.name ?? (language === 'zh' ? '素材图像' : 'Source image')}
    onLoad={() => onState({ ...emptySource, loading: false })} onError={() => onState({ ...emptySource, loading: false, error: true })} />
    : source.kind === 'audio' ? <audio ref={bind} src={source.url} preload="auto" {...events} />
    : <video ref={bind} src={source.url} playsInline preload="auto" {...events} />
}

/** Standalone transport; the project playback cursor is transient, not a second timeline. */
export function SequenceMonitor({ ref, sequence, sources, language, editInProgress = false,
  onPositionChange, source, onReturnToProject, initialPosition = 0, onPlayingChange, pictureEdit, originalStatus, projectLabel }: SequenceMonitorProps) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const duration = previewDuration(sequence)
  const [snapshot, setSnapshot] = useState<SequencePreviewSnapshot>({
    position: initialPosition, playing: false, loading: false, unavailable: [], audioOnly: false,
  })
  const [volume, setVolume] = useState(1)
  const [sourcePlayback, setSourcePlayback] = useState(emptySource)
  const canvas = useRef<HTMLCanvasElement>(null)
  const host = useRef<HTMLSpanElement>(null)
  const view = useRef<HTMLElement>(null)
  const sourceMedia = useRef<HTMLMediaElement>(null)
  const positioning = useRef(false)
  const engine = useRef<ReturnType<typeof createSequencePreviewEngine> | undefined>(undefined)
  const cursor = useRef({ id: sequence.id, position: initialPosition, playing: false, volume: 1 })
  const listeners = useRef({ onPositionChange, initialPosition, onPlayingChange })
  useLayoutEffect(() => { listeners.current = { onPositionChange, initialPosition, onPlayingChange } })

  const publish = useCallback((next: SequencePreviewSnapshot) => {
    setSnapshot(next)
    if (cursor.current.position !== next.position) {
      cursor.current.position = next.position
      listeners.current.onPositionChange?.(next.position)
    }
    if (cursor.current.playing !== next.playing) {
      cursor.current.playing = next.playing
      listeners.current.onPlayingChange?.(next.playing)
    }
  }, [])

  const showingSource = source !== undefined
  useLayoutEffect(() => {
    if (cursor.current.id !== sequence.id) {
      cursor.current.id = sequence.id
      cursor.current.position = listeners.current.initialPosition
    }
    if (!canvas.current || !host.current || showingSource) return
    const controller = createSequencePreviewEngine({ sequence, sources, canvas: canvas.current, host: host.current,
      position: cursor.current.position, volume: cursor.current.volume, publish })
    engine.current = controller
    return () => {
      controller.dispose()
      engine.current = undefined
      if (cursor.current.playing) {
        cursor.current.playing = false
        listeners.current.onPlayingChange?.(false)
      }
    }
  }, [sequence, sources, showingSource, publish])

  const pause = useCallback(() => { sourceMedia.current?.pause(); engine.current?.pause() }, [])
  useLayoutEffect(() => { if (editInProgress) pause() }, [editInProgress, pause])
  useLayoutEffect(() => {
    const onVisibility = () => { if (document.hidden) pause() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [pause])
  const seek = (ms: number) => {
    sourceMedia.current?.pause()
    const position = Math.floor(Math.max(0, Math.min(duration, Number.isFinite(ms) ? ms : 0)))
    engine.current?.seek(position)
    publish({ position, playing: false, loading: false, unavailable: [], audioOnly: false })
  }
  const toggle = () => {
    if (editInProgress || positioning.current) return
    const media = sourceMedia.current
    if (showingSource) {
      if (media?.paused) void media.play().catch(() => { /* Native controls surface decoder errors. */ })
      else media?.pause()
    } else engine.current?.toggle()
  }
  const size = sequence.settings ?? DEFAULT_EDIT_SETTINGS
  const position = Math.min(duration, snapshot.position)
  const editablePicture = pictureEdit && !snapshot.playing && !editInProgress &&
    pictureEdit.clip.startMs <= position && position < editSequenceClipEnd(pictureEdit.clip) && sources?.has(pictureEdit.clip.id) &&
    !snapshot.unavailable.includes(pictureEdit.clip.id) ? pictureEdit : undefined
  const pictureTransform = editablePicture?.clip.transform ?? DEFAULT_EDIT_TRANSFORM
  const step = (direction: -1 | 1) => {
    if (editInProgress || positioning.current) return
    if (!showingSource) { seek(previewStep(engine.current?.readPosition() ?? position, direction, duration, size.frameRate)); return }
    const media = sourceMedia.current
    if (source?.kind !== 'video' || !media || !Number.isFinite(media.duration)) return
    // Source media does not expose an exact frame grid (including VFR) in Chromium.
    media.pause()
    media.currentTime = Math.min(media.duration, Math.max(0, media.currentTime + direction / 30))
  }
  useImperativeHandle(ref, () => ({ seek, pause, toggle, step }))
  const notice = originalStatus === 'reading' ? t('Checking local originals…', '正在检查本地原件…')
    : originalStatus === 'unavailable' ? t('Could not open project originals.', '无法读取工程原件。')
    : snapshot.unavailable.length ? t(`Original unavailable: ${snapshot.unavailable.join(', ')}`, `原件不可用：${snapshot.unavailable.join('、')}`)
    : snapshot.loading ? t('Loading local originals…', '正在加载本地原件…') : undefined
  const sourceNotice = source?.status === 'unavailable' || sourcePlayback.error
    ? t('Source original unavailable.', '素材原件不可用。')
    : source?.status === 'loading' || sourcePlayback.loading ? t('Loading source…', '正在读取素材…')
    : undefined
  const sourceReady = !!source && 'url' in source && !sourcePlayback.error && sourcePlayback.duration > 0
  const playing = showingSource ? sourceReady && sourcePlayback.playing : snapshot.playing
  const canStep = (showingSource ? sourceReady && source.kind === 'video' : duration > 0) && !editInProgress
  const canPlay = (showingSource ? sourceReady : duration > 0 && originalStatus !== 'reading') && !editInProgress
  const full = () => {
    const operation = document.fullscreenElement ? document.exitFullscreen?.() : view.current?.requestFullscreen?.()
    void operation?.catch(() => { /* Fullscreen may be disabled by the host window. */ })
  }
  return <section ref={view} className="sequence-monitor" aria-label={t('Preview monitor', '预览监看器')}>
    <div className="sequence-monitor__header">
      <span>{showingSource ? t('Source preview', '素材预览') : t('Project preview', '工程预览')}</span>
      {showingSource ? <><span className="sequence-monitor__name" title={source.name}>{source.name}</span>
        {onReturnToProject && <button type="button" className="secondary-button" onClick={onReturnToProject}>{t('Back to project', '返回工程预览')}</button>}</>
        : <span className="sequence-monitor__name" title={projectLabel}>{projectLabel && `${projectLabel} · `}{size.width} × {size.height}</span>}
    </div>
    <div className="sequence-monitor__picture" data-state={showingSource ? sourceNotice ? 'source-status' : 'picture' : !duration ? 'empty' : notice ? 'waiting' : 'picture'}>
      {showingSource ? <>
        {'url' in source && <SourcePicture key={`${source.kind}:${source.url}`} source={source} media={sourceMedia} language={language} volume={volume} onState={setSourcePlayback} />}
        {sourceNotice && <output className="sequence-monitor__notice">{sourceNotice}</output>}
        {!sourceNotice && source.kind === 'audio' && <span className="sequence-monitor__notice">{t('Audio source', '音频素材')}</span>}
      </> : <>
        <canvas ref={canvas} role="img" aria-label={t('Project picture', '工程画面')} />
        {editablePicture && <MonitorMoveHandle key={`${sequence.id}:${sequence.revision}:${editablePicture.clip.id}`}
          picture={size} transform={pictureTransform} language={language}
          onDraft={value => { positioning.current = Boolean(value); engine.current?.setDraftPicture(editablePicture.clip.id, value) }}
          onCommit={value => editablePicture.commit({ ...pictureTransform, ...value })} />}
        {!duration && <span className="sequence-monitor__notice">{t('No picture on the timeline yet.', '时间线上还没有画面。')}</span>}
        {duration > 0 && notice && <output className="sequence-monitor__notice" title={notice}>{notice}</output>}
        {duration > 0 && !notice && snapshot.audioOnly && <span className="sequence-monitor__notice">{t('Audio only', '仅音频')}</span>}
      </>}
    </div>
    <div className="sequence-monitor__transport">
      <button type="button" className="secondary-button" disabled={!canStep} onClick={() => step(-1)}
        title={showingSource ? t('Back ≈33 ms', '后退约 33 毫秒') : t('Previous frame', '上一帧')} aria-label={showingSource ? t('Step source backward', '素材后退') : t('Previous frame', '上一帧')}><StepBack size={15} aria-hidden="true" /></button>
      <button type="button" className="secondary-button" disabled={!canPlay} onClick={toggle}
        title={playing ? t('Pause preview', '暂停预览') : t('Play preview', '播放预览')}
        aria-label={playing ? t('Pause preview', '暂停预览') : t('Play preview', '播放预览')}>
        {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}</button>
      <button type="button" className="secondary-button" disabled={!canStep} onClick={() => step(1)}
        title={showingSource ? t('Forward ≈33 ms', '前进约 33 毫秒') : t('Next frame', '下一帧')} aria-label={showingSource ? t('Step source forward', '素材前进') : t('Next frame', '下一帧')}><StepForward size={15} aria-hidden="true" /></button>
      <span className="sequence-monitor__time">{formatTime(showingSource ? sourceReady ? sourcePlayback.position : 0 : position)} / {formatTime(showingSource ? sourceReady ? sourcePlayback.duration : 0 : duration)}</span>
      <label className="sequence-monitor__volume" title={t('Monitoring volume', '监听音量')}><Volume2 size={15} aria-hidden="true" />
        <input type="range" min={0} max={1} step={.01} value={volume} aria-label={t('Monitoring volume', '监听音量')}
          onChange={event => {
            const next = event.currentTarget.valueAsNumber
            cursor.current.volume = next
            setVolume(next)
            engine.current?.setVolume(next)
          }} /></label>
      <button type="button" className="secondary-button" onClick={full} title={t('Fullscreen', '全屏')} aria-label={t('Fullscreen', '全屏')}>
        <Maximize size={15} aria-hidden="true" /></button>
    </div>
    <span ref={host} hidden />
  </section>
}
