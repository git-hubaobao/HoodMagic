import { readImageDimensions, readPngAlphaStats, toBuffer } from './imagePayload'
import {
  Image2AdapterError,
  type Image2EditImage,
  type Image2EditMaskColorMode,
  type Image2EditMaskSemantic,
  type Image2EditRequest,
  type Image2EditSubmitMode,
  type Image2GenerateRequest,
  type Image2RequestBody,
  type Image2RequestSummary,
} from './types'

const MAX_IMAGE_EDIT_IMAGES = 16
const MAX_IMAGE_EDIT_TOTAL_BYTES = 50 * 1024 * 1024
const MAX_IMAGE_EDIT_MASK_BYTES = 4 * 1024 * 1024
const IMAGE_2_PIXEL_SIZE = /^[1-9]\d*x[1-9]\d*$/u

export const createFixedImage2Endpoint = (baseUrl: string, operation: 'generations' | 'edits'): string => {
  let url: URL
  try {
    url = new URL(baseUrl.trim())
  } catch {
    throw new Image2AdapterError({
      code: 'invalid_image2_base_url',
      message: 'Image2 provider base URL must be a valid HTTP(S) URL.',
    })
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    throw new Image2AdapterError({
      code: 'invalid_image2_base_url',
      message: 'Image2 provider base URL must be a valid HTTP(S) URL without embedded credentials.',
    })
  }
  const basePath = url.pathname.replace(/\/+$/, '')
  if (/\/images(?:\/(?:generations|edits))?$/i.test(basePath)) {
    throw new Image2AdapterError({
      code: 'invalid_image2_base_url',
      message: 'Configure a provider base URL, not an image operation URL.',
    })
  }
  const imagesRoot = /\/v1$/i.test(basePath) ? `${basePath}/images` : `${basePath}/v1/images`
  url.pathname = `${imagesRoot}/${operation}`
  url.search = ''
  url.hash = ''
  return url.toString()
}

const assertImage2Size = (size: unknown): string => {
  if (typeof size !== 'string' || !IMAGE_2_PIXEL_SIZE.test(size.trim())) {
    throw new Image2AdapterError({
      code: 'invalid_image2_size',
      message: 'Image2 request size must use the lowercase WIDTHxHEIGHT pixel format.',
    })
  }

  return size.trim()
}

const assertNonEmptyString = (value: unknown, code: string, message: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Image2AdapterError({
      code,
      message,
    })
  }

  return value.trim()
}

const assertNonEmptyStringVerbatim = (value: unknown, code: string, message: string): string => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Image2AdapterError({
      code,
      message,
    })
  }

  return value
}

const assertEditImageCount = (images: readonly Image2EditImage[]): void => {
  if (!Array.isArray(images) || images.length === 0) {
    throw new Image2AdapterError({
      code: 'missing_image2_edit_image',
      message: 'Image edit request requires at least one image.',
    })
  }

  if (images.length > MAX_IMAGE_EDIT_IMAGES) {
    throw new Image2AdapterError({
      code: 'too_many_image2_edit_images',
      message: 'Image edit request supports at most 16 images.',
    })
  }
}

const getBufferByteLength = (buffer: ArrayBuffer | Uint8Array): number => {
  return buffer instanceof Uint8Array ? buffer.byteLength : buffer.byteLength
}

const assertEditImageTotalBytes = (images: readonly Image2EditImage[], mask?: Image2EditImage): void => {
  const totalBytes = [...images, ...(mask ? [mask] : [])].reduce(
    (total, image) => total + getBufferByteLength(image.buffer),
    0,
  )

  if (totalBytes > MAX_IMAGE_EDIT_TOTAL_BYTES) {
    throw new Image2AdapterError({
      code: 'image2_edit_images_too_large',
      message: 'Image edit request images must be 50MB or smaller in total.',
    })
  }
}

const assertEditMask = (mask: Image2EditImage | undefined): void => {
  if (!mask) {
    return
  }

  if (mask.mimeType !== 'image/png') {
    throw new Image2AdapterError({
      code: 'invalid_image2_edit_mask',
      message: 'Image edit mask must be an image/png file.',
    })
  }

  if (getBufferByteLength(mask.buffer) >= MAX_IMAGE_EDIT_MASK_BYTES) {
    throw new Image2AdapterError({
      code: 'image2_edit_mask_too_large',
      message: 'Image edit mask must be smaller than 4MB.',
    })
  }
}

