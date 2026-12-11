import { geminiImageModelContract, geminiNativeImageSize, type ImageResolutionTier, type GeminiImageProtocol } from '@hoodmagic/image-core'
import { Buffer } from 'node:buffer'
import { captureImageUsage } from '../image2/usageReceipt'
import { toBuffer } from '../image2/imagePayload'
import { fetchImage2, normalizeImages, readJsonResponse } from '../image2/response'
import {
  Image2AdapterError,
  type Image2EditImage,
  type Image2GenerateRequest,
  type Image2GenerateResult,
  type Image2RequestOptions,
  type Image2RequestSummary,
} from '../image2/types'
import { asRecord, assertProviderImageBaseUrl, parseProviderImageSize } from './imageGenerationContract'
import { thirdPartyOperationUrl } from './thirdPartyEndpoint'

export type GeminiImageRequest = Image2GenerateRequest & {
  /** Main-only resolved native video source, never accepted from Renderer. */
  verifiedVideoInput?: Readonly<{uri:string;mimeType:'video/mp4'|'video/webm'|'video/quicktime'}>
  aspectRatio?: string
  resolutionTier?: ImageResolutionTier
  thinkingLevel?: 'minimal' | 'high'
  images?: Image2EditImage[]
  transportProtocol?: 'third-party-generate-content'
}

const MODELS = ['gemini-3-pro-image-preview', 'gemini-3.1-flash-image', 'gemini-2.5-flash-image']
const fail = (code: string, requestSummary?: Image2RequestSummary): never => {
  throw new Image2AdapterError({ code, message: code, requestSummary })
}

export const getGeminiImageGenerationUrl = (baseUrl: string, model: string): string => {
  const url = assertProviderImageBaseUrl(
    baseUrl,
    'gemini_image_base_url_invalid',
    'Gemini requires an HTTPS API root without URL credentials, query or fragments.',
  )
  if (!MODELS.includes(model)) fail('gemini_image_model_unsupported')
  const path = url.pathname.replace(/\/+$/u, '')
  if (path && path !== '/v1beta') fail('gemini_image_base_url_invalid')
  url.pathname = `/v1beta/models/${model}:generateContent`
  return url.toString()
}

