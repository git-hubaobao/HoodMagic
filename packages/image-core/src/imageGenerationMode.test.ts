import { describe, expect, it } from 'vitest'

import {
  assertImageGenerationModeSupported,
  decodeImageGenerationCapabilities,
  decodeImageGenerationMode,
  type ImageGenerationCapabilities,
  type ImageGenerationMode,
  ImageGenerationModeError,
  listSupportedImageGenerationModes,
} from './imageGenerationMode'

type Binding = Readonly<{ artifactId: string }>

const decodeBinding = (value: unknown, path: string): Binding => {
  const artifactId =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>).artifactId
      : undefined
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    typeof artifactId !== 'string' ||
    !artifactId.trim()
  ) {
    throw new TypeError(`${path} must be an artifact binding.`)
  }
  return Object.freeze({ artifactId })
}

const allCapabilities: ImageGenerationCapabilities = {
  text_to_image: true,
  image_to_image: true,
  edit: true,
  variation: true,
}

describe('image generation capability decoding', () => {
  it.each([
    {
      name: 'canonical capabilities',
      input: {
        text_to_image: true,
        image_to_image: false,
        edit: true,
        variation: true,
      },
      expected: {
        text_to_image: true,
        image_to_image: false,
        edit: true,
        variation: true,
      },
    },
    {
      name: 'legacy capabilities with reference input',
      input: { textToImage: true, referenceImage: true, maskedEdit: false },
      expected: {
        text_to_image: true,
        image_to_image: true,
        edit: false,
        variation: false,
      },
    },
    {
      name: 'legacy edit-only capabilities',
      input: { textToImage: false, referenceImage: false, maskedEdit: true },
      expected: {
        text_to_image: false,
        image_to_image: false,
        edit: true,
        variation: false,
      },
    },
  ])('decodes $name without ambiguous inference', ({ input, expected }) => {
    const decoded = decodeImageGenerationCapabilities(input)

    expect(decoded).toEqual(expected)
    expect(Object.isFrozen(decoded)).toBe(true)
  })

  it.each([
    ['a non-object', null],
    ['an array', []],
    ['a partial canonical schema', { text_to_image: true }],
    [
      'a canonical schema with an unknown field',
      {
        text_to_image: true,
        image_to_image: true,
        edit: true,
        variation: false,
        unknown: false,
      },
    ],
    [
      'a legacy schema with an unknown field',
      { textToImage: true, referenceImage: true, maskedEdit: false, unknown: false },
    ],
    [
      'a mixed canonical and legacy schema',
      {
        text_to_image: true,
        image_to_image: true,
        edit: false,
        variation: false,
        referenceImage: true,
      },
    ],
    [
      'a non-boolean capability',
      {
        text_to_image: true,
        image_to_image: true,
        edit: false,
        variation: 'false',
      },
    ],
  ])('rejects %s', (_name, input) => {
    expect(() => decodeImageGenerationCapabilities(input)).toThrowError(
      expect.objectContaining({ code: 'image_generation_capabilities_invalid' }),
    )
  })

  it('maps legacy referenceImage only to image_to_image and rejects variation explicitly', () => {
    const capabilities = decodeImageGenerationCapabilities({
      textToImage: true,
      referenceImage: true,
      maskedEdit: true,
    })
    const variation: ImageGenerationMode<Binding> = {
      type: 'variation',
      image: { artifactId: 'artifact-1' },
    }

    expect(capabilities.image_to_image).toBe(true)
    expect(capabilities.variation).toBe(false)
    expect(() => assertImageGenerationModeSupported(variation, capabilities)).toThrowError(
      expect.objectContaining({
        code: 'image_generation_mode_unsupported',
        mode: 'variation',
        message: 'Image generation mode variation is not supported by the selected model.',
      }),
    )
  })
})