const assertImage2N = (n: number | undefined): number => {
  const value = n ?? 1

  if (!Number.isInteger(value) || value < 1 || value > 10) {
    throw new Image2AdapterError({
      code: 'invalid_image2_n',
      message: 'Image2 request n must be an integer from 1 to 10.',
    })
  }

  return value
}

const OPENAI_IMAGE_25_MODELS = new Set([
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-sunburst-2026-09-08',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-flare-2026-09-08',
])

const isOfficialOpenAIImageRoot = (baseUrl: string): boolean => {
  try {
    const root = new URL(baseUrl)
    return (
      root.origin === 'https://api.openai.com' &&
      ['', '/', '/v1', '/v1/'].includes(root.pathname) &&
      !root.username &&
      !root.password &&
      !root.search &&
      !root.hash
    )
  } catch {
    return false
  }
}

const assertImage2Parameters = (
  request: Pick<Image2GenerateRequest, 'provider' | 'model' | 'quality' | 'outputFormat' | 'responseFormat'>,
): void => {
  for (const [name, value, allowed] of [
    [
      'quality',
      request.quality,
      OPENAI_IMAGE_25_MODELS.has(request.model) && isOfficialOpenAIImageRoot(request.provider.baseUrl)
        ? ['auto', 'low', 'medium', 'high', 'xhigh', 'max']
        : ['auto', 'low', 'medium', 'high'],
    ],
    ['output_format', request.outputFormat, ['png', 'jpeg', 'webp']],
    ['response_format', request.responseFormat, ['url', 'b64_json']],
  ] as const) {
    if (value !== undefined && !(allowed as readonly string[]).includes(value)) {
      throw new Image2AdapterError({
        code: `invalid_image2_${name}`,
        message: `Image2 request ${name} is not supported by the selected protocol.`,
      })
    }
  }
}

const image2AdvancedFields = (
  request: Pick<
    Image2GenerateRequest,
    'model' | 'background' | 'inputFidelity' | 'moderation' | 'outputCompression' | 'outputFormat'
  >,
  edit = false,
) => {
  const fields = {
    ...(request.background !== undefined ? { background: request.background } : {}),
    ...(request.moderation !== undefined ? { moderation: request.moderation } : {}),
    ...(request.outputCompression !== undefined ? { output_compression: request.outputCompression } : {}),
    ...(request.inputFidelity !== undefined ? { input_fidelity: request.inputFidelity } : {}),
  }
  if (Object.keys(fields).length && !/^gpt-image-2(?:$|[.-])/u.test(request.model))
    throw new Image2AdapterError({
      code: 'invalid_image2_advanced_parameters',
      message: 'Advanced parameters require a reviewed GPT Image 2 model.',
    })
  if (
    (request.background !== undefined && !['auto', 'opaque', 'transparent'].includes(request.background)) ||
    (request.moderation !== undefined && !['auto', 'low'].includes(request.moderation)) ||
    (request.inputFidelity !== undefined && (!edit || !['high', 'low'].includes(request.inputFidelity))) ||
    (request.outputCompression !== undefined &&
      (!Number.isInteger(request.outputCompression) ||
        request.outputCompression < 0 ||
        request.outputCompression > 100))
  )
    throw new Image2AdapterError({
      code: 'invalid_image2_advanced_parameters',
      message: 'Image advanced parameters are invalid for this operation.',
    })
  if (request.background === 'transparent' && request.outputFormat === 'jpeg')
    throw new Image2AdapterError({
      code: 'invalid_image2_background',
      message: 'Transparent output requires PNG or WebP.',
    })
  if (request.outputCompression !== undefined && request.outputFormat !== 'jpeg' && request.outputFormat !== 'webp')
    throw new Image2AdapterError({
      code: 'invalid_image2_compression',
      message: 'Compression requires JPEG or WebP output.',
    })
  return fields
}

