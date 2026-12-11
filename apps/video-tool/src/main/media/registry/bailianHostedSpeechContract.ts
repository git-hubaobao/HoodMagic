import type { AdapterDefinition, ModelCapabilitySchema, ModelPreset } from './ProviderCapabilityRegistry.types'

const models = ['MiniMax/speech-2.8-hd', 'MiniMax/speech-2.8-turbo', 'MiniMax/speech-02-hd', 'MiniMax/speech-02-turbo'] as const
const presetId = (model: string) => 'preset.bailian.hosted-' + model.replace('/', '-') + '.v1'
export const bailianHostedSpeechModelPresets = (): readonly ModelPreset[] => models.map(model => ({
  id: presetId(model), providerDefinitionId: 'bailian', adapterId: 'bailian.minimax-speech', contractVersion: 1,
  upstreamModel: model, mediaKind: 'audio', labelKey: model, capabilitySchemaId: 'capability.bailian.minimax-speech.v1',
  capabilityValues: { operation: 'audio_generation', maxInputChars: 9999, maxOutputDurationSeconds: 1800,
    maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
  evidence: { sourceKind: 'official_documentation', sourceId: 'bailian-hosted-minimax-synchronous-speech-api', verifiedAt: '2026-10-16', contractRevision: 'bailian.minimax-speech.v1' },
}))
export const bailianHostedSpeechAdapters = (): readonly AdapterDefinition[] => [{
  adapterId: 'bailian.minimax-speech', contractVersion: 1, mediaKind: 'audio', supportedProviderDefinitionIds: ['bailian'],
  supportedConnectionSlotIds: ['hosted-speech'], endpointSchemaIds: ['endpoint.bailian-hosted-speech.v1'],
  credentialSchemaIds: ['credential.openai-bearer.v1'], capabilitySchemaId: 'capability.bailian.minimax-speech.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: models.map(presetId) },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
}]
export const bailianHostedSpeechCapabilitySchemas = (): readonly ModelCapabilitySchema[] => [{
  id: 'capability.bailian.minimax-speech.v1', version: 1, mediaKind: 'audio', fields: [
    { key: 'operation', labelKey: 'operation', valueType: 'string', required: true, options: [{ value: 'audio_generation', labelKey: 'audio_generation' }] },
    ...[['maxInputChars',9999],['maxOutputDurationSeconds',1800],['maxImageReferences',0],['maxAudioReferences',0]].map(([key,max]) => ({
      key: String(key), labelKey: String(key), valueType: 'integer' as const, required: true, minimum: String(key).endsWith('References') ? 0 : 1, maximum: Number(max),
    })),
    { key: 'allowsMixedReferences', labelKey: 'allowsMixedReferences', valueType: 'boolean', required: true },
  ],
}]
