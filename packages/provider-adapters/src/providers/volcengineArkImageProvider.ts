import { sanitizeImageLayerMetadata } from '@hoodmagic/image-core'
import { createArkImageStream } from '../image2/imageStreams'
import { fetchImage2, normalizeImages, readJsonResponse, toAdapterError } from '../image2/response'
import {
  Image2AdapterError,
  type Image2GenerateRequest,
  type Image2GenerateResult,
  type Image2RequestOptions,
} from '../image2/types'
import { captureImageUsage } from '../image2/usageReceipt'

import {
  assertProviderImageBaseUrl,
  assertProviderImageRequest,
  createProviderImageRequestSummary,
} from './imageGenerationContract'
import { thirdPartyOperationUrl } from './thirdPartyEndpoint'

export type VolcengineArkImageRequestBody = {
  stream?: boolean
  layer_decomposition?: boolean
  background?: 'opaque' | 'transparent'
  model: string
  prompt: string
  size: string
  response_format?: 'url' | 'b64_json'
  output_format?: 'png' | 'jpeg'
  image?: string[]
  watermark?: boolean
  optimize_prompt_options?: { mode: 'standard' | 'fast' }
  sequential_image_generation?: 'auto'
  sequential_image_generation_options?: { max_images: number }
}

export type VolcengineArkImageRequest = Image2GenerateRequest & {
  layerDecomposition?: boolean
  layerResolution?: 'auto' | '1K' | '1.5K' | '2K'
  referenceImageDataUrls?: readonly string[]
  referenceImageUrls?: readonly string[]
  transportProtocol?: 'third-party-images'
  watermark?: boolean
  promptOptimizeMode?: 'standard' | 'fast'
}

export const getVolcengineArkImageGenerationUrl = (baseUrl: string): string => {
  const url = assertProviderImageBaseUrl(
    baseUrl,
    'volcengine_ark_image_base_url_invalid',
    'Volcengine Ark image provider base URL must be an HTTPS service root or /api/v3 root without credentials, query parameters, or fragments.',
  )
  const basePath = url.pathname.replace(/\/+$/u, '')
  if (/\/api\/v3\//iu.test(basePath)) {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_base_url_invalid',
      message:
        'Volcengine Ark image provider base URL must be a service root or /api/v3 root without an operation path.',
    })
  }
  const apiRoot = /\/api\/v3$/iu.test(basePath) ? basePath : `${basePath}/api/v3`
  url.pathname = `${apiRoot}/images/generations`
  return url.toString()
}