const OPENAI_STREAM_MODELS = new Set(['gpt-image-2', 'gpt-image-2-2026-04-21', ...OPENAI_IMAGE_25_MODELS])

const image2StreamingFields = (
  request: Pick<Image2GenerateRequest, 'provider' | 'model' | 'n' | 'stream' | 'partialImages' | 'responseFormat'>,
) => {
  if (request.stream !== undefined && typeof request.stream !== 'boolean')
    throw new Image2AdapterError({ code: 'invalid_image2_stream', message: 'Image streaming must be a boolean.' })
  if (
    request.partialImages !== undefined &&
    (request.stream !== true ||
      !Number.isInteger(request.partialImages) ||
      request.partialImages < 0 ||
      request.partialImages > 3)
  )
    throw new Image2AdapterError({
      code: 'invalid_image2_partial_images',
      message: 'Partial images require streaming and an integer from 0 to 3.',
    })
  if (request.stream === true) {
    // Stream event identity is not inherited by third-party or compatible providers.
    if (!isOfficialOpenAIImageRoot(request.provider.baseUrl) || !OPENAI_STREAM_MODELS.has(request.model))
      throw new Image2AdapterError({
        code: 'image2_stream_unsupported',
        message: 'Streaming requires a reviewed official OpenAI image model and endpoint.',
      })
    // The reviewed SSE schema has no per-output index. Do not invent a mapping for n > 1.
    if ((request.n ?? 1) !== 1)
      throw new Image2AdapterError({
        code: 'image2_stream_count_unsupported',
        message: 'The reviewed OpenAI streaming contract supports one output per request.',
      })
    if (request.responseFormat !== undefined)
      throw new Image2AdapterError({
        code: 'image2_stream_response_format_unsupported',
        message: 'Official GPT Image streaming always returns base64 and does not accept response_format.',
      })
  }
  return {
    ...(request.stream !== undefined ? { stream: request.stream } : {}),
    ...(request.partialImages !== undefined ? { partial_images: request.partialImages } : {}),
  }
}

export const createImage2RequestBody = (request: Image2GenerateRequest): Image2RequestBody => {
  assertImage2Parameters(request)
  const requestBody: Image2RequestBody = {
    model: request.model,
    prompt: request.prompt,
    size: assertImage2Size(request.size),
    quality: request.quality ?? 'auto',
    n: assertImage2N(request.n),
    ...image2AdvancedFields(request),
    ...image2StreamingFields(request),
  }

  if (request.outputFormat) {
    requestBody.output_format = request.outputFormat
  }

  if (request.responseFormat) {
    requestBody.response_format = request.responseFormat
  }

  return requestBody
}

export const createRequestSummary = (requestBody: Image2RequestBody): Image2RequestSummary => {
  return {
    mode: 'generation',
    model: requestBody.model,
    size: requestBody.size,
    quality: requestBody.quality,
    outputFormat: requestBody.output_format ?? 'not_sent',
    responseFormat: requestBody.response_format ?? 'not_sent',
    n: requestBody.n,
    stream: requestBody.stream,
    partialImages: requestBody.partial_images,
  }
}

