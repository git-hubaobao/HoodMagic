import { describe, expect, it } from 'vitest'

import {
  IMAGE_ASPECT_RATIO_OPTIONS,
  IMAGE_RESOLUTION_OPTIONS,
  type ImageAspectRatioOption,
  type ImageResolutionOption,
  inferImageParameterSelection,
  resolveImageSizeForSelection,
} from './imageGenerationParameters'

const expectedFixedSizes = {
  '2k': {
    '21:9': '2016x864',
    '16:9': '2048x1152',
    '3:2': '2016x1344',
    '4:3': '2048x1536',
    '1:1': '1920x1920',
    '3:4': '1536x2048',
    '2:3': '1344x2016',
    '9:16': '1152x2048',
  },
  '4k': {
    '21:9': '3808x1632',
    '16:9': '3840x2160',
    '3:2': '3216x2144',
    '4:3': '2880x2160',
    '1:1': '2160x2160',
    '3:4': '2160x2880',
    '2:3': '2144x3216',
    '9:16': '2160x3840',
  },
} as const

const fixedRatios = Object.keys(expectedFixedSizes['2k']) as Array<keyof typeof expectedFixedSizes['2k']>
const fixedResolutions = Object.keys(expectedFixedSizes) as Array<'2k'|'4k'>
const expectedFixedSizeCases = fixedResolutions.flatMap((resolution) =>
  fixedRatios.map((ratio) => [ratio, resolution, expectedFixedSizes[resolution][ratio]] as const),
)

const allExpectedFixedSizes = expectedFixedSizeCases.map(([, , size]) => size)

describe('image generation parameter options', () => {
  it('uses Main projection even when two tiers share a fixed model limit', () => {
    const sizeSelections = [
      {
        aspectRatio: '1:1' as const,
        resolutionTier: '4k' as const,
        size: '1024x1024',
        width: 1024,
        height: 1024,
        available: true,
        experimental: false,
        atModelLimit: true,
      },
    ]
    expect(
      resolveImageSizeForSelection({ ratio: '1:1', resolution: '4k', supportedSizes: ['1024x1024'], sizeSelections }),
    ).toBe('1024x1024')
    expect(inferImageParameterSelection('1024x1024', sizeSelections)).toEqual({ ratio: '1:1', resolution: '4k' })
  })
  it('respects an unavailable Main projection instead of locally enabling a known pixel size', () => {
    expect(
      resolveImageSizeForSelection({
        ratio: '1:1',
        resolution: '4k',
        supportedSizes: ['2160x2160'],
        sizeSelections: [
          {
            aspectRatio: '1:1',
            resolutionTier: '4k',
            available: false,
            experimental: false,
            reason: 'Operation does not support dimensions',
          },
        ],
      }),
    ).toBe('')
  })
  it('keeps the reference order and labels for aspect ratio choices', () => {
    expect(IMAGE_ASPECT_RATIO_OPTIONS.map((option) => option.value)).toEqual([
      'smart',
      '21:9',
      '16:9',
      '3:2',
      '4:3',
      '1:1',
      '3:4',
      '2:3',
      '9:16',
    ])
    expect(IMAGE_ASPECT_RATIO_OPTIONS.map((option) => option.label)).toEqual([
      '智能',
      '21:9',
      '16:9',
      '3:2',
      '4:3',
      '1:1',
      '3:4',
      '2:3',
      '9:16',
    ])
  })

  it('keeps the reference order and labels for resolution choices', () => {
    expect(IMAGE_RESOLUTION_OPTIONS).toEqual([
      { value: '512px', label: '512px' },
      { value: '1k', label: '标准 1K' },
      { value: '2k', label: '高清 2K' },
      { value: '4k', label: '超清 4K' },
    ])
  })

  it.each([
    ['1920x1920', { ratio: '1:1', resolution: '2k' }],
    ['3840x2160', { ratio: '16:9', resolution: '4k' }],
    ['1152x2048', { ratio: '9:16', resolution: '2k' }],
  ])('infers the visible controls from %s', (size, expected) => {
    expect(inferImageParameterSelection(size)).toEqual(expected)
  })

  it('resolves only an exact model-supported size for explicit controls', () => {
    expect(
      resolveImageSizeForSelection({
        ratio: '16:9',
        resolution: '4k',
        supportedSizes: ['1024x1024', '2048x1152', '3840x2160'],
      }),
    ).toBe('3840x2160')
    expect(
      resolveImageSizeForSelection({
        ratio: '16:9',
        resolution: '4k',
        supportedSizes: ['1024x1024', '2048x1152'],
      }),
    ).toBe('')
  })

  it.each(expectedFixedSizeCases)(
    'maps %s at %s to the deterministic %s image-2 size',
    (ratio, resolution, expectedSize) => {
      expect(
        resolveImageSizeForSelection({
          ratio,
          resolution,
          supportedSizes: [
            '1024x1024',
            '1536x1024',
            '1024x1536',
            '2040x1360',
            ...allExpectedFixedSizes.slice().reverse(),
          ],
        }),
      ).toBe(expectedSize)
      expect(inferImageParameterSelection(expectedSize)).toEqual({ ratio, resolution })
    },
  )

  it('uses only the reviewed model default for smart sizing', () => {
    const ratio: ImageAspectRatioOption = 'smart'
    const resolution: ImageResolutionOption = '2k'
    expect(
      resolveImageSizeForSelection({
        ratio,
        resolution,
        currentSize: '1536x1024',
        supportedSizes: ['1024x1024', '1536x1024'],
      }),
    ).toBe('')
    expect(
      resolveImageSizeForSelection({
        ratio,
        resolution,
        currentSize: '1024x1024',
        defaultSize: '1536x1024',
        supportedSizes: ['1024x1024', '1536x1024'],
      }),
    ).toBe('1536x1024')
  })

  it('does not infer a smart size from a different resolution tier', () => {
    expect(
      resolveImageSizeForSelection({
        ratio: 'smart',
        resolution: '4k',
        currentSize: '2048x1152',
        supportedSizes: ['2048x1152', '3840x2160'],
      }),
    ).toBe('')
    expect(
      resolveImageSizeForSelection({
        ratio: 'smart',
        resolution: '4k',
        defaultSize: '3840x2160',
        supportedSizes: ['2048x1152', '3840x2160'],
      }),
    ).toBe('3840x2160')
  })

  it('restores standard pixel ratios without calling them model defaults', () => {
    expect(inferImageParameterSelection('1536x1024')).toEqual({ ratio: '3:2', resolution: '2k' })
    expect(inferImageParameterSelection('1024x1024')).toEqual({ ratio: '1:1', resolution: '2k' })
    expect(inferImageParameterSelection('1024x1536')).toEqual({ ratio: '2:3', resolution: '2k' })
  })
})
