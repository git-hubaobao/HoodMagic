import type { CanonicalUsageMetric, UsageMetricName } from '../../shared/usage/canonicalUsageTypes'

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** These are protocol fields, not arbitrary numeric keys from a provider payload. */
export function normalizeChatCompletionUsage(value: unknown): Readonly<Record<string, number>> | undefined {
  if (!object(value)) return undefined
  const result: Record<string, number> = {}
  for (const name of ['prompt_tokens', 'completion_tokens', 'total_tokens'] as const) if (count(value[name])) result[name] = value[name]
  return Object.keys(result).length ? Object.freeze(result) : undefined
}

export function normalizeResponsesUsage(value: unknown): Readonly<Record<string, number>> | undefined {
  if (!object(value)) return undefined
  const result: Record<string, number> = {}
  for (const name of ['input_tokens', 'output_tokens', 'total_tokens'] as const) {
    if (count(value[name])) result[name] = value[name]
  }
  return Object.keys(result).length ? Object.freeze(result) : undefined
}

export type ProviderUsageContract = 'chat-completions' | 'responses' | 'openai-images' | 'gemini-generate-content' | 'gemini-interactions' | 'ark-images' | 'ark-video' | 'legacy-video' | 'minimax-speech' | 'minimax-music'

/** The caller identifies its already-decoded protocol. No guessing from a model name or URL. */
export function normalizeProviderUsage(input: Readonly<{
  contract: ProviderUsageContract
  payload: unknown
  receiptRevision: string
  completeness?: 'complete' | 'partial'
}>): readonly CanonicalUsageMetric[] {
  if (!object(input.payload)) return []
  const metrics: CanonicalUsageMetric[] = []
  const completeness = input.completeness ?? 'complete'
  const add = (name: UsageMetricName, value: unknown, sourcePath: string, quality = completeness) => {
    if (count(value)) metrics.push(Object.freeze({ name, value, completeness: quality, evidence: Object.freeze({ kind: 'reported' as const, sourcePath, receiptRevision: input.receiptRevision }) }))
  }
  const payload = input.payload
  if (input.contract === 'chat-completions' || input.contract === 'responses' || input.contract === 'openai-images') {
    if (!object(payload.usage)) return []
    const usage = payload.usage
    if (input.contract === 'chat-completions') {
      add('input_tokens', usage.prompt_tokens, 'usage.prompt_tokens')
      add('output_tokens', usage.completion_tokens, 'usage.completion_tokens')
    } else if (input.contract === 'responses') {
      add('input_tokens', usage.input_tokens, 'usage.input_tokens')
      add('output_tokens', usage.output_tokens, 'usage.output_tokens')
    } else {
      add('input_tokens', usage.input_tokens, 'usage.input_tokens')
      add('output_tokens', usage.output_tokens, 'usage.output_tokens')
    }
    add('total_tokens', usage.total_tokens, 'usage.total_tokens')
  } else if (input.contract === 'gemini-generate-content') {
    if (!object(payload.usageMetadata)) return []
    const usage = payload.usageMetadata
    add('input_tokens', usage.promptTokenCount, 'usageMetadata.promptTokenCount')
    // Candidate tokens do not encompass thinking tokens. Keep the exact field and do not fabricate a total.
    add('output_tokens', usage.candidatesTokenCount, 'usageMetadata.candidatesTokenCount', usage.thoughtsTokenCount === 0 ? completeness : 'partial')
    add('total_tokens', usage.totalTokenCount, 'usageMetadata.totalTokenCount')
  } else if (input.contract === 'gemini-interactions') {
    if (!object(payload.usage)) return []
    add('input_tokens', payload.usage.total_input_tokens, 'usage.total_input_tokens')
    add('output_tokens', payload.usage.total_output_tokens, 'usage.total_output_tokens')
    add('total_tokens', payload.usage.total_tokens, 'usage.total_tokens')
  } else if (input.contract === 'ark-images' || input.contract === 'ark-video') {
    if (!object(payload.usage)) return []
    if (input.contract === 'ark-images') add('image_count', payload.usage.generated_images, 'usage.generated_images')
    if (input.contract === 'ark-images') add('output_tokens', payload.usage.output_tokens, 'usage.output_tokens')
    else add('output_tokens', payload.usage.completion_tokens, 'usage.completion_tokens')
    add('total_tokens', payload.usage.total_tokens, 'usage.total_tokens')
  } else if (input.contract === 'legacy-video') {
    if (!object(payload.usage)) return []
    add('output_tokens', payload.usage.completionTokens, 'legacy.video.usage.completionTokens')
    add('total_tokens', payload.usage.totalTokens, 'legacy.video.usage.totalTokens')
  } else if (input.contract === 'minimax-speech') {
    if (!object(payload.extra_info)) return []
    add('characters', payload.extra_info.usage_characters, 'extra_info.usage_characters')
    add('audio_duration_ms', payload.extra_info.audio_length, 'extra_info.audio_length')
  } else if (input.contract === 'minimax-music') {
    if (!object(payload.extra_info)) return []
    // The current official page exposes this field in an example without a unit definition.
    // Do not infer milliseconds from the magnitude of an example.
    if (count(payload.extra_info.music_duration)) metrics.push({ name: 'audio_duration_ms', value: null, completeness: 'unknown', evidence: { kind: 'unavailable', reason: 'music_duration_unit_not_verified' } })
  }
  return Object.freeze(metrics)
}
