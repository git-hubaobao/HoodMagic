import { describe, expect, it } from 'vitest'

import {
  createDefaultLegacyVideoToolSettings,
  isVideoProviderType,
  sanitizeLegacyVideoToolSettings,
} from './videoToolDataDefaults'

describe('legacy video settings MiniMax compatibility', () => {
  it('adds an unselected MiniMax configuration without changing established provider defaults', () => {
    const settings = createDefaultLegacyVideoToolSettings()

    expect(settings.activeProvider).toBe('hoodmagic')
    expect(settings.providers.hoodmagic).toMatchObject({
      defaultResolution: '720p',
      defaultDuration: 5,
    })
    expect(settings.providers.minimax).toMatchObject({
      provider: 'minimax',
      baseUrl: 'https://api.minimax.cn',
      defaultModel: 'MiniMax-H3',
      defaultResolution: '768p',
      defaultRatio: '16:9',
      defaultDuration: 5,
      models: [],
    })
  })

  it('retains an existing MiniMax provider configuration and model scope during sanitization', () => {
    const settings = sanitizeLegacyVideoToolSettings({
      activeProvider: 'minimax',
      providers: {
        minimax: {
          baseUrl: 'https://relay.example.test/minimax',
          apiKey: 'configured-key',
          defaultModel: 'MiniMax-H3-Max',
          defaultResolution: '2k',
          defaultRatio: '21:9',
          defaultDuration: 12,
          generateAudio: false,
          enableWebSearch: false,
          models: [
            {
              id: 'MiniMax-H3-Max',
              provider: 'minimax',
              supports1080p: false,
              supportsWebSearch: false,
              supportsReturnLastFrame: false,
              durationMin: 5,
              durationMax: 15,
              allowSmartDuration: false,
            },
          ],
        },
      },
    })

    expect(isVideoProviderType('minimax')).toBe(true)
    expect(settings.activeProvider).toBe('minimax')
    expect(settings.providers.minimax).toMatchObject({
      provider: 'minimax',
      baseUrl: 'https://relay.example.test/minimax',
      defaultModel: 'MiniMax-H3-Max',
      defaultResolution: '2k',
      defaultRatio: '21:9',
      defaultDuration: 12,
      models: [expect.objectContaining({ id: 'MiniMax-H3-Max', provider: 'minimax' })],
    })
  })
})
