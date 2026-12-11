import { describe, expect, expectTypeOf, it } from 'vitest'

import type {
  AudioFormat,
  AudioModelCapabilities,
  ActiveMediaAudioModelConfig,
  ActiveMediaModelConfig,
  ActiveMediaTextModelConfig,
  MediaAdapterId,
  MediaAdapterRuntimeBinding,
  MediaCatalogDefaults,
  MediaKind,
} from './types'
import { ACTIVE_MEDIA_ADAPTER_IDS } from './types'
import type { LegacyMediaModelSnapshot, RetiredMediaModelProtocol } from './legacy/retired/mediaModelProtocol'

describe('audio media catalog types', () => {
  it('models the active Seed Audio adapter through a versioned connection binding', () => {
    const capabilities: AudioModelCapabilities = {
      operation: 'audio_generation',
      voices: [],
      formats: ['mp3', 'wav'],
      supportsSpeed: false,
      maxInputChars: 4096,
      supportsStreaming: false,
      languages: ['en', 'zh'],
      parameterSchemaId: 'volcengine_seed_audio_v1',
    }
    const model: ActiveMediaAudioModelConfig = {
      id: 'seed-audio-model-1',
      providerConnectionId: 'seed-audio-connection-1',
      mediaKind: 'audio',
      label: 'Seed Audio 1.0',
      upstreamModel: 'seed-audio-1.0',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
      enabled: true,
      capabilities,
    }
    const catalogModel: ActiveMediaModelConfig = model
    const defaults: MediaCatalogDefaults = { defaultAudioModelId: model.id }

    expect(catalogModel.mediaKind).toBe('audio')
    expect(catalogModel.capabilities).toEqual(capabilities)
    expect(defaults.defaultAudioModelId).toBe(model.id)
  })

  it('exposes only V5 active Adapter IDs and version-one runtime bindings', () => {
    expectTypeOf<AudioFormat>().toEqualTypeOf<'mp3' | 'wav' | 'aac' | 'flac' | 'opus' | 'pcm'>()
    expectTypeOf<Extract<MediaKind, 'audio'>>().toEqualTypeOf<'audio'>()
    expectTypeOf<MediaAdapterId>().toEqualTypeOf<
      | 'openai.chat-completions'
      | 'openai.images'
      | 'google.gemini-images'
      | 'google.gemini-interactions'
      | 'minimax.chat-completions'
      | 'minimax.images'
      | 'minimax.h3'
      | 'volcengine.ark-chat-completions'
      | 'volcengine.ark-images'
      | 'volcengine.seedance'
      | 'hoodmagic.seedance'
      | 'volcengine.seed-audio'
    >()
    expectTypeOf<ActiveMediaTextModelConfig['adapterId']>().toEqualTypeOf<
      'openai.chat-completions' | 'minimax.chat-completions' | 'volcengine.ark-chat-completions'
    >()
    expectTypeOf<ActiveMediaAudioModelConfig['adapterId']>().toEqualTypeOf<'volcengine.seed-audio'>()
    expectTypeOf<MediaAdapterRuntimeBinding['contractVersion']>().toEqualTypeOf<1>()
    expect(ACTIVE_MEDIA_ADAPTER_IDS).toEqual([
      'openai.chat-completions',
      'openai.images',
      'google.gemini-images',
      'google.gemini-interactions',
      'minimax.chat-completions',
      'minimax.images',
      'minimax.h3',
      'volcengine.ark-chat-completions',
      'volcengine.ark-images',
      'volcengine.seedance',
      'hoodmagic.seedance',
      'volcengine.seed-audio',
    ])
  })

  it('keeps retired audio protocol snapshots inside the explicit legacy boundary', () => {
    const retired: RetiredMediaModelProtocol = 'openai-speech'
    const snapshot: LegacyMediaModelSnapshot = {
      id: 'legacy-speech-model',
      providerId: 'legacy-provider',
      mediaKind: 'audio',
      protocol: retired,
      label: 'Legacy speech',
      upstreamModel: 'tts-1',
      enabled: true,
    }

    expect(snapshot.protocol).toBe('openai-speech')
  })
})