const createEditRequestSummary = ({
  fields,
  imageCount,
  images,
  hasMask,
  mask,
  editSubmitMode,
  maskSemantic,
  maskColorMode,
  originalImageWidth,
  originalImageHeight,
  submittedImageWidth,
  submittedImageHeight,
  submittedMaskWidth,
  submittedMaskHeight,
  model,
  n,
  outputFormat,
  quality,
  responseFormat,
  size,
}: {
  fields: string[]
  imageCount: number
  images: readonly Image2EditImage[]
  hasMask?: boolean | undefined
  mask?: Image2EditImage | undefined
  editSubmitMode?: Image2EditSubmitMode | undefined
  maskSemantic?: Image2EditMaskSemantic | undefined
  maskColorMode?: Image2EditMaskColorMode | undefined
  originalImageWidth?: number | undefined
  originalImageHeight?: number | undefined
  submittedImageWidth?: number | undefined
  submittedImageHeight?: number | undefined
  submittedMaskWidth?: number | undefined
  submittedMaskHeight?: number | undefined
  model: string
  n: number | undefined
  outputFormat?: string | undefined
  quality: string
  responseFormat?: string | undefined
  size: string | undefined
}): Image2RequestSummary => {
  const sourceImage = images[0]
  const sourceImageBuffer = sourceImage ? toBuffer(sourceImage.buffer) : undefined
  const sourceImageDimensions = sourceImageBuffer ? readImageDimensions(sourceImageBuffer) : undefined
  const maskBuffer = mask ? toBuffer(mask.buffer) : undefined
  const maskDimensions = maskBuffer ? readImageDimensions(maskBuffer) : undefined
  const maskAlphaStats = maskBuffer && mask?.mimeType === 'image/png' ? readPngAlphaStats(maskBuffer) : undefined
  const imageBuffers = images.map((image) => toBuffer(image.buffer))

  return {
    mode: hasMask ? 'edit' : 'reference',
    model,
    size: size ?? 'not_sent',
    quality,
    outputFormat: outputFormat ?? 'not_sent',
    responseFormat: responseFormat ?? 'not_sent',
    ...(n !== undefined ? { n } : {}),
    imageCount,
    referenceImageNames: images.map((image) => image.name),
    referenceImageTotalBytes: imageBuffers.reduce((total, imageBuffer) => total + imageBuffer.byteLength, 0),
    hasMask,
    multipartFields: fields,
    editSubmitMode,
    maskSemantic,
    maskColorMode,
    imageBytes: sourceImageBuffer?.byteLength,
    originalImageWidth,
    originalImageHeight,
    submittedImageWidth,
    submittedImageHeight,
    submittedMaskWidth,
    submittedMaskHeight,
    sourceImageFileName: sourceImage?.name,
    sourceImageMimeType: sourceImage?.mimeType,
    sourceImageBytes: sourceImageBuffer?.byteLength,
    sourceImageWidth: sourceImageDimensions?.width,
    sourceImageHeight: sourceImageDimensions?.height,
    maskFileName: mask?.name,
    maskMimeType: mask?.mimeType,
    maskBytes: maskBuffer?.byteLength,
    maskWidth: maskDimensions?.width,
    maskHeight: maskDimensions?.height,
    maskHasTransparentPixel: maskAlphaStats?.hasTransparentPixel,
    maskHasOnlyAlpha0And255: maskAlphaStats ? maskAlphaStats.otherAlphaCount === 0 : undefined,
    otherAlphaCount: maskAlphaStats?.otherAlphaCount,
  }
}

const createLocalEditValidationError = (
  code: string,
  message: string,
  requestSummary: Image2RequestSummary,
): Image2AdapterError => {
  return new Image2AdapterError({
    code,
    message,
    requestSummary,
    endpoint: requestSummary.finalEndpoint,
  })
}

export const ensureEditMaskMatchesSourceImage = (requestSummary: Image2RequestSummary): void => {
  if (!requestSummary.hasMask) {
    return
  }

  if (!requestSummary.sourceImageWidth || !requestSummary.sourceImageHeight) {
    throw createLocalEditValidationError(
      'image_dimension_parse_failed',
      'Cannot determine source image dimensions from the actual image buffer before sending image edit request.',
      requestSummary,
    )
  }

  if (!requestSummary.maskWidth || !requestSummary.maskHeight) {
    throw createLocalEditValidationError(
      'mask_dimension_parse_failed',
      'Cannot determine mask dimensions from the actual mask buffer before sending image edit request.',
      requestSummary,
    )
  }

  if (
    requestSummary.sourceImageWidth !== requestSummary.maskWidth ||
    requestSummary.sourceImageHeight !== requestSummary.maskHeight
  ) {
    throw createLocalEditValidationError(
      'mask_dimension_mismatch',
      `Mask size ${requestSummary.maskWidth}x${requestSummary.maskHeight} must match source image size ${requestSummary.sourceImageWidth}x${requestSummary.sourceImageHeight}.`,
      requestSummary,
    )
  }
}

const appendOptionalFormField = (
  formData: FormData,
  name: string,
  value: string | number | boolean | undefined,
): void => {
  if (value !== undefined) {
    formData.append(name, String(value))
  }
}

