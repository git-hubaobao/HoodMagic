import { geminiImageModelContract } from '@hoodmagic/image-core'
import { isSeedreamProOrFlash, SEEDREAM_PRO_SIZES, SEEDREAM_LITE_SIZES, SEEDREAM_2K_SIZES, SEEDREAM_4K_SIZES } from './registry/seedreamImageContract'
import { IMAGE_2_SUPPORTED_SIZES, type Image2ProviderSize, inferImage2ResolutionTier } from '@hoodmagic/image-core'
import { KLING_IMAGE_SIZE_INTENTS, resolveMiniMaxImageAspectRatio } from '@hoodmagic/provider-adapters'
import { IMAGE_SIZING_REVISION } from './imageSizingCapabilityUpgrade'
import { GOOGLE_GEMINI_IMAGE_INTENT_SIZES } from './registry/googleGeminiImageContract'

export type MainImageSizingAdapterId = 'kling.image-expand' | 'kling.subject-completion' | 'kling.images' | 'openai.images' | 'bailian.images' | 'minimax.images' | 'volcengine.ark-images' | 'google.gemini-images' | 'google.gemini-interactions'

export const isMainImageSizingAdapterId = (value: string): value is MainImageSizingAdapterId =>
  value === 'kling.image-expand' || value === 'kling.subject-completion' || value === 'kling.images' || value === 'bailian.images' || value === 'openai.images' || value === 'minimax.images' || value === 'volcengine.ark-images' || value === 'google.gemini-images' || value === 'google.gemini-interactions'

export type MainImageAdapterContract = Readonly<{
  sourceDefinedOutput?: boolean
  promptRequirement?: 'optional' | 'none'
  supportsReferenceImage: boolean
  supportsMaskedEdit: boolean
  supportedQualities: readonly ('auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max')[]
  supportedFormats: readonly ('png' | 'jpeg' | 'webp')[]
  maxOutputCount: number
  maxReferenceImages: number
}>

export const mainImageAdapterContract = (adapterId: string, upstreamModel?: string): MainImageAdapterContract | undefined => {
  if (adapterId === 'google.gemini-images' || adapterId === 'google.gemini-interactions') {
    const contract = geminiImageModelContract(upstreamModel ?? '', adapterId === 'google.gemini-interactions' ? 'interactions' : 'generateContent')
    if (!contract) return undefined
    return Object.freeze({
      supportsReferenceImage: true, supportsMaskedEdit: false,
      supportedQualities: Object.freeze([] as const), supportedFormats: Object.freeze([] as const),
      maxOutputCount: 1, maxReferenceImages: contract.maxReferenceImages,
    })
  }
  if (adapterId === 'kling.image-expand' || adapterId === 'kling.subject-completion') return Object.freeze({ sourceDefinedOutput: true, promptRequirement: adapterId === 'kling.subject-completion' ? 'none' : 'optional', supportsReferenceImage: true, supportsMaskedEdit: false, supportedQualities: Object.freeze([] as const), supportedFormats: Object.freeze([] as const), maxOutputCount: adapterId === 'kling.subject-completion' ? 1 : 9, maxReferenceImages: 1 })
  if (adapterId === 'kling.images') return Object.freeze({ supportsReferenceImage: true, supportsMaskedEdit: false, supportedQualities: Object.freeze([] as const), supportedFormats: Object.freeze([] as const), maxOutputCount: 9, maxReferenceImages: upstreamModel === 'kling-image-o1' || upstreamModel === 'kling-v3-omni' ? 10 : upstreamModel === 'kling-v2-1' ? 6 : 1 })
  if (adapterId === 'bailian.images' && upstreamModel?.startsWith('wanx-')) return Object.freeze({ supportsReferenceImage: true, supportsMaskedEdit: upstreamModel === 'wanx-x-painting', supportedQualities: Object.freeze([] as const), supportedFormats: Object.freeze([] as const), maxOutputCount: 4, maxReferenceImages: 1 })
  if (adapterId === 'bailian.images') {
    return Object.freeze({ supportsReferenceImage: true, supportsMaskedEdit: false, supportedQualities: Object.freeze([] as const),
      supportedFormats: Object.freeze(['png'] as const), maxOutputCount: upstreamModel?.startsWith('wan2.7') ? 12 : 6,
      maxReferenceImages: upstreamModel?.startsWith('wan2.7') ? 9 : upstreamModel?.startsWith('qwen-image-2.1') ? 10 : 3 })
  }
  if (adapterId === 'minimax.images') {
    return Object.freeze({
      supportsReferenceImage: true,
      supportsMaskedEdit: false,
      supportedQualities: Object.freeze([] as const),
      // MiniMax documents response delivery (URL or Base64), not a caller
      // selectable output encoding. Keep the historical request field
      // Main-only and do not project an invented format choice.
      supportedFormats: Object.freeze([] as const),
      maxOutputCount: 9,
      maxReferenceImages: 1,
    })
  }
  if (adapterId === 'volcengine.ark-images') {
    return Object.freeze({
      supportsReferenceImage: true,
      supportsMaskedEdit: false,
      supportedQualities: Object.freeze([] as const),
      supportedFormats: Object.freeze(upstreamModel?.startsWith('doubao-seedream-4-') ? ['jpeg'] as const : ['png', 'jpeg'] as const),
      maxOutputCount: isSeedreamProOrFlash(upstreamModel ?? '') ? 1 : 15,
      maxReferenceImages: isSeedreamProOrFlash(upstreamModel ?? '') ? 10 : 14,
    })
  }
  if (adapterId === 'openai.images') {
    return Object.freeze({
      supportsReferenceImage: true,
      supportsMaskedEdit: true,
      supportedQualities: Object.freeze(['auto', 'low', 'medium', 'high', ...(['gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08'].includes(upstreamModel ?? '') ? ['xhigh','max'] as const : [])] as const),
      supportedFormats: Object.freeze(['png', 'jpeg', 'webp'] as const),
      maxOutputCount: 10,
      maxReferenceImages: 16,
    })
  }
  return undefined
}

