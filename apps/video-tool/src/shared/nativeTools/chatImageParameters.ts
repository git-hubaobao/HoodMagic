import type { CreateImageTaskRequest } from '@hoodmagic/image-core'

type Parameters = Pick<CreateImageTaskRequest, 'size' | 'quality' | 'outputFormat' | 'count'>
type ModelParameters = Readonly<{
  supportedSizes: readonly string[]
  defaultSize2k?: string
  defaultSize4k?: string
  supportedQualities: readonly Parameters['quality'][]
  supportedFormats: readonly Parameters['outputFormat'][]
  maxOutputCount: number
  maxReferenceImages: number
}>
type Operations = Readonly<{ textToImage: boolean; referenceImage: boolean; maskedEdit: boolean }>

/** Empty optional menus have no selectable values. These are internal DTO defaults,
 * not provider parameters: Main's adapter contract decides what goes on the wire. */
export function chatImageParameterDefaults(model?: ModelParameters) {
  return {
    size: model && [model.defaultSize2k, model.defaultSize4k, ...model.supportedSizes].find(size => size !== undefined && model.supportedSizes.includes(size)),
    quality: model?.supportedQualities[0] ?? 'auto',
    outputFormat: model?.supportedFormats[0] ?? 'png',
    count: 1,
  } as const
}

export function invalidChatImageField(
  model: ModelParameters,
  operations: Operations,
  values: Parameters,
  referenceCount: number,
  masked = false,
): keyof Parameters | 'referenceImages' | 'mask' | undefined {
  if (referenceCount ? !operations.referenceImage || referenceCount > model.maxReferenceImages : !operations.textToImage) return 'referenceImages'
  if (masked && !operations.maskedEdit) return 'mask'
  if (!model.supportedSizes.includes(values.size)) return 'size'
  if (model.supportedQualities.length ? !model.supportedQualities.includes(values.quality) : values.quality !== 'auto') return 'quality'
  if (model.supportedFormats.length ? !model.supportedFormats.includes(values.outputFormat) : values.outputFormat !== 'png') return 'outputFormat'
  if (!Number.isSafeInteger(values.count) || values.count < 1 || values.count > model.maxOutputCount) return 'count'
}
