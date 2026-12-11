import { fetchImage2, normalizeImages, readJsonResponse, toAdapterError } from '../image2/response'
import {
  Image2AdapterError,
  type Image2GenerateRequest,
  type Image2EditImage,
  type Image2GenerateResult,
  type Image2RequestOptions,
} from '../image2/types'

import {
  asRecord,
  assertProviderImageBaseUrl,
  assertProviderImageRequest,
  assertSuccessfulProviderBaseResponse,
  createProviderImageRequestSummary,
  type ProviderImageSize,
} from './imageGenerationContract'

export type MiniMaxImageRequestBody = {
  model: string
  prompt: string
  width?: number
  height?: number
  aspect_ratio?: string
  subject_reference?: { type: 'character'; image_file: string }[]
  seed?: number
  prompt_optimizer?: boolean
  aigc_watermark?: boolean
  style?: { style_type: string; style_weight?: number }
  response_format?: 'url' | 'base64'
  n?: number
}

export type MiniMaxImageRequest = Image2GenerateRequest & {
  images?: readonly Image2EditImage[]
  seed?: number
  promptOptimizer?: boolean
  watermark?: boolean
  style?: { type: '漫画' | '元气' | '中世纪' | '水彩'; weight?: number }
}
const LIVE_SIZES: Record<string, string> = {
  '1024x1024': '1:1', '1280x720': '16:9', '1152x864': '4:3',
  '1248x832': '3:2', '832x1248': '2:3', '864x1152': '3:4', '720x1280': '9:16',
}

const validateMiniMaxRequest = (
  request: MiniMaxImageRequest,
): { model: string; prompt: string; size: ProviderImageSize } => {
  const validated = assertProviderImageRequest((({ images: _images, ...rest }) => rest)(request), 'minimax')
  if (validated.prompt.length > 1500) throw new Image2AdapterError({ code: 'minimax_image_prompt_invalid', message: 'MiniMax image prompts must not exceed 1500 characters.' })
  if (validated.model === 'image-01-live' ? !LIVE_SIZES[request.size] : !isMiniMaxImage01CustomSize(validated.size)) {
    throw new Image2AdapterError({
      code: 'minimax_image_size_invalid',
      message: 'MiniMax fixed image dimensions must be from 512 to 2048 pixels and multiples of 8.',
    })
  }
  if (request.quality !== undefined || request.outputFormat !== undefined) {
    throw new Image2AdapterError({
      code: 'minimax_image_parameter_unsupported',
      message: 'MiniMax image generation does not support the requested unverified image parameter.',
    })
  }
  return validated
}

const isMiniMaxImage01CustomSize = (size: ProviderImageSize): boolean =>
  size.width >= 512 &&
  size.width <= 2048 &&
  size.height >= 512 &&
  size.height <= 2048 &&
  size.width % 8 === 0 &&
  size.height % 8 === 0

export const getMiniMaxImageGenerationUrl = (baseUrl: string): string => {
  const url = assertProviderImageBaseUrl(
    baseUrl,
    'minimax_image_base_url_invalid',
    'MiniMax image provider base URL must be an HTTPS service root without credentials, query parameters, or fragments.',
  )
  const basePath = url.pathname.replace(/\/+$/u, '').replace(/\/v1$/iu, '')
  url.pathname = `${basePath}/v1/image_generation`
  return url.toString()
}

