import type { JsonObject } from '@hoodmagic/generation-core'

import type { TextProviderGatewayResult } from './TextProviderGateway'

export type DecodedTextGenerationResponse = Readonly<{
  text: string
  model: string
  metadata: JsonObject
}>

const safeText = (value: string, label: string, maximum: number): string => {
  if (!value.trim()) throw new Error(`${label} is empty.`)
  if (value.length > maximum) throw new Error(`${label} exceeds ${maximum} characters.`)
  return value
}

export class TextResponseDecoder {
  constructor(private readonly maximumCharacters = 1_000_000) {}

  decode(result: TextProviderGatewayResult): DecodedTextGenerationResponse {
    const text = safeText(result.text, 'Text provider output', this.maximumCharacters)
    const model = safeText(result.model, 'Text provider model', 512)
    const metadata: JsonObject = Object.freeze({
      model,
      charCount: text.length,
      ...(result.requestId?.trim() ? { requestId: result.requestId.trim().slice(0, 256) } : {}),
      ...(result.usage ? { usage: result.usage, ...(result.usageCompleteness ? { usageCompleteness: result.usageCompleteness } : {}) } : {}),
      ...(result.effectiveConfiguration ? { effectiveConfiguration: result.effectiveConfiguration } : {}),
      warnings: result.warnings.map((warning) => Object.freeze({ code: warning.code, message: warning.message })),
    })
    return Object.freeze({ text, model, metadata })
  }
}
