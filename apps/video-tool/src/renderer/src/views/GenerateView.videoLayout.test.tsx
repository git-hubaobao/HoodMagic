import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { getVideoFrameAspectRatio, getVideoFrameMaxWidth } from './GenerateView'

const videoMessageSource = readFileSync(
  new URL('../components/generation/VideoTaskMessage.tsx', import.meta.url),
  'utf8',
)
const polish = readFileSync(new URL('../polish.css', import.meta.url), 'utf8')
const compact = readFileSync(
  new URL('../components/generation/generation-message-compact.css', import.meta.url),
  'utf8',
)
const playerSource = readFileSync(
  new URL('../components/generation/InlineChatVideoPlayer.tsx', import.meta.url),
  'utf8',
)

const lastRuleBody = (css: string, selector: string): string => {
  const marker = `${selector} {`
  const ruleStart = css.lastIndexOf(marker)
  if (ruleStart < 0) return ''
  const bodyStart = ruleStart + marker.length
  const bodyEnd = css.indexOf('}', bodyStart)
  return bodyEnd < 0 ? '' : css.slice(bodyStart, bodyEnd)
}

describe('video chat result layout', () => {
  it.each([
    ['16:9', '16 / 9', 480],
    ['9:16', '9 / 16', 180],
    ['1:1', '1 / 1', 288],
    ['4:3', '4 / 3', 427],
    ['3:4', '3 / 4', 240],
    ['21:9', '21 / 9', 480],
  ] as const)('maps the %s output ratio to a bounded %s frame', (ratio, aspectRatio, maxWidth) => {
    expect(getVideoFrameAspectRatio(ratio)).toBe(aspectRatio)
    expect(getVideoFrameMaxWidth(ratio)).toBe(maxWidth)
  })

  it('uses adaptive output dimensions and falls back safely', () => {
    expect(getVideoFrameAspectRatio('adaptive', { width: 1080, height: 1920 })).toBe('1080 / 1920')
    expect(getVideoFrameMaxWidth('adaptive', { width: 1080, height: 1920 })).toBe(180)
    expect(getVideoFrameAspectRatio(undefined)).toBe('16 / 9')
    expect(getVideoFrameAspectRatio('adaptive', { width: 0, height: 1920 })).toBe('16 / 9')
    expect(getVideoFrameAspectRatio('16:9', { width: 1080, height: 1920 })).toBe('1080 / 1920')
    expect(getVideoFrameMaxWidth('16:9', { width: 1080, height: 1920 })).toBe(180)
    expect(getVideoFrameMaxWidth('adaptive', { width: 120, height: 80 })).toBe(120)
  })

  it('uses one left-aligned message column with natural media boxes and horizontal image results', () => {
    const message = lastRuleBody(compact, '.generation-message-entry[data-compact-message]')
    const player = lastRuleBody(compact, '.chat-inline-video')
    const gallery = lastRuleBody(compact, '.generation-message-entry[data-compact-message] .image-task-card__outputs')
    const video = lastRuleBody(compact, '.generation-message-entry[data-compact-message] .chat-inline-video .video-preview')
    expect(message).toContain('padding: 0;')
    expect(message).toContain('gap: 8px;')
    expect(message).toContain('background: transparent;')
    expect(player).toContain('align-self: flex-start;')
    expect(player).toContain('width: var(--chat-media-width);')
    expect(player).toContain('margin: 0;')
    expect(video).toContain('height: 100%;')
    expect(video).toContain('object-fit: contain;')
    expect(video).toContain('background: transparent;')
    expect(gallery).toContain('flex-wrap: nowrap;')
    expect(gallery).toContain('overflow-x: auto;')
    expect(lastRuleBody(compact, '.generation-date-group .generation-date-group__entries')).toContain('gap: 24px;')
    expect(lastRuleBody(polish, '.generation-message-entry')).toBe('')
    expect(compact).not.toContain('align-self: center;')
  })

  it('keeps pending video in the compact slot and preserves original ratio and contain media', () => {
    const placeholderRule = lastRuleBody(
      compact,
      '.generation-message-entry[data-compact-message] > :is(.video-placeholder, .image-task-card__empty)',
    )

    expect(videoMessageSource).toContain('data-video-ratio={task.request?.ratio}')
    expect(videoMessageSource).toContain('className="video-placeholder"')
    expect(placeholderRule).toContain('min-height: 64px;')
    expect(placeholderRule).toContain('width: min(480px, 100%);')
    expect(placeholderRule).toContain('background: var(--surface-1);')
    expect(compact).toMatch(/\.video-preview\s*\{[^}]*object-fit:\s*contain;/u)
    expect(videoMessageSource).toContain('src={videoSrc}')
    expect(playerSource).toContain('src={src}')
    expect(playerSource).toContain('video.videoWidth')
    expect(playerSource).toContain('video.videoHeight')
    // The generic non-Chat placeholder is still used by other surfaces. Chat
    // owns the more-specific override and must not inherit its horizontal box.
    expect(placeholderRule).toContain('aspect-ratio: auto;')
    expect(placeholderRule).toContain('max-height: none;')
  })

  it('does not render stale task errors for succeeded videos', () => {
    expect(videoMessageSource).toMatch(/task\.error\s*&&\s*task\.status\s*!==\s*["']succeeded["']/u)
  })
})
