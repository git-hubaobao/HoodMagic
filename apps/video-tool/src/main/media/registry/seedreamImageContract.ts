import type { ModelPreset } from './ProviderCapabilityRegistry.types'

export const SEEDREAM_PRO_SIZES = ['1024x1024', '1152x1536', '1536x1152', '1536x864', '864x1536', '2048x2048', '1728x2304', '2304x1728', '2560x1440', '1440x2560'] as const
export const SEEDREAM_LITE_SIZES = ['2048x2048', '1728x2304', '2304x1728', '2560x1440', '1440x2560', '3072x3072', '2592x3456', '3456x2592', '3840x2160', '2160x3840', '4096x4096', '3456x4608', '4608x3456', '5120x2880', '2880x5120'] as const
// API 1788952115: explicit pixels are constrained by area and ratio, not Image-2 edges.
export const SEEDREAM_2K_SIZES = ['2048x2048', '2368x1776', '1776x2368', '2816x1584', '1584x2816', '2496x1664', '1664x2496', '3136x1344'] as const
export const SEEDREAM_4K_SIZES = ['4096x4096', '4608x3456', '3456x4608', '5120x2880', '2880x5120', '4992x3328', '3328x4992', '6160x2640'] as const
export const isSeedreamProOrFlash = (model: string): boolean => ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'].includes(model)
export const seedreamSizesByTier = (model: string) => ({
  '2k': SEEDREAM_2K_SIZES,
  ...(isSeedreamProOrFlash(model) ? {} : { '4k': SEEDREAM_4K_SIZES }),
})
export const seedreamCapabilities = (model: string) => ({
  textToImage: true, referenceImage: true, maskedEdit: false,
  supportedSizes: [...new Set([...(isSeedreamProOrFlash(model) || model === 'doubao-seedream-4-0-250828' ? [...SEEDREAM_PRO_SIZES, ...(model === 'doubao-seedream-4-0-250828' ? SEEDREAM_LITE_SIZES : [])] : SEEDREAM_LITE_SIZES), ...SEEDREAM_2K_SIZES, ...(isSeedreamProOrFlash(model) ? [] : SEEDREAM_4K_SIZES)])],
  sizingRevision: 'seedream-5-2026-09-14',
})
export const seedreamLitePresets = (): readonly ModelPreset[] => ['doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128', 'doubao-seedream-5-0-flash-260915', 'doubao-seedream-4-5-251128', 'doubao-seedream-4-0-250828'].map(model => ({
  id: `preset.volcengine.${model}.v1`, providerDefinitionId: 'volcengine', adapterId: 'volcengine.ark-images',
  contractVersion: 1, upstreamModel: model, mediaKind: 'image', labelKey: `model.volcengine.${model}`,
  capabilitySchemaId: 'capability.volcengine.ark-images.v1', capabilityValues: seedreamCapabilities(model),
  evidence: { sourceKind: 'official_documentation', sourceId: 'volcengine-image-generation-1788952115-and-pro-tutorial-1788952242', verifiedAt: '2026-10-16', contractRevision: 'seedream-official-model-operation-2026-10-16' },
}))
