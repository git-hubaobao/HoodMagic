import type { EditSequenceOutputIntent } from '@hoodmagic/video-core'
import { ArrowLeft, ArrowRight, Captions, Redo2, Scissors, Undo2, Volume2, VolumeX, X } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

import {
  clipEnd, initiallySelectedClip, moveSequenceClip, orderedClips, secondsText, trimEdit, trimLimits,
  type Sequence, type SequenceClip, type SequenceCommandEdit, type SequenceEdit, type TrimSide,
} from '../application/sequenceEditorModel'
import { SequencePlaybackControls, useSequencePlayback } from './SequencePlayback'
import { SequenceSubtitleEditor } from './SequenceSubtitleEditor'
import { SequenceRenderControls, type SequenceRenderTarget } from './SequenceRenderControls'

type Props = Readonly<{
  presentation?: 'drawer' | 'workspace'
  name: string
  language: 'en' | 'zh'
  sequence: Sequence
  sourceName: (nodeId: string) => string | undefined
  disabled: boolean
  canUndo: boolean
  canRedo: boolean
  onPatch: (expectedRevision: number, edit: SequenceCommandEdit | readonly SequenceCommandEdit[]) => Promise<void>
  onHistory: (direction: 'undo' | 'redo') => Promise<void>
  onClose: () => void
  renderTarget?: SequenceRenderTarget
  sourceControls?: ((cursor: number) => ReactNode) | undefined
  outputControls?: (state: { cursor: number; selectedClip: SequenceClip | undefined; disabled: boolean;
    submit: (revision: number, intent: EditSequenceOutputIntent) => void }) => ReactNode
  playbackSources?: ReadonlyMap<string, string> | undefined
}>

type TrimGesture = Readonly<{
  pointerId: number
  element: HTMLElement
  revision: number
  clip: SequenceClip
  sequence: Sequence
  side: TrimSide
  origin: number
  msPerPixel: number
}>

