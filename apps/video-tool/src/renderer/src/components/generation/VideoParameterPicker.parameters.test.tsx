import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { type VideoParameterCapabilities, VideoParameterPicker } from './VideoParameterPicker'

const capabilities: VideoParameterCapabilities = {
  supportedRatios: ['adaptive', '16:9', '9:16'],
  supportedResolutions: ['720p', '1080p'],
  durationMin: 4,
  durationMax: 12,
  allowSmartDuration: true,
}

const render = (props: Partial<Parameters<typeof VideoParameterPicker>[0]> = {}) => {
  const onChange = vi.fn()
  const markup = renderToStaticMarkup(
    createElement(VideoParameterPicker, {
      aspectRatio: '9:16',
      resolution: '720p',
      duration: 5,
      capabilities,
      onChange,
      ...props,
    }),
  )
  return { markup, onChange }
}

describe('video parameter field summaries', () => {
  it.each([
    { missingFields: [], summary: '9:16 · 720P · 5秒' },
    { missingFields: ['generateAudio'], summary: '9:16 · 720P · 5秒' },
    { missingFields: ['generateAudio', 'watermark'], summary: '9:16 · 720P · 5秒' },
    { missingFields: ['ratio'], summary: '比例待选 · 720P · 5秒' },
    { missingFields: ['resolution'], summary: '9:16 · 分辨率待选 · 5秒' },
    { missingFields: ['duration'], summary: '9:16 · 720P · 时长待选' },
    {
      missingFields: ['ratio', 'resolution', 'duration', 'generateAudio'],
      summary: '比例待选 · 分辨率待选 · 时长待选',
    },
  ])('renders $summary without hiding recorded fields', ({ missingFields, summary }) => {
    const { markup, onChange } = render({ missingFields, needsConfiguration: missingFields.length > 0 })
    expect(markup).toContain(summary)
    expect(markup).not.toContain('设置参数</button>')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps a real legal automatic ratio and duration rather than treating their sentinels as absent', () => {
    expect(render({ aspectRatio: 'adaptive', duration: -1 }).markup).toContain('自动 · 720P · 自动')
  })

  it('does not disguise a recorded explicit ratio as legal automatic source-following intent', () => {
    const { markup } = render({
      operation: 'first_frame',
      capabilities: { ...capabilities, inputRules: { frameRatioAdaptive: true } },
    })
    expect(markup).toContain('比例待选 · 720P · 5秒')
  })

  it('uses field-level pending labels in English without renaming the ordinary control', () => {
    const { markup } = render({ chinese: false, missingFields: ['ratio', 'duration'], needsConfiguration: true })
    expect(markup).toContain('Aspect ratio pending · 720P · Duration pending')
    expect(markup).toContain('aria-label="Video parameters:')
    expect(markup).not.toContain('Set parameters')
  })

  it.each(['edit', 'extend'] as const)(
    'preserves the applicable %s summary without inventing a third setting',
    (operation) => {
      const { markup } = render({
        operation,
        aspectRatio: 'adaptive',
        duration: -1,
        capabilities: {
          ...capabilities,
          inputRules: { operationRatioFollowsSource: { edit: true, extend: true }, editDurationFollowsSource: true },
        },
        missingFields: ['watermark'],
        needsConfiguration: true,
      })
      expect(markup).toContain('自动 · 720P</button>')
      expect(markup).not.toContain('时长待选')
    },
  )
})
