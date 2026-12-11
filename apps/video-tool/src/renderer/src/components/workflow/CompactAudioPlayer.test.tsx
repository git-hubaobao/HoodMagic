import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  CompactAudioPlayer,
  coordinateAudioPlayback,
  formatAudioTime,
  releaseAudioPlayback,
} from './CompactAudioPlayer'

describe('CompactAudioPlayer', () => {
  it('formats unknown duration distinctly and keeps long durations accurate', () => {
    expect(formatAudioTime(Number.NaN)).toBe('--:--')
    expect(formatAudioTime(Infinity)).toBe('--:--')
    expect(formatAudioTime(0)).toBe('00:00')
    expect(formatAudioTime(125)).toBe('02:05')
  })
  it('coordinates multiple previews and releases the active player on unmount', () => {
    const first = { pause: vi.fn() } as unknown as HTMLAudioElement
    const second = { pause: vi.fn() } as unknown as HTMLAudioElement
    coordinateAudioPlayback(first)
    coordinateAudioPlayback(second)
    expect(first.pause).toHaveBeenCalledOnce()
    releaseAudioPlayback(second)
    expect(second.pause).toHaveBeenCalledOnce()
    coordinateAudioPlayback(first)
    expect(second.pause).toHaveBeenCalledOnce()
    releaseAudioPlayback(first)
  })
  it.each(['zh', 'en'] as const)('renders accessible controls and a real progress fallback in %s', (language) => {
    const markup = renderToStaticMarkup(
      <CompactAudioPlayer src="hoodmagic-media://artifact/a" label="Audio" language={language} />,
    )
    expect(markup).toContain(language === 'zh' ? '播放进度' : 'Playback position')
    expect(markup).toContain('00:00 / --:--')
    expect(markup).toContain('data-ready="false"')
    expect(markup).not.toContain('controls=""')
    expect(markup).not.toContain('<canvas')
  })
})
