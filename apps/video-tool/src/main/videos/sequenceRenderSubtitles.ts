import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_EDIT_CUE_STYLE, editSequenceFrameAt, type EditSequenceCue, type EditSequenceTrack } from '@hoodmagic/video-core'
import { LocalVideoError } from './localVideoFfmpeg'
import type { SequenceRenderSpec } from './SequenceRenderService'

export async function verifyBurnSubtitleFont(): Promise<void> {
  if (process.platform !== 'win32') return
  // The same family is used by the Windows monitor; fail instead of burning missing-glyph boxes.
  const font = join(process.env.SystemRoot ?? 'C:\\Windows', 'Fonts', 'msyh.ttc')
  await access(font).catch(() => { throw new LocalVideoError('subtitle_font_unavailable') })
}

export function sequenceSrt(cues: readonly EditSequenceCue[]): string {
  const time = (ms: number) => [Math.floor(ms / 3_600_000), Math.floor(ms / 60_000) % 60, Math.floor(ms / 1000) % 60]
    .map(value => String(value).padStart(2, '0')).join(':') + `,${String(ms % 1000).padStart(3, '0')}`
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    // Blank lines delimit cue records in SRT; keep them inside a multiline cue instead.
    .split('\n').map(line => line.trim() ? line : '\u200b').join('\n')
  return [...cues].sort((a, b) => a.startMs - b.startMs).map((cue, index) =>
    `${index + 1}\n${time(cue.startMs)} --> ${time(cue.endMs)}\n${escape(cue.text)}\n\n`).join('')
}

export function sequenceAss(tracks: readonly EditSequenceTrack[], spec: SequenceRenderSpec): string {
  const { width, height, frameRate } = spec
  const marginX = Math.round(width * .05), marginY = Math.round(height * .05)
  // An ASS event is specified in centiseconds. For this filter only, PTS=N/100 so that
  // the cue starts/ends on the exact project frame even at fractional/high frame rates.
  const timestamp = (frame: number) => `${Math.floor(frame / 360_000)}:${String(Math.floor(frame / 6000) % 60).padStart(2, '0')}:` +
    `${String(Math.floor(frame / 100) % 60).padStart(2, '0')}.${String(frame % 100).padStart(2, '0')}`
  const assText = (text: string) => text.replaceAll('\\', '\\\u200b').replaceAll('{', '\\{').replaceAll('}', '\\}').replaceAll('\n', '\\N')
  const events = tracks.flatMap((track, layer) => (track.cues ?? []).flatMap(cue => {
    const start = editSequenceFrameAt(cue.startMs, frameRate), end = editSequenceFrameAt(cue.endMs, frameRate)
    if (start === end) return []
    const { color, size, align } = cue.style ?? DEFAULT_EDIT_CUE_STYLE
    const rgb = color.slice(1), bgr = `${rgb.slice(4, 6)}${rgb.slice(2, 4)}${rgb.slice(0, 2)}`
    const px = Math.max(1, Math.round(height * size))
    const style = `{\\an${{ left: 1, center: 2, right: 3 }[align]}\\fs${px}\\bord${Math.max(1, px * .1)}\\1c&H${bgr}&}`
    return [`Dialogue: ${layer},${timestamp(start)},${timestamp(end)},Caption,,0,0,0,,${style}${assText(cue.text)}`]
  }))
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n` +
    `[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n` +
    `Style: Caption,Microsoft YaHei,${Math.max(1, Math.round(height * DEFAULT_EDIT_CUE_STYLE.size))},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,1,0,2,${marginX},${marginX},${marginY},1\n\n` +
    `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${events.join('\n')}\n`
}
