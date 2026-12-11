import { GPT_IMAGE_PRODUCT_SIZES } from '@hoodmagic/image-core'
import type { ModelPreset } from './ProviderCapabilityRegistry.types'

export const ADDITIONAL_ARK_TEXT_MODELS = [
  'doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915',
  'doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-mini-260428',
  'doubao-seed-2-0-pro-260215', 'doubao-seed-2-0-lite-260215', 'doubao-seed-2-0-mini-260215',
  'doubao-seed-2-0-code-preview-260215', 'doubao-seed-character-260628', 'doubao-seed-character-251128',
] as const
export const ADDITIONAL_MINIMAX_TEXT_MODELS = ['MiniMax-M3.1-Flash-Preview','MiniMax-M2.7','MiniMax-M2.7-highspeed','MiniMax-M2.5','MiniMax-M2.5-highspeed','MiniMax-M2.1','MiniMax-M2.1-highspeed','MiniMax-M2'] as const
export const additionalOfficialTextImagePresets = (): readonly ModelPreset[] => [
  {
    id: 'preset.openai-compatible.gpt-image-2-2026-04-21.v1', providerDefinitionId: 'openai-compatible',
    adapterId: 'openai.images', contractVersion: 1, upstreamModel: 'gpt-image-2-2026-04-21', mediaKind: 'image',
    labelKey: 'model.openaiCompatible.gpt-image-2-2026-04-21', capabilitySchemaId: 'capability.openai.images.v1',
    capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: true, supportedSizes: [...GPT_IMAGE_PRODUCT_SIZES], defaultSize2k: '2048x1152', defaultSize4k: '3840x2160', sizingRevision: 'gpt-image-product-2026-09-10' },
    evidence: { sourceKind: 'official_documentation', sourceId: 'docs/providers/Open AI/Create image and Create image edit', verifiedAt: '2026-10-16', contractRevision: 'openai-images-snapshot-2026-04-21-v1' },
  },
  {
    id: 'preset.minimax.image-01-live.v1', providerDefinitionId: 'minimax', adapterId: 'minimax.images', contractVersion: 1,
    upstreamModel: 'image-01-live', mediaKind: 'image', labelKey: 'model.minimax.image-01-live', capabilitySchemaId: 'capability.minimax.images.v1',
    capabilityValues: { textToImage: true, referenceImage: true, maskedEdit: false, supportedSizes: ['1024x1024','1280x720','1152x864','1248x832','832x1248','864x1152','720x1280'] },
    evidence: { sourceKind: 'official_documentation', sourceId: 'docs/providers/MiniMax/image/text-to-image-and-image-to-image', verifiedAt: '2026-10-16', contractRevision: 'minimax-image-live-native-ratio-v1' },
  },
  ...ADDITIONAL_ARK_TEXT_MODELS.map((model): ModelPreset => ({
    id: `preset.volcengine.${model}.v1`, providerDefinitionId: 'volcengine', adapterId: 'volcengine.ark-chat-completions',
    contractVersion: 1, upstreamModel: model, mediaKind: 'text', labelKey: `model.volcengine.${model}`,
    capabilitySchemaId: 'capability.volcengine.ark-chat-completions.v1',
    capabilityValues: { textToText: true, supportsImageInput: model !== 'doubao-seed-character-251128', tokenParameter: 'max_tokens', supportsTemperature: false },
    evidence: { sourceKind: 'official_documentation', sourceId: 'docs/providers/volcengine/model-list-and-chat-api', verifiedAt: '2026-10-16', contractRevision: 'ark-text-exact-models-2026-10-16' },
  })),
  ...ADDITIONAL_MINIMAX_TEXT_MODELS.map((model): ModelPreset => ({
    id: `preset.minimax.${model}.v1`, providerDefinitionId: 'minimax', adapterId: 'minimax.chat-completions',
    contractVersion: 1, upstreamModel: model, mediaKind: 'text', labelKey: `model.minimax.${model}`,
    capabilitySchemaId: 'capability.minimax.chat-completions.v1',
    capabilityValues: { textToText: true, supportsImageInput: model === 'MiniMax-M3.1-Flash-Preview', tokenParameter: 'max_tokens', supportsTemperature: true },
    evidence: { sourceKind: 'official_documentation', sourceId: 'docs/providers/MiniMax/text/OpenAI-Chat-Completions', verifiedAt: '2026-10-16', contractRevision: 'minimax-text-exact-models-2026-10-16' },
  })),
]
