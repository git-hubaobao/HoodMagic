export type ImageSizeMode = 'auto' | 'fixed'

export type ImageAspectRatio = '1:1' | '16:9' | '9:16' | '4:3' | '3:4' | '3:2' | '2:3' | '21:9' | '9:21'

export type ImageSizePreset =
  | 'auto'
  | '1024x1024'
  | '1536x1024'
  | '1024x1536'
  | '1920x1920'
  | '2160x2160'
  | '3216x2144'
  | '2144x3216'
  | '2880x2160'
  | '2160x2880'
  | '2016x864'
  | '2016x1344'
  | '2048x2048'
  | '2048x1152'
  | '2048x1536'
  | '1536x2048'
  | '1344x2016'
  | '1152x2048'
  | '3808x1632'
  | '3840x2160'
  | '3840x2560'
  | '3840x2880'
  | '3840x3840'
  | '2880x3840'
  | '2560x3840'
  | '2160x3840'

export type ImageResolvedSize = {
  mode: ImageSizeMode

  size: 'auto' | string

  width?: number

  height?: number

  is4K?: boolean
}

export type ImageSizeValidationError = {
  code: string

  message: string
}

export type ImageSizeResult<T> = { ok: true; value: T } | { ok: false; error: ImageSizeValidationError }

export type ImageSizeParseResult = ImageSizeResult<{
  width: number

  height: number
}>

export type ImageSizeResolveInput = {
  mode: ImageSizeMode | string

  fixedSize?: ImageSizePreset | string
}

/** Fixed-size Image-2 remains limited to its original eight ratios. */
export type Image2FixedAspectRatio = '21:9' | '16:9' | '3:2' | '4:3' | '1:1' | '3:4' | '2:3' | '9:16'

/** Persisted presentation intent; extra ratios require an exact native model contract. */
export type Image2AspectRatio = 'smart' | Image2FixedAspectRatio | '1:4' | '1:8' | '4:1' | '4:5' | '5:4' | '8:1'
export const IMAGE_NATIVE_ASPECT_RATIOS: readonly Exclude<Image2AspectRatio, 'smart'>[] = ['21:9','16:9','3:2','4:3','1:1','3:4','2:3','9:16','1:4','1:8','4:1','4:5','5:4','8:1']

export type ImageResolutionTier = '512px' | '1k' | '2k' | '4k'

export type Image2SizeIntent = Readonly<{
  aspectRatio: Image2AspectRatio | string

  resolutionTier: ImageResolutionTier | string

  /** Required for smart; supplied by Main from the selected model catalog. */

  modelDefaultSize?: string

  /** Descriptive alias accepted by catalog-facing callers. */

  catalogDefaultSize?: string

  /** Finite, Main-reviewed model catalog. Selects a same-ratio fallback when needed. */

  supportedSizes?: readonly string[]
  /** Reviewed per-model tier membership, independent of Image-2 budgets. */
  sizesByTier?: Readonly<Partial<Record<ImageResolutionTier, readonly string[]>>>
  sizesByRatio?: Readonly<Partial<Record<ImageResolutionTier, Readonly<Partial<Record<Image2AspectRatio, string>>>>>>
}>

export type Image2ProviderSize = Readonly<{
  aspectRatio: Image2AspectRatio

  resolutionTier: ImageResolutionTier

  providerSize: string
}>

const imageSizePattern = /^(\d+)x(\d+)$/

const fixedImageSizePresets: readonly ImageSizePreset[] = [
  '1024x1024',

  '1536x1024',

  '1024x1536',

  '1920x1920',

  '2160x2160',

  '3216x2144',

  '2144x3216',

  '2880x2160',

  '2160x2880',

  '2016x864',

  '2048x1152',

  '2016x1344',

  '2048x1536',

  '2048x2048',

  '1536x2048',

  '1344x2016',

  '1152x2048',

  '3808x1632',

  '3840x2160',

  '3840x2560',

  '3840x2880',

  '3840x3840',

  '2880x3840',

  '2560x3840',

  '2160x3840',
]

/** Audited pixel sizes accepted by the image-2 Main/runtime contract. */

export const IMAGE_2_SUPPORTED_SIZES: readonly ImageSizePreset[] = Object.freeze([...fixedImageSizePresets])

const fourKImageSizePresets: readonly ImageSizePreset[] = [
  '2160x2160',
  '3216x2144',
  '2144x3216',
  '2880x2160',
  '2160x2880',

  '3808x1632',

  '3840x2160',

  '3840x2560',

  '3840x2880',

  '3840x3840',

  '2880x3840',

  '2560x3840',

  '2160x3840',
]

