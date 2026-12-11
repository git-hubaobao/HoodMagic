import { describe, expect, it } from 'vitest'

import type { MediaCatalogDefaults, MediaTextModelConfig } from './types'

describe('text media catalog contracts', () => {
  it('carries explicit request capabilities and a selectable default', () => {
    const model: MediaTextModelConfig = {
      id: 'text-model-1',
      providerId: 'provider-1',
      mediaKind: 'text',
      label: 'Writer',
      upstreamModel: 'writer-v1',
      protocol: 'openai-llm',
      enabled: true,
      capabilities: {
        textToText: true,
        tokenParameter: 'max_completion_tokens',
        supportsTemperature: false,
        maxInputChars: 32_000,
      },
    }
    const defaults: MediaCatalogDefaults = { defaultTextModelId: model.id }

    expect(model.capabilities).toEqual({
      textToText: true,
      tokenParameter: 'max_completion_tokens',
      supportsTemperature: false,
      maxInputChars: 32_000,
    })
    expect(defaults.defaultTextModelId).toBe(model.id)
  })
})
