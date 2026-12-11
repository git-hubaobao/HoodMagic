import { VOLCENGINE_TTS_SYSTEM_VOICES } from './VolcengineSystemVoices'
import { BAILIAN_SYSTEM_VOICES } from './BailianSystemVoices'
import { describe, expect, it } from 'vitest'
import {
  AudioParameterSchemaRegistry,
  createAudioParameterSchemaRegistry,
  normalizeLegacyOpenAiSpeechParameterState,
  VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA,
} from './AudioParameterSchema'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'

const model = () =>
  audioAdapterModelFromRuntimeBinding({
    modelConfigId: 'seed-audio-model',
    providerProfileId: 'volcengine-profile',
    providerConnectionId: 'seed-audio-connection',
    adapterId: 'volcengine.seed-audio',
    contractVersion: 1,
    mediaKind: 'audio',
    upstreamModel: 'seed-audio-1.0',
    endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
    endpointConfig: {},
    credentials: { apiKey: 'test-secret' },
    capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
    capabilityValues: {
      operation: 'audio_generation',
      maxInputChars: 3_000,
      maxOutputDurationSeconds: 120,
      maxImageReferences: 1,
      maxAudioReferences: 3,
      allowsMixedReferences: false,
    },
  })

describe('AudioParameterSchemaRegistry', () => {
  it('projects only safe V5 Seed Audio controls and validates defaults', () => {
    const registry = createAudioParameterSchemaRegistry()
    const projection = registry.project('volcengine_seed_audio_v1')

    expect(projection).toEqual({
      schemaId: 'volcengine_seed_audio_v1',
      controls: expect.arrayContaining([
        expect.objectContaining({ key: 'format', kind: 'select', defaultValue: 'mp3' }),
        expect.objectContaining({ key: 'sampleRate', kind: 'select', defaultValue: 44100 }),
        expect.objectContaining({ key: 'enableSubtitle', kind: 'toggle', defaultValue: false }),
      ]),
      legacyDisplayBindings: [],
    })
    expect(JSON.stringify(projection)).not.toContain('audio_config')
    expect(registry.validate({ schemaId: projection.schemaId, values: {} })).toEqual({
      schemaId: projection.schemaId,
      values: {
        speaker: '__none__',
        format: 'mp3',
        sampleRate: 44100,
        speechRate: 0,
        loudnessRate: 0,
        pitchRate: 0,
        enableSubtitle: false,
      },
    })
  })

  it('enforces declared keys, primitive values, ranges, and the exact V5 model schema', () => {
    const registry = createAudioParameterSchemaRegistry()

    expect(() =>
      registry.validateForModel(
        { schemaId: 'volcengine_seed_audio_v1', values: { speaker: 'not-supported' } },
        model(),
      ),
    ).toThrow('Audio parameter speaker is invalid')
    expect(() =>
      registry.validateForModel({ schemaId: 'volcengine_seed_audio_v1', values: { speechRate: 100.5 } }, model()),
    ).toThrow('speechRate is outside its permitted range')
    expect(() =>
      registry.validateForModel({ schemaId: 'volcengine_seed_audio_v1', values: { format: ['mp3'] } }, model()),
    ).toThrow('format is invalid')
    expect(() => registry.validateForModel({ schemaId: 'unexpected', values: {} }, model())).toThrow(
      'does not match the active Seed Audio model',
    )
  })

  it('enforces Seed output format and sample-rate combinations at Main validation', () => {
    const registry = createAudioParameterSchemaRegistry()
    const state = (format: string, sampleRate: number) => ({
      schemaId: 'volcengine_seed_audio_v1',
      values: { format, sampleRate },
    })
    expect(() => registry.validateForModel(state('opus', 44100), model())).toThrow('48000')
    expect(registry.validateForModel(state('opus', 48000), model()).values).toMatchObject({
      format: 'opus', sampleRate: 48000,
    })
    expect(registry.validateForModel(state('wav', 40000), model()).values).toMatchObject({
      format: 'wav', sampleRate: 40000,
    })
    expect(() => registry.validateForModel(state('mp3', 40000), model())).toThrow('40000')
  })

  it('keeps retired TTS parameter values in the legacy rejection boundary', () => {
    expect(() =>
      normalizeLegacyOpenAiSpeechParameterState({
        voice: 'alloy',
        responseFormat: 'wav',
        speed: 1.25,
      }),
    ).toThrow('retired')
  })

  it('rejects duplicate schemas at registration', () => {
    expect(
      () =>
        new AudioParameterSchemaRegistry([
          VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA,
          VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA,
        ]),
    ).toThrow('volcengine_seed_audio_v1 is already registered')
    expect(VOLCENGINE_SEED_AUDIO_PARAMETER_SCHEMA.adapterId).toBe('volcengine.seed-audio')
  })
})