const buildNativeImageParts = (request: GeminiImageRequest, protocol: GeminiImageProtocol) => {
  const contract = geminiImageModelContract(request.model, protocol)
  if (!contract) fail('gemini_image_model_unsupported')
  if (!request.prompt.trim() || !request.provider.apiKey.trim() || /[\r\n]/u.test(request.provider.apiKey))
    fail('gemini_image_request_invalid')
  parseProviderImageSize(request.size, 'gemini')
  if (
    (request.aspectRatio !== undefined && (request.aspectRatio === 'smart' ||
      !Object.hasOwn(contract!.sizesByRatio[request.resolutionTier as ImageResolutionTier] ?? {}, request.aspectRatio))) ||
    !contract!.tiers.includes(request.resolutionTier as ImageResolutionTier)
  )
    fail('gemini_image_intent_invalid')
  if (
    (request.n !== undefined && request.n !== 1) ||
    request.quality !== undefined ||
    request.outputFormat !== undefined ||
    request.responseFormat !== undefined ||
    'mask' in request
  )
    fail('gemini_image_parameter_unsupported')
  if(request.verifiedVideoInput){
    const video=request.verifiedVideoInput,url=new URL(video.uri),root=new URL(request.provider.baseUrl)
    const youtube=url.origin==='https://www.youtube.com'&&url.pathname==='/watch'&&[...url.searchParams.keys()].length===1&&/^[A-Za-z0-9_-]{11}$/u.test(url.searchParams.get('v')??'')
    const file=url.origin==='https://generativelanguage.googleapis.com'&&/^\/v1beta\/files\/[a-zA-Z0-9-]{1,80}$/u.test(url.pathname)&&!url.search
    if(protocol!=='interactions'||request.transportProtocol||!['gemini-3.1-flash-image','gemini-3.1-flash-lite-image'].includes(request.model)||request.images?.length||root.origin!=='https://generativelanguage.googleapis.com'||root.username||root.password||url.username||url.password||url.port||url.hash||!['video/mp4','video/webm','video/quicktime'].includes(video.mimeType)||!youtube&&!file)fail('gemini_image_video_input_unsupported')
  }
  if (request.thinkingLevel !== undefined && (request.transportProtocol || !contract!.thinkingLevels.includes(request.thinkingLevel)))
    fail('gemini_image_thinking_level_unsupported')
  const images = request.images ?? []
  if (images.length > contract!.maxReferenceImages) fail('gemini_image_reference_limit')
  let bytes = 0
  const parts: ({ text: string } | { inlineData: { mimeType: string; data: string } })[] = [{ text: request.prompt }]
  for (const image of images) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)) fail('gemini_image_reference_invalid')
    const buffer = toBuffer(image.buffer)
    bytes += buffer.byteLength
    if (!buffer.byteLength || bytes > 14 * 1024 * 1024) fail('gemini_image_reference_limit')
    parts.push({ inlineData: { mimeType: image.mimeType, data: buffer.toString('base64') } })
  }
  return { parts, contract: contract! }
}
export const buildGeminiImageGenerationRequestBody = (request: GeminiImageRequest) => {
  const { parts, contract } = buildNativeImageParts(request, 'generateContent')
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: { ...(request.thinkingLevel ? { thinkingConfig: { thinkingLevel: request.thinkingLevel } } : {}), responseModalities: request.transportProtocol ? ['IMAGE'] : ['TEXT','IMAGE'], imageConfig: {
      ...(request.aspectRatio ? { aspectRatio: request.aspectRatio } : {}),
      ...(contract.sendsImageSize ? { imageSize: geminiNativeImageSize(request.resolutionTier!) } : {}),
    } },
  }
}
export const getGeminiInteractionsImageUrl = (baseUrl: string): string => {
  const url = assertProviderImageBaseUrl(baseUrl, 'gemini_image_base_url_invalid', 'Gemini requires an HTTPS API root.')
  const path = url.pathname.replace(/\/+$/u, '')
  if (path && path !== '/v1beta') fail('gemini_image_base_url_invalid')
  url.pathname = '/v1beta/interactions'
  return url.toString()
}
export const buildGeminiInteractionsImageRequestBody = (request: GeminiImageRequest) => {
  const { parts } = buildNativeImageParts(request, 'interactions')
  return {
    model: request.model,
    input: [...(request.verifiedVideoInput ? [{type:'video',uri:request.verifiedVideoInput.uri,mime_type:request.verifiedVideoInput.mimeType}] : []), ...parts.map(part => 'text' in part ? { type: 'text', text: part.text } : { type: 'image', data: part.inlineData.data, mime_type: part.inlineData.mimeType })],
    response_format: { type: 'image', mime_type: 'image/png', ...(request.aspectRatio ? { aspect_ratio: request.aspectRatio } : {}), image_size: geminiNativeImageSize(request.resolutionTier!) },
    ...(request.thinkingLevel ? { generation_config: { thinking_level: request.thinkingLevel } } : {}),
    store: false,
  }
}

