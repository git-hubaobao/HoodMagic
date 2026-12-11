import { klingElementId, stringifyKlingElementRequest } from './klingElementProvider'
import { Buffer } from 'node:buffer'
import { normalizeImages, readJsonResponse, toAdapterError } from '../image2/response'
import { Image2AdapterError, type Image2EditImage, type Image2GenerateRequest, type Image2GenerateResult, type Image2RequestOptions } from '../image2/types'
import { asRecord, assertProviderImageRequest, createProviderImageRequestSummary } from './imageGenerationContract'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { klingOfficialEndpoint, klingOfficialHeaders } from './klingOfficialTransport'

export const KLING_IMAGE_MODELS = ['kling-v2-1', 'kling-v3', 'kling-image-o1', 'kling-v3-omni'] as const
const baseSizes = { '1024x1024': '1:1', '1280x720': '16:9', '720x1280': '9:16', '1152x864': '4:3', '864x1152': '3:4', '1224x816': '3:2', '816x1224': '2:3', '1512x648': '21:9' } as const
export const KLING_IMAGE_SIZE_INTENTS: Readonly<Record<string, Readonly<{ resolution: '1k' | '2k' | '4k'; aspectRatio: string }>>> = Object.freeze(Object.fromEntries(Object.entries(baseSizes).flatMap(([size, aspectRatio]) => [1, 2, 4].map(scale => [size.split('x').map(x => Number(x) * scale).join('x'), { resolution: `${scale}k` as '1k' | '2k' | '4k', aspectRatio }]))))
export type KlingImageRequest = Image2GenerateRequest & {
  images?: readonly Image2EditImage[]
  elements?: readonly Readonly<{ elementId: string; alias: string }>[]
  watermark?: boolean
  negativePrompt?: string
  imageOperation?: 'standard' | 'multi_reference'
  sceneReferenceIndex?: number
  styleReferenceIndex?: number
  imageReference?: 'subject' | 'face'
  imageFidelity?: number
  humanFidelity?: number
  resultType?: 'single' | 'series'
}
const fail = (code: string, message: string): never => { throw new Image2AdapterError({ code, message }) }
const isOmni = (model: string) => model === 'kling-image-o1' || model === 'kling-v3-omni'
export const buildKlingImageRequest = (request: KlingImageRequest) => {
  const { model, prompt } = assertProviderImageRequest((({ images: _images, ...rest }) => rest)(request), 'kling')
  if (!(KLING_IMAGE_MODELS as readonly string[]).includes(model)) fail('kling_image_model_unsupported', 'This exact Kling image model is not reviewed.')
  const omni = isOmni(model)
  const intent = KLING_IMAGE_SIZE_INTENTS[request.size]
  if (!intent || (!omni && intent.resolution === '4k')) fail('kling_image_size_invalid', 'This image resolution and aspect ratio are unsupported.')
  const elements = request.elements ?? []
  if (elements.length > 10 || (elements.length && !omni) || new Set(elements.map(item => item.elementId)).size !== elements.length || new Set(elements.map(item => item.alias)).size !== elements.length || elements.some(item => !/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(item.alias))) fail('kling_image_elements_invalid', 'Image elements require unique scoped references and aliases on Omni.')
  const elementList = elements.map(item => ({ element_id: klingElementId(item.elementId) }))
  const aliases = new Map(elements.map((item, index) => [item.alias, '<<<object_' + (index + 1) + '>>>']))
  const elementPrompt = prompt.replace(/<<<([A-Za-z][A-Za-z0-9_]{0,63})>>>/gu, (marker, alias: string) => aliases.get(alias) ?? marker)
  const images = request.images ?? []
  if (images.length + elements.length > 10) fail('kling_image_reference_limit', 'Image and element references must total at most ten.')
  const hasRoles = request.sceneReferenceIndex !== undefined || request.styleReferenceIndex !== undefined
  const multi = model === 'kling-v2-1' && (request.imageOperation === 'multi_reference' || images.length > 1 || hasRoles)
  if (request.imageOperation && (model !== 'kling-v2-1' || !['standard','multi_reference'].includes(request.imageOperation))) fail('kling_image_parameter_unsupported', 'This operation choice requires Kling Image 2.1.')
  if (request.imageOperation === 'standard' && multi) fail('kling_image_parameter_unsupported', 'Standard generation accepts only one reference without scene/style roles.')
  if (hasRoles && !multi) fail('kling_image_parameter_unsupported', 'Scene/style references require multi-reference generation.')
  if (multi && intent!.resolution !== '1k') fail('kling_image_parameter_unsupported', 'Multi-reference has a native ratio only; select the base resolution intent.')
  if (images.length > (omni ? 10 : multi ? 6 : 1)) fail('kling_image_reference_limit', 'Too many images for this operation.')
  if (prompt.length > 2500 || (request.negativePrompt?.length ?? 0) > 2500) fail('kling_image_prompt_invalid', 'Kling image prompts must not exceed 2500 characters.')
  if (request.negativePrompt && (omni || images.length)) fail('kling_image_parameter_unsupported', 'Negative prompts are supported only by standard text-to-image.')
  if (request.quality !== undefined || request.outputFormat !== undefined || request.responseFormat !== undefined) fail('kling_image_parameter_unsupported', 'Kling output encoding and quality are provider-defined.')
  const n = request.n ?? 1
  if (!Number.isSafeInteger(n) || n < 1 || n > 9 || (request.resultType === 'series' && n < 2)) fail('kling_image_count_invalid', 'Kling image output count is invalid.')
  if (request.resultType && !omni) fail('kling_image_parameter_unsupported', 'Series generation requires Omni.')
  if ((request.imageReference || request.imageFidelity !== undefined || request.humanFidelity !== undefined) && (omni || multi || images.length !== 1)) fail('kling_image_parameter_unsupported', 'Reference controls require standard single-image generation.')
  if ([request.imageFidelity, request.humanFidelity].some(x => x !== undefined && (!Number.isFinite(x) || x < 0 || x > 1))) fail('kling_image_fidelity_invalid', 'Image fidelity must be between zero and one.')
  if ((request.imageFidelity !== undefined || request.humanFidelity !== undefined) && model !== 'kling-v2-1') fail('kling_image_parameter_unsupported', 'Fidelity controls are only supported by Kling Image 2.1.')
  if (request.humanFidelity !== undefined && request.imageReference !== 'subject') fail('kling_image_parameter_unsupported', 'Human fidelity requires subject reference.')
  const encoded = images.map(image => {
    const bytes = Buffer.from(image.buffer instanceof Uint8Array ? image.buffer : new Uint8Array(image.buffer))
    if (!['image/png', 'image/jpeg'].includes(image.mimeType) || !bytes.length || bytes.length > 10 * 1024 * 1024) fail('kling_image_reference_invalid', 'Kling requires PNG/JPEG reference images under 10 MB.')
    return bytes.toString('base64')
  })
  const roles = [request.sceneReferenceIndex, request.styleReferenceIndex].filter((index): index is number => index !== undefined)
  if (roles.some(index => !Number.isInteger(index) || index < 1 || index > images.length) || new Set(roles).size !== roles.length) fail('kling_image_reference_role_invalid', 'Scene/style roles must reference distinct input images.')
  const subjects = encoded.filter((_image, index) => !roles.includes(index + 1))
  if (multi && (subjects.length < 1 || subjects.length > 4)) fail('kling_image_reference_limit', 'Multi-reference requires one to four subject images plus optional scene and style images.')
  return {
    operation: multi ? 'kling-multi-image' : omni ? 'kling-omni-image' : 'kling-image-generation',
    path: multi ? '/v1/images/multi-image2image' : omni ? '/v1/images/omni-image' : '/v1/images/generations',
    body: {
      model_name: model, prompt: elementPrompt, ...(elementList.length ? { element_list: elementList } : {}), ...(!multi ? { resolution: intent!.resolution } : {}), aspect_ratio: intent!.aspectRatio,
      ...(multi ? { n, subject_image_list: subjects.map(subject_image => ({ subject_image })), ...(request.sceneReferenceIndex ? { scene_image: encoded[request.sceneReferenceIndex - 1] } : {}), ...(request.styleReferenceIndex ? { style_image: encoded[request.styleReferenceIndex - 1] } : {}) } : omni ? { image_list: encoded.map(image => ({ image })), result_type: request.resultType ?? 'single', ...(request.resultType === 'series' ? { series_amount: n } : { n }) } : { n, ...(encoded[0] ? { image: encoded[0], image_reference: request.imageReference ?? 'subject' } : {}) }),
      ...(request.negativePrompt ? { negative_prompt: request.negativePrompt } : {}),
      ...(request.imageFidelity !== undefined ? { image_fidelity: request.imageFidelity } : {}),
      ...(request.humanFidelity !== undefined ? { human_fidelity: request.humanFidelity } : {}),
      ...(request.watermark !== undefined ? { watermark_info: { enabled: request.watermark } } : {}),
    },
  }
}
const sleep = async (milliseconds: number, signal?: AbortSignal) => {
  if (signal?.aborted) fail('image2_request_aborted', 'Local image task waiting was stopped.')
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); reject(new Image2AdapterError({ code: 'image2_request_aborted', message: 'Local image task waiting was stopped.' })) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, milliseconds)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
export const generateKlingImage = async (request: KlingImageRequest, options: Image2RequestOptions = {}): Promise<Image2GenerateResult> =>
  executeKlingImageTask(request, buildKlingImageRequest(request), options)