export const buildMiniMaxImageGenerationRequestBody = (request: MiniMaxImageRequest): MiniMaxImageRequestBody => {
  const { model, prompt, size } = validateMiniMaxRequest(request)
  if (request.n !== undefined && (!Number.isInteger(request.n) || request.n < 1 || request.n > 9)) {
    throw new Image2AdapterError({
      code: 'minimax_image_n_invalid',
      message: 'MiniMax image generation n must be an integer from 1 to 9.',
    })
  }

  if (request.seed !== undefined && !Number.isSafeInteger(request.seed)) throw new Image2AdapterError({ code: 'minimax_image_seed_invalid', message: 'MiniMax seed must be a safe integer.' })
  if (request.style && (model !== 'image-01-live' || !['漫画','元气','中世纪','水彩'].includes(request.style.type) || (request.style.weight !== undefined && (!Number.isFinite(request.style.weight) || request.style.weight <= 0 || request.style.weight > 1)))) throw new Image2AdapterError({ code: 'minimax_image_style_invalid', message: 'MiniMax Live style is invalid.' })
  const references = request.images ?? []
  // The documented interface describes a portrait subject. Use one explicit identity reference.
  if (references.length > 1) throw new Image2AdapterError({ code: 'minimax_image_reference_limit', message: 'Select one portrait reference.' })
  const subjectReference = references.map(image => {
    const bytes = Buffer.from(image.buffer instanceof Uint8Array ? image.buffer : new Uint8Array(image.buffer))
    if (!['image/png','image/jpeg'].includes(image.mimeType) || !bytes.length || bytes.length >= 10 * 1024 * 1024) throw new Image2AdapterError({ code: 'minimax_image_reference_invalid', message: 'MiniMax reference must be a PNG or JPEG smaller than 10 MB.' })
    return { type: 'character' as const, image_file: `data:${image.mimeType};base64,${bytes.toString('base64')}` }
  })
  return {
    model,
    prompt,
    ...(model === 'image-01-live' ? { aspect_ratio: LIVE_SIZES[request.size]! } : { width: size.width, height: size.height }),
    ...(subjectReference.length ? { subject_reference: subjectReference } : {}),
    ...(request.seed !== undefined ? { seed: request.seed } : {}),
    ...(request.promptOptimizer !== undefined ? { prompt_optimizer: request.promptOptimizer } : {}),
    ...(request.watermark !== undefined ? { aigc_watermark: request.watermark } : {}),
    ...(request.style ? { style: { style_type: request.style.type, ...(request.style.weight !== undefined ? { style_weight: request.style.weight } : {}) } } : {}),
    ...(request.responseFormat ? { response_format: request.responseFormat === 'url' ? 'url' : 'base64' } : {}),
    ...(request.n !== undefined ? { n: request.n } : {}),
  }
}

const normalizeMiniMaxImages = (responseBody: unknown) => {
  const data = asRecord(asRecord(responseBody).data)
  const imageUrls = Array.isArray(data.image_urls) ? data.image_urls : []
  const imageBase64 = Array.isArray(data.image_base64) ? data.image_base64 : []
  return normalizeImages({
    data: [...imageUrls.map((url) => ({ url })), ...imageBase64.map((b64_json) => ({ b64_json }))],
  })
}

export const generateMiniMaxImage = async (
  request: MiniMaxImageRequest,
  options: Image2RequestOptions = {},
): Promise<Image2GenerateResult> => {
  const endpoint = getMiniMaxImageGenerationUrl(request.provider.baseUrl)
  const requestBody = buildMiniMaxImageGenerationRequestBody(request)
  const requestSummary = {
    ...createProviderImageRequestSummary(request, endpoint),
    size: request.size,
    imageCount: request.images?.length ?? 0,
    responseFormat: requestBody.response_format ?? 'not_sent',
    n: requestBody.n,
  }
  const response = await fetchImage2(
    endpoint,
    {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${request.provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    },
    requestSummary,
    options,
  )
  const responseBody = readJsonResponse(response, requestSummary)
  if (response.status < 200 || response.status >= 300) {
    throw toAdapterError(response, responseBody, requestSummary, request.provider.apiKey, endpoint)
  }
  assertSuccessfulProviderBaseResponse(responseBody, 'minimax', requestSummary, response.status)

  return {
    images: normalizeMiniMaxImages(responseBody),
    request: {
      model: requestBody.model,
      size: request.size.trim(),
      responseFormat: request.responseFormat,
      n: requestBody.n,
    },
    requestSummary,
  }
}
