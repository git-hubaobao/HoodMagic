import { describe, expect, it } from 'vitest'
import { diagnosticLatency, diagnosticNumber, diagnosticState, diagnosticTime } from './DiagnosticsSettingsPanelPresentation'

describe('diagnostic presentation preserves measurement semantics', () => {
  it.each(['zh', 'en'] as const)('distinguishes absent samples from a measured zero in %s', (language) => {
    const summary = { count: 0, totalMs: 0, minMs: 0, averageMs: 0, maxMs: 0 }
    expect(diagnosticLatency(summary, language).average).toBe(language === 'zh' ? '暂无样本' : 'No samples')
    expect(diagnosticLatency({ ...summary, count: 1 }, language).average).toBe('0')
    expect(diagnosticLatency(summary, language).maximum).toBe('—')
  })
  it('does not imply healthy state from unknown or unexposed diagnostics', () => {
    expect(diagnosticState('not_exposed', 'zh')).toContain('不能判断')
    expect(diagnosticState('not_exposed', 'en')).toContain('cannot be determined')
    expect(diagnosticState('unavailable', 'zh')).toContain('未完成检查')
    expect(diagnosticState('future_state', 'en')).toBe('Unknown / unavailable')
    expect(diagnosticState('ok', 'zh')).toBe('检查通过')
  })
  it('formats valid dates and numbers but keeps missing or invalid values unknown', () => {
    expect(diagnosticNumber(1024 ** 2 / 1024 ** 2, 'zh', 1)).toBe('1')
    expect(diagnosticNumber(1234.25, 'en', 1)).toBe('1,234.3')
    expect(diagnosticNumber(Number.NaN, 'en')).toBe('Unknown / unavailable')
    expect(diagnosticNumber(undefined, 'zh')).toBe('未知 / 暂不可用')
    expect(diagnosticTime(undefined, 'en')).toBe('Unknown / unavailable')
    expect(diagnosticTime('invalid date', 'zh')).toBe('未知 / 暂不可用')
    expect(diagnosticTime('2026-10-01T00:00:00.000Z', 'en')).not.toContain('T00:')
  })
})