it.each(Object.keys(BAILIAN_SYSTEM_VOICES))('projects and validates the official exact voice catalog for %s', (upstreamModel) => {
  const registry = createAudioParameterSchemaRegistry()
  const model = { adapterId: 'bailian.speech-synthesizer' as const, upstreamModel,
    capabilities: { parameterSchemaId: 'bailian_speech_v1' } } as Parameters<typeof registry.projectForModel>[1]
  const projection = registry.projectForModel('bailian_speech_v1', model)
  const voice = projection.controls.find((control) => control.key === 'voiceId')!
  expect(voice.kind).toBe('select')
  if (voice.kind !== 'select') throw new Error('Expected voice selection')
  expect(voice.options.map(({ value, label }) => ({ value, label }))).toEqual(BAILIAN_SYSTEM_VOICES[upstreamModel])
  expect(voice.options.every(option => option.kind === 'system')).toBe(true)
  expect(new Set(voice.options.map((option) => option.value)).size).toBe(voice.options.length)
  expect(registry.validateForModel({ schemaId: 'bailian_speech_v1', values: {} }, model).values.voiceId).toBe(voice.defaultValue)
  for (const option of voice.options) {
    expect(registry.validateForModel({ schemaId: 'bailian_speech_v1', values: { voiceId: option.value } }, model).values.voiceId).toBe(option.value)
  }
  expect(() => registry.validateForModel({ schemaId: 'bailian_speech_v1', values: { voiceId: 'wrong-model-voice' } }, model)).toThrow()
})

it('shares the complete Seed TTS 2.0 voice catalog and its default with Main validation', () => {
  const registry = createAudioParameterSchemaRegistry()
  const projection = registry.project('volcengine_seed_tts_v1')
  const voice = projection.controls.find((control) => control.key === 'voiceId')!
  expect(voice).toMatchObject({ defaultValue: 'zh_female_vv_uranus_bigtts', options: VOLCENGINE_TTS_SYSTEM_VOICES })
  for (const option of VOLCENGINE_TTS_SYSTEM_VOICES) {
    expect(registry.validate({ schemaId: 'volcengine_seed_tts_v1', values: { voiceId: option.value } }).values.voiceId).toBe(option.value)
  }
})

it('projects WAV for standard Bailian speech and gender only for Fun v1', () => {
  const registry = createAudioParameterSchemaRegistry()
  const speech = { adapterId: 'bailian.speech-synthesizer', upstreamModel: 'qwen-audio-3.0-tts-flash', capabilities: { parameterSchemaId: 'bailian_speech_v1' } } as Parameters<typeof registry.projectForModel>[1]
  expect(registry.validateForModel({ schemaId: 'bailian_speech_v1', values: { format: 'wav' } }, speech).values.format).toBe('wav')
  const model = { adapterId: 'bailian.fun-music', upstreamModel: 'fun-music-v1', capabilities: { parameterSchemaId: 'bailian_fun_music_v1' } } as Parameters<typeof registry.projectForModel>[1]
  expect(registry.projectForModel('bailian_fun_music_v1', model).controls.some(c => c.key === 'gender')).toBe(true)
  expect(registry.projectForModel('bailian_fun_music_v1', { ...model, upstreamModel: 'fun-music-preview' }).controls.some(c => c.key === 'gender')).toBe(false)
})
