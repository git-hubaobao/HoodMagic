import { type Image2AspectRatio, type ImageSizeSelectionOption, resolveImage2ProviderSize } from '@hoodmagic/image-core'

export type ImageAspectRatioOption = Image2AspectRatio

export type ImageResolutionOption = '512px' | '1k' | '2k' | '4k'

export type ImageParameterSelection = Readonly<{
  ratio: ImageAspectRatioOption
  resolution: ImageResolutionOption
}>

export type ImageParameterLabels = Readonly<{
  aspectRatio: string
  resolution: string
  smart: string
  '21:9': string
  '16:9': string
  '3:2': string
  '4:3': string
  '1:1': string
  '3:4': string
  '2:3': string
  '9:16': string
  '1:4': string
  '1:8': string
  '4:1': string
  '4:5': string
  '5:4': string
  '8:1': string
  '512px': string
  '1k': string
  '2k': string
  '4k': string
}>

export type ImageParameterLabelOverrides = Partial<ImageParameterLabels>

export type ImageParameterOption<T extends string> = Readonly<{
  value: T
  label: string
}>

const defaultLabels: ImageParameterLabels = {
  aspectRatio: '选择比例',
  resolution: '选择分辨率',
  smart: '智能',
  '21:9': '21:9',
  '16:9': '16:9',
  '3:2': '3:2',
  '4:3': '4:3',
  '1:1': '1:1',
  '3:4': '3:4',
  '2:3': '2:3',
  '9:16': '9:16',
  '1:4': '1:4',
  '1:8': '1:8',
  '4:1': '4:1',
  '4:5': '4:5',
  '5:4': '5:4',
  '8:1': '8:1',
  '512px': '512px' ,
  '1k': '标准 1K',
  '2k': '高清 2K',
  '4k': '超清 4K',
}

const aspectRatioValues: readonly ImageAspectRatioOption[] = [
  'smart',
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '1:1',
  '3:4',
  '2:3',
  '9:16',
  '1:4',
  '1:8',
  '4:1',
  '4:5',
  '5:4',
  '8:1',
]

const resolutionValues: readonly ImageResolutionOption[] = ['512px', '1k', '2k', '4k']

export const getImageParameterLabels = (overrides: ImageParameterLabelOverrides = {}): ImageParameterLabels => ({
  ...defaultLabels,
  ...overrides,
})

export const getImageAspectRatioOptions = (
  overrides: ImageParameterLabelOverrides = {},
  selections?: readonly ImageSizeSelectionOption[],
): readonly ImageParameterOption<ImageAspectRatioOption>[] => {
  const labels = getImageParameterLabels(overrides)
  // Additional native ratios appear only when the selected Main-reviewed model admits them.
  return aspectRatioValues.filter(value => !['1:4','1:8','4:1','4:5','5:4','8:1'].includes(value) || selections?.some(entry => entry.aspectRatio === value && entry.available)).map((value) => ({ value, label: labels[value] }))
}

export const getImageResolutionOptions = (
  overrides: ImageParameterLabelOverrides = {},
): readonly ImageParameterOption<ImageResolutionOption>[] => {
  const labels = getImageParameterLabels(overrides)
  return resolutionValues.map((value) => ({ value, label: labels[value] }))
}

export const IMAGE_ASPECT_RATIO_OPTIONS = getImageAspectRatioOptions()
export const IMAGE_RESOLUTION_OPTIONS = getImageResolutionOptions()

type RatioParts = Readonly<{ width: number; height: number }>

const ratioParts: Readonly<Record<Exclude<ImageAspectRatioOption, 'smart'>, RatioParts>> = {
  '21:9': { width: 21, height: 9 },
  '16:9': { width: 16, height: 9 },
  '3:2': { width: 3, height: 2 },
  '4:3': { width: 4, height: 3 },
  '1:1': { width: 1, height: 1 },
  '3:4': { width: 3, height: 4 },
  '2:3': { width: 2, height: 3 },
  '9:16': { width: 9, height: 16 },
  '1:4': { width: 1, height: 4 },
  '1:8': { width: 1, height: 8 },
  '4:1': { width: 4, height: 1 },
  '4:5': { width: 4, height: 5 },
  '5:4': { width: 5, height: 4 },
  '8:1': { width: 8, height: 1 },
}

