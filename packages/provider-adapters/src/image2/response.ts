import {
  type ProviderHttpResponse,
  ProviderTransportError,
  parseProviderRetryAfterMs,
  summarizeProviderErrorBody,
} from '@hoodmagic/video-core'
import type { ImageSseEvent } from './boundedSse'
import { normalizeImagePayload } from './imagePayload'
import { requestImage2Json, requestImage2Stream } from './transport'
import {
  Image2AdapterError,
  type Image2GeneratedImage,
  type Image2RequestOptions,
  type Image2RequestSummary,
  type Image2ResponseBody,
} from './types'

export const readJsonResponse = (
  response: ProviderHttpResponse,
  requestSummary: Image2RequestSummary,
): Image2ResponseBody => {
  if (response.body.byteLength === 0) {
    if (response.status >= 200 && response.status < 300) {
      throw new Image2AdapterError({
        code: 'image2_protocol_error',
        message: 'Image2 returned an empty successful response.',
        status: response.status,
        endpoint: requestSummary.finalEndpoint,
        requestSummary,
        retryHint: 'manual_retry',
      })
    }
    return {}
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(response.body)
    return JSON.parse(text) as Image2ResponseBody
  } catch {
    if (response.status >= 200 && response.status < 300) {
      throw new Image2AdapterError({
        code: 'image2_protocol_error',
        message: 'Image2 returned malformed JSON.',
        status: response.status,
        endpoint: requestSummary.finalEndpoint,
        requestSummary,
        retryHint: 'manual_retry',
      })
    }
    return {}
  }
}

const mapProviderTransportError = (
  error: ProviderTransportError,
  endpoint: string,
  requestSummary: Image2RequestSummary,
): Image2AdapterError => {
  if (error.code === 'PROVIDER_TIMEOUT') {
    return new Image2AdapterError({
      code: 'image2_request_timeout',
      message: 'The image request timed out and upstream acceptance is unknown.',
      endpoint,
      requestSummary,
      retryHint: 'manual_retry',
    })
  }
  if (error.code === 'CANCELED') {
    return new Image2AdapterError({
      code: 'image2_request_aborted',
      message: 'The local image request was aborted; upstream acceptance is unknown.',
      endpoint,
      requestSummary,
      retryHint: 'manual_retry',
    })
  }
  if (error.code === 'PROVIDER_PROTOCOL_ERROR') {
    return new Image2AdapterError({
      code: 'image2_protocol_error',
      message: 'Image2 returned a response that failed transport validation.',
      endpoint,
      requestSummary,
      retryHint: 'manual_retry',
    })
  }
  return new Image2AdapterError({
    code: 'image2_transport_error',
    message: 'The image request failed before a response was received; upstream acceptance is unknown.',
    endpoint,
    requestSummary,
    retryHint: 'manual_retry',
  })
}

