import { toBuffer } from './imagePayload'
import { createOpenAIImageStream } from './imageStreams'
import {
  createFixedImage2Endpoint,
  createImage2EditFormData,
  createImage2RequestBody,
  createRequestSummary,
  ensureEditMaskMatchesSourceImage,
} from './request'
import { fetchImage2, normalizeImages, readJsonResponse, toAdapterError } from './response'
import type {
  Image2EditRequest,
  Image2GenerateRequest,
  Image2GenerateResult,
  Image2RequestOptions,
  Image2RequestSummary,
} from './types'
import { captureImageUsage } from './usageReceipt'

export const generateImageWithImage2 = async (
  request: Image2GenerateRequest,
  options: Image2RequestOptions = {},
): Promise<Image2GenerateResult> => {
  const endpoint = createFixedImage2Endpoint(request.provider.baseUrl, 'generations')
  const requestBody = createImage2RequestBody(request)
  const requestSummary: Image2RequestSummary = {
    ...createRequestSummary(requestBody),
    finalEndpoint: endpoint,
  }
  const stream = request.stream ? createOpenAIImageStream('generation', requestSummary, options) : undefined
  const response = await fetchImage2(
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    },
    requestSummary,
    options,
    stream?.onEvent,
  )
  const responseBody =
    response.status >= 200 && response.status < 300 && stream
      ? stream.finish()
      : readJsonResponse(response, requestSummary)

  if (response.status < 200 || response.status >= 300) {
    throw toAdapterError(response, responseBody, requestSummary, request.provider.apiKey, endpoint)
  }

  await captureImageUsage('openai-images', responseBody, options)
  return {
    images: normalizeImages(responseBody, requestSummary),
    request: {
      model: requestBody.model,
      size: requestBody.size,
      quality: requestBody.quality,
      outputFormat: requestBody.output_format,
      responseFormat: requestBody.response_format,
      n: requestBody.n,
    },
    requestSummary,
  }
}

export const generateImageEditWithImage2 = async (
  request: Image2EditRequest,
  options: Image2RequestOptions = {},
): Promise<Image2GenerateResult> => {
  const endpoint = createFixedImage2Endpoint(request.provider.baseUrl, 'edits')
  const { formData, requestSummary } = createImage2EditFormData(request)
  requestSummary.finalEndpoint = endpoint
  ensureEditMaskMatchesSourceImage(requestSummary)
  const nativeJson = request.encoding === 'json-images'
  const jsonBody: Record<string, unknown> = {}
  if (nativeJson) {
    for (const [key, value] of formData.entries()) {
      if (typeof value === 'string')
        jsonBody[key] =
          key === 'n' || key === 'output_compression' || key === 'partial_images'
            ? Number(value)
            : key === 'stream'
              ? value === 'true'
              : value
    }
    const imageReference = (image: Image2EditRequest['images'][number]) => ({
      image_url: `data:${image.mimeType};base64,${toBuffer(image.buffer).toString('base64')}`,
    })
    jsonBody.images = request.images.map(imageReference)
    if (request.mask) jsonBody.mask = imageReference(request.mask)
    requestSummary.multipartFields = undefined
    if (requestSummary.transport)
      requestSummary.transport = { ...requestSummary.transport, encoding: 'json', fieldNames: Object.keys(jsonBody) }
  }
  const stream = request.stream ? createOpenAIImageStream('edit', requestSummary, options) : undefined
  const response = await fetchImage2(
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.provider.apiKey}`,
        ...(nativeJson ? { 'Content-Type': 'application/json' } : {}),
      },
      body: nativeJson ? JSON.stringify(jsonBody) : formData,
    },
    requestSummary,
    options,
    stream?.onEvent,
  )
  const responseBody =
    response.status >= 200 && response.status < 300 && stream
      ? stream.finish()
      : readJsonResponse(response, requestSummary)

  if (response.status < 200 || response.status >= 300) {
    throw toAdapterError(response, responseBody, requestSummary, request.provider.apiKey, endpoint)
  }

  await captureImageUsage('openai-images', responseBody, options)
  return {
    images: normalizeImages(responseBody, requestSummary),
    request: {
      model: requestSummary.model,
      size: requestSummary.size,
      quality: requestSummary.quality,
      outputFormat: requestSummary.outputFormat === 'not_sent' ? undefined : requestSummary.outputFormat,
      responseFormat: requestSummary.responseFormat === 'not_sent' ? undefined : requestSummary.responseFormat,
      n: requestSummary.n,
    },
    requestSummary,
  }
}