export const buildVolcengineArkImageGenerationRequestBody = (
  request: VolcengineArkImageRequest,
): VolcengineArkImageRequestBody => {
  const { model } = assertProviderImageRequest(
    request.layerDecomposition && !request.prompt.trim() ? { ...request, prompt: 'layer decomposition' } : request,
    'volcengine_ark',
  )
  const prompt = request.prompt.trim()
  const pro = ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'].includes(model)
  const legacy = ['doubao-seedream-4-5-251128', 'doubao-seedream-4-0-250828'].includes(model)
  if (!pro && !legacy && !['doubao-seedream-5-0-260128', 'doubao-seedream-5-0-lite-260128'].includes(model)) {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_model_unsupported',
      message: 'This exact Seedream model has no reviewed image contract.',
    })
  }
  if ((request.stream !== undefined && typeof request.stream !== 'boolean') || request.partialImages !== undefined)
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_stream_unsupported',
      message: 'Seedream stream is a boolean and has no partial_images parameter.',
    })
  if (
    request.stream === true &&
    (request.transportProtocol ||
      request.layerDecomposition ||
      !['doubao-seedream-5-0-lite-260128', 'doubao-seedream-4-5-251128', 'doubao-seedream-4-0-250828'].includes(model))
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_stream_unsupported',
      message: 'The exact Seedream model or operation has no reviewed streaming contract.',
    })
  if (request.stream === true && request.responseFormat === 'url')
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_stream_unsupported',
      message: 'Seedream previews require base64 output.',
    })
  if (
    request.stream === true &&
    (new URL(request.provider.baseUrl).origin !== 'https://ark.cn-beijing.volces.com' ||
      !['', '/', '/api/v3', '/api/v3/'].includes(new URL(request.provider.baseUrl).pathname))
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_stream_unsupported',
      message: 'Seedream streaming is available only on the reviewed official endpoint.',
    })
  const [width = 0, height = 0] = request.size.split('x').map(Number)
  const area = width * height
  if (
    area < (pro || model === 'doubao-seedream-4-0-250828' ? 921600 : 3686400) ||
    area > (pro ? 4624220 : 16777216) ||
    width / height < 1 / 16 ||
    width / height > 16
  ) {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_size_invalid',
      message: 'The size is outside this exact Seedream model contract.',
    })
  }
  const references = request.referenceImageUrls ?? request.referenceImageDataUrls ?? []
  if (
    references.length > (pro ? 10 : 14) ||
    references.some((value) =>
      request.referenceImageUrls
        ? !/^https:\/\//u.test(value) || new URL(value).search !== '' || new URL(value).username !== ''
        : !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/u.test(value),
    )
  ) {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_reference_invalid',
      message: 'Seedream reference images are invalid.',
    })
  }
  if (
    request.quality !== undefined ||
    request.outputFormat === 'webp' ||
    (legacy && request.outputFormat !== undefined && request.outputFormat !== 'jpeg')
  ) {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_parameter_unsupported',
      message: 'Volcengine Ark image generation does not support the requested unverified image parameter.',
    })
  }

  if (
    (request.layerDecomposition !== undefined && !pro) ||
    (request.layerResolution !== undefined && !request.layerDecomposition)
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_parameter_unsupported',
      message: 'Layer settings are available only for Seedream pro/flash decomposition.',
    })
  if (request.layerDecomposition && (references.length !== 1 || (request.n ?? 1) !== 1 || request.transportProtocol))
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_reference_invalid',
      message: 'Layer decomposition requires exactly one official reference and a single request.',
    })
  if (
    request.layerDecomposition &&
    references.some((value) => !request.referenceImageUrls && !/^data:image\/(png|jpeg);base64,/u.test(value))
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_reference_invalid',
      message: 'Layer decomposition supports PNG or JPEG.',
    })
  if (
    request.background !== undefined &&
    (!pro ||
      request.background === 'auto' ||
      request.layerDecomposition ||
      (request.background === 'transparent' &&
        (references.length !== 1 || request.outputFormat === 'jpeg' || !references[0]?.startsWith('data:image/png;'))))
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_parameter_unsupported',
      message: 'Transparent Seedream edits require one alpha PNG and PNG output.',
    })
  if (
    request.promptOptimizeMode === 'fast' &&
    !['doubao-seedream-5-0-pro-260628', 'doubao-seedream-4-0-250828'].includes(model)
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_parameter_unsupported',
      message: 'Fast prompt optimization is not available for this model.',
    })
  if (
    request.n !== undefined &&
    (!Number.isInteger(request.n) || request.n < 1 || request.n > (pro ? 1 : 15 - references.length))
  )
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_count_invalid',
      message: 'Seedream requested outputs and references exceed the model limit.',
    })
  return {
    model,
    prompt,
    ...(request.stream !== undefined ? { stream: request.stream } : {}),
    ...(request.n && request.n > 1
      ? { sequential_image_generation: 'auto' as const, sequential_image_generation_options: { max_images: request.n } }
      : {}),
    size: request.layerDecomposition ? (request.layerResolution ?? 'auto') : request.size.trim(),
    ...(request.layerDecomposition !== undefined ? { layer_decomposition: request.layerDecomposition } : {}),
    ...(request.background ? { background: request.background } : {}),
    ...(request.watermark !== undefined ? { watermark: request.watermark } : {}),
    ...(request.promptOptimizeMode ? { optimize_prompt_options: { mode: request.promptOptimizeMode } } : {}),
    ...(references.length ? { image: [...references] } : {}),
    ...(request.stream
      ? { response_format: 'b64_json' as const }
      : request.responseFormat
        ? { response_format: request.responseFormat }
        : {}),
    ...(request.outputFormat ? { output_format: request.outputFormat } : {}),
  }
}

