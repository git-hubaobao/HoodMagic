import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SequenceTemplateVersionDiff } from '../../../../shared/workbench/templates'
import { SequenceTemplateVersionChanges } from './SequenceTemplateVersionChanges'

const unchanged: SequenceTemplateVersionDiff = {
  fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 3000, after: 3000 }, clips: [], slots: [],
}
const render = (diff: SequenceTemplateVersionDiff, language: 'en' | 'zh') =>
  renderToStaticMarkup(createElement(SequenceTemplateVersionChanges, { diff, language }))

describe('sequence template version changes preview', () => {
  it('renders an image substitution without an image source-duration requirement', () => {
    const timing = { videoTrack: 1, slot: 1, startMs: 0, inMs: 0, outMs: 3000 }
    const markup = render({ ...unchanged,
      clips: [{ position: 1, before: { ...timing, muted: false }, after: { ...timing, mediaKind: 'image' } }],
      slots: [{ position: 1, before: { label: 'Opening', minDurationMs: 3000 }, after: { label: 'Opening', mediaKind: 'image' } }],
    }, 'en')
    expect(markup).toContain('Picture track 1 · Video')
    expect(markup).toContain('Picture track 1 · Still image')
    expect(markup).toContain('Opening · Video · At least 3.0 s → Opening · Still image')
    expect(markup.match(/At least/g)).toHaveLength(1)
  })

  it('shows audio-only and subtitle-only diffs even when the duration does not change', () => {
    const audio = { audioTrack: 2, slot: 3, startMs: 500, inMs: 200, outMs: 1800, muted: false }
    const audioMarkup = render({ ...unchanged, audioClips: [{ position: 1, before: audio, after: { ...audio, muted: true } }] }, 'zh')
    expect(audioMarkup).toContain('音频片段 1')
    expect(audioMarkup).toContain('音轨 2 · 槽位 3 · 起点 0.5 s · 源 0.2 s – 1.8 s · 静音')
    expect(audioMarkup).not.toContain('无变化')

    const cue = { subtitleTrack: 1, startMs: 1000, endMs: 2400, text: '<em>原样保留</em>' }
    const subtitleMarkup = render({ ...unchanged, subtitleCues: [{ position: 1, after: cue }] }, 'zh')
    expect(subtitleMarkup).toContain('无 → 字幕轨 1 · 1.0 s – 2.4 s · 「&lt;em&gt;原样保留&lt;/em&gt;」')
    expect(subtitleMarkup).not.toContain('<em>')
    expect(subtitleMarkup).not.toContain('无变化')
  })

  it('retains the legacy video slot presentation and the empty state', () => {
    const markup = render({ ...unchanged, slots: [{ position: 2, after: { label: 'Video 2', minDurationMs: 4500 } }] }, 'zh')
    expect(markup).toContain('视频槽位 2')
    expect(markup).toContain('Video 2 · 视频 · 至少 4.5 s')
    expect(render(unchanged, 'en')).toContain('No changes to edits, subtitles or media slots.')
  })
})
