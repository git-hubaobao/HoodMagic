import { useState } from 'react'
import type { EditSequenceCue, EditSequenceSubtitlePatch, EditSequenceTrack } from '@hoodmagic/video-core'

const emptyCues: readonly EditSequenceCue[] = []

type Props = {
  language: 'en' | 'zh'
  track: EditSequenceTrack | undefined
  selectedCue: EditSequenceCue | undefined
  cursor: number
  disabled: boolean
  onSave: (edit: EditSequenceSubtitlePatch) => void
  onClose: () => void
}

export function SequenceSubtitleEditor({ language, track, selectedCue, cursor, disabled, onSave, onClose }: Props) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [text, setText] = useState(selectedCue?.text ?? '')
  const [start, setStart] = useState(String((selectedCue?.startMs ?? cursor) / 1000))
  const [end, setEnd] = useState(String((selectedCue?.endMs ?? cursor + 1000) / 1000))
  const cues = track?.cues ?? emptyCues
  const startMs = Math.round(Number(start) * 1000), endMs = Math.round(Number(end) * 1000)
  const otherCues = cues.filter(cue => cue.id !== selectedCue?.id)
  const overlaps = otherCues.some(cue => cue.startMs < endMs && startMs < cue.endMs)
  const valid = text.trim() && start !== '' && end !== '' && startMs >= 0 && endMs > startMs && endMs <= 86_400_000 && !overlaps
  return <form className="canvas-sequence-subtitle" onKeyDown={event => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') { event.preventDefault(); onClose() }
  }} onSubmit={event => {
    event.preventDefault()
    if (!valid || disabled) return
    const cue = { id: selectedCue?.id ?? `cue-${crypto.randomUUID()}`, text: text.trim(), startMs, endMs }
    onSave({ subtitleTrackId: track?.id ?? `subtitles-${crypto.randomUUID()}`, subtitle: { cues: [...otherCues, cue] } })
  }}>
    <label>{t('Subtitle', '字幕')} <input autoFocus value={text} maxLength={500} onChange={event => setText(event.currentTarget.value)} /></label>
    <label>{t('Start (s)', '开始（秒）')} <input type="number" min={0} max={86400} step={0.001} value={start} onChange={event => setStart(event.currentTarget.value)} /></label>
    <label>{t('End (s)', '结束（秒）')} <input type="number" min={0} max={86400} step={0.001} value={end} onChange={event => setEnd(event.currentTarget.value)} /></label>
    {overlaps && <span role="status">{t('Subtitles on this track cannot overlap.', '同一轨道的字幕不能重叠。')}</span>}
    <button type="submit" className="canvas-sequence-action" disabled={disabled || !valid}>{t('Save subtitle', '保存字幕')}</button>
    {selectedCue && track && <button type="button" className="canvas-sequence-action" disabled={disabled}
      onClick={() => onSave({ subtitleTrackId: track.id, subtitle: { cues: otherCues } })}>{t('Delete subtitle', '删除字幕')}</button>}
    <button type="button" className="canvas-sequence-action" onClick={onClose}>{t('Cancel', '取消')}</button>
  </form>
}