describe('image generation mode decoding and validation', () => {
  it('requires explicit video capability and preserves only the opaque video receipt', () => {
    const mode = { type: 'video_to_image', videoInputReceipt: '37f8e64e-0121-43d1-adef-427e912f02ed' } as const
    const decoded = decodeImageGenerationMode(mode, decodeBinding)
    expect(decoded).toEqual(mode)
    expect(Object.isFrozen(decoded)).toBe(true)
    expect(() => assertImageGenerationModeSupported(decoded, allCapabilities)).toThrow('not supported')
    const capabilities = decodeImageGenerationCapabilities({ ...allCapabilities, video_to_image: true })
    expect(() => assertImageGenerationModeSupported(decoded, capabilities)).not.toThrow()
    expect(listSupportedImageGenerationModes(capabilities)).toEqual(['text_to_image','image_to_image','video_to_image','edit','variation'])
    for (const invalid of [
      { ...mode, videoInputReceipt: 'https://example.test/video.mp4' },
      { ...mode, videoInputReceipt: 'files/raw-provider-id' },
      { ...mode, input: { artifactId: 'mixed-image' } },
      { ...mode, mask: { artifactId: 'mixed-mask' } },
    ]) expect(() => decodeImageGenerationMode(invalid, decodeBinding)).toThrow()
    expect(() => decodeImageGenerationCapabilities({ ...allCapabilities, video_to_image: 'true' })).toThrow()
  })

  it.each([
    {
      name: 'text-to-image',
      input: { type: 'text_to_image' },
      expected: { type: 'text_to_image' },
    },
    {
      name: 'image-to-image',
      input: { type: 'image_to_image', input: { artifactId: 'artifact-input' } },
      expected: { type: 'image_to_image', input: { artifactId: 'artifact-input' } },
    },
    {
      name: 'ordered multi-reference image-to-image',
      input: {
        type: 'image_to_image',
        input: { artifactId: 'artifact-input' },
        additionalInputs: [{ artifactId: 'artifact-second' }, { artifactId: 'artifact-third' }],
      },
      expected: {
        type: 'image_to_image',
        input: { artifactId: 'artifact-input' },
        additionalInputs: [{ artifactId: 'artifact-second' }, { artifactId: 'artifact-third' }],
      },
    },
    {
      name: 'edit without mask',
      input: { type: 'edit', image: { artifactId: 'artifact-image' } },
      expected: { type: 'edit', image: { artifactId: 'artifact-image' } },
    },
    {
      name: 'edit with mask',
      input: {
        type: 'edit',
        image: { artifactId: 'artifact-image' },
        mask: { artifactId: 'artifact-mask' },
      },
      expected: {
        type: 'edit',
        image: { artifactId: 'artifact-image' },
        mask: { artifactId: 'artifact-mask' },
      },
    },
    {
      name: 'variation',
      input: { type: 'variation', image: { artifactId: 'artifact-image' } },
      expected: { type: 'variation', image: { artifactId: 'artifact-image' } },
    },
  ])('decodes explicit $name mode', ({ input, expected }) => {
    expect(decodeImageGenerationMode(input, decodeBinding)).toEqual(expected)
  })

  it.each([
    ['unknown mode', { type: 'upscale' }],
    ['text-to-image with an input', { type: 'text_to_image', input: { artifactId: 'artifact-1' } }],
    ['image-to-image without input', { type: 'image_to_image' }],
    [
      'image-to-image with empty additional inputs',
      { type: 'image_to_image', input: { artifactId: 'artifact-1' }, additionalInputs: [] },
    ],
    ['image-to-image with legacy image field', { type: 'image_to_image', image: { artifactId: 'artifact-1' } }],
    ['edit without an image', { type: 'edit' }],
    [
      'variation with an unexpected mask',
      {
        type: 'variation',
        image: { artifactId: 'artifact-1' },
        mask: { artifactId: 'artifact-mask' },
      },
    ],
  ])('rejects %s', (_name, input) => {
    expect(() => decodeImageGenerationMode(input, decodeBinding)).toThrowError(
      expect.objectContaining({ code: 'image_generation_mode_invalid' }),
    )
  })

  it('delegates artifact binding validation with the exact field path', () => {
    expect(() =>
      decodeImageGenerationMode({ type: 'edit', image: { artifactId: 'artifact-1' }, mask: {} }, decodeBinding),
    ).toThrow('$.mask must be an artifact binding.')
  })

  it.each([
    ['text_to_image', { type: 'text_to_image' }],
    ['image_to_image', { type: 'image_to_image', input: { artifactId: 'artifact-1' } }],
    ['edit', { type: 'edit', image: { artifactId: 'artifact-1' } }],
    ['variation', { type: 'variation', image: { artifactId: 'artifact-1' } }],
  ] as const)('accepts supported %s and rejects it when disabled', (type, mode) => {
    expect(() =>
      assertImageGenerationModeSupported(mode as ImageGenerationMode<Binding>, allCapabilities),
    ).not.toThrow()
    expect(() =>
      assertImageGenerationModeSupported(mode as ImageGenerationMode<Binding>, {
        ...allCapabilities,
        [type]: false,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'image_generation_mode_unsupported',
        mode: type,
      }),
    )
  })

  it('lists supported modes in stable protocol order', () => {
    expect(
      listSupportedImageGenerationModes({
        text_to_image: true,
        image_to_image: false,
        edit: true,
        variation: false,
      }),
    ).toEqual(['text_to_image', 'edit'])
  })

  it('exports a typed domain error', () => {
    const error = new ImageGenerationModeError('image_generation_mode_unsupported', 'unsupported', {
      mode: 'variation',
    })
    expect(error).toBeInstanceOf(TypeError)
    expect(error).toMatchObject({
      name: 'ImageGenerationModeError',
      code: 'image_generation_mode_unsupported',
      mode: 'variation',
    })
  })
})
