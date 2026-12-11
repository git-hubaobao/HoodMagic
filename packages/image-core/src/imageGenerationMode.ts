export const IMAGE_GENERATION_MODE_TYPES = ['text_to_image', 'image_to_image', 'video_to_image', 'edit', 'variation'] as const

export type ImageGenerationModeType = (typeof IMAGE_GENERATION_MODE_TYPES)[number]

/**
 * The binding identity is supplied by the owning generation runtime. Keeping it
 * generic prevents image-core from depending on a persistence or workflow
 * implementation while retaining an explicit mode shape.
 */
export type ImageGenerationMode<ArtifactBinding> =
  | Readonly<{ type: 'text_to_image' }>
  | Readonly<{ type: 'video_to_image'; videoInputReceipt: string }>
  | Readonly<{
      type: 'image_to_image'
      input: ArtifactBinding
      /** Stable provider order after the primary input. */
      additionalInputs?: readonly ArtifactBinding[]
    }>
  | Readonly<{ type: 'edit'; image: ArtifactBinding; mask?: ArtifactBinding }>
  | Readonly<{ type: 'variation'; image: ArtifactBinding }>

export type ImageGenerationCapabilities = Readonly<Record<Exclude<ImageGenerationModeType, 'video_to_image'>, boolean>> & Readonly<{ video_to_image?: boolean }>

export type LegacyImageGenerationCapabilities = Readonly<{
  textToImage: boolean
  referenceImage: boolean
  maskedEdit: boolean
}>

export type ImageArtifactBindingDecoder<ArtifactBinding> = (value: unknown, path: string) => ArtifactBinding

export class ImageGenerationModeError extends TypeError {
  readonly code:
    | 'image_generation_capabilities_invalid'
    | 'image_generation_mode_invalid'
    | 'image_generation_mode_unsupported'
  readonly mode?: ImageGenerationModeType

  constructor(
    code: ImageGenerationModeError['code'],
    message: string,
    options: { mode?: ImageGenerationModeType } = {},
  ) {
    super(message)
    this.name = 'ImageGenerationModeError'
    this.code = code
    if (options.mode !== undefined) {
      this.mode = options.mode
    }
  }
}

const CANONICAL_CAPABILITY_KEYS = new Set<string>(IMAGE_GENERATION_MODE_TYPES)
const RETAINED_CAPABILITY_KEYS = new Set<string>(IMAGE_GENERATION_MODE_TYPES.filter(mode => mode !== 'video_to_image'))
const LEGACY_CAPABILITY_KEYS = new Set<string>(['textToImage', 'referenceImage', 'maskedEdit'])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasExactKeys = (value: Record<string, unknown>, expected: ReadonlySet<string>): boolean => {
  const keys = Object.keys(value)
  return keys.length === expected.size && keys.every((key) => expected.has(key))
}

const invalidCapabilities = (message: string): never => {
  throw new ImageGenerationModeError('image_generation_capabilities_invalid', message)
}

const requireBoolean = (value: Record<string, unknown>, key: string, schema: 'canonical' | 'legacy'): boolean => {
  const candidate = value[key]
  if (typeof candidate !== 'boolean') {
    return invalidCapabilities(`${schema} image capability ${key} must be a boolean.`)
  }
  return candidate
}

/**
 * Decodes the canonical four-mode capability record or the exact legacy
 * {textToImage, referenceImage, maskedEdit} record.
 *
 * The legacy referenceImage flag means image_to_image only. It never enables
 * variation implicitly; variation support must be declared by the canonical
 * schema.
 */
export const decodeImageGenerationCapabilities = (value: unknown): ImageGenerationCapabilities => {
  if (!isRecord(value)) {
    return invalidCapabilities('Image generation capabilities must be a plain object.')
  }

  if (hasExactKeys(value, CANONICAL_CAPABILITY_KEYS) || hasExactKeys(value, RETAINED_CAPABILITY_KEYS)) {
    return Object.freeze({
      ...(Object.hasOwn(value, 'video_to_image') ? { video_to_image: requireBoolean(value, 'video_to_image', 'canonical') } : {}),
      text_to_image: requireBoolean(value, 'text_to_image', 'canonical'),
      image_to_image: requireBoolean(value, 'image_to_image', 'canonical'),
      edit: requireBoolean(value, 'edit', 'canonical'),
      variation: requireBoolean(value, 'variation', 'canonical'),
    })
  }

  if (hasExactKeys(value, LEGACY_CAPABILITY_KEYS)) {
    return Object.freeze({
      text_to_image: requireBoolean(value, 'textToImage', 'legacy'),
      image_to_image: requireBoolean(value, 'referenceImage', 'legacy'),
      edit: requireBoolean(value, 'maskedEdit', 'legacy'),
      variation: false,
    })
  }

  const keys = Object.keys(value)
  const hasCanonicalKey = keys.some((key) => CANONICAL_CAPABILITY_KEYS.has(key))
  const hasLegacyKey = keys.some((key) => LEGACY_CAPABILITY_KEYS.has(key))
  if (hasCanonicalKey && hasLegacyKey) {
    return invalidCapabilities('Image generation capabilities cannot mix canonical and legacy fields.')
  }

  return invalidCapabilities(
    'Image generation capabilities must use either the exact canonical four-mode schema or the exact legacy schema.',
  )
}