const toBlobPart = (buffer: ArrayBuffer | Uint8Array): BlobPart => {
  if (buffer instanceof Uint8Array) {
    return buffer.slice()
  }

  return new Uint8Array(buffer)
}

const appendImageFile = (formData: FormData, fieldName: string, image: Image2EditImage): void => {
  const fileName = assertNonEmptyString(
    image.name,
    'invalid_image2_edit_image_name',
    'Image edit image name is required.',
  )
  const mimeType = assertNonEmptyString(
    image.mimeType,
    'invalid_image2_edit_image_mime_type',
    'Image edit image MIME type is required.',
  )

  formData.append(fieldName, new Blob([toBlobPart(image.buffer)], { type: mimeType }), fileName)
}

export const createImage2EditFormData = (
  request: Image2EditRequest,
): { formData: FormData; requestSummary: Image2RequestSummary } => {
  assertImage2Parameters(request)
  assertEditImageCount(request.images)
  assertEditImageTotalBytes(request.images, request.mask)
  assertEditMask(request.mask)

  const advancedFields = { ...image2AdvancedFields(request, true), ...image2StreamingFields(request) }
  const formData = new FormData()
  const model = assertNonEmptyStringVerbatim(
    request.model,
    'missing_image2_edit_model',
    'Image edit request model is required.',
  )
  const prompt = assertNonEmptyStringVerbatim(
    request.prompt,
    'missing_image2_edit_prompt',
    'Image edit request prompt is required.',
  )
  const size = request.size ? assertImage2Size(request.size) : undefined
  const quality = request.quality ?? 'auto'
  const n = request.n === undefined && request.mask ? undefined : assertImage2N(request.n)
  const outputFormat = request.sendOutputFormat === false ? undefined : request.outputFormat
  const responseFormat = request.sendResponseFormat === false ? undefined : request.responseFormat
  const imageField = request.images.length > 1 ? 'image[]' : 'image'
  for (const image of request.images) {
    appendImageFile(formData, imageField, image)
  }

  if (request.mask) {
    appendImageFile(formData, 'mask', request.mask)
  }

  formData.append('prompt', prompt)
  formData.append('model', model)
  appendOptionalFormField(formData, 'size', size)
  appendOptionalFormField(formData, 'quality', quality)
  appendOptionalFormField(formData, 'n', n)
  appendOptionalFormField(formData, 'output_format', outputFormat)
  appendOptionalFormField(formData, 'response_format', responseFormat)
  for (const [key, value] of Object.entries(advancedFields)) appendOptionalFormField(formData, key, value)
  const fields: string[] = [
    ...Object.keys(advancedFields),
    imageField,
    ...(request.mask ? ['mask'] : []),
    'prompt',
    'model',
    ...(size !== undefined ? ['size'] : []),
    'quality',
    ...(n !== undefined ? ['n'] : []),
    ...(outputFormat ? ['output_format'] : []),
    ...(responseFormat ? ['response_format'] : []),
  ]

  return {
    formData,
    requestSummary: {
      ...createEditRequestSummary({
        fields,
        imageCount: request.images.length,
        images: request.images,
        hasMask: Boolean(request.mask),
        mask: request.mask,
        editSubmitMode: request.editSubmitMode,
        maskSemantic: request.maskSemantic,
        maskColorMode: request.maskColorMode,
        originalImageWidth: request.originalImageWidth,
        originalImageHeight: request.originalImageHeight,
        submittedImageWidth: request.submittedImageWidth,
        submittedImageHeight: request.submittedImageHeight,
        submittedMaskWidth: request.submittedMaskWidth,
        submittedMaskHeight: request.submittedMaskHeight,
        model: String(formData.get('model')),
        n: formData.has('n') ? Number(formData.get('n')) : undefined,
        outputFormat: formData.has('output_format') ? String(formData.get('output_format')) : undefined,
        quality: String(formData.get('quality')),
        responseFormat: formData.has('response_format') ? String(formData.get('response_format')) : undefined,
        size: formData.has('size') ? String(formData.get('size')) : undefined,
      }),
      stream: request.stream,
      partialImages: request.partialImages,
    },
  }
}
