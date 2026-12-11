import { describe, expect, it } from 'vitest'

import {
  createDefaultVideoToolData,
  reconcileMediaCatalogDefaults,
  sanitizeMediaProviderProfiles,
  sanitizeVideoToolData,
  toSafeMediaProviderProfiles,
} from './index'

const speechProvider = () => ({
  id: 'speech-provider-1',
  name: 'Speech relay',
  baseUrl: 'https://speech.example.test/v1',
  credentialId: 'speech-credential-1',
  enabled: true,
  modelConfigs: [
    {
      id: 'speech-model-1',
      providerId: 'speech-provider-1',
      mediaKind: 'audio',
      label: '  TTS 1  ',
      upstreamModel: '  tts-1  ',
      protocol: 'openai-speech',
      enabled: true,
      capabilities: {
        operation: 'text_to_speech',
        voices: [' alloy ', 'verse', 'alloy'],
        formats: ['mp3', 'wav'],
        supportsSpeed: true,
        speedRange: { min: 0.25, max: 4 },
        maxInputChars: 4096,
        supportsStreaming: true,
        languages: [' en ', 'zh', 'en'],
      },
    },
  ],
})

const doubaoProvider = () => ({
  id: 'doubao-provider-1',
  name: 'Doubao audio',
  baseUrl: 'https://openspeech.bytedance.com',
  credentialId: 'doubao-credential-1',
  enabled: true,
  modelConfigs: [
    {
      id: 'doubao-seed-audio-1',
      providerId: 'doubao-provider-1',
      mediaKind: 'audio',
      label: ' Seed Audio ',
      upstreamModel: ' seed-audio-1.0 ',
      protocol: 'volcengine-audio-generation',
      enabled: true,
      capabilities: {
        operation: 'audio_generation',
        maxInputChars: 3000,
        maxOutputDurationSeconds: 120,
        referencePolicy: {
          acceptedMedia: ['image', 'audio'],
          maxByMedia: { image: 1, audio: 3 },
          maxBytesPerReference: 10 * 1024 * 1024,
          maxAudioDurationSeconds: 30,
          imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
          audioFormats: ['mp3', 'wav', 'opus'],
          allowsMixedMedia: false,
        },
        parameterSchemaId: 'volcengine_seed_audio_v1',
        promptReferenceMode: 'ordered_audio_mentions',
      },
    },
  ],
})

