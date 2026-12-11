// V4 text parser for migration and read-only historical records only.
import type { MediaTextModelConfig } from '@hoodmagic/image-core'

export const sanitizeTextMediaModel = (
  record: Record<string, unknown>,
  capabilities: Record<string, unknown>,
  common: Pick<MediaTextModelConfig, 'id' | 'providerId' | 'label' | 'upstreamModel' | 'enabled'>,
): MediaTextModelConfig | undefined => {
  if (record.mediaKind !== 'text' || record.protocol !== 'openai-llm') return undefined
  if (typeof capabilities.textToText !== 'boolean') return undefined
  const tokenParameter = capabilities.tokenParameter
  const supportsTemperature = capabilities.supportsTemperature
  const supportsImageInput = capabilities.supportsImageInput
  const maxInputChars = capabilities.maxInputChars
  return {
    ...common,
    mediaKind: 'text',
    protocol: 'openai-llm',
    capabilities: {
      textToText: capabilities.textToText,
      tokenParameter:
        tokenParameter === 'max_tokens' || tokenParameter === 'max_completion_tokens'
          ? tokenParameter
          : 'max_completion_tokens',
      supportsTemperature: typeof supportsTemperature === 'boolean' ? supportsTemperature : false,
      ...(supportsImageInput === true ? { supportsImageInput: true } : {}),
      ...(typeof maxInputChars === 'number' && Number.isSafeInteger(maxInputChars) && maxInputChars > 0
        ? { maxInputChars }
        : {}),
    },
  }
}