const invalidMode = (message: string): never => {
  throw new ImageGenerationModeError('image_generation_mode_invalid', message)
}

const assertExactModeKeys = (
  value: Record<string, unknown>,
  expected: readonly string[],
  mode: ImageGenerationModeType,
): void => {
  const expectedKeys = new Set(expected)
  const actualKeys = Object.keys(value)
  if (actualKeys.length !== expectedKeys.size || !actualKeys.every((key) => expectedKeys.has(key))) {
    invalidMode(`${mode} must contain exactly: ${expected.join(', ')}.`)
  }
}

export const decodeImageGenerationMode = <ArtifactBinding>(
  value: unknown,
  decodeArtifactBinding: ImageArtifactBindingDecoder<ArtifactBinding>,
): ImageGenerationMode<ArtifactBinding> => {
  if (!isRecord(value)) {
    return invalidMode('Image generation mode must be a plain object.')
  }

  switch (value.type) {
    case 'text_to_image':
      assertExactModeKeys(value, ['type'], value.type)
      return Object.freeze({ type: value.type })
    case 'video_to_image':
      assertExactModeKeys(value, ['type','videoInputReceipt'], value.type)
      if(typeof value.videoInputReceipt !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/iu.test(value.videoInputReceipt)) return invalidMode('video_to_image requires an opaque owned video receipt.')
      return Object.freeze({ type: value.type, videoInputReceipt: value.videoInputReceipt })
    case 'image_to_image':
      assertExactModeKeys(
        value,
        Object.hasOwn(value, 'additionalInputs') ? ['type', 'input', 'additionalInputs'] : ['type', 'input'],
        value.type,
      )
      if (Object.hasOwn(value, 'additionalInputs')) {
        if (!Array.isArray(value.additionalInputs) || value.additionalInputs.length === 0) {
          return invalidMode('image_to_image additionalInputs must be a non-empty array when provided.')
        }
        if (value.additionalInputs.length > 15) {
          return invalidMode('image_to_image supports at most 16 ordered inputs.')
        }
      }
      return Object.freeze({
        type: value.type,
        input: decodeArtifactBinding(value.input, '$.input'),
        ...(Array.isArray(value.additionalInputs)
          ? {
              additionalInputs: Object.freeze(
                value.additionalInputs.map((input, index) =>
                  decodeArtifactBinding(input, `$.additionalInputs[${index}]`),
                ),
              ),
            }
          : {}),
      })
    case 'edit': {
      const hasMask = Object.hasOwn(value, 'mask')
      assertExactModeKeys(value, hasMask ? ['type', 'image', 'mask'] : ['type', 'image'], value.type)
      return Object.freeze({
        type: value.type,
        image: decodeArtifactBinding(value.image, '$.image'),
        ...(hasMask ? { mask: decodeArtifactBinding(value.mask, '$.mask') } : {}),
      })
    }
    case 'variation':
      assertExactModeKeys(value, ['type', 'image'], value.type)
      return Object.freeze({
        type: value.type,
        image: decodeArtifactBinding(value.image, '$.image'),
      })
    default:
      return invalidMode('Image generation mode type is not supported.')
  }
}

export const imageGenerationModeIsSupported = <ArtifactBinding>(
  mode: ImageGenerationMode<ArtifactBinding>,
  capabilities: ImageGenerationCapabilities,
): boolean => capabilities[mode.type] === true

export const assertImageGenerationModeSupported = <ArtifactBinding>(
  mode: ImageGenerationMode<ArtifactBinding>,
  capabilities: ImageGenerationCapabilities,
): void => {
  if (!imageGenerationModeIsSupported(mode, capabilities)) {
    throw new ImageGenerationModeError(
      'image_generation_mode_unsupported',
      `Image generation mode ${mode.type} is not supported by the selected model.`,
      { mode: mode.type },
    )
  }
}

export const listSupportedImageGenerationModes = (
  capabilities: ImageGenerationCapabilities,
): ImageGenerationModeType[] => IMAGE_GENERATION_MODE_TYPES.filter((mode) => capabilities[mode])
