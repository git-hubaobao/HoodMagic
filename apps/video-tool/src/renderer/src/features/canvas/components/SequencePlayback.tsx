import { editSequenceSourceKey, type EditSequence } from '@hoodmagic/video-core'
import { EyeOff, Pause, Play } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { secondsText, sequenceDuration } from '../application/sequenceEditorModel'
import { sequenceAudioAt, sequenceAudioClips, sequencePictureClips, sequencePlaybackSegment } from './sequencePlaybackModel'
import { type SequenceAudioIssue } from './sequenceAudioPreview'
import { createLegacySequenceMix } from './legacySequenceMix'
import './sequence-playback.css'

const scrubStepMs = 80
const maxStillDimension = 1920

export function useSequencePlayback(sequence: EditSequence, sources: ReadonlyMap<string, string> | undefined,
  initialCursor: number, editInProgress: boolean) {
  const duration = sequenceDuration(sequence)
  const clips = useMemo(() => sequencePictureClips(sequence), [sequence])
  const audioClips = useMemo(() => sequenceAudioClips(sequence), [sequence])
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<number>()
  const [sample, setSample] = useState<number>()
  const [playing, setPlaying] = useState(false)
  const [mediaReady, setMediaReady] = useState(false)
  const [error, setError] = useState(false)
  const [audioIssue, setAudioIssue] = useState<SequenceAudioIssue>()
  const audioHostRef = useRef<HTMLSpanElement>(null)
  const audioPreview = useRef<ReturnType<typeof createLegacySequenceMix>>(undefined)
  const videoRef = useRef<HTMLVideoElement>(null)
  const stillRef = useRef<HTMLCanvasElement>(null)
  const livePosition = useRef<number | undefined>(undefined)
  const start = Math.min(duration, position ?? initialCursor)
  const cursor = Math.min(duration, sample ?? start)
  const segment = sequencePlaybackSegment(clips, start, duration)
  const clip = segment.clip
  const end = segment.end
  const url = clip && sources?.get(clip.id)
  const isStill = url?.startsWith('hoodmagic-image://') ?? false
  const revision = useRef(sequence.revision)
  const previousSource = useRef({ clipId: clip?.id, url })

  const seek = (next: number) => {
    videoRef.current?.pause()
    audioPreview.current?.clear()
    livePosition.current = undefined
    setPlaying(false)
    setError(false)
    setPosition(Math.max(0, Math.min(duration, Math.floor(next))))
    setSample(undefined)
  }
  const pause = () => seek(livePosition.current ?? cursor)
  const toggle = () => {
    if (playing) { pause(); return }
    if (editInProgress || !duration || !sources?.size) return
    if (start >= duration) setPosition(0)
    setError(false)
    setSample(undefined)
    setAudioIssue(undefined)
    setOpen(true)
    setPlaying(true)
  }
  const hide = () => { pause(); setOpen(false) }

  useLayoutEffect(() => {
    const host = audioHostRef.current
    if (!playing || editInProgress || !audioClips.length || !host) return
    const preview = createLegacySequenceMix(host, setAudioIssue)
    audioPreview.current = preview
    return () => { preview.clear(); audioPreview.current = undefined }
  }, [playing, editInProgress, audioClips, sources])

  useLayoutEffect(() => {
    const changed = revision.current !== sequence.revision
    revision.current = sequence.revision
    const previous = previousSource.current
    previousSource.current = { clipId: clip?.id, url }
    const invalidated = previous.clipId === clip?.id && previous.url && previous.url !== url
    if (playing && (changed || editInProgress || invalidated || document.hidden)) {
      seek(livePosition.current ?? start)
      return
    }

    setMediaReady(false)
    if (!open) return
    const video = videoRef.current
    let active = true
    let frame = 0
    let lastSample = start
    const enterNextSegment = () => {
      video?.pause()
      audioPreview.current?.suspend()
      livePosition.current = end
      setError(false)
      setPosition(end)
      setSample(undefined)
      if (end >= duration) setPlaying(false)
    }
    const update = (next: number) => {
      const position = Math.floor(next)
      livePosition.current = position
      if (position >= end) { enterNextSegment(); return }
      const preview = audioPreview.current
      if (preview) {
        const { clips: sounds } = sequenceAudioAt(audioClips, position, sources)
        preview.sync(sounds, sources, position, !video || (!video.paused && !video.seeking && video.readyState >= 3))
      }
      if (next - lastSample >= scrubStepMs) {
        lastSample = next
        setSample(position)
      }
      frame = requestAnimationFrame(tick)
    }
    let startedAt = performance.now()
    function tick(now: number) {
      if (!active) return
      update(video && clip ? Math.max(start, clip.startMs + video.currentTime * 1000 - clip.inMs) : start + now - startedAt)
    }
    const onVisibility = () => { if (playing && document.hidden) seek(livePosition.current ?? start) }
    document.addEventListener('visibilitychange', onVisibility)
    const stop = () => {
      active = false
      audioPreview.current?.suspend()
      video?.pause()
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    const failed = () => {
      if (!active) return
      audioPreview.current?.clear()
      video?.pause()
      cancelAnimationFrame(frame)
      setMediaReady(false)
      setError(true)
      setPlaying(false)
      setPosition(Math.floor(livePosition.current ?? start))
      setSample(undefined)
    }
    const still = stillRef.current
    if (still && url) {
      const ready = () => {
        setMediaReady(true)
        if (playing && start < end) {
          startedAt = performance.now()
          frame = requestAnimationFrame(tick)
        }
      }
      if (still.width > 0) {
        ready()
        return stop
      }
      const image = new Image()
      image.onload = () => {
        if (!active) return
        const context = still.getContext('2d')
        if (!context || !image.naturalWidth || !image.naturalHeight) { failed(); return }
        const scale = Math.min(1, maxStillDimension / Math.max(image.naturalWidth, image.naturalHeight))
        const width = Math.max(1, Math.round(image.naturalWidth * scale))
        const height = Math.max(1, Math.round(image.naturalHeight * scale))
        // Snapshot the decoded picture so the timeline owns the hold, including for animated originals.
        still.width = width
        still.height = height
        try { context.drawImage(image, 0, 0, width, height) }
        catch { still.width = 0; failed(); return }
        ready()
      }
      image.onerror = failed
      image.src = url
      return () => {
        stop()
        image.onload = null
        image.onerror = null
        image.removeAttribute('src')
      }
    }
    if (!video || !clip) {
      if (playing && start < end) frame = requestAnimationFrame(tick)
      return stop
    }

    const sourceTime = (clip.inMs + start - clip.startMs) / 1000
    let seekApplied = false
    let started = false
    const ready = () => {
      if (!active || !seekApplied || video.seeking || video.readyState < 2) return
      setMediaReady(true)
      if (!playing || started) return
      started = true
      void video.play().then(() => {
        if (!active) return
        frame = requestAnimationFrame(tick)
      }, failed)
    }
    const seekMedia = () => {
      if (!active || seekApplied) return
      if (!Number.isFinite(video.duration) || video.duration + .001 < clip.outMs / 1000) { failed(); return }
      seekApplied = true
      try { if (Math.abs(video.currentTime - sourceTime) > .0005) video.currentTime = sourceTime }
      catch { failed(); return }
      ready()
    }
    const ended = () => { if (active && playing) enterNextSegment() }
    video.muted = clip.muted
    video.addEventListener('loadedmetadata', seekMedia)
    video.addEventListener('loadeddata', ready)
    video.addEventListener('seeked', ready)
    video.addEventListener('error', failed)
    video.addEventListener('ended', ended)
    if (video.error) failed()
    else if (video.readyState >= 1) seekMedia()
    return () => {
      stop()
      video.removeEventListener('loadedmetadata', seekMedia)
      video.removeEventListener('loadeddata', ready)
      video.removeEventListener('seeked', ready)
      video.removeEventListener('error', failed)
      video.removeEventListener('ended', ended)
    }
  }, [open, playing, clip, end, url, start, duration, editInProgress, sequence.revision, audioClips, sources])

  return { cursor, duration, open, playing, mediaReady, error, videoRef, stillRef, isStill, audioHostRef, audioIssue, sound: sequenceAudioAt(audioClips, cursor, sources), clip, url, toggle, hide, seek, pause,
    playable: Boolean(sources?.size) && !editInProgress }
}

type Playback = ReturnType<typeof useSequencePlayback>

export function SequencePlaybackControls({ playback, sequence, language }: {
  playback: Playback
  sequence: EditSequence
  language: 'en' | 'zh'
}) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const { open, playing, duration, cursor, clip, url, playable, error, mediaReady, videoRef, stillRef, isStill, audioHostRef, audioIssue, sound, toggle, hide } = playback
  const button = playing ? t('Pause preview', '暂停预览') : t('Play preview', '播放预览')
  const picture = clip && url
  const subtitles = open ? sequence.tracks.flatMap(track => track.cues?.find(cue => cue.startMs <= cursor && cursor < cue.endMs)?.text ?? []) : []
  const status = error ? t('Could not play this local original.', '无法播放此本地原件。')
    : !clip ? cursor >= duration ? t('End of sequence', '序列结束') : sound.clips.length ? t('Audio only', '仅音频') : t('Gap', '空隙')
    : !url ? t('Local original unavailable for preview.', '此片段没有可预览的本地原件。')
    : !mediaReady ? t('Loading local original…', '正在加载本地原件…') : undefined
  return <div className="canvas-sequence-playback">
    <div className="canvas-sequence-playback__actions">
      <button type="button" className="secondary-button" onClick={toggle} disabled={!playing && (!playable || !duration)}
        title={!playable ? t('Preview requires a matching local original.', '预览需要匹配的本地原件。') : undefined}>
        {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{button}
      </button>
      {open && <button type="button" className="canvas-sequence-action" onClick={hide}
        aria-label={t('Hide preview', '收起预览')} title={t('Hide preview', '收起预览')}><EyeOff size={16} aria-hidden="true" /></button>}
      {open && <span className="canvas-sequence-playback__time">{secondsText(cursor, language)} / {secondsText(duration, language)}</span>}
      {open && audioIssue && <span role="status">{audioIssue === 'blocked'
        ? t('Browser blocked separate audio. Pause and play to retry.', '浏览器阻止独立音频播放。请暂停后重试。')
        : t('Could not play separate audio.', '无法播放独立音频。')}</span>}
      {open && !audioIssue && sound.unavailable && <span role="status">{t('Separate audio original unavailable.', '独立音频原件不可用。')}</span>}
    </div>
    {open && <span ref={audioHostRef} hidden />}
    {open && <div className="canvas-sequence-playback__monitor">
      {picture && (isStill
        ? <canvas key={JSON.stringify([clip.id, editSequenceSourceKey(clip.source), url])} ref={stillRef} width={0} height={0} role="img"
            className={mediaReady ? undefined : 'is-awaiting-frame'} aria-label={t('Timeline still preview', '时间轴静帧预览')} />
        : <video key={JSON.stringify([clip.id, editSequenceSourceKey(clip.source), url])} ref={videoRef} src={url} muted={clip.muted} playsInline preload="auto"
            className={mediaReady ? undefined : 'is-awaiting-frame'} aria-label={t('Timeline picture preview', '时间轴画面预览')} />)}
      {status && <span role="status">{status}</span>}
      {subtitles.length > 0 && <div className="canvas-sequence-playback__captions">{subtitles.map((text, index) => <div key={index}>{text}</div>)}</div>}
    </div>}
  </div>
}
