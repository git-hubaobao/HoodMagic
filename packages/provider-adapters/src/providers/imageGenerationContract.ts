import { Image2AdapterError, type Image2GenerateRequest, type Image2RequestSummary } from '../image2/types'

const PIXEL_SIZE = /^([1-9]\d*)x([1-9]\d*)$/u

const UNSUPPORTED_IMAGE_INPUT_FIELDS = [
  'image',
  'images',
  'inputImage',
  'input_image',
  'mask',
  'referenceImages',
  'references',
  'subjectReference',
  'subject_reference',
] as const

export type ProviderImageSize = Readonly<{
  width: number
  height: number
}>

export const assertProviderImageBaseUrl = (baseUrl: string, errorCode: string, message: string): URL => {
  let url: URL
  try {
    url = new URL(baseUrl.trim())
  } catch {
    throw new Image2AdapterError({ code: errorCode, message })
  }

  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Image2AdapterError({ code: errorCode, message })
  }
  return url
}

export const assertProviderImageRequest = (
  request: Image2GenerateRequest,
  providerName: string,
): { model: string; prompt: string; size: ProviderImageSize } => {
  const untypedRequest = request as unknown as Record<string, unknown>
  const unsupportedField = UNSUPPORTED_IMAGE_INPUT_FIELDS.find((field) => untypedRequest[field] !== undefined)
  if (unsupportedField) {
    throw new Image2AdapterError({
      code: `${providerName}_image_edit_unsupported`,
      message: `${providerName} image generation supports prompt-to-image requests only.`,
    })
  }

  const model = request.model.trim()
  if (!model) {
    throw new Image2AdapterError({
      code: `${providerName}_image_model_missing`,
      message: `${providerName} image generation requires a model.`,
    })
  }
  const prompt = request.prompt.trim()
  if (!prompt) {
    throw new Image2AdapterError({
      code: `${providerName}_image_prompt_missing`,
      message: `${providerName} image generation requires a prompt.`,
    })
  }
  const size = parseProviderImageSize(request.size, providerName)

  if (!request.provider.apiKey.trim()) {
    throw new Image2AdapterError({
      code: `${providerName}_image_api_key_missing`,
      message: `${providerName} image generation requires an API key.`,
    })
  }

  return { model, prompt, size }
}

export const parseProviderImageSize = (value: string, providerName: string): ProviderImageSize => {
  const match = PIXEL_SIZE.exec(value.trim())
  if (!match) {
    throw new Image2AdapterError({
      code: `${providerName}_image_size_invalid`,
      message: `${providerName} image generation size must use the lowercase WIDTHxHEIGHT pixel format.`,
    })
  }

  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
    throw new Image2AdapterError({
      code: `${providerName}_image_size_invalid`,
      message: `${providerName} image generation size is outside the supported numeric range.`,
    })
  }
  return { width, height }
}

export const createProviderImageRequestSummary = (
  request: Image2GenerateRequest,
  endpoint: string,
): Image2RequestSummary => ({
  mode: 'generation',
  model: request.model.trim(),
  size: request.size.trim(),
  quality: request.quality ?? 'not_sent',
  outputFormat: request.outputFormat ?? 'not_sent',
  responseFormat: request.responseFormat ?? 'not_sent',
  ...(request.n !== undefined ? { n: request.n } : {}),
  finalEndpoint: endpoint,
})

export const assertSuccessfulProviderBaseResponse = (
  responseBody: unknown,
  providerName: string,
  requestSummary: Image2RequestSummary,
  status: number,
): void => {
  const root = asRecord(responseBody)
  const baseResponse = asRecord(root.base_resp)
  const statusCode = baseResponse.status_code
  if (!Number.isInteger(statusCode)) {
    throw new Image2AdapterError({
      code: `${providerName}_image_protocol_error`,
      message: `${providerName} image generation response is missing a valid base response status.`,
      status,
      endpoint: requestSummary.finalEndpoint,
      requestSummary,
      retryHint: 'manual_retry',
    })
  }
  if (statusCode !== 0) {
    throw new Image2AdapterError({
      code: `${providerName}_image_upstream_error`,
      message: `${providerName} image generation request was rejected by the provider.`,
      status,
      upstreamCode: String(statusCode),
      endpoint: requestSummary.finalEndpoint,
      requestSummary,
      retryHint: 'manual_retry',
    })
  }
}

export const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