describe('audio media catalog persistence', () => {
  it('sanitizes speech capabilities and reconciles an enabled audio default', () => {
    const [provider] = sanitizeMediaProviderProfiles([speechProvider()])

    expect(provider?.modelConfigs).toEqual([
      {
        id: 'speech-model-1',
        providerId: 'speech-provider-1',
        mediaKind: 'audio',
        label: 'TTS 1',
        upstreamModel: 'tts-1',
        protocol: 'openai-speech',
        enabled: true,
        capabilities: {
          operation: 'text_to_speech',
          voices: ['alloy', 'verse'],
          formats: ['mp3', 'wav'],
          supportsSpeed: true,
          speedRange: { min: 0.25, max: 4 },
          maxInputChars: 4096,
          supportsStreaming: true,
          languages: ['en', 'zh'],
        },
      },
    ])
    expect(
      reconcileMediaCatalogDefaults(provider ? [provider] : [], {
        defaultAudioModelId: 'speech-model-1',
      }),
    ).toEqual({ defaultAudioModelId: 'speech-model-1' })
  })

  it('rejects malformed speech capabilities and clears their default', () => {
    const source = speechProvider()
    const sourceModel = source.modelConfigs[0]
    if (!sourceModel) throw new Error('Expected speech model fixture')
    sourceModel.capabilities = {
      ...sourceModel.capabilities,
      formats: ['mp4'],
    }
    const providers = sanitizeMediaProviderProfiles([source])

    expect(providers[0]?.modelConfigs).toEqual([])
    expect(
      reconcileMediaCatalogDefaults(providers, {
        defaultAudioModelId: 'speech-model-1',
      }),
    ).toEqual({})
  })

  it('persists bounded Doubao capabilities and deep-clones their reference policy for public projection', () => {
    const sanitized = sanitizeMediaProviderProfiles([doubaoProvider()])
    const model = sanitized[0]?.modelConfigs[0]
    if (!model || model.mediaKind !== 'audio') throw new Error('Expected a sanitized audio model')

    expect(model).toMatchObject({
      protocol: 'volcengine-audio-generation',
      label: 'Seed Audio',
      upstreamModel: 'seed-audio-1.0',
      capabilities: {
        operation: 'audio_generation',
        parameterSchemaId: 'volcengine_seed_audio_v1',
        promptReferenceMode: 'ordered_audio_mentions',
        referencePolicy: { maxByMedia: { image: 1, audio: 3 } },
      },
    })

    const publicProfiles = toSafeMediaProviderProfiles({ mediaProviderProfiles: sanitized } as never, {
      'doubao-credential-1': true,
    })
    const publicModel = publicProfiles[0]?.modelConfigs[0]
    if (!publicModel || publicModel.mediaKind !== 'audio' || !publicModel.capabilities.referencePolicy) {
      throw new Error('Expected an audio reference policy')
    }
    publicModel.capabilities.referencePolicy.acceptedMedia.push('image')
    publicModel.capabilities.referencePolicy.maxByMedia.audio = 99
    publicModel.capabilities.referencePolicy.audioFormats?.push('pcm')

    expect(model.capabilities.referencePolicy).toEqual({
      acceptedMedia: ['image', 'audio'],
      maxByMedia: { image: 1, audio: 3 },
      maxBytesPerReference: 10 * 1024 * 1024,
      maxAudioDurationSeconds: 30,
      imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      audioFormats: ['mp3', 'wav', 'opus'],
      allowsMixedMedia: false,
    })
  })

  it('drops persisted Volcengine audio rows that name an unsupported upstream model', () => {
    const provider = doubaoProvider()
    const model = provider.modelConfigs[0]
    if (!model) throw new Error('Expected a Doubao audio model')
    model.upstreamModel = 'other-model'

    expect(sanitizeMediaProviderProfiles([provider])[0]?.modelConfigs).toEqual([])
  })

  it('preserves the fixed legacy compatibility fields on a Main-normalized generic capability', () => {
    const provider = doubaoProvider()
    const model = provider.modelConfigs[0]
    if (!model) throw new Error('Expected a Doubao audio model')
    Object.assign(model.capabilities as Record<string, unknown>, {
      voices: [],
      formats: [],
      supportsSpeed: false,
      supportsStreaming: false,
    })
    const base = createDefaultVideoToolData()
    const sanitized = sanitizeVideoToolData({
      ...base,
      settings: { ...base.settings, defaultAudioModelId: 'doubao-seed-audio-1' },
      mediaProviderProfiles: [provider],
    })
    const persisted = sanitized.mediaProviderProfiles[0]?.modelConfigs[0]
    if (!persisted || persisted.mediaKind !== 'audio') throw new Error('Expected a persisted generic audio model')

    expect(persisted.capabilities).toMatchObject({
      operation: 'audio_generation',
      voices: [],
      formats: [],
      supportsSpeed: false,
      supportsStreaming: false,
      parameterSchemaId: 'volcengine_seed_audio_v1',
    })
    expect(sanitized.settings.defaultAudioModelId).toBe('doubao-seed-audio-1')
  })

  it('fails closed for unknown generic capability fields and out-of-bounds references', () => {
    const unknownField = doubaoProvider()
    const unknownModel = unknownField.modelConfigs[0]
    if (!unknownModel) throw new Error('Expected an audio model fixture')
    const unknownCapabilities = unknownModel.capabilities as Record<string, unknown>
    unknownCapabilities.untrustedProviderField = true

    const oversizedReference = doubaoProvider()
    const oversizedModel = oversizedReference.modelConfigs[0]
    if (!oversizedModel) throw new Error('Expected an audio model fixture')
    oversizedModel.capabilities.referencePolicy.maxBytesPerReference = 10 * 1024 * 1024 + 1

    expect(sanitizeMediaProviderProfiles([unknownField])[0]?.modelConfigs).toEqual([])
    expect(sanitizeMediaProviderProfiles([oversizedReference])[0]?.modelConfigs).toEqual([])
  })

  it('preserves legacy audio history while retiring its V5 default and projecting independent public capability arrays', () => {
    const base = createDefaultVideoToolData()
    const sanitized = sanitizeVideoToolData({
      ...base,
      settings: { ...base.settings, defaultAudioModelId: 'speech-model-1' },
      mediaProviderProfiles: [speechProvider()],
    })
    const publicProfiles = toSafeMediaProviderProfiles(sanitized, { 'speech-credential-1': true })
    const publicModel = publicProfiles[0]?.modelConfigs[0]
    if (!publicModel || publicModel.mediaKind !== 'audio') throw new Error('Expected audio model')

    expect(sanitized.settings.defaultAudioModelId).toBeUndefined()
    expect(sanitized.providerConfigurationV5.retiredModelBindings).toEqual([
      expect.objectContaining({
        modelConfigId: 'speech-model-1',
        reasonCode: 'model_protocol_retired',
      }),
    ])
    expect(publicProfiles[0]).not.toHaveProperty('credentialId')
    expect(publicProfiles[0]?.hasApiKey).toBe(true)
    publicModel.capabilities.voices.push('mutated-public-copy')
    const publicSpeedRange = publicModel.capabilities.speedRange
    if (!publicSpeedRange) throw new Error('Expected public speed range')
    publicSpeedRange.min = 99
    const storedModel = sanitized.mediaProviderProfiles[0]?.modelConfigs[0]
    if (!storedModel || storedModel.mediaKind !== 'audio') throw new Error('Expected stored audio model')
    expect(storedModel.capabilities.voices).toEqual(['alloy', 'verse'])
    expect(storedModel.capabilities.speedRange?.min).toBe(0.25)
  })
})
