import type { AdapterDefinition, ModelPreset } from './ProviderCapabilityRegistry.types'
/** Reviewed vendor-native Messages and Responses contracts, not relay aliases. */
export const MINIMAX_ALTERNATE_TEXT_MODELS = [
  'MiniMax-M3.1-Flash-Preview', 'MiniMax-M3', 'MiniMax-M2.7', 'MiniMax-M2.7-highspeed',
  'MiniMax-M2.5', 'MiniMax-M2.5-highspeed', 'MiniMax-M2.1', 'MiniMax-M2.1-highspeed', 'MiniMax-M2',
] as const
export const MINIMAX_ALTERNATE_TEXT_ADAPTERS = ['minimax.responses', 'minimax.anthropic'] as const
export const minimaxAlternateTextPresets = (): readonly ModelPreset[] =>
  MINIMAX_ALTERNATE_TEXT_ADAPTERS.flatMap(adapterId => MINIMAX_ALTERNATE_TEXT_MODELS.map((model): ModelPreset => ({
    id: `preset.${adapterId}.${model}.v1`, providerDefinitionId: 'minimax', adapterId,
    contractVersion: 1, upstreamModel: model, mediaKind: 'text',
    labelKey: `model.minimax.${model}.${adapterId.split('.')[1]}`,
    capabilitySchemaId: adapterId === 'minimax.responses' ? 'capability.minimax.responses.v1' : 'capability.minimax.chat-completions.v1',
    capabilityValues: { textToText: true, protocol: adapterId === 'minimax.responses' ? 'responses' : 'chat-completions',
      tokenParameter: adapterId === 'minimax.responses' ? 'max_output_tokens' : 'max_tokens',
      supportsTemperature: true, supportsImageInput: model === 'MiniMax-M3' || model === 'MiniMax-M3.1-Flash-Preview' },
    evidence: { sourceKind: 'official_documentation', sourceId: adapterId === 'minimax.responses'
      ? 'docs/providers/MiniMax/文本/OpenAI Responses API-对话生成.md'
      : 'docs/providers/MiniMax/文本/Anthropic API-Messages API.md',
      verifiedAt: '2026-10-16', contractRevision: 'minimax-alternate-text-2026-10-16-v1' },
  })))
export const minimaxAlternateTextAdapters = (): readonly AdapterDefinition[] =>
  MINIMAX_ALTERNATE_TEXT_ADAPTERS.map(adapterId => ({
    adapterId, contractVersion: 1, mediaKind: 'text', supportedProviderDefinitionIds: ['minimax'],
    supportedConnectionSlotIds: ['text-generation'], endpointSchemaIds: ['endpoint.minimax-h3.v1'],
    credentialSchemaIds: ['credential.minimax-bearer.v1'], capabilitySchemaId: adapterId === 'minimax.responses' ? 'capability.minimax.responses.v1' : 'capability.minimax.chat-completions.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: minimaxAlternateTextPresets().filter(p => p.adapterId === adapterId).map(p => p.id) },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  }))
