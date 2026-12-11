import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CanonicalTaskDetails as Details } from '../../../../shared/usage/canonicalTaskDetails'
import { usageFixtureRecord } from '../../../../shared/usage/canonicalUsageFixtures'
import { CanonicalTaskDetails } from './CanonicalTaskDetails'

const record = usageFixtureRecord('current', {
  mediaKind: 'audio',
  status: 'failed',
  modelLabelSnapshot: 'Original model snapshot',
  providerLabelSnapshot: 'Original provider snapshot',
})
const details: Details = {
  record,
  prompt: 'Frozen submitted content',
  lyrics: 'Saved lyrics',
  parameters: [
    { key: 'duration', value: 5 },
    { key: 'generateAudio', value: false },
    { key: 'seed', value: 0 },
  ],
  outputs: [
    { outputIndex: 0, state: 'save_failed', durationSeconds: 4.75 },
    { outputIndex: 1, state: 'missing', width: 1080, height: 1920 },
  ],
  error: { code: 'audio_result_save_failed', recoveryAvailable: true },
  failedOutputCount: 1,
  attempts: [record, usageFixtureRecord('previous', { ...record, attemptId: 'previous', status: 'succeeded' })],
  attemptsTruncated: false,
}
const render = (language: 'zh' | 'en') =>
  renderToStaticMarkup(createElement(CanonicalTaskDetails, { details, language, onSelectAttempt: () => {} }))

describe('actual task history read-only product details', () => {
  it('shows requested values separately from actual facts, original snapshots, saving failures and older attempts', () => {
    const markup = render('en')
    for (const text of [
      'Read-only task details',
      'Frozen submitted content',
      'Original model snapshot',
      'Original provider snapshot',
      'Requested duration',
      'Actual duration',
      '4.75 s',
      '1080 × 1920 px',
      'Local saving failed',
      'Original missing',
      'Attempts',
      'Off',
      '>0<',
    ])
      expect(markup).toContain(text)
    expect(markup).toContain('data-task-details-attempt="current"')
    expect(markup).toContain('aria-current="true"')
    expect(markup).not.toMatch(/<input|<textarea|<select|contenteditable/u)
  })
  it('maintains equivalent Chinese content and does not replace real facts with requested values', () => {
    const markup = render('zh')
    for (const text of [
      '只读任务详情',
      '请求时长',
      '实际时长',
      '4.75 秒',
      '本地保存失败',
      '原件缺失',
      '尝试记录',
      '关闭',
      '歌词',
    ])
      expect(markup).toContain(text)
    expect(markup).not.toContain('Actual duration')
  })
  it('states unavailable output facts explicitly without falling back to requested dimensions', () => {
    const markup = renderToStaticMarkup(
      createElement(CanonicalTaskDetails, {
        details: {
          ...details,
          record: { ...record, mediaKind: 'video' },
          outputs: [{ outputIndex: 0, state: 'saved' }],
        },
        language: 'en',
        onSelectAttempt: () => {},
      }),
    )
    expect(markup).toContain('Actual dimensions')
    expect(markup).toContain('Not provided')
    expect(markup).toContain('Local original saved')
    expect(markup).not.toContain('1080 × 1920')
  })
})
