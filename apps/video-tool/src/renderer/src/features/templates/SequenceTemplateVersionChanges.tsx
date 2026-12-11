import { useId } from 'react'
import type { SequenceTemplateAudioClipTiming, SequenceTemplateClipTiming, SequenceTemplateDiffSlot, SequenceTemplateSubtitleCue, SequenceTemplateVersionDiff } from '../../../../shared/workbench/templates'

export function SequenceTemplateVersionChanges({ diff, language }: Readonly<{ diff: SequenceTemplateVersionDiff; language: 'zh' | 'en' }>) {
  const headingId = useId()
  const zh = language === 'zh'
  const label = `v${diff.fromVersion} → v${diff.toVersion} · ${zh ? '时间轴与素材槽位差异' : 'Timeline and media slot changes'}`
  if (diff.status === 'unavailable') return (
    <section className="template-version-changes" aria-labelledby={headingId}>
      <strong id={headingId}>{label}</strong>
      <p className="template-help">{zh ? '上一版没有可比较的时间轴模板。' : 'The previous version has no comparable timeline recipe.'}</p>
    </section>
  )

  const number = new Intl.NumberFormat(zh ? 'zh-CN' : 'en-US', { minimumFractionDigits: 1, maximumFractionDigits: 3, useGrouping: false })
  const seconds = (ms: number) => `${number.format(ms / 1000)} s`
  const durationChanged = diff.durationMs.before !== diff.durationMs.after
  const clipRange = ({ slot, startMs, inMs, outMs }: SequenceTemplateClipTiming | SequenceTemplateAudioClipTiming) => zh
    ? `槽位 ${slot} · 起点 ${seconds(startMs)} · 源 ${seconds(inMs)} – ${seconds(outMs)}`
    : `Slot ${slot} · Start ${seconds(startMs)} · Source ${seconds(inMs)}–${seconds(outMs)}`
  const audioState = (muted: boolean) => muted ? (zh ? '静音' : 'Muted') : (zh ? '保留原声' : 'Keep source audio')
  const pictureText = (clip: SequenceTemplateClipTiming) => {
    const image = clip.mediaKind === 'image'
    const kind = image ? (zh ? '静态图' : 'Still image') : (zh ? '视频' : 'Video')
    return `${zh ? '画面轨' : 'Picture track'} ${clip.videoTrack} · ${kind} · ${clipRange(clip)}${image ? '' : ` · ${audioState(clip.muted)}`}`
  }
  const audioText = (clip: SequenceTemplateAudioClipTiming) =>
    `${zh ? '音轨' : 'Audio track'} ${clip.audioTrack} · ${clipRange(clip)} · ${audioState(clip.muted)}`
  const subtitleText = ({ subtitleTrack, startMs, endMs, text }: SequenceTemplateSubtitleCue) =>
    `${zh ? '字幕轨' : 'Subtitle track'} ${subtitleTrack} · ${seconds(startMs)} – ${seconds(endMs)} · ${zh ? `「${text}」` : `“${text}”`}`
  const slotText = (slot: SequenceTemplateDiffSlot) => slot.mediaKind === 'image'
    ? `${slot.label} · ${zh ? '静态图' : 'Still image'}`
    : `${slot.label} · ${slot.mediaKind === 'audio' ? (zh ? '音频' : 'Audio') : (zh ? '视频' : 'Video')} · ${zh ? '至少' : 'At least'} ${seconds(slot.minDurationMs)}`
  const absent = zh ? '无' : 'None'

  return (
    <section className="template-version-changes" aria-labelledby={headingId}>
      <strong id={headingId}>{label}</strong>
      <p className="template-help">
        {zh ? '序列时长' : 'Sequence duration'} {seconds(diff.durationMs.before)}{durationChanged ? ` → ${seconds(diff.durationMs.after)}` : ''}
      </p>
      {diff.clips.length || diff.slots.length || diff.audioClips?.length || diff.subtitleCues?.length ? (
        <ul className="template-slot-list">
          {diff.clips.map(({ position, before, after }) => (
            <li key={`clip-${position}`}><strong>{zh ? `第 ${position} 镜` : `Shot ${position}`}</strong><br />
              {before ? pictureText(before) : absent} → {after ? pictureText(after) : absent}
            </li>
          ))}
          {diff.audioClips?.map(({ position, before, after }) => (
            <li key={`audio-${position}`}><strong>{zh ? `音频片段 ${position}` : `Audio clip ${position}`}</strong><br />
              {before ? audioText(before) : absent} → {after ? audioText(after) : absent}
            </li>
          ))}
          {diff.subtitleCues?.map(({ position, before, after }) => (
            <li key={`subtitle-${position}`}><strong>{zh ? `字幕 ${position}` : `Subtitle ${position}`}</strong><br />
              {before ? subtitleText(before) : absent} → {after ? subtitleText(after) : absent}
            </li>
          ))}
          {diff.slots.map(({ position, before, after }) => {
            const mixed = before?.mediaKind || after?.mediaKind
            return (
              <li key={`slot-${position}`}><strong>{zh ? `${mixed ? '素材' : '视频'}槽位 ${position}` : `${mixed ? 'Media' : 'Video'} slot ${position}`}</strong><br />
                {before ? slotText(before) : absent} → {after ? slotText(after) : absent}
              </li>
            )
          })}
        </ul>
      ) : !durationChanged ? <p className="template-help">{zh ? '剪辑、字幕和素材槽位无变化。' : 'No changes to edits, subtitles or media slots.'}</p> : null}
    </section>
  )
}