const sizePattern = /^\s*(\d+)\s*x\s*(\d+)\s*$/i
const twoKLongestSide = 2048

export type SafeImageDimensions = Readonly<{
  width: number
  height: number
}>

export const parseSafeImageDimensions = (value: unknown): SafeImageDimensions | undefined => {
  if (typeof value !== 'string') return undefined
  const match = sizePattern.exec(value)
  if (!match) return undefined

  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return undefined
  }
  return { width, height }
}

export const formatSafeImageDimensions = ({ width, height }: SafeImageDimensions): string => `${width} x ${height}`

type ParsedImageSize = Readonly<{
  value: string
  width: number
  height: number
  longestSide: number
}>

const parseSupportedSize = (value: string): ParsedImageSize | undefined => {
  const dimensions = parseSafeImageDimensions(value)
  if (!dimensions) return undefined

  return {
    value,
    ...dimensions,
    longestSide: Math.max(dimensions.width, dimensions.height),
  }
}

const resolutionForSize = (size: ParsedImageSize): ImageResolutionOption =>
  size.longestSide > twoKLongestSide ? '4k' : '2k'

const canonicalSelectionForSize = (size: string): ImageParameterSelection | undefined => {
  for (const ratio of Object.keys(ratioParts) as Array<Exclude<ImageAspectRatioOption, 'smart'>>) {
    for (const resolution of resolutionValues) {
      const resolved = resolveImage2ProviderSize({ aspectRatio: ratio, resolutionTier: resolution })
      if (resolved.ok && resolved.value.providerSize === size) {
        return { ratio, resolution }
      }
    }
  }
  return undefined
}

/**
 * Infer the two presentation controls from a provider size without changing
 * the provider-facing size string. Unknown or automatic values stay smart.
 */
export const inferImageParameterSelection = (
  size: string | undefined,
  selections?: readonly ImageSizeSelectionOption[],
): ImageParameterSelection => {
  const projected = selections?.find((entry) => entry.available && entry.size === size && entry.aspectRatio !== 'smart')
  if (projected) return { ratio: projected.aspectRatio, resolution: projected.resolutionTier }
  const standardRatio =
    size === '1024x1024' ? '1:1' : size === '1536x1024' ? '3:2' : size === '1024x1536' ? '2:3' : undefined
  if (standardRatio) return { ratio: standardRatio, resolution: '2k' }
  const parsed = size === undefined ? undefined : parseSupportedSize(size)
  if (parsed === undefined) return { ratio: 'smart', resolution: '2k' }

  return canonicalSelectionForSize(size ?? '') ?? { ratio: 'smart', resolution: resolutionForSize(parsed) }
}

export type ResolveImageSizeForSelectionInput = Readonly<{
  ratio: ImageAspectRatioOption
  resolution: ImageResolutionOption
  supportedSizes: readonly string[]
  sizeSelections?: readonly ImageSizeSelectionOption[] | undefined
  /**
   * A Main-projected, reviewed model default for the requested tier. Smart
   * selection is unavailable when the catalog intentionally omits this value.
   */
  defaultSize?: string
  /** Retained for call-site compatibility. It must never choose a new size. */
  currentSize?: string
}>

/**
 * Resolve presentation controls to an exact reviewed provider size. Never
 * substitute a nearest aspect ratio, a different tier, or a current value.
 */
export const resolveImageSizeForSelection = ({
  ratio,
  resolution,
  supportedSizes,
  defaultSize,
  sizeSelections,
}: ResolveImageSizeForSelectionInput): string => {
  if (sizeSelections) {
    const selection = sizeSelections.find((entry) => entry.aspectRatio === ratio && entry.resolutionTier === resolution)
    return selection?.available ? (selection.size ?? '') : ''
  }
  if (ratio === 'smart') {
    if (!defaultSize || !supportedSizes.includes(defaultSize)) return ''
    const parsedDefault = parseSupportedSize(defaultSize)
    return parsedDefault && resolutionForSize(parsedDefault) === resolution ? defaultSize : ''
  }

  const fixedSize = resolveImage2ProviderSize({ aspectRatio: ratio, resolutionTier: resolution })
  return fixedSize.ok && supportedSizes.includes(fixedSize.value.providerSize) ? fixedSize.value.providerSize : ''
}
