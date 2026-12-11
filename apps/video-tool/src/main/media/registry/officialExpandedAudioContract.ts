import type { AdapterDefinition, ModelCapabilitySchema, ModelPreset } from './ProviderCapabilityRegistry.types'

const entries = [
  { adapter: 'kling.text-to-audio', provider: 'kling', models: ['kling-text-to-audio'], input: 200, duration: 10, images: 0, videos: 0 },
  { adapter: 'kling.video-to-audio', provider: 'kling', models: ['kling-video-to-audio'], input: 200, duration: 20, images: 0, videos: 1 },
  { adapter: 'google.tts', provider: 'google', models: ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-pro-preview-tts'], input: 3000, duration: 120, images: 0, videos: 0 },
  { adapter: 'google.lyria', provider: 'google', models: ['lyria-3-clip-preview', 'lyria-3.5'], input: 9999, duration: 600, images: 1, videos: 0 },
] as const
export const officialExpandedAudioPresets = (): readonly ModelPreset[] => entries.flatMap(entry => entry.models.map(model => ({
  id: 'preset.' + entry.provider + '.' + model + '.v1', providerDefinitionId: entry.provider,
  adapterId: entry.adapter, contractVersion: 1 as const, upstreamModel: model, mediaKind: 'audio' as const,
  labelKey: 'model.' + entry.provider + '.' + model, capabilitySchemaId: 'capability.' + entry.adapter + '.v1',
  capabilityValues: { operation: 'audio_generation', maxInputChars: entry.input, maxOutputDurationSeconds: entry.duration,
    maxImageReferences: entry.images, maxAudioReferences: 0, ...(entry.videos ? { maxVideoReferences: entry.videos } : {}), allowsMixedReferences: false },
  evidence: { sourceKind: 'official_documentation' as const, sourceId: entry.provider === 'kling' ? 'kling-official-audio-services' : 'google-interactions-tts-lyria',
    verifiedAt: '2026-10-16', contractRevision: entry.adapter + '.v1' },
})))
export const officialExpandedAudioAdapters = (): readonly AdapterDefinition[] => entries.map(entry => ({
  adapterId: entry.adapter, contractVersion: 1, mediaKind: 'audio', supportedProviderDefinitionIds: [entry.provider],
  supportedConnectionSlotIds: ['audio-generation'],
  endpointSchemaIds: [entry.provider === 'kling' ? 'endpoint.kling.v1' : 'endpoint.google-gemini.v1'],
  credentialSchemaIds: [entry.provider === 'kling' ? 'credential.openai-bearer.v1' : 'credential.google-api-key.v1'],
  capabilitySchemaId: 'capability.' + entry.adapter + '.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: entry.models.map(model => 'preset.' + entry.provider + '.' + model + '.v1') },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
}))
export const officialExpandedAudioCapabilitySchemas = (): readonly ModelCapabilitySchema[] => entries.map(entry => ({
  id: 'capability.' + entry.adapter + '.v1', version: 1, mediaKind: 'audio', fields: [
    { key: 'operation', labelKey: 'operation', valueType: 'string', required: true, options: [{ value: 'audio_generation', labelKey: 'audio_generation' }] },
    ...[['maxInputChars', entry.input], ['maxOutputDurationSeconds', entry.duration], ['maxImageReferences', entry.images], ['maxAudioReferences', 0], ...(entry.videos ? [['maxVideoReferences', entry.videos]] : [])].map(([key, max]) => ({
      key: String(key), labelKey: String(key), valueType: 'integer' as const, required: true, minimum: String(key).endsWith('References') ? 0 : 1, maximum: Number(max),
    })),
    { key: 'allowsMixedReferences', labelKey: 'allowsMixedReferences', valueType: 'boolean', required: true },
  ],
}))

/** Complements the existing speech-2.8-hd preset without duplicating it. */
export const additionalMiniMaxSpeechPresets = (): readonly ModelPreset[] =>
  ['speech-2.8-turbo', 'speech-2.6-hd', 'speech-2.6-turbo', 'speech-02-hd', 'speech-02-turbo', 'speech-01-hd', 'speech-01-turbo'].map(model => ({
    id: 'preset.minimax.' + model + '.v1', providerDefinitionId: 'minimax', adapterId: 'minimax.speech', contractVersion: 1,
    upstreamModel: model, mediaKind: 'audio', labelKey: 'model.minimax.' + model, capabilitySchemaId: 'capability.minimax.speech.v1',
    capabilityValues: { operation: 'audio_generation', maxInputChars: 9999, maxOutputDurationSeconds: 1800, maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
    evidence: { sourceKind: 'official_documentation', sourceId: 'minimax-speech-sync-stream-async', verifiedAt: '2026-10-16', contractRevision: 'minimax.speech.v1' },
  }))