const executeGeminiImage = async (
  request: GeminiImageRequest,
  options: Image2RequestOptions,
  protocol: GeminiImageProtocol,
): Promise<Image2GenerateResult> => {
  if (request.transportProtocol && (protocol !== 'generateContent' || request.model !== 'gemini-3-pro-image-preview')) fail('gemini_image_protocol_unsupported')
  const endpoint = request.transportProtocol
    ? thirdPartyOperationUrl(request.provider.baseUrl, `/v1beta/models/${request.model}:generateContent`)
    : protocol === 'interactions' ? getGeminiInteractionsImageUrl(request.provider.baseUrl) : getGeminiImageGenerationUrl(request.provider.baseUrl, request.model)
  const body = protocol === 'interactions' ? buildGeminiInteractionsImageRequestBody(request) : buildGeminiImageGenerationRequestBody(request)
  const contract = geminiImageModelContract(request.model, protocol)!
  const summary: Image2RequestSummary = {
    model: request.model,
    size: request.size,
    quality: 'not_sent',
    outputFormat: 'not_sent',
    responseFormat: 'inlineData',
    n: 1,
    imageCount: request.images?.length ?? 0,
    hasMask: false,
    mode: request.verifiedVideoInput ? 'video_to_image' : request.images?.length ? 'reference' : 'generation',
    finalEndpoint: endpoint,
    ...(request.thinkingLevel ? { nativeThinkingLevel: request.thinkingLevel } : {}),
    nativeImageConfig: { ...(request.aspectRatio ? { aspectRatio: request.aspectRatio } : {}), ...(contract.sendsImageSize ? { imageSize: geminiNativeImageSize(request.resolutionTier!) } : {}) },
    transport: {
      encoding: 'json',
      size: 'not_sent',
      quality: 'not_sent',
      outputFormat: 'not_sent',
      responseFormat: 'not_sent',
      imageCount: request.images?.length ?? 0,
      hasMask: false,
      fieldNames: Object.keys(body),
    },
  }
  // No redirect may replay x-goog-api-key. The native request is single-shot, with no fanout or retry.
  const guardedFetch = options.fetch ?? globalThis.fetch
  const response = await fetchImage2(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(request.transportProtocol ? { Authorization: `Bearer ${request.provider.apiKey}` } : { 'x-goog-api-key': request.provider.apiKey }) },
      body: JSON.stringify(body),
    },
    summary,
    {
      ...options,
      fetch: async (input, init) => {
        const response = await guardedFetch(input, { ...init, redirect: 'error' })
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel()
          fail('gemini_image_redirect_rejected')
        }
        return response
      },
    },
  )
  summary.httpStatus = response.status
  const payload = asRecord(readJsonResponse(response, summary))
  const upstream = asRecord(payload.error)
  const upstreamCode = ['model_not_found', 'model_not_available', 'model_not_supported', 'insufficient_quota', 'invalid_api_key', 'content_policy_violation', 'rate_limit_exceeded'].includes(String(upstream.code)) ? String(upstream.code) : undefined
  if (response.status < 200 || response.status >= 300 || Object.keys(upstream).length)
    throw new Image2AdapterError({
      code: request.transportProtocol && upstreamCode === 'model_not_found' ? 'gemini_image_channel_unavailable' : 'gemini_image_http_error',
      message: 'Gemini image request failed.',
      status: response.status,
      ...(upstreamCode ? { upstreamCode } : {}),
      requestSummary: summary,
    })
  await captureImageUsage(protocol === 'interactions' ? 'gemini-interactions' : 'gemini-generate-content', payload, options)
  if (protocol === 'interactions') {
    if (payload.status !== 'completed') fail('gemini_interaction_not_completed', summary)
    const outputImage = asRecord(payload.output_image)
    const steps = Array.isArray(payload.steps) ? payload.steps : []
    const images = steps.flatMap(step => {
      const value = asRecord(step)
      if (value.type !== 'model_output' || !Array.isArray(value.content)) return []
      return value.content.map(asRecord).filter(content => content.type === 'image')
    })
    const outputs = images.length ? images : Object.keys(outputImage).length ? [outputImage] : []
    payload.candidates = [{ content: { parts: outputs.map(output => ({ inlineData: { mimeType: output.mime_type, data: output.data } })) } }]
  }
  const candidates = Array.isArray(payload.candidates) ? payload.candidates : []
  const output: { b64_json: string }[] = []
  for (const candidate of candidates) {
    const parts = asRecord(asRecord(candidate).content).parts
    if (!Array.isArray(parts)) continue
    for (const part of parts) {
      const record = asRecord(part)
      if (record.thought === true) continue
      const inline = asRecord(record.inlineData)
      if (!Object.keys(inline).length) continue
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(String(inline.mimeType)))
        fail('gemini_image_output_invalid', summary)
      if (
        typeof inline.data !== 'string' ||
        !inline.data ||
        inline.data.length % 4 ||
        !/^[A-Za-z0-9+/]*={0,2}$/u.test(inline.data)
      )
        fail('gemini_image_output_invalid', summary)
      const encoded = inline.data as string
      if (Buffer.from(encoded, 'base64').toString('base64') !== encoded) fail('gemini_image_output_invalid', summary)
      output.push({ b64_json: encoded })
    }
  }
  if (output.length !== 1) fail('gemini_image_output_count_invalid', summary)
  const images = normalizeImages({ data: output })
  if (images.length !== 1) fail('gemini_image_output_invalid', summary)
  summary.returnedImageCount = images.length
  return { images, request: { model: request.model, size: request.size, n: 1 }, requestSummary: summary }
}

export const generateGeminiImage = (request: GeminiImageRequest, options: Image2RequestOptions = {}) => executeGeminiImage(request, options, 'generateContent')
export const generateGeminiInteractionsImage = (request: GeminiImageRequest, options: Image2RequestOptions = {}) => executeGeminiImage(request, options, 'interactions')
