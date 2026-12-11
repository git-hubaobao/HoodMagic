import { describe, expect, it } from 'vitest'

import {
  buildImageSizeSelections,
  GPT_IMAGE_PRODUCT_SIZES,
  IMAGE_2_PROVIDER_SIZES,
  parseImageSize,
  resolveImage2ProviderSize,
  resolveImageSize,
  validateExplicitImageSize,
} from './imageSize'

describe('image size parsing', () => {
  it('parses a trimmed WIDTHxHEIGHT value', () => {
    expect(parseImageSize(' 1536x1024 ')).toEqual({
      ok: true,
      value: { width: 1536, height: 1024 },
    })
  })

  it.each(['1024X1024', '1024', '1024.5x1024', 'x1024', '1024x'])('rejects invalid size format %s', (size) => {
    expect(parseImageSize(size)).toEqual({
      ok: false,
      error: {
        code: 'invalid_image_size_format',
        message: 'Image size must use the WIDTHxHEIGHT format.',
      },
    })
  })
})

describe('explicit image size validation', () => {
  it.each([
    [0, 1024],
    [-16, 1024],
    [1024.5, 1024],
  ])('requires positive integer dimensions (%s x %s)', (width, height) => {
    expect(validateExplicitImageSize(width, height)).toMatchObject({
      ok: false,
      error: { code: 'invalid_image_size_dimensions' },
    })
  })

  it('requires both dimensions to use the 16-pixel grid', () => {
    expect(validateExplicitImageSize(1025, 1024)).toMatchObject({
      ok: false,
      error: { code: 'invalid_image_size_grid' },
    })
  })

  it('rejects a side longer than 3840 pixels', () => {
    expect(validateExplicitImageSize(3856, 1024)).toMatchObject({
      ok: false,
      error: { code: 'image_size_too_large' },
    })
  })

  it('rejects an area below 655360 pixels', () => {
    expect(validateExplicitImageSize(800, 800)).toMatchObject({
      ok: false,
      error: { code: 'image_size_area_too_small' },
    })
  })

  it('accepts the full 4K square area used by image-2 ratio conversion', () => {
    expect(validateExplicitImageSize(3840, 3840)).toEqual({
      ok: true,
      value: { width: 3840, height: 3840 },
    })
  })

  it('rejects an aspect ratio wider than 3:1', () => {
    expect(validateExplicitImageSize(3072, 1008)).toMatchObject({
      ok: false,
      error: { code: 'image_size_aspect_ratio_too_wide' },
    })
  })

  it('accepts a valid size at the 3:1 ratio boundary', () => {
    expect(validateExplicitImageSize(3072, 1024)).toEqual({
      ok: true,
      value: { width: 3072, height: 1024 },
    })
  })
})