/** Single source of truth for image-2's 8 ratios x 2 resolution tiers. */

export const IMAGE_2_PROVIDER_SIZES: Readonly<
  Record<'2k' | '4k', Readonly<Record<Image2FixedAspectRatio, ImageSizePreset>>>
> = Object.freeze({
  '2k': Object.freeze({
    '21:9': '2016x864',

    '16:9': '2048x1152',

    '3:2': '2016x1344',

    '4:3': '2048x1536',

    '1:1': '1920x1920',

    '3:4': '1536x2048',

    '2:3': '1344x2016',

    '9:16': '1152x2048',
  }),

  '4k': Object.freeze({
    '21:9': '3808x1632',

    '16:9': '3840x2160',

    '3:2': '3216x2144',

    '4:3': '2880x2160',

    '1:1': '2160x2160',

    '3:4': '2160x2880',

    '2:3': '2144x3216',

    '9:16': '2160x3840',
  }),
})

const IMAGE_2_ASPECT_RATIOS = new Set<string>([
  '21:9',

  '16:9',

  '3:2',

  '4:3',

  '1:1',

  '3:4',

  '2:3',

  '9:16',
])

export const inferImage2ResolutionTier = (size: string): ImageResolutionTier | undefined => {
  const parsed = parseImageSize(size)

  if (!parsed.ok) return undefined

  return parsed.value.width > 2048 || parsed.value.height > 2048 ? '4k' : '2k'
}

/** Validates a fixed WIDTHxHEIGHT provider value; intent labels are never accepted here. */

export const validateImage2ProviderSize = (size: string): ImageSizeResult<Image2ProviderSize['providerSize']> => {
  const parsed = parseImageSize(size)

  if (!parsed.ok) return { ok: false, error: parsed.error }

  const validated = validateExplicitImageSize(parsed.value.width, parsed.value.height)

  if (!validated.ok) return { ok: false, error: validated.error }

  return { ok: true, value: `${validated.value.width}x${validated.value.height}` }
}

/**
 * Compiles persisted aspect-ratio/resolution intent to image-2's fixed
 * WIDTHxHEIGHT request value. Smart is resolved from the model catalog's
 * same-tier default and never silently downgraded.
 */

export const resolveImage2ProviderSize = (input: Image2SizeIntent): ImageSizeResult<Image2ProviderSize> => {
  const aspectRatio = input.aspectRatio.trim() as Image2AspectRatio

  const resolutionTier = input.resolutionTier.trim() as ImageResolutionTier

  if (aspectRatio !== 'smart' && !(input.sizesByRatio ? IMAGE_NATIVE_ASPECT_RATIOS.includes(aspectRatio) : IMAGE_2_ASPECT_RATIOS.has(aspectRatio))) {
    return {
      ok: false,

      error: { code: 'invalid_image_aspect_ratio', message: 'Image aspect ratio is not supported.' },
    }
  }

  if (!['512px', '1k', '2k', '4k'].includes(resolutionTier)) {
    return {
      ok: false,

      error: { code: 'invalid_image_resolution_tier', message: 'Image resolution tier must be 2k or 4k.' },
    }
  }

  if (input.sizesByTier) {
    const sizes = input.sizesByTier[resolutionTier] ?? []
    const selected = input.sizesByRatio?.[resolutionTier]?.[aspectRatio] ?? (aspectRatio === 'smart'
      ? (input.modelDefaultSize ?? input.catalogDefaultSize)
      : sizes.find((size) => {
          const pixels = parseImageSize(size)
          const [a, b] = aspectRatio.split(':').map(Number)
          return pixels.ok && pixels.value.width * b! === pixels.value.height * a!
        }))
    if (!selected || !sizes.includes(selected) || (input.supportedSizes && !input.supportedSizes.includes(selected)))
      return { ok: false, error: { code: 'image_aspect_ratio_unavailable', message: 'This model has no legal size for the selected aspect ratio and tier.' } }
    return { ok: true, value: { aspectRatio, resolutionTier, providerSize: selected } }
  }

  if (resolutionTier !== '2k' && resolutionTier !== '4k') return { ok: false, error: { code: 'image_resolution_unavailable', message: 'This model does not support this image resolution.' } }

  if (aspectRatio === 'smart') {
    const defaultSize = (input.modelDefaultSize ?? input.catalogDefaultSize)?.trim()

    if (!defaultSize) {
      return {
        ok: false,

        error: {
          code: 'missing_model_default_image_size',

          message: 'Smart image sizing requires a catalog default size.',
        },
      }
    }

    const defaultTier = inferImage2ResolutionTier(defaultSize)

    if (defaultTier !== resolutionTier) {
      return {
        ok: false,

        error: {
          code: 'image_size_tier_mismatch',

          message: 'Smart image sizing cannot cross resolution tiers.',
        },
      }
    }

    const validated = validateImage2ProviderSize(defaultSize)

    if (!validated.ok) return validated

    return {
      ok: true,

      value: {
        aspectRatio: 'smart',

        resolutionTier,

        providerSize: validated.value,
      },
    }
  }

  const targetSize = IMAGE_2_PROVIDER_SIZES[resolutionTier][aspectRatio as Image2FixedAspectRatio]

  const providerSize = input.supportedSizes
    ? selectImageSizeCandidate(aspectRatio, resolutionTier, input.supportedSizes)
    : targetSize

  if (!providerSize)
    return {
      ok: false,
      error: {
        code: 'image_aspect_ratio_unavailable',
        message: 'This model has no legal size for the selected aspect ratio.',
      },
    }

  return { ok: true, value: { aspectRatio, resolutionTier, providerSize } }
}

