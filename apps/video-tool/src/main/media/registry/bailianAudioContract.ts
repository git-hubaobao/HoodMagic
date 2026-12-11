import type { AdapterDefinition, ModelPreset } from './ProviderCapabilityRegistry.types'

const models = [
  {
    id: 'qwen-audio-3.0-tts-plus',
    adapter: 'bailian.speech-synthesizer',
    max: 600,
    duration: 300,
    refs: 0,
    source: 'qwen-audio-tts-cosyvoice-http',
  },
  {
    id: 'qwen-audio-3.1-tts-flash',
    adapter: 'bailian.speech-synthesizer',
    max: 600,
    duration: 300,
    refs: 0,
    source: 'qwen-audio-tts-cosyvoice-http',
  },
  {
    id: 'qwen-audio-3.0-tts-flash',
    adapter: 'bailian.speech-synthesizer',
    max: 600,
    duration: 300,
    refs: 0,
    source: 'qwen-audio-tts-cosyvoice-http',
  },
  {
    id: 'qwen-audio-3.1-tts-next',
    adapter: 'bailian.qwen-audio',
    max: 3000,
    duration: 120,
    refs: 3,
    source: 'qwen-audio-generation-api',
  },
  {
    id: 'fun-music-v1',
    adapter: 'bailian.fun-music',
    max: 2000,
    duration: 300,
    refs: 0,
    source: 'fun-music-api-reference',
  },
  {
    id: 'fun-music-preview',
    adapter: 'bailian.fun-music',
    max: 2000,
    duration: 300,
    refs: 0,
    source: 'fun-music-api-reference',
  },
] as const
const adapterIds = ['bailian.speech-synthesizer', 'bailian.qwen-audio', 'bailian.fun-music'] as const
export const bailianAudioPresets = (): readonly ModelPreset[] =>
  models.map((model) => ({
    id: `preset.bailian.${model.id}.v1`,
    providerDefinitionId: 'bailian',
    adapterId: model.adapter,
    contractVersion: 1,
    upstreamModel: model.id,
    mediaKind: 'audio',
    labelKey: `model.bailian.${model.id}`,
    capabilitySchemaId: `capability.${model.adapter}.v1`,
    capabilityValues: {
      operation: 'audio_generation',
      maxInputChars: model.max,
      // Local processing ceiling where the upstream page does not state a maximum.
      maxOutputDurationSeconds: model.duration,
      maxImageReferences: 0,
      maxAudioReferences: model.refs,
      allowsMixedReferences: false,
    },
    evidence: {
      sourceKind: 'official_documentation',
      sourceId: model.source,
      verifiedAt: '2026-09-23',
      contractRevision: `${model.adapter}.v1`,
    },
  }))

export const bailianAudioAdapters = (): readonly AdapterDefinition[] =>
  adapterIds.map((adapterId) => ({
    adapterId,
    contractVersion: 1,
    mediaKind: 'audio',
    supportedProviderDefinitionIds: ['bailian'],
    supportedConnectionSlotIds: [adapterId === 'bailian.fun-music' ? 'music-generation' : 'audio-generation'],
    endpointSchemaIds: ['endpoint.bailian-audio.v1'],
    credentialSchemaIds: ['credential.openai-bearer.v1'],
    capabilitySchemaId: `capability.${adapterId}.v1`,
    modelPolicy: {
      mode: 'official_preset_only',
      presetIds: models.filter((model) => model.adapter === adapterId).map((model) => `preset.bailian.${model.id}.v1`),
    },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  }))