export const fetchImage2 = async (
  endpoint: string,
  init: RequestInit,
  requestSummary: Image2RequestSummary,
  options: Image2RequestOptions,
  onEvent?: (event: ImageSseEvent) => Promise<void>,
): Promise<ProviderHttpResponse> => {
  options.onRequestSummary?.(requestSummary)
  try {
    const fetchImpl = options.fetch ?? globalThis.fetch
    const send = onEvent
      ? (url: string, request: RequestInit, transportOptions: Image2RequestOptions) =>
          requestImage2Stream(url, request, transportOptions, onEvent)
      : requestImage2Json
    const response = await send(endpoint, init, {
      ...options,
      fetch: async (input, wireInit) => {
        if (!/\/images\/(?:generations|edits)$/.test(new URL(endpoint).pathname)) return fetchImpl(input, wireInit)
        // Inspect the body at the final HTTP-client boundary, including multipart serialization.
        const encoded = new Request(input, wireInit)
        const multipart = encoded.headers.get('content-type')?.startsWith('multipart/form-data') === true
        const fields = multipart ? await encoded.formData() : ((await encoded.json()) as Record<string, unknown>)
        const read = (key: string): unknown => (fields instanceof FormData ? fields.get(key) : fields[key])
        const fieldNames = fields instanceof FormData ? [...new Set(fields.keys())] : Object.keys(fields)
        const safeFieldNames = fieldNames.filter((key) =>
          [
            'model',
            'prompt',
            'size',
            'quality',
            'output_format',
            'response_format',
            'n',
            'stream',
            'partial_images',
            'image',
            'image[]',
            'images',
            'mask',
          ].includes(key),
        )
        requestSummary.transport = {
          encoding: multipart ? 'multipart' : 'json',
          size: typeof read('size') === 'string' ? String(read('size')) : 'not_sent',
          quality: typeof read('quality') === 'string' ? String(read('quality')) : 'not_sent',
          outputFormat: typeof read('output_format') === 'string' ? String(read('output_format')) : 'not_sent',
          responseFormat: typeof read('response_format') === 'string' ? String(read('response_format')) : 'not_sent',
          n: read('n') === null || read('n') === undefined ? undefined : Number(read('n')),
          stream:
            read('stream') === null || read('stream') === undefined
              ? undefined
              : read('stream') === true || read('stream') === 'true'
                ? true
                : read('stream') === false || read('stream') === 'false'
                  ? false
                  : undefined,
          partialImages:
            read('partial_images') === null || read('partial_images') === undefined
              ? undefined
              : Number(read('partial_images')),
          imageCount:
            fields instanceof FormData
              ? fields.getAll('image').length + fields.getAll('image[]').length
              : Array.isArray(read('images'))
                ? (read('images') as unknown[]).length
                : Array.isArray(read('image'))
                  ? (read('image') as unknown[]).length
                  : typeof read('image') === 'string'
                    ? 1
                    : 0,
          hasMask: fields instanceof FormData ? fields.has('mask') : !!read('mask'),
          fieldNames: safeFieldNames,
        }
        if (
          requestSummary.transport.size !== requestSummary.size ||
          requestSummary.transport.quality !== requestSummary.quality ||
          requestSummary.transport.n !== requestSummary.n ||
          requestSummary.transport.stream !== requestSummary.stream ||
          requestSummary.transport.partialImages !== requestSummary.partialImages ||
          requestSummary.transport.outputFormat !== requestSummary.outputFormat ||
          requestSummary.transport.responseFormat !== requestSummary.responseFormat ||
          requestSummary.transport.imageCount !== (requestSummary.imageCount ?? 0) ||
          requestSummary.transport.hasMask !== (requestSummary.hasMask ?? false)
        ) {
          throw new Image2AdapterError({
            code: 'image_request_contract_mismatch',
            message: 'Final HTTP fields differ from the compiled image request.',
            requestSummary,
          })
        }
        options.onRequestSummary?.(requestSummary)
        return fetchImpl(input, wireInit)
      },
    })
    requestSummary.httpStatus = response.status
    const requestId = response.headers['x-request-id']
    if (typeof requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(requestId)) {
      requestSummary.responseRequestId = requestId
    }
    return response
  } catch (error) {
    if (error instanceof ProviderTransportError) {
      throw mapProviderTransportError(error, endpoint, requestSummary)
    }
    throw error
  }
}

const redactSensitiveErrorMessage = (message: string, apiKey: string): string => {
  const withoutApiKey = apiKey ? message.split(apiKey).join('[redacted]') : message
  return summarizeProviderErrorBody(withoutApiKey, { maxChars: 1_024 }).replace(/authorization/gi, '[redacted-header]')
}

const redactOptionalErrorField = (value: unknown, apiKey: string): string | undefined => {
  return typeof value === 'string' ? redactSensitiveErrorMessage(value, apiKey) : undefined
}