/** Generic alias used by Main/compiler callers. */

export const resolveImageProviderSize = resolveImage2ProviderSize

export const resolveImage2Size = resolveImage2ProviderSize

export const parseImageSize = (size: string): ImageSizeParseResult => {
  const match = imageSizePattern.exec(size.trim())

  if (!match) {
    return {
      ok: false,

      error: {
        code: 'invalid_image_size_format',

        message: 'Image size must use the WIDTHxHEIGHT format.',
      },
    }
  }

  return {
    ok: true,

    value: {
      width: Number(match[1]),

      height: Number(match[2]),
    },
  }
}

export const validateExplicitImageSize = (width: number, height: number): ImageSizeParseResult => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return {
      ok: false,

      error: {
        code: 'invalid_image_size_dimensions',

        message: 'Image width and height must be positive integers.',
      },
    }
  }

  if (width % 16 !== 0 || height % 16 !== 0) {
    return {
      ok: false,

      error: {
        code: 'invalid_image_size_grid',

        message: 'Image width and height must both be multiples of 16.',
      },
    }
  }

  const longestSide = Math.max(width, height)

  const shortestSide = Math.min(width, height)

  const pixelCount = width * height

  if (longestSide > 3840) {
    return {
      ok: false,

      error: {
        code: 'image_size_too_large',

        message: 'Image width and height cannot exceed 3840 on either side.',
      },
    }
  }

  if (pixelCount < 655360) {
    return {
      ok: false,

      error: {
        code: 'image_size_area_too_small',

        message: 'Image size must contain at least 655360 pixels.',
      },
    }
  }

  // Legacy explicit sizes remain readable. This is a compatibility ceiling,

  // not an official API limit; new product candidates use 8,294,400 below.

  if (pixelCount > 14745600) {
    return {
      ok: false,

      error: {
        code: 'image_size_area_too_large',

        message: 'Image size cannot exceed 14745600 pixels.',
      },
    }
  }

  if (longestSide / shortestSide > 3) {
    return {
      ok: false,

      error: {
        code: 'image_size_aspect_ratio_too_wide',

        message: 'Image aspect ratio cannot exceed 3:1.',
      },
    }
  }

  return {
    ok: true,

    value: {
      width,

      height,
    },
  }
}

export const resolveImageSize = (input: ImageSizeResolveInput): ImageSizeResult<ImageResolvedSize> => {
  if (input.mode === 'auto') {
    return {
      ok: true,

      value: {
        mode: 'auto',

        size: 'auto',
      },
    }
  }

  if (input.mode !== 'fixed') {
    return {
      ok: false,

      error: {
        code: 'invalid_image_size_mode',

        message: 'Image size mode must be auto or fixed.',
      },
    }
  }

  if (!input.fixedSize || input.fixedSize === 'auto') {
    return {
      ok: false,

      error: {
        code: 'missing_fixed_image_size',

        message: 'Fixed image size mode requires an explicit non-auto size.',
      },
    }
  }

  if (!fixedImageSizePresets.includes(input.fixedSize as ImageSizePreset)) {
    return {
      ok: false,

      error: {
        code: 'invalid_fixed_image_size_preset',

        message: 'Fixed image size must be one of the supported presets.',
      },
    }
  }

  const parsedSize = parseImageSize(input.fixedSize)

  if (!parsedSize.ok) {
    return parsedSize
  }

  const validatedSize = validateExplicitImageSize(parsedSize.value.width, parsedSize.value.height)

  if (!validatedSize.ok) {
    return validatedSize
  }

  return {
    ok: true,

    value: {
      mode: 'fixed',

      size: input.fixedSize,

      width: validatedSize.value.width,

      height: validatedSize.value.height,

      is4K: fourKImageSizePresets.includes(input.fixedSize as ImageSizePreset),
    },
  }
}