export type MainImageSizingCapabilities = Readonly<{
  supportedSizes: readonly string[]
  sizesByRatio?: import('@hoodmagic/image-core').Image2SizeIntent['sizesByRatio']
  sizesByTier?: Readonly<Partial<Record<'512px' | '1k' | '2k' | '4k', readonly string[]>>>
  sourceSizeContract?: 'gpt-image-2-arbitrary-v1' | 'google-gemini-ratio-tier-v1'
  defaultSize2k?: string
  defaultSize4k?: string
}>

export type MainImageSizingCapabilityErrorCode = 'image_sizing_capability_missing' | 'image_sizing_capability_invalid'

export type MainImageSizingCapabilityResult =
  | Readonly<{ ok: true; value: MainImageSizingCapabilities }>
  | Readonly<{ ok: false; code: MainImageSizingCapabilityErrorCode }>

const isReviewedImage2Size = (value: string): value is Image2ProviderSize['providerSize'] =>
  IMAGE_2_SUPPORTED_SIZES.includes(value as (typeof IMAGE_2_SUPPORTED_SIZES)[number])

const parseSize = (value: string): Readonly<{ width: number; height: number }> | undefined => {
  const match = /^([1-9]\d*)x([1-9]\d*)$/u.exec(value)
  if (!match?.[1] || !match[2]) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) ? Object.freeze({ width, height }) : undefined
}

const isReviewedMiniMaxSize = (value: string): boolean => {
  const parsed = parseSize(value)
  if (
    !parsed ||
    parsed.width < 512 ||
    parsed.width > 2048 ||
    parsed.height < 512 ||
    parsed.height > 2048 ||
    parsed.width % 8 !== 0 ||
    parsed.height % 8 !== 0
  ) {
    return false
  }
  return resolveMiniMaxImageAspectRatio(parsed.width, parsed.height) !== undefined
}

/**
 * Ark capability declarations are a finite reviewed catalog, never an
 * arbitrary WIDTHxHEIGHT pass-through. Extend this only with a separately
 * verified preset and matching adapter contract test.
 */
export const ARK_REVIEWED_IMAGE_SIZES = Object.freeze([...new Set([...SEEDREAM_PRO_SIZES, ...SEEDREAM_LITE_SIZES, ...SEEDREAM_2K_SIZES, ...SEEDREAM_4K_SIZES])])

const isReviewedArkSize = (value: string): boolean =>
  ARK_REVIEWED_IMAGE_SIZES.includes(value as (typeof ARK_REVIEWED_IMAGE_SIZES)[number])

const acceptsSize = (adapterId: MainImageSizingAdapterId, value: string): boolean => {
  if (adapterId === 'google.gemini-images' || adapterId === 'google.gemini-interactions') return (GOOGLE_GEMINI_IMAGE_INTENT_SIZES as readonly string[]).includes(value)
  if (adapterId === 'kling.image-expand' || adapterId === 'kling.subject-completion') return value === '1024x1024'
  if (adapterId === 'kling.images') return !!KLING_IMAGE_SIZE_INTENTS[value]
  if (adapterId === 'bailian.images') { const p = parseSize(value); return !!p && p.width * p.height >= 512 ** 2 && p.width * p.height <= 4096 ** 2 && p.width / p.height >= 1/8 && p.width / p.height <= 8 }
  if (adapterId === 'openai.images') return isReviewedImage2Size(value)
  if (adapterId === 'minimax.images') return isReviewedMiniMaxSize(value)
  return isReviewedArkSize(value)
}

