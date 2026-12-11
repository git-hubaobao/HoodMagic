import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { InlineChatVideoPlayer } from './InlineChatVideoPlayer'

const css = readFileSync(new URL('./generation-message-compact.css', import.meta.url), 'utf8')
const source = readFileSync(new URL('./InlineChatVideoPlayer.tsx', import.meta.url), 'utf8')
const rule = (selector: string, stylesheet = css): string => {
  const uncommented = stylesheet.replace(/\/\*[\s\S]*?\*\//gu, '')
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  // Match the entire selector after a rule boundary, not the last line of a
  // comma group or a similarly named descendant selector.
  return new RegExp(`(?:^|\\})\\s*${escapedSelector}\\s*\\{([^{}]*)\\}`, 'u').exec(uncommented)?.[1] ?? ''
}

describe('complete CSS rule selection', () => {
  it('does not select a comma-group tail as a standalone media rule', () => {
    const selector = '.chat-inline-video__media'
    const group = `.image-task-card__preview,\n${selector} { border-radius: 0; }`
    expect(rule(selector, group)).toBe('')
    expect(rule(selector, `${group}\n${selector} { width: var(--chat-media-width); }`)).toContain(
      'width: var(--chat-media-width);',
    )
  })

  it('ignores commented-out rules and treats attribute selector punctuation literally', () => {
    const selector = '.chat-inline-video[data-detached-controls="true"]'
    const stylesheet = `/*\n${selector} { width: 999px; }\n*/\n${selector} { width: 180px; }`
    expect(rule(selector, stylesheet)).toContain('width: 180px;')
    expect(rule(selector, stylesheet)).not.toContain('999px')
  })
})

describe('inline Chat video small-media controls', () => {
  it.each([
    [6000, 100, false],
    [100, 6000, true],
    [16, 16, true],
  ])('retains the %sx%s media box and places result actions outside its clipping area', (width, height, detached) => {
    const markup = renderToStaticMarkup(
      <InlineChatVideoPlayer
        taskId="exact-video-task"
        src="hoodmagic-media://artifact/exact-video-task"
        language="en"
        dimensions={{ width, height }}
        resultActions={<button type="button">Exact result menu</button>}
        onOpenPreview={vi.fn()}
      />,
    )
    expect(markup).toContain('data-actions-placement="adjacent"')
    expect(markup).toContain(`data-detached-controls="${detached}"`)
    expect(markup).toMatch(/<\/video><\/div><div class="generation-media-actions"/u)
    expect(markup).toContain('aria-label="Open preview"')
    expect(markup).toContain('aria-label="Video volume"')
    expect(markup).toContain('aria-label="Video playback position"')
    expect(rule('.chat-inline-video__media')).toContain('width: var(--chat-media-width);')
    expect(rule('.chat-inline-video__media')).toContain('background: transparent;')
    expect(rule('.chat-inline-video[data-detached-controls="true"]')).toContain('width: 180px;')
    expect(rule('.chat-inline-video__control-row')).toContain('flex-wrap: nowrap;')
  })

  it('keeps two non-wrapping control rows without reducing hit targets or the time font', () => {
    expect(rule('.chat-inline-video__control-row')).toContain('flex-wrap: nowrap;')
    expect(rule('.chat-inline-video__control-row')).toContain('gap: 2px;')
    expect(rule('.chat-inline-video__time')).toContain('flex: 1 1 auto;')
    expect(rule('.chat-inline-video__time')).toContain('min-width: 0;')
    expect(rule('.chat-inline-video__time')).toContain('text-overflow: ellipsis;')
    expect(rule('.chat-inline-video__time')).toContain('font-size: 12px;')
    expect(rule('.chat-inline-video__button')).toContain('width: 32px;')
    expect(rule('.chat-inline-video__button')).toContain('height: 32px;')
    expect(rule('.chat-inline-video__controls')).toContain('padding: 4px 6px;')
  })

  it('preserves a Main-issued recovery locator without deriving a new source identity or query', () => {
    const src = 'hoodmagic-media://artifact/exact-video-task?recovery=550e8400-e29b-41d4-a716-446655440000'
    const markup = renderToStaticMarkup(
      <InlineChatVideoPlayer taskId="exact-video-task" src={src} language="en" onOpenPreview={vi.fn()} />,
    )
    expect(markup).toContain(`src="${src}"`)
    expect(markup).toContain('data-player-id="chat-video:exact-video-task:')
    expect(source).not.toContain('randomUUID')
    expect(source).not.toContain('new URL(')
    // This is DTO forwarding only, not a Chromium failed-resource recovery proof.
    expect(source).toContain('}, [src, playerId])')
  })
})
