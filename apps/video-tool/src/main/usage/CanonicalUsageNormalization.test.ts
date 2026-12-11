import { describe, expect, it } from 'vitest'
import { normalizeChatCompletionUsage, normalizeProviderUsage } from './CanonicalUsageNormalization'

describe('protocol-scoped usage normalization', () => {
  it('only accepts declared safe non-negative counters, preserving explicit zero', () => {
    expect(normalizeChatCompletionUsage({ prompt_tokens: 0, completion_tokens: 9, total_tokens: 9, credentials: 123, nested: { total_tokens: 900 } })).toEqual({ prompt_tokens: 0, completion_tokens: 9, total_tokens: 9 })
    for (const value of [-1, Infinity, NaN, 3.5, Number.MAX_SAFE_INTEGER + 1, '10']) expect(normalizeChatCompletionUsage({ total_tokens: value })).toBeUndefined()
  })
  it('keeps OpenAI image input/output separate and never adds them to the reported total', () => {
    const metrics = normalizeProviderUsage({ contract: 'openai-images', payload: { usage: { input_tokens: 30, output_tokens: 20, total_tokens: 50, cost: 100 } }, receiptRevision: 'receipt' })
    expect(metrics.map((metric) => [metric.name, metric.value])).toEqual([['input_tokens', 30], ['output_tokens', 20], ['total_tokens', 50]])
    expect(metrics.every((metric) => metric.evidence.kind === 'reported')).toBe(true)
  })
  it('does not infer a total from Gemini candidates or double-count cached/thinking tokens', () => {
    const metrics = normalizeProviderUsage({ contract: 'gemini-generate-content', payload: { usageMetadata: { promptTokenCount: 30, cachedContentTokenCount: 20, candidatesTokenCount: 15, thoughtsTokenCount: 5, totalTokenCount: 50 } }, receiptRevision: 'receipt' })
    expect(metrics.find((metric) => metric.name === 'output_tokens')).toMatchObject({ value: 15, completeness: 'partial' })
    expect(metrics.find((metric) => metric.name === 'total_tokens')).toMatchObject({ value: 50, completeness: 'complete' })
    expect(metrics).toHaveLength(3)
  })
  it('does not guess a provider contract or convert audio native units into Tokens', () => {
    const payload = { extra_info: { usage_characters: 120, audio_length: 2000, tokens: 999 }, usage: { total: 999 } }
    expect(normalizeProviderUsage({ contract: 'minimax-speech', payload, receiptRevision: 'receipt' }).map((metric) => [metric.name, metric.value])).toEqual([['characters', 120], ['audio_duration_ms', 2000]])
    expect(normalizeProviderUsage({ contract: 'chat-completions', payload, receiptRevision: 'receipt' })).toEqual([])
  })
})
