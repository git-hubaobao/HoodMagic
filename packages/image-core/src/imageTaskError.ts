import {
  IMAGE_TASK_MAX_OUTPUT_DIMENSION,
  type ImageTaskError,
  type ImageTaskErrorRequestSummary,
  type ImageTaskOutputSize,
} from './imageTaskErrorContracts'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

const sanitizeRequestSummary = (value: unknown): ImageTaskErrorRequestSummary | undefined => {
  if (!isRecord(value)) return undefined

  const { model, size, quality, outputFormat, responseFormat } = value
  if (
    typeof model !== 'string' ||
    typeof size !== 'string' ||
    typeof quality !== 'string' ||
    typeof outputFormat !== 'string' ||
    typeof responseFormat !== 'string'
  ) {
    return undefined
  }

  const mode = value.mode
  const editSubmitMode = value.editSubmitMode
  const maskSemantic = value.maskSemantic
  const maskColorMode = value.maskColorMode

  return {
    model,
    ...(typeof value.httpStatus === 'number' &&
    Number.isInteger(value.httpStatus) &&
    value.httpStatus >= 100 &&
    value.httpStatus <= 599
      ? { httpStatus: value.httpStatus }
      : {}),
    ...(typeof value.responseRequestId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value.responseRequestId)
      ? { responseRequestId: value.responseRequestId }
      : {}),
    ...(typeof value.returnedImageCount === 'number' &&
    Number.isInteger(value.returnedImageCount) &&
    value.returnedImageCount >= 0 &&
    value.returnedImageCount <= 1024
      ? { returnedImageCount: value.returnedImageCount }
      : {}),
    size,
    quality,
    outputFormat,
    responseFormat,
    ...(mode === 'generation' || mode === 'edit' || mode === 'reference' || mode === 'video_to_image' ? { mode } : {}),
    ...(typeof value.n === 'number' ? { n: value.n } : {}),
    ...(typeof value.imageCount === 'number' ? { imageCount: value.imageCount } : {}),
    ...(isStringArray(value.referenceImageNames) ? { referenceImageNames: [...value.referenceImageNames] } : {}),
    ...(typeof value.referenceImageTotalBytes === 'number'
      ? { referenceImageTotalBytes: value.referenceImageTotalBytes }
      : {}),
    ...(typeof value.hasMask === 'boolean' ? { hasMask: value.hasMask } : {}),
    ...(isStringArray(value.multipartFields) ? { multipartFields: [...value.multipartFields] } : {}),
    ...(editSubmitMode === 'original' || editSubmitMode === 'compatible' ? { editSubmitMode } : {}),
    ...(maskSemantic === 'transparent-edit' || maskSemantic === 'opaque-edit' ? { maskSemantic } : {}),
    ...(maskColorMode === 'white' || maskColorMode === 'transparent-black' || maskColorMode === 'black'
      ? { maskColorMode }
      : {}),
    ...(typeof value.imageBytes === 'number' ? { imageBytes: value.imageBytes } : {}),
    ...(typeof value.originalImageWidth === 'number' ? { originalImageWidth: value.originalImageWidth } : {}),
    ...(typeof value.originalImageHeight === 'number' ? { originalImageHeight: value.originalImageHeight } : {}),
    ...(typeof value.submittedImageWidth === 'number' ? { submittedImageWidth: value.submittedImageWidth } : {}),
    ...(typeof value.submittedImageHeight === 'number' ? { submittedImageHeight: value.submittedImageHeight } : {}),
    ...(typeof value.submittedMaskWidth === 'number' ? { submittedMaskWidth: value.submittedMaskWidth } : {}),
    ...(typeof value.submittedMaskHeight === 'number' ? { submittedMaskHeight: value.submittedMaskHeight } : {}),
    ...(typeof value.sourceImageFileName === 'string' ? { sourceImageFileName: value.sourceImageFileName } : {}),
    ...(typeof value.sourceImageMimeType === 'string' ? { sourceImageMimeType: value.sourceImageMimeType } : {}),
    ...(typeof value.sourceImageBytes === 'number' ? { sourceImageBytes: value.sourceImageBytes } : {}),
    ...(typeof value.sourceImageWidth === 'number' ? { sourceImageWidth: value.sourceImageWidth } : {}),
    ...(typeof value.sourceImageHeight === 'number' ? { sourceImageHeight: value.sourceImageHeight } : {}),
    ...(typeof value.maskFileName === 'string' ? { maskFileName: value.maskFileName } : {}),
    ...(typeof value.maskMimeType === 'string' ? { maskMimeType: value.maskMimeType } : {}),
    ...(typeof value.maskBytes === 'number' ? { maskBytes: value.maskBytes } : {}),
    ...(typeof value.maskWidth === 'number' ? { maskWidth: value.maskWidth } : {}),
    ...(typeof value.maskHeight === 'number' ? { maskHeight: value.maskHeight } : {}),
    ...(typeof value.maskHasTransparentPixel === 'boolean'
      ? { maskHasTransparentPixel: value.maskHasTransparentPixel }
      : {}),
    ...(typeof value.maskHasOnlyAlpha0And255 === 'boolean'
      ? { maskHasOnlyAlpha0And255: value.maskHasOnlyAlpha0And255 }
      : {}),
    ...(typeof value.otherAlphaCount === 'number' ? { otherAlphaCount: value.otherAlphaCount } : {}),
  }
}

const positiveSafeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= IMAGE_TASK_MAX_OUTPUT_DIMENSION

const imageTaskOutputSizeKeys = ['expectedWidth', 'expectedHeight', 'actualWidth', 'actualHeight'] as const

export const sanitizeImageTaskOutputSize = (value: unknown): ImageTaskOutputSize | undefined => {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (
    keys.length !== imageTaskOutputSizeKeys.length ||
    !keys.every((key) => imageTaskOutputSizeKeys.includes(key as (typeof imageTaskOutputSizeKeys)[number]))
  ) {
    return undefined
  }
  const { expectedWidth, expectedHeight, actualWidth, actualHeight } = value
  if (
    !positiveSafeInteger(expectedWidth) ||
    !positiveSafeInteger(expectedHeight) ||
    !positiveSafeInteger(actualWidth) ||
    !positiveSafeInteger(actualHeight)
  ) {
    return undefined
  }
  return Object.freeze({ expectedWidth, expectedHeight, actualWidth, actualHeight })
}

export const sanitizeImageTaskError = (value: unknown): ImageTaskError => {
  const error = isRecord(value) ? value : {}
  const isOutputSizeMismatch = error.code === 'image_output_size_mismatch'
  const requestSummary = sanitizeRequestSummary(error.requestSummary)
  const outputSize = isOutputSizeMismatch ? sanitizeImageTaskOutputSize(error.outputSize) : undefined

  return {
    message: isOutputSizeMismatch
      ? 'Image output dimensions do not match the requested output size.'
      : typeof error.message === 'string'
        ? error.message
        : 'Image task failed.',
    ...(typeof error.code === 'string' ? { code: error.code } : {}),
    ...(typeof error.status === 'number' ? { status: error.status } : {}),
    ...(typeof error.upstreamType === 'string' ? { upstreamType: error.upstreamType } : {}),
    ...(typeof error.upstreamCode === 'string' ? { upstreamCode: error.upstreamCode } : {}),
    ...(requestSummary ? { requestSummary } : {}),
    ...(outputSize ? { outputSize } : {}),
    ...(Number.isSafeInteger(error.outputIndex) &&
    (error.outputIndex as number) >= 0 &&
    (error.outputIndex as number) < 1024
      ? { outputIndex: error.outputIndex as number }
      : {}),
    ...(isRecord(error.outputFormat) &&
    ['png', 'jpeg', 'webp'].includes(error.outputFormat.expected as string) &&
    ['png', 'jpeg', 'webp'].includes(error.outputFormat.actual as string)
      ? {
          outputFormat: { expected: error.outputFormat.expected, actual: error.outputFormat.actual } as NonNullable<
            ImageTaskError['outputFormat']
          >,
        }
      : {}),
  }
}
