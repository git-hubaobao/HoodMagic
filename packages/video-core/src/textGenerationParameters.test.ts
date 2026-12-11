import { describe, expect, it } from 'vitest'
import { effectiveTextParameters, resolveTextExecutionParameters } from './textGenerationParameters'

describe('effective text output parameters', () => {
  it('shares visible defaults and omits unsupported sampling', () => {
    expect(effectiveTextParameters({})).toEqual({ maxTokens: 4096, temperature: 0.7 })
    expect(effectiveTextParameters({}, { maxOutputTokens: 32768, defaultMaxTokens: 32768, includesReasoningTokens: true, supportsTemperature: false })).toEqual({ maxTokens: 32768 })
    expect(effectiveTextParameters({ maxTokens: 200 }, { maxOutputTokens: 32768, defaultMaxTokens: 32768, supportsTemperature: false })).toEqual({ maxTokens: 200 })
  })
  it.each([0, -1, 1.5, NaN, Infinity, 32769, 128000])('rejects illegal new request budget %s', maxTokens => {
    expect(() => effectiveTextParameters({ maxTokens }, undefined, true)).toThrow()
  })
  it('normalizes historical display without changing the stored explicit value', () => {
    const saved = { maxTokens: 128000, temperature: 1 }
    expect(effectiveTextParameters(saved, { maxOutputTokens: 1500 })).toEqual({ maxTokens: 1500, temperature: 1 })
    expect(saved.maxTokens).toBe(128000)
    expect(() => effectiveTextParameters(saved, { maxOutputTokens: 1500 }, true)).toThrow()
  })
  it('bounds legal saved preferences without raising smaller explicit budgets or mutating defaults', () => {
    const preference = { maxTokens: 4096, temperature: 0.4 }
    expect(resolveTextExecutionParameters(preference, { maxOutputTokens: 1500, supportsTemperature: false })).toEqual({ maxTokens: 1500 })
    expect(resolveTextExecutionParameters(preference, { maxOutputTokens: 900 })).toEqual({ maxTokens: 900, temperature: 0.4 })
    expect(resolveTextExecutionParameters(preference)).toEqual(preference)
    expect(resolveTextExecutionParameters({ maxTokens: 1024 }, { maxOutputTokens: 1500, defaultMaxTokens: 32768 })).toEqual({ maxTokens: 1024, temperature: 0.7 })
    expect(resolveTextExecutionParameters({}, { maxOutputTokens: 1500, defaultMaxTokens: 32768, supportsTemperature: false })).toEqual({ maxTokens: 1500 })
    expect(preference).toEqual({ maxTokens: 4096, temperature: 0.4 })
    expect(() => effectiveTextParameters({ maxTokens: 4096 }, { maxOutputTokens: 1500 }, true)).toThrow()
  })
  it.each([0, -1, 1.5, NaN, Infinity, 32769, 128000, '4096', null])('rejects illegal saved preference %s before applying a smaller ceiling', maxTokens => {
    expect(() => resolveTextExecutionParameters({ maxTokens }, { maxOutputTokens: 1500 })).toThrowError(expect.objectContaining({ code: 'text_parameter_invalid' }))
  })
  it.each([-0.1, 2.1, NaN, Infinity, '0.4', null])('rejects illegal sampling %s even for fixed-sampling models', temperature => {
    expect(() => resolveTextExecutionParameters({ maxTokens: 4096, temperature }, { maxOutputTokens: 1500, supportsTemperature: false })).toThrowError(expect.objectContaining({ code: 'text_parameter_invalid' }))
  })
})