const readSizeArray = (adapterId: MainImageSizingAdapterId, value: unknown): readonly string[] | undefined => {
  if (!Array.isArray(value) || value.length === 0) return undefined

  const sizes: string[] = []
  for (const candidate of value) {
    if (typeof candidate !== 'string') return undefined
    const normalized = candidate.trim()
    if (!acceptsSize(adapterId, normalized) || sizes.includes(normalized)) return undefined
    sizes.push(normalized)
  }
  return Object.freeze(sizes)
}

const readDefault = (value: unknown, tier: '512px' | '1k' | '2k' | '4k', supportedSizes: readonly string[]): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return undefined

  const normalized = value.trim()
  if (
    !isReviewedImage2Size(normalized) ||
    !supportedSizes.includes(normalized) ||
    inferImage2ResolutionTier(normalized) !== tier
  ) {
    return undefined
  }
  return normalized
}

/**
 * Resolves the catalog-declared fixed image sizes at the Main boundary.
 * Renderer selections are projections of this contract and cannot expand it.
 */
export const resolveMainImageSizingCapabilities = (
  values: Readonly<Record<string, unknown>>,
  adapterId: string = 'openai.images',
  upstreamModel?: string,
): MainImageSizingCapabilityResult => {
  if ((adapterId === 'google.gemini-images' || adapterId === 'google.gemini-interactions') && upstreamModel) {
    const contract = geminiImageModelContract(upstreamModel, adapterId === 'google.gemini-interactions' ? 'interactions' : 'generateContent')
    if (!contract) return { ok: false, code: 'image_sizing_capability_invalid' }
    return { ok: true, value: { supportedSizes: contract.supportedSizes, sizesByTier: contract.sizesByTier, sizesByRatio: contract.sizesByRatio, sourceSizeContract: 'google-gemini-ratio-tier-v1', ...(contract.sizesByRatio['2k']?.smart ? { defaultSize2k: contract.sizesByRatio['2k'].smart } : {}), ...(contract.sizesByRatio['4k']?.smart ? { defaultSize4k: contract.sizesByRatio['4k'].smart } : {}) } }
  }
  if (!isMainImageSizingAdapterId(adapterId)) {
    return Object.freeze({ ok: false, code: 'image_sizing_capability_invalid' })
  }
  if (!Object.hasOwn(values, 'supportedSizes')) {
    return Object.freeze({ ok: false, code: 'image_sizing_capability_missing' })
  }

  const supportedSizes = readSizeArray(adapterId, values.supportedSizes)
  if (!supportedSizes) {
    return Object.freeze({ ok: false, code: 'image_sizing_capability_invalid' })
  }

  const hasTierDefaults = adapterId === 'openai.images' || adapterId === 'google.gemini-images'
  const defaultSize2k = hasTierDefaults ? readDefault(values.defaultSize2k, '2k', supportedSizes) : undefined
  const defaultSize4k = hasTierDefaults ? readDefault(values.defaultSize4k, '4k', supportedSizes) : undefined
  if (
    (hasTierDefaults &&
      ((values.defaultSize2k !== undefined && defaultSize2k === undefined) ||
        (values.defaultSize4k !== undefined && defaultSize4k === undefined))) ||
    (!hasTierDefaults && (values.defaultSize2k !== undefined || values.defaultSize4k !== undefined))
  ) {
    return Object.freeze({ ok: false, code: 'image_sizing_capability_invalid' })
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      supportedSizes,
      ...(adapterId === 'volcengine.ark-images' && supportedSizes.includes('2048x2048') ? {
        sizesByTier: {
          '2k': SEEDREAM_2K_SIZES.filter(size => supportedSizes.includes(size)),
          ...(supportedSizes.includes('4096x4096') && !isSeedreamProOrFlash(upstreamModel ?? '') ? { '4k': SEEDREAM_4K_SIZES.filter(size => supportedSizes.includes(size)) } : {}),
        },
        defaultSize2k: '2048x2048',
        ...(supportedSizes.includes('4096x4096') && !isSeedreamProOrFlash(upstreamModel ?? '') ? { defaultSize4k: '4096x4096' } : {}),
      } : {}),
      ...(adapterId === 'google.gemini-images' ? { sourceSizeContract: 'google-gemini-ratio-tier-v1' as const } : {}),
      ...(adapterId === 'openai.images' && values.sizingRevision === IMAGE_SIZING_REVISION
        ? { sourceSizeContract: 'gpt-image-2-arbitrary-v1' as const }
        : {}),
      ...(defaultSize2k === undefined ? {} : { defaultSize2k }),
      ...(defaultSize4k === undefined ? {} : { defaultSize4k }),
    }),
  })
}
