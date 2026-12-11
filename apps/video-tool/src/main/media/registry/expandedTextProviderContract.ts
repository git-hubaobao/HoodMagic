import { BAILIAN_CHAT_MODELS, BAILIAN_ALTERNATE_ADAPTERS } from './bailianAlternateTextContract'
import { bailianNativeVideo } from '../bailianTextMediaContract'
import type { AdapterDefinition, ModelPreset, ProviderDefinition } from './ProviderCapabilityRegistry.types'

export const expandedTextProviders = (): readonly ProviderDefinition[] => ['bailian', 'deepseek'].map(id => ({
  id, version: 1, classification: 'official', allowsCustomBaseUrl: true,
  labelKey: `provider.${id}.label`, descriptionKey: `provider.${id}.description`,
  connectionSlots: [{ slotId: 'text-generation', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'],
    allowedAdapterIds: [`${id}.chat-completions`, ...(id === 'bailian' ? BAILIAN_ALTERNATE_ADAPTERS : [])], endpointSchemaId: 'endpoint.openai-compatible.v1',
    credentialSchemaId: 'credential.openai-bearer.v1', required: false }, ...(id === 'bailian' ? [
      { slotId: 'image-generation', labelKey: 'provider.connection.imageGeneration', mediaKinds: ['image' as const], allowedAdapterIds: ['bailian.images'], endpointSchemaId: 'endpoint.bailian-image.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
      { slotId: 'video-generation', labelKey: 'provider.connection.videoGeneration', mediaKinds: ['video' as const], allowedAdapterIds: ['bailian.wan'], endpointSchemaId: 'endpoint.bailian-wan.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
      { slotId: 'audio-generation', labelKey: 'provider.connection.audioGeneration', mediaKinds: ['audio' as const],
        allowedAdapterIds: ['bailian.speech-synthesizer', 'bailian.qwen-audio'],
        endpointSchemaId: 'endpoint.bailian-audio.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
      { slotId: 'hosted-speech', labelKey: 'provider.connection.hostedSpeech', mediaKinds: ['audio' as const],
        allowedAdapterIds: ['bailian.minimax-speech'], endpointSchemaId: 'endpoint.bailian-hosted-speech.v1',
        credentialSchemaId: 'credential.openai-bearer.v1', required: false },
      { slotId: 'music-generation', labelKey: 'provider.connection.musicGeneration', mediaKinds: ['audio' as const],
        allowedAdapterIds: ['bailian.fun-music'],
        endpointSchemaId: 'endpoint.bailian-audio.v1', credentialSchemaId: 'credential.openai-bearer.v1', required: false },
    ] : [])],
}))

const models = [
  ...BAILIAN_CHAT_MODELS.map(model => ['bailian', model, model] as const),
  ['deepseek', 'deepseek-v4-pro', 'DeepSeek V4 Pro'],
  ['deepseek', 'deepseek-flash', 'DeepSeek V4.1 Flash'],
] as const

export const expandedTextPresets = (): readonly ModelPreset[] => models.map(([provider, model]) => ({
  id: `preset.${provider}.${model}.v1`, providerDefinitionId: provider, adapterId: `${provider}.chat-completions`,
  contractVersion: 1, upstreamModel: model, mediaKind: 'text', labelKey: `model.${provider}.${model}`,
  capabilitySchemaId: 'capability.openai.chat-completions.v1',
  capabilityValues: { textToText: true, supportsImageInput: provider === 'bailian' && bailianNativeVideo(model), tokenParameter: 'max_tokens', supportsTemperature: false },
  evidence: { sourceKind: 'official_documentation', sourceId: provider === 'deepseek'
    ? 'deepseek-official-create-chat-completion-20260912' : 'bailian-openai-compatible-chat',
    verifiedAt: '2026-09-12', contractRevision: '2026-09-12' },
}))

export const expandedTextAdapters = (): readonly AdapterDefinition[] => ['bailian', 'deepseek'].map(provider => ({
  adapterId: `${provider}.chat-completions`, contractVersion: 1, mediaKind: 'text',
  supportedProviderDefinitionIds: [provider], supportedConnectionSlotIds: ['text-generation'],
  endpointSchemaIds: ['endpoint.openai-compatible.v1'], credentialSchemaIds: ['credential.openai-bearer.v1'],
  capabilitySchemaId: 'capability.openai.chat-completions.v1',
  modelPolicy: { mode: 'official_preset_only', presetIds: expandedTextPresets().filter(p => p.providerDefinitionId === provider).map(p => p.id) },
  connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' }, buildStatus: { state: 'supported' },
}))
