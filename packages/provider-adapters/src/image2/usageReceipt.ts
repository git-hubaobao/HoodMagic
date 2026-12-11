import type { Image2RequestOptions, Image2UsageReceipt } from './types'

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
/** Only declared usage counters cross the adapter callback. Images, prompts and raw responses never do. */
export async function captureImageUsage(contract: Image2UsageReceipt['contract'], payload: unknown, options: Image2RequestOptions): Promise<void> {
  if (!options.onUsage) return
  const field = contract === 'gemini-generate-content' ? 'usageMetadata' : 'usage'
  const source = record(record(payload)[field])
  const keys = contract === 'openai-images' ? ['input_tokens', 'output_tokens', 'total_tokens']
    : contract === 'ark-images' ? ['generated_images', 'output_tokens', 'total_tokens']
      : contract === 'gemini-interactions' ? ['total_input_tokens', 'total_output_tokens', 'total_tokens']
        : ['promptTokenCount', 'candidatesTokenCount', 'thoughtsTokenCount', 'totalTokenCount']
  const safe: Record<string, number> = {}
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) safe[key] = value
  }
  if (Object.keys(safe).length) await options.onUsage(Object.freeze({ contract, payload: Object.freeze({ [field]: Object.freeze(safe) }) }))
}
