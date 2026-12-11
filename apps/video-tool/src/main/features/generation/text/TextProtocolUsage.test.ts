import { describe, expect, it } from 'vitest'
import {
  normalizeChatCompletionUsage,
  normalizeProviderUsage,
  normalizeResponsesUsage,
} from '../../../usage/CanonicalUsageNormalization'

describe('Chat and Responses usage contracts', () => {
  it.each([
    [
      'chat-completions',
      { prompt_tokens: 0, completion_tokens: 8, total_tokens: 8 },
      ['usage.prompt_tokens', 'usage.completion_tokens', 'usage.total_tokens'],
    ],
    [
      'responses',
      { input_tokens: 0, output_tokens: 8, total_tokens: 8 },
      ['usage.input_tokens', 'usage.output_tokens', 'usage.total_tokens'],
    ],
  ] as const)('normalizes %s only from its declared counters with safe evidence', (contract, usage, sourcePaths) => {
    const metrics = normalizeProviderUsage({
      contract,
      payload: { usage: { ...usage, credentials: 999, output_tokens_details: { reasoning_tokens: 3 } } },
      receiptRevision: 'fixture-v1',
      completeness: 'partial',
    })
    expect(metrics.map((metric) => [metric.name, metric.value])).toEqual([
      ['input_tokens', 0],
      ['output_tokens', 8],
      ['total_tokens', 8],
    ])
    expect(metrics.map((metric) => (metric.evidence.kind === 'reported' ? metric.evidence.sourcePath : ''))).toEqual(
      sourcePaths,
    )
    expect(metrics.every((metric) => metric.completeness === 'partial')).toBe(true)
    expect(JSON.stringify(metrics)).not.toContain('credentials')
    expect(JSON.stringify(metrics)).not.toContain('reasoning_tokens')
  })

  it('does not infer missing totals, treat absence as zero, or mix the two protocol contracts', () => {
    expect(normalizeResponsesUsage({ input_tokens: 3, output_tokens: 5 })).toEqual({
      input_tokens: 3,
      output_tokens: 5,
    })
    expect(normalizeResponsesUsage(undefined)).toBeUndefined()
    expect(normalizeChatCompletionUsage(undefined)).toBeUndefined()
    expect(normalizeResponsesUsage({ prompt_tokens: 3, completion_tokens: 5 })).toBeUndefined()
    expect(normalizeChatCompletionUsage({ input_tokens: 3, output_tokens: 5 })).toBeUndefined()
    for (const value of [-1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '8']) {
      expect(
        normalizeResponsesUsage({ input_tokens: value, output_tokens: value, total_tokens: value }),
      ).toBeUndefined()
    }
  })
})