export const executeKlingImageTask = async (
  request: Image2GenerateRequest & { images?: readonly Image2EditImage[] },
  contract: { operation: string; path: string; body: Record<string, unknown>; decodeImages?: (images: unknown[]) => import('../image2/types').Image2GeneratedImage[] },
  options: Image2RequestOptions = {},
): Promise<Image2GenerateResult> => {
  const endpoint = klingOfficialEndpoint(request.provider.baseUrl, contract.path).toString()
  const requestSummary = { ...createProviderImageRequestSummary(request, endpoint), imageCount: request.images?.length ?? 0 }
  const client = new FetchProviderHttpClient({ fetch: (input, init) => (options.fetch ?? globalThis.fetch)(input, { ...init, redirect: 'error' }) })
  options.onRequestSummary?.(requestSummary)
  const invoke = async (path: string, body?: Record<string, unknown>) => {
    const url = klingOfficialEndpoint(request.provider.baseUrl, path).toString()
    let response
    try {
      response = await client.request({ method: body ? 'POST' : 'GET', url: new URL(url), headers: klingOfficialHeaders(request.provider.apiKey), ...(body ? { body: stringifyKlingElementRequest(body) } : {}), expectedContent: 'json', timeoutMs: options.timeoutMs ?? 600_000, maxResponseBytes: options.maxResponseBytes ?? 2_097_152, correlationId: 'kling-image', ...(options.signal ? { signal: options.signal } : {}) })
    } catch {
      throw new Image2AdapterError({ code: options.signal?.aborted ? 'image2_request_aborted' : 'image2_transport_error', message: 'Kling request failed; query the accepted task rather than resubmitting.', requestSummary })
    }
    const payload = asRecord(readJsonResponse(response, requestSummary))
    if (response.status < 200 || response.status >= 300 || payload.code !== 0) throw toAdapterError(response, payload, requestSummary, request.provider.apiKey, url)
    return asRecord(payload.data)
  }
  let remote = options.resumeTask
  if (remote && (remote.operation !== contract.operation || !/^[a-zA-Z0-9_.:-]{1,256}$/u.test(remote.providerTaskId))) fail('kling_image_task_scope_invalid', 'The accepted task belongs to another operation.')
  let data: Record<string, unknown> = {}
  if (!remote) {
    data = await invoke(contract.path, contract.body)
    if (typeof data.task_id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,256}$/u.test(data.task_id)) fail('kling_image_protocol_error', 'Kling did not return a safe task identity.')
    remote = { providerTaskId: data.task_id as string, operation: contract.operation }
    await options.onSubmitted?.(remote)
  }
  const deadline = Date.now() + (options.timeoutMs ?? 600_000)
  while (true) {
    if (data.task_status === 'succeed') {
      const images = asRecord(data.task_result).images
      if (!Array.isArray(images) || !images.length) fail('kling_image_empty_result', 'Kling returned no image outputs.')
      return { images: contract.decodeImages ? contract.decodeImages(images as unknown[]) : normalizeImages({ data: images }), request: { model: request.model, size: request.size, n: request.n ?? 1 }, requestSummary }
    }
    if (data.task_status === 'failed') fail('kling_image_task_failed', 'Kling image generation failed.')
    if (Date.now() >= deadline) fail('image2_request_timeout', 'Kling polling timed out; the accepted task can be queried without resubmission.')
    if (data.task_status) await sleep(2000, options.signal)
    data = await invoke(`${contract.path}/${encodeURIComponent(remote.providerTaskId)}`)
    if (data.task_id !== remote.providerTaskId) fail('kling_image_task_scope_invalid', 'Kling returned a different task identity.')
    if (!['submitted', 'processing', 'succeed', 'failed'].includes(String(data.task_status))) fail('kling_image_protocol_error', 'Kling returned an unknown task state.')
  }
}