describe('image size resolution', () => {
  it.each([
    ['2k', '21:9', '2016x864'],
    ['2k', '16:9', '2048x1152'],
    ['2k', '3:2', '2016x1344'],
    ['2k', '4:3', '2048x1536'],
    ['2k', '1:1', '1920x1920'],
    ['2k', '3:4', '1536x2048'],
    ['2k', '2:3', '1344x2016'],
    ['2k', '9:16', '1152x2048'],
    ['4k', '21:9', '3808x1632'],
    ['4k', '16:9', '3840x2160'],
    ['4k', '3:2', '3216x2144'],
    ['4k', '4:3', '2880x2160'],
    ['4k', '1:1', '2160x2160'],
    ['4k', '3:4', '2160x2880'],
    ['4k', '2:3', '2144x3216'],
    ['4k', '9:16', '2160x3840'],
  ] as const)('maps %s + %s to one fixed image-2 size', (resolutionTier, aspectRatio, providerSize) => {
    expect(resolveImage2ProviderSize({ resolutionTier, aspectRatio })).toEqual({
      ok: true,
      value: { resolutionTier, aspectRatio, providerSize },
    })
  })

  it('exposes exactly 16 fixed image-2 mappings', () => {
    expect(Object.values(IMAGE_2_PROVIDER_SIZES).flatMap((tier) => Object.values(tier))).toHaveLength(16)
  })

  it('resolves smart using the catalog default at the requested tier', () => {
    expect(
      resolveImage2ProviderSize({ aspectRatio: 'smart', resolutionTier: '4k', modelDefaultSize: '3840x2160' }),
    ).toEqual({
      ok: true,
      value: { aspectRatio: 'smart', resolutionTier: '4k', providerSize: '3840x2160' },
    })
    expect(
      resolveImage2ProviderSize({ aspectRatio: 'smart', resolutionTier: '4k', modelDefaultSize: '2048x1152' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'image_size_tier_mismatch' },
    })
  })

  it('resolves automatic sizing without dimensions', () => {
    expect(resolveImageSize({ mode: 'auto' })).toEqual({
      ok: true,
      value: { mode: 'auto', size: 'auto' },
    })
  })

  it('rejects an unsupported mode', () => {
    expect(resolveImageSize({ mode: 'dynamic' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_image_size_mode' },
    })
  })

  it.each([undefined, 'auto'])('requires a non-auto fixed size (%s)', (fixedSize) => {
    const input = fixedSize === undefined ? { mode: 'fixed' as const } : { mode: 'fixed' as const, fixedSize }

    expect(resolveImageSize(input)).toMatchObject({
      ok: false,
      error: { code: 'missing_fixed_image_size' },
    })
  })

  it('rejects an explicit size outside the supported presets', () => {
    expect(resolveImageSize({ mode: 'fixed', fixedSize: '1280x720' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_fixed_image_size_preset' },
    })
  })

  it('resolves a standard fixed preset', () => {
    expect(resolveImageSize({ mode: 'fixed', fixedSize: '1536x1024' })).toEqual({
      ok: true,
      value: {
        mode: 'fixed',
        size: '1536x1024',
        width: 1536,
        height: 1024,
        is4K: false,
      },
    })
  })

  it.each(['3808x1632', '3840x2160', '3840x2560', '3840x2880', '3840x3840', '2880x3840', '2560x3840', '2160x3840'])(
    'marks the 4K preset %s',
    (fixedSize) => {
      expect(resolveImageSize({ mode: 'fixed', fixedSize })).toMatchObject({
        ok: true,
        value: { is4K: true },
      })
    },
  )
})

describe('Main image size selection projection', () => {
  it('satisfies independent ratio, grid, direction and tier budget checks for all 16 public presets', () => {
    const options = buildImageSizeSelections({ supportedSizes: GPT_IMAGE_PRODUCT_SIZES })
    const fixed = options.filter((option) => option.aspectRatio !== 'smart')
    expect(fixed).toHaveLength(16)
    for (const option of fixed) {
      expect(option.available).toBe(true)
      const [a, b] = option.aspectRatio.split(':').map(Number) as [number, number]
      const width = option.width,
        height = option.height
      if (width === undefined || height === undefined) throw new Error('Missing projected pixels')
      expect(width * b).toBe(height * a)
      expect(width % 16).toBe(0)
      expect(height % 16).toBe(0)
      expect(width * height).toBeLessThanOrEqual(option.resolutionTier === '2k' ? 3_686_400 : 8_294_400)
      expect(Math.max(width, height)).toBeLessThanOrEqual(option.resolutionTier === '2k' ? 2048 : 3840)
      if (option.resolutionTier === '4k') expect(Math.min(width, height)).toBeLessThanOrEqual(2160)
      expect(option.experimental).toBe(width * height > 3_686_400)
    }
    expect(fixed.find((option) => option.aspectRatio === '1:1' && option.resolutionTier === '4k')?.size).toBe(
      '2160x2160',
    )
  })

  it('chooses lower exact-ratio sizes for fixed catalogs and explains real unavailable choices', () => {
    const options = buildImageSizeSelections({ supportedSizes: ['1024x1024', '1536x1024', '1024x1536'] })
    expect(options.find((option) => option.aspectRatio === '1:1' && option.resolutionTier === '4k')).toMatchObject({
      available: true,
      size: '1024x1024',
      atModelLimit: true,
    })
    expect(options.find((option) => option.aspectRatio === '16:9')).toMatchObject({
      available: false,
      reason: expect.any(String),
    })
    expect(options.find((option) => option.aspectRatio === '3:2')).toMatchObject({ available: true, size: '1536x1024' })
  })

  it('keeps all standard pixels explicit and never aliases them to a smart default', () => {
    for (const size of ['1024x1024', '1536x1024', '1024x1536']) expect(GPT_IMAGE_PRODUCT_SIZES).toContain(size)
  })
})