/** Product presets, not a claim about every upstream model's pixel limits. */

export const GPT_IMAGE_PRODUCT_SIZES: readonly string[] = Object.freeze([
  '1024x1024',
  '1536x1024',
  '1024x1536',

  ...new Set([...Object.values(IMAGE_2_PROVIDER_SIZES['2k']), ...Object.values(IMAGE_2_PROVIDER_SIZES['4k'])]),
])

export type ImageSizeSelectionOption = Readonly<{
  aspectRatio: Image2AspectRatio

  resolutionTier: ImageResolutionTier

  size?: string

  width?: number

  height?: number

  available: boolean

  experimental: boolean

  atModelLimit?: boolean

  reason?: string
}>

export const selectImageSizeCandidate = (
  aspectRatio: Exclude<Image2AspectRatio, 'smart'>,

  tier: '2k' | '4k',

  supportedSizes: readonly string[],
): string | undefined => {
  const [a, b] = aspectRatio.split(':').map(Number) as [number, number]

  if (!IMAGE_2_ASPECT_RATIOS.has(aspectRatio)) return undefined
  const target = IMAGE_2_PROVIDER_SIZES[tier][aspectRatio as Image2FixedAspectRatio]

  const candidates = supportedSizes
    .flatMap((size) => {
      const parsed = parseImageSize(size)

      if (!parsed.ok) return []

      const { width, height } = parsed.value

      const long = Math.max(width, height),
        short = Math.min(width, height)

      const budget = tier === '2k' ? 3_686_400 : 8_294_400

      if (
        width * b !== height * a ||
        width * height > budget ||
        long > (tier === '2k' ? 2048 : 3840) ||
        (tier === '4k' && short > 2160)
      )
        return []

      return [{ size, area: width * height }]
    })
    .sort((a, b) => b.area - a.area)

  return candidates.find((candidate) => candidate.size === target)?.size ?? candidates[0]?.size
}

/** Main creates this projection; both surfaces consume its explicit pixels. */

export const buildImageSizeSelections = (
  capabilities: Readonly<{
    supportedSizes: readonly string[]

    sizesByTier?: Image2SizeIntent['sizesByTier']
    sizesByRatio?: Image2SizeIntent['sizesByRatio']

    defaultSize2k?: string

    defaultSize4k?: string
  }>,
): readonly ImageSizeSelectionOption[] => {
  const ratios: readonly Image2AspectRatio[] = ['smart', ...(capabilities.sizesByRatio ? IMAGE_NATIVE_ASPECT_RATIOS : [...IMAGE_2_ASPECT_RATIOS] as Image2FixedAspectRatio[])]

  return (capabilities.sizesByRatio ? ['512px', '1k', '2k', '4k'] as const : ['2k', '4k'] as const).flatMap((resolutionTier) =>
    ratios.map((aspectRatio) => {
      const modelDefaultSize = resolutionTier === '2k' ? capabilities.defaultSize2k : capabilities.defaultSize4k

      const resolved = resolveImage2ProviderSize({
        aspectRatio,
        resolutionTier,

        supportedSizes: capabilities.supportedSizes,
        ...(capabilities.sizesByRatio ? { sizesByRatio: capabilities.sizesByRatio } : {}),
        ...(capabilities.sizesByTier ? { sizesByTier: capabilities.sizesByTier } : {}),

        ...(modelDefaultSize ? { modelDefaultSize } : {}),
      })

      const size =
        resolved.ok && capabilities.supportedSizes.includes(resolved.value.providerSize)
          ? resolved.value.providerSize
          : undefined

      const parsed = size ? parseImageSize(size) : undefined

      const pixels = parsed?.ok ? parsed.value : undefined

      const lower =
        aspectRatio === 'smart'
          ? capabilities.defaultSize2k
          : selectImageSizeCandidate(aspectRatio, '2k', capabilities.supportedSizes)

      return Object.freeze({
        aspectRatio,
        resolutionTier,
        available: !!pixels,

        experimental: !capabilities.sizesByTier && !!pixels && pixels.width * pixels.height > 3_686_400,

        ...(pixels && size
          ? { size, ...pixels, atModelLimit: resolutionTier === '4k' && size === lower }
          : { reason: aspectRatio === 'smart' ? '该模型未提供此档位的默认尺寸' : '该模型不支持此比例的合法尺寸' }),
      })
    }),
  )
}
