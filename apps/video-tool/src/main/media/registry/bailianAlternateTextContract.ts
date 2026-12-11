import { BAILIAN_NATIVE_VIDEO_MODELS, bailianNativeAudio, bailianNativeVideo } from '../bailianTextMediaContract'
import type { AdapterDefinition, ModelPreset } from './ProviderCapabilityRegistry.types'
export const BAILIAN_ANTHROPIC_MODELS = [
  "qwen3.8-max",
  "qwen3.8-max-0902",
  "qwen3.7-max",
  "qwen3.7-max-2026-05-20",
  "qwen3.7-max-2026-06-08",
  "qwen3.7-plus",
  "qwen3.7-plus-2026-05-26",
  "qwen3.6-plus",
  "qwen3.6-plus-2026-04-02",
  "qwen3.5-plus",
  "qwen3.5-plus-2026-04-20",
  "qwen3.5-plus-2026-02-15",
  "qwen-plus",
  "qwen-plus-latest",
  "qwen3.8-flash",
  "qwen3.7-flash",
  "qwen3.7-flash-2026-07-15",
  "qwen3.6-flash",
  "qwen3.6-flash-2026-04-16",
  "qwen3.5-flash",
  "qwen3.5-flash-2026-02-23",
  "qwen-flash",
  "qwen-flash-2025-07-28",
  "qwen3-coder-flash",
  "qwen3-vl-plus",
  "qwen3.6-27b",
  "qwen3.5-397b-a17b",
  "qwen3.5-122b-a10b",
  "qwen3.5-27b",
  "qwen3.5-35b-a3b",
  "qwen3.8-2.4t-a95b",
  "qwen3.8-27b",
  "deepseek-v4.1-flash",
  "deepseek-v4-pro",
  "deepseek-v4-pro-0813",
  "deepseek-v4-flash-0731",
  "kimi-k3",
  "kimi-k2.7-code",
  "kimi-k2.6",
  "kimi-k2.5",
  "glm-5.3",
  "glm-5.2",
  "glm-5.1",
  "glm-5",
  "MiniMax-M2.5"
] as const
export const BAILIAN_RESPONSES_MODELS = [
  "qwen3.8-max",
  "qwen3.8-max-0902",
  "qwen3.8-flash",
  "qwen3.7-max",
  "qwen3.7-max-2026-05-20",
  "qwen3.7-max-2026-06-08",
  "qwen3.7-max-2026-05-17",
  "qwen3.7-max-preview",
  "qwen3-max",
  "qwen3-max-2026-01-23",
  "qwen3.7-plus",
  "qwen3.7-plus-2026-05-26",
  "qwen3.6-plus",
  "qwen3.6-plus-2026-04-02",
  "qwen3.5-plus",
  "qwen3.5-plus-2026-04-20",
  "qwen3.5-plus-2026-02-15",
  "qwen3.7-flash",
  "qwen3.7-flash-2026-07-15",
  "qwen3.6-flash",
  "qwen3.6-flash-2026-04-16",
  "qwen3.5-flash",
  "qwen3.5-flash-2026-02-23",
  "qwen3.8-2.4t-a95b",
  "qwen3.8-27b",
  "qwen3.6-35b-a3b",
  "qwen3.5-397b-a17b",
  "qwen3.5-122b-a10b",
  "qwen3.5-27b",
  "qwen3.5-35b-a3b",
  "deepseek-v4-pro",
  "deepseek-v4-pro-0813",
  "deepseek-v4-flash",
  "deepseek-v4-flash-0731",
  "glm-5.2",
  "kimi-k3"
] as const
export const BAILIAN_QWEN_AUDIO_MODELS = ['qwen-audio-turbo', 'qwen-audio-turbo-latest'] as const
// Still served text identities from the supplied Chat contract and current individual guides.
// No remote file upload is implied by qwen-long text-context support.
export const BAILIAN_HISTORICAL_TEXT_MODELS = ['qwen-max', 'qwen-long', 'qwen-plus-character', 'qwen-plus-character-ja', 'qwen-flash-character', 'qwen-flash-character-2026-02-26', 'qwen3-coder-flash-2025-07-28'] as const
export const BAILIAN_CHAT_MODELS: readonly string[] = [...new Set([...BAILIAN_NATIVE_VIDEO_MODELS, ...BAILIAN_ANTHROPIC_MODELS, ...BAILIAN_RESPONSES_MODELS, ...BAILIAN_HISTORICAL_TEXT_MODELS])]
export const BAILIAN_DASHSCOPE_MODELS: readonly string[] = [...BAILIAN_CHAT_MODELS.filter(model => !bailianNativeAudio(model)), ...BAILIAN_QWEN_AUDIO_MODELS]
export const bailianTextModels = (adapter: string): readonly string[] =>
  adapter === 'bailian.responses' ? BAILIAN_RESPONSES_MODELS :
  adapter === 'bailian.anthropic' ? BAILIAN_ANTHROPIC_MODELS :
  adapter === 'bailian.dashscope' ? BAILIAN_DASHSCOPE_MODELS :
  adapter === 'bailian.chat-completions' ? BAILIAN_CHAT_MODELS : []
export const BAILIAN_ALTERNATE_ADAPTERS = ['bailian.responses', 'bailian.anthropic', 'bailian.dashscope'] as const
export const bailianAlternateTextPresets = (): readonly ModelPreset[] =>
  BAILIAN_ALTERNATE_ADAPTERS.flatMap(adapterId => bailianTextModels(adapterId).map((model): ModelPreset => ({
    id: `preset.${adapterId}.${model}.v1`, providerDefinitionId: 'bailian', adapterId,
    contractVersion: 1, upstreamModel: model, mediaKind: 'text',
    labelKey: `model.bailian.${model}.${adapterId.split('.')[1]}`,
    capabilitySchemaId: adapterId === 'bailian.responses' ? 'capability.bailian.responses.v1' : 'capability.openai.chat-completions.v1',
    capabilityValues: { textToText: true, protocol: adapterId === 'bailian.responses' ? 'responses' : 'chat-completions',
      tokenParameter: adapterId === 'bailian.responses' ? 'max_output_tokens' : 'max_tokens',
      supportsTemperature: true, supportsImageInput: bailianNativeVideo(model) },
    evidence: { sourceKind: 'official_documentation', sourceId: 'bailian-official-' + adapterId.split('.')[1],
      verifiedAt: '2026-10-16', contractRevision: 'bailian-text-protocols-2026-10-16-v1' },
  })))
export const bailianAlternateTextAdapters = (): readonly AdapterDefinition[] =>
  BAILIAN_ALTERNATE_ADAPTERS.map(adapterId => ({
    adapterId, contractVersion: 1, mediaKind: 'text', supportedProviderDefinitionIds: ['bailian'],
    supportedConnectionSlotIds: ['text-generation'], endpointSchemaIds: ['endpoint.openai-compatible.v1'],
    credentialSchemaIds: ['credential.openai-bearer.v1'],
    capabilitySchemaId: adapterId === 'bailian.responses' ? 'capability.bailian.responses.v1' : 'capability.openai.chat-completions.v1',
    modelPolicy: { mode: 'official_preset_only', presetIds: bailianAlternateTextPresets().filter(p => p.adapterId === adapterId).map(p => p.id) },
    connectionTestSupport: { mode: 'unsupported', reasonCode: 'connection_test_not_supported' },
    buildStatus: { state: 'supported' },
  }))