export const generateVolcengineArkImage = async (
  request: VolcengineArkImageRequest,
  options: Image2RequestOptions = {},
): Promise<Image2GenerateResult> => {
  if (request.transportProtocol && request.referenceImageDataUrls?.length) {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_reference_unsupported',
      message: 'This third-party contract documents public reference URLs; inline image references are not enabled.',
    })
  }
  if (request.transportProtocol && request.model !== 'doubao-seedream-5-0-260128') {
    throw new Image2AdapterError({
      code: 'volcengine_ark_image_model_unsupported',
      message: 'This exact model has no reviewed third-party contract.',
    })
  }
  const endpoint = request.transportProtocol
    ? thirdPartyOperationUrl(request.provider.baseUrl, '/v1/images/generations')
    : getVolcengineArkImageGenerationUrl(request.provider.baseUrl)
  const requestBody = buildVolcengineArkImageGenerationRequestBody(request)
  const requestSummary = createProviderImageRequestSummary(request, endpoint)
  // Ark group count uses sequential_image_generation_options, never the OpenAI n field.
  delete requestSummary.n
  if (request.layerDecomposition) requestSummary.size = requestBody.size
  requestSummary.imageCount = request.referenceImageUrls?.length ?? request.referenceImageDataUrls?.length ?? 0
  requestSummary.stream = request.stream
  if (request.stream) requestSummary.responseFormat = 'b64_json'
  const stream = request.stream ? createArkImageStream(requestBody.model, request.n ?? 1, options) : undefined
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
    { ...options, fetch: (input, init) => (options.fetch ?? globalThis.fetch)(input, { ...init, redirect: 'error' }) },
    stream?.onEvent,
  )
  const streamed = response.status >= 200 && response.status < 300 ? stream?.finish() : undefined
  const responseBody = streamed ? streamed.body : readJsonResponse(response, requestSummary)
  if (response.status < 200 || response.status >= 300) {
    throw toAdapterError(response, responseBody, requestSummary, request.provider.apiKey, endpoint)
  }
  await captureImageUsage('ark-images', responseBody, options)
  let images = streamed ? streamed.images : normalizeImages(responseBody)
  if (!images.length)
    throw new Image2AdapterError({
      code: 'no_image_returned',
      message: 'Seedream completed without a successful image.',
      requestSummary,
    })
  if (streamed) {
    requestSummary.returnedImageCount = images.length
    requestSummary.responseImageFields = images.map(() => 'b64_json')
  }
  if (request.layerDecomposition) {
    const entries = (responseBody as unknown as { data?: Record<string, unknown>[] }).data
    try {
      if (!Array.isArray(entries) || entries.length < 1 || entries.length > 17 || images.length !== entries.length)
        throw new TypeError('Incomplete layers')
      images = images.map((image, index) => {
        const entry = entries[index]
        if (!entry || entry.error || entry.z_index !== index) throw new TypeError('Invalid layer ordering')
        return {
          ...image,
          layer: sanitizeImageLayerMetadata({
            zIndex: entry.z_index,
            name: entry.name ?? '',
            description: entry.description ?? '',
            ...(entry.bounding_box !== undefined ? { boundingBox: entry.bounding_box } : {}),
          }),
        }
      })
    } catch {
      throw new Image2AdapterError({
        code: 'volcengine_ark_layer_response_invalid',
        message: 'The provider returned an incomplete or invalid layer set.',
      })
    }
  }
  return {
    images,
    request: {
      model: requestBody.model,
      size: requestBody.size,
      outputFormat: requestBody.output_format,
      responseFormat: requestBody.response_format,
    },
    requestSummary,
  }
}