const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export const toAdapterError = (
  response: ProviderHttpResponse,
  responseBody: Image2ResponseBody,
  requestSummary: Image2RequestSummary,
  apiKey: string,
  endpoint?: string,
): Image2AdapterError => {
  const retryAfterMs =
    response.status === 429
      ? parseProviderRetryAfterMs(response.headers['retry-after'], Date.now(), MAX_RETRY_AFTER_MS)
      : undefined
  const upstreamError =
    isPlainRecord(responseBody) && isPlainRecord(responseBody.error) ? responseBody.error : undefined
  const upstreamMessage = typeof upstreamError?.message === 'string' ? upstreamError.message : undefined
  return new Image2AdapterError({
    code: 'image2_upstream_error',
    message: redactSensitiveErrorMessage(
      upstreamMessage || `Image2 request failed with status ${response.status}.`,
      apiKey,
    ),
    status: response.status,
    upstreamType: redactOptionalErrorField(upstreamError?.type, apiKey),
    upstreamCode: redactOptionalErrorField(upstreamError?.code, apiKey),
    endpoint,
    requestSummary,
    ...(retryAfterMs !== undefined ? { retryAfterMs, retryHint: 'retry_after' as const } : {}),
    ...(response.status === 429 && retryAfterMs === undefined ? { retryHint: 'manual_retry' as const } : {}),
  })
}

const normalizeImageDataItems = (data: unknown): unknown[] | undefined => {
  if (Array.isArray(data)) {
    return data
  }

  if (isPlainRecord(data)) {
    return [data]
  }

  return undefined
}

export const normalizeImages = (
  responseBody: Image2ResponseBody,
  requestSummary?: Image2RequestSummary,
): Image2GeneratedImage[] => {
  const responseItems = normalizeImageDataItems(isPlainRecord(responseBody) ? responseBody.data : undefined)

  if (requestSummary) {
    requestSummary.returnedImageCount = responseItems?.length ?? 0
    requestSummary.responseImageFields = []
    if (isPlainRecord(responseBody)) {
      requestSummary.responseDeclaredSize =
        typeof responseBody.size === 'string' && /^[1-9]\d{0,4}x[1-9]\d{0,4}$/.test(responseBody.size)
          ? responseBody.size
          : undefined
      requestSummary.responseDeclaredQuality = ['low', 'medium', 'high', 'xhigh', 'max', 'auto'].includes(
        String(responseBody.quality),
      )
        ? String(responseBody.quality)
        : undefined
      requestSummary.responseDeclaredOutputFormat = ['png', 'jpeg', 'webp'].includes(String(responseBody.output_format))
        ? String(responseBody.output_format)
        : undefined
    }
  }

  if (!responseItems) {
    throw new Image2AdapterError({
      requestSummary,
      code: 'no_image_returned',
      message: 'Image2 response did not include image data.',
    })
  }

  let hasInvalidImagePayload = false
  const images: Image2GeneratedImage[] = []

  for (const [outputIndex, item] of responseItems.entries()) {
    if (!isPlainRecord(item)) continue
    // b64_json is the documented final image; url is the existing OpenAI-compatible extension.
    // Never select preview-like fields or fall back from a present but corrupt final image.
    const field = item.b64_json !== undefined ? 'b64_json' : 'url'
    const payloadCandidates = [item[field]]
    const normalizedPayload = normalizeImagePayload(item[field])
    if (
      normalizedPayload &&
      ((field === 'b64_json' && !normalizedPayload.b64Json) || (field === 'url' && !normalizedPayload.url))
    ) {
      hasInvalidImagePayload = true
      continue
    }

    if (!normalizedPayload) {
      hasInvalidImagePayload =
        hasInvalidImagePayload ||
        payloadCandidates.some((candidate) => typeof candidate === 'string' && candidate.trim().length > 0)
      continue
    }

    requestSummary?.responseImageFields?.push(field)
    images.push({
      outputIndex,
      ...normalizedPayload,
      revisedPrompt: typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined,
      width: typeof item.width === 'number' ? item.width : undefined,
      height: typeof item.height === 'number' ? item.height : undefined,
    })
  }

  if (images.length === 0) {
    if (hasInvalidImagePayload) {
      throw new Image2AdapterError({
        requestSummary,
        code: 'invalid_image_payload',
        message: 'Image2 response included image-like data, but it was not a valid image payload.',
      })
    }

    throw new Image2AdapterError({
      requestSummary,
      code: 'no_image_returned',
      message: 'Image2 response did not include b64_json or url image data.',
    })
  }

  return images
}