export const SequenceEditor = ({ presentation = 'drawer', name, language, sequence, sourceName, disabled, canUndo, canRedo, onPatch, onHistory, onClose, renderTarget, playbackSources, sourceControls, outputControls }: Props) => {
  const zh = language === 'zh'
  const t = (en: string, cn: string) => zh ? cn : en
  const titleId = useId()
  const [picked, setPicked] = useState(() => initiallySelectedClip(sequence))
  const selected = sequence.tracks.some(track => track.clips.some(clip => clip.id === picked)) ? picked : initiallySelectedClip(sequence)
  const [preview, setPreview] = useState<SequenceEdit>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const gesture = useRef<TrimGesture>(undefined)
  const focusOnOpen = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const selectedClip = sequence.tracks.flatMap(track => track.clips).find(clip => clip.id === selected)
  const earlier = selectedClip && moveSequenceClip(sequence, selectedClip.id, -1)
  const later = selectedClip && moveSequenceClip(sequence, selectedClip.id, 1)
  const currentClip = selectedClip && preview ? { ...selectedClip, ...preview } : selectedClip
  const subtitleButton = useRef<HTMLButtonElement>(null)
  const [subtitle, setSubtitle] = useState<{ trackId?: string | undefined; cueId?: string; cursor: number; revision: number }>()
  const subtitleTrack = sequence.tracks.find(track => track.id === subtitle?.trackId && track.kind === 'subtitle' && !track.clips.length)
  const closeSubtitle = () => {
    setSubtitle(undefined)
    subtitleButton.current?.focus({ preventScroll: true })
  }
  const playback = useSequencePlayback(sequence, playbackSources, selectedClip?.startMs ?? 0,
    disabled || busy || Boolean(preview) || Boolean(subtitle))
  const { cursor, duration } = playback
  const canSplit = selectedClip && cursor > selectedClip.startMs && cursor < clipEnd(selectedClip) &&
    !sequence.tracks.some(track => track.kind === 'subtitle' && track.clips.some(clip => clip.id === selectedClip.id))
  const tickMs = Math.max(1000, Math.ceil(duration / 6000) * 1000)
  const ticks = Math.max(5, Math.ceil(duration / tickMs) + 1)
  const span = ticks * tickMs
  const inert = disabled || busy
  const time = (ms: number) => secondsText(ms, language)

  const cancelGesture = () => {
    const active = gesture.current
    gesture.current = undefined
    setPreview(undefined)
    if (active?.element.hasPointerCapture(active.pointerId)) active.element.releasePointerCapture(active.pointerId)
  }
  useLayoutEffect(() => {
    const initial = focusOnOpen.current ?? closeButton.current
    if (!initial) return
    if (!initial.closest('[inert]')) { initial.focus({ preventScroll: true }); return }
    // The shell releases its leave barrier on the first paint of a routed editor.
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => { if (!initial.closest('[inert]')) initial.focus({ preventScroll: true }) })
    })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
  }, [])
  useLayoutEffect(() => { cancelGesture() }, [sequence.revision, disabled])
  useEffect(() => {
    window.addEventListener('blur', cancelGesture)
    return () => window.removeEventListener('blur', cancelGesture)
  }, [])

  const submit = async (action: () => Promise<void>) => {
    if (disabled || pending.current) return
    playback.pause()
    pending.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch (failure) { setError(failure instanceof Error ? failure.message : t('Timeline edit was not saved.', '时间轴修改未保存。')) }
    finally { pending.current = false; setBusy(false) }
  }
  const apply = (revision: number, edit: SequenceEdit | undefined) => {
    if (edit) void submit(() => onPatch(revision, edit))
  }
  const pointerEdit = (active: TrimGesture, clientX: number) => trimEdit(active.sequence, active.clip, active.side,
    (active.side === 'in' ? active.clip.inMs : active.clip.outMs) + (clientX - active.origin) * active.msPerPixel)
  const startTrim = (event: PointerEvent<HTMLSpanElement>, clip: SequenceClip, side: TrimSide) => {
    if (inert || pending.current || gesture.current || event.button !== 0) return
    const element = event.currentTarget
    const width = element.closest('.canvas-sequence-editor__track')?.getBoundingClientRect().width ?? 0
    if (width <= 0) return
    event.preventDefault()
    playback.pause()
    element.focus({ preventScroll: true })
    element.setPointerCapture(event.pointerId)
    gesture.current = { pointerId: event.pointerId, element, revision: sequence.revision, clip, sequence, side, origin: event.clientX, msPerPixel: span / width }
  }
  const keyTrim = (event: KeyboardEvent<HTMLSpanElement>, clip: SequenceClip, side: TrimSide) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || gesture.current) return
    const value = side === 'in' ? clip.inMs : clip.outMs
    const step = event.shiftKey ? 1000 : 100
    const limits = trimLimits(sequence, clip, side)
    let next: number
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowDown': next = value - step; break
      case 'ArrowRight': case 'ArrowUp': next = value + step; break
      case 'Home': next = limits.min; break
      case 'End': next = limits.max; break
      default: return
    }
    event.preventDefault()
    if (!inert) apply(sequence.revision, trimEdit(sequence, clip, side, next))
  }
  const close = () => { cancelGesture(); onClose() }
  const history = (direction: 'undo' | 'redo') => {
    if (gesture.current) cancelGesture()
    else if (direction === 'undo' ? canUndo : canRedo) void submit(() => onHistory(direction))
  }
  const clickHistory = (direction: 'undo' | 'redo') => {
    // The activated button becomes disabled while the revision is saved.
    const focusTarget = focusOnOpen.current ?? closeButton.current
    focusTarget?.focus({ preventScroll: true })
    history(direction)
  }

  return (
    <section className="canvas-sequence-editor nodrag nopan nowheel nokey" data-presentation={presentation} aria-labelledby={titleId}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          event.preventDefault()
          if (gesture.current) cancelGesture()
          else close()
        } else if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
          event.preventDefault()
          if (!inert && !event.repeat) history(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo')
        }
      }}>
      <header className="canvas-sequence-editor__header">
        <h2 id={titleId} title={name}>{name}</h2>
        <span>{time(duration)}</span>
        <div className="canvas-sequence-editor__actions">
          <button type="button" className="canvas-sequence-action" disabled={inert || !canUndo} onClick={() => clickHistory('undo')}
            aria-label={t('Undo timeline edit', '撤销时间轴编辑')} title={t('Undo timeline edit', '撤销时间轴编辑')}><Undo2 size={17} aria-hidden="true" /></button>
          <button type="button" className="canvas-sequence-action" disabled={inert || !canRedo} onClick={() => clickHistory('redo')}
            aria-label={t('Redo timeline edit', '重做时间轴编辑')} title={t('Redo timeline edit', '重做时间轴编辑')}><Redo2 size={17} aria-hidden="true" /></button>
          <button ref={closeButton} type="button" className="canvas-sequence-action" onClick={close}
            aria-label={presentation === 'workspace' ? t('Back to projects', '返回工程列表') : t('Close timeline', '关闭时间轴')} title={presentation === 'workspace' ? t('Back to projects', '返回工程列表') : t('Close timeline', '关闭时间轴')}>{presentation === 'workspace' ? <ArrowLeft size={17} aria-hidden="true" /> : <X size={17} aria-hidden="true" />}</button>
        </div>
      </header>
      <SequencePlaybackControls playback={playback} sequence={sequence} language={language} />
      <div className="canvas-sequence-editor__scrub">
        <label>{t('Playhead', '播放头')} <input type="range" min={0} max={Math.max(1, duration)} value={cursor}
          aria-valuetext={time(cursor)} disabled={!duration || inert} onChange={event => playback.seek(event.currentTarget.valueAsNumber)} /></label>
        <output>{time(cursor)}</output>
        <button type="button" className="canvas-sequence-action" aria-label={t('Split at playhead', '在播放头处切分')}
          title={t('Split at playhead', '在播放头处切分')} disabled={inert || Boolean(preview) || playback.playing || !canSplit}
          onClick={() => {
            if (!selectedClip || !canSplit) return
            const newClipId = `clip-${crypto.randomUUID()}`
            void submit(async () => {
              await onPatch(sequence.revision, { clipId: selectedClip.id, splitAtMs: cursor, newClipId })
              setPicked(newClipId)
            })
          }}><Scissors size={17} aria-hidden="true" /></button>
        <button type="button" ref={subtitleButton} className="canvas-sequence-action" aria-label={t('Add subtitle', '添加字幕')}
          title={t('Add subtitle', '添加字幕')} disabled={inert} onClick={() => { playback.pause(); setSubtitle({
            trackId: sequence.tracks.find(track => track.kind === 'subtitle' && !track.clips.length)?.id,
            cursor, revision: sequence.revision,
          }) }}><Captions size={17} aria-hidden="true" /></button>
      </div>
      {sourceControls?.(cursor)}
      {outputControls?.({ cursor, selectedClip, disabled: inert || Boolean(preview) || Boolean(subtitle),
        submit: (revision, intent) => { void submit(() => onPatch(revision, intent)) } })}
      {subtitle && <SequenceSubtitleEditor key={`${subtitle.revision}:${subtitle.trackId}:${subtitle.cueId}`}
        language={language} track={subtitleTrack} selectedCue={subtitleTrack?.cues?.find(cue => cue.id === subtitle.cueId)}
        disabled={inert || subtitle.revision !== sequence.revision} cursor={subtitle.cursor} onClose={closeSubtitle}
        onSave={edit => { void submit(async () => { await onPatch(subtitle.revision, edit); closeSubtitle() }) }} />}
      <div className="canvas-sequence-editor__scroll">
        <div className="canvas-sequence-editor__tracks">
          <div className="canvas-sequence-editor__ruler" aria-hidden="true">
            {Array.from({ length: ticks }, (_, index) => <span key={index}>{time(index * tickMs)}</span>)}
          </div>
          {sequence.tracks.map((track, trackIndex) => (
            <div className="canvas-sequence-editor__row" key={track.id}>
              <span className="canvas-sequence-editor__track-label">{track.kind === 'video' ? t('Video', '视频') : track.kind === 'audio' ? t('Audio', '音频') : t('Subtitles', '字幕')} {trackIndex + 1}</span>
              <div className="canvas-sequence-editor__track" style={{ backgroundSize: `${100 / ticks}% 100%` }}>
                {track.cues?.map(cue => <div key={cue.id} className="canvas-sequence-editor__clip"
                  style={{ left: `${100 * cue.startMs / span}%`, width: `${100 * (cue.endMs - cue.startMs) / span}%` }}
                  title={`${time(cue.startMs)} – ${time(cue.endMs)} · ${cue.text}`}>
                  <button type="button" aria-label={cue.text} disabled={inert} onClick={() => { playback.pause(); setSubtitle({
                    trackId: track.id, cueId: cue.id, cursor: cue.startMs, revision: sequence.revision,
                  }) }}>{cue.text}</button>
                </div>)}
                {orderedClips(track).map((clip, index) => {
                  const active = clip.id === selected
                  const projected = active && preview ? { ...clip, ...preview } : clip
                  const label = sourceName(clip.source.nodeId) ?? t(`Clip ${index + 1}`, `片段 ${index + 1}`)
                  return (
                    <div className="canvas-sequence-editor__clip" data-selected={active} key={clip.id}
                      style={{ left: `${100 * projected.startMs / span}%`, width: `${100 * (clipEnd(projected) - projected.startMs) / span}%` }}>
                      <button type="button" ref={active ? focusOnOpen : undefined}
                        aria-pressed={active} aria-label={`${label}, ${time(clip.startMs)}`} title={label} onClick={() => { cancelGesture(); setPicked(clip.id); playback.seek(clip.startMs) }}>
                        {label}
                      </button>
                      {active && track.kind !== 'subtitle' && (['in', 'out'] as const).map(side => {
                        const limits = trimLimits(sequence, clip, side)
                        const value = side === 'in' ? projected.inMs : projected.outMs
                        const sideLabel = side === 'in' ? t('Source in', '源入点') : t('Source out', '源出点')
                        return <span className="canvas-sequence-editor__trim" key={side} data-trim={side} role="slider" tabIndex={0}
                          title={sideLabel} aria-label={`${label}: ${sideLabel}`} aria-valuemin={limits.min} aria-valuemax={limits.max}
                          aria-valuenow={value} aria-valuetext={time(value)} aria-orientation="horizontal" aria-disabled={inert}
                          onPointerDown={event => startTrim(event, clip, side)}
                          onPointerMove={event => {
                            const activeGesture = gesture.current
                            if (activeGesture?.pointerId === event.pointerId) setPreview(pointerEdit(activeGesture, event.clientX))
                          }}
                          onPointerUp={event => {
                            const activeGesture = gesture.current
                            if (activeGesture?.pointerId !== event.pointerId) return
                            cancelGesture()
                            if (!inert && activeGesture.revision === sequence.revision) apply(activeGesture.revision, pointerEdit(activeGesture, event.clientX))
                          }}
                          onPointerCancel={event => { if (gesture.current?.pointerId === event.pointerId) cancelGesture() }}
                          onLostPointerCapture={event => { if (gesture.current?.pointerId === event.pointerId) cancelGesture() }}
                          onKeyDown={event => keyTrim(event, clip, side)} />
                      })}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        {!selectedClip && <p className="canvas-sequence-editor__empty">{t('No clips in this sequence.', '此序列没有片段。')}</p>}
      </div>
      {currentClip && <footer className="canvas-sequence-editor__footer">
        <button type="button" className="canvas-sequence-action" title={t('Move clip earlier', '将片段前移')}
          aria-label={t('Move clip earlier', '将片段前移')} disabled={inert || Boolean(preview) || !earlier}
          onClick={() => { if (earlier) void submit(() => onPatch(sequence.revision, earlier)) }}>
          <ArrowLeft size={17} aria-hidden="true" />
        </button>
        <button type="button" className="canvas-sequence-action" title={t('Move clip later', '将片段后移')}
          aria-label={t('Move clip later', '将片段后移')} disabled={inert || Boolean(preview) || !later}
          onClick={() => { if (later) void submit(() => onPatch(sequence.revision, later)) }}>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        <span title={currentClip.source.assetId}>{t('Source', '源素材')} {time(currentClip.inMs)} – {time(currentClip.outMs)} / {time(currentClip.source.durationMs)}</span>
        <span>{t('Timeline', '时间轴')} {time(currentClip.startMs)} – {time(clipEnd(currentClip))}</span>
        {sequence.tracks.some(track => track.kind !== 'subtitle' && track.clips.some(clip => clip.id === currentClip.id)) && <button type="button" className="canvas-sequence-action" aria-pressed={currentClip.muted}
          title={t('Mute source audio', '静音原声')} aria-label={t('Mute source audio', '静音原声')} disabled={inert || Boolean(preview)}
          onClick={() => apply(sequence.revision, { clipId: currentClip.id, muted: !currentClip.muted })}>
          {currentClip.muted ? <VolumeX size={17} aria-hidden="true" /> : <Volume2 size={17} aria-hidden="true" />}
        </button>}
      </footer>}
      {busy && <div role="status" className="canvas-sequence-editor__status">{t('Saving timeline…', '正在保存时间轴…')}</div>}
      {error && <div role="alert" className="canvas-sequence-editor__status">{error}</div>}
      {renderTarget && <SequenceRenderControls target={renderTarget} revision={sequence.revision} language={language}
        disabled={inert || Boolean(preview)} unavailable={!duration} />}
    </section>
  )
}
