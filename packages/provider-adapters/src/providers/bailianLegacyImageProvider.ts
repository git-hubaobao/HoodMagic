import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { Image2AdapterError, type Image2GenerateRequest, type Image2GenerateResult, type Image2RequestOptions } from '../image2/types'
import { normalizeImages, readJsonResponse, toAdapterError } from '../image2/response'
import { asRecord, createProviderImageRequestSummary } from './imageGenerationContract'
import { getBailianImageGenerationUrl } from './bailianImageProvider'
export const BAILIAN_LEGACY_IMAGE_MODELS = ['wanx-x-painting','wanx-sketch-to-image-lite'] as const
export const isBailianLegacyImageModel = (model: string) => (BAILIAN_LEGACY_IMAGE_MODELS as readonly string[]).includes(model)
export const BAILIAN_LEGACY_STYLES = ['auto','3d cartoon','anime','oil painting','watercolor','sketch','chinese painting','flat illustration'] as const
export type BailianLegacyImageRequest = Image2GenerateRequest & {
  referenceUrls?: readonly string[]
  artStyle?: (typeof BAILIAN_LEGACY_STYLES)[number]
  sketchWeight?: number
  sketchExtraction?: boolean
  sketchColors?: string
}
const fail = (code: string, message: string): never => { throw new Image2AdapterError({ code, message }) }
export const getBailianLegacyImageEndpoint = (baseUrl: string, taskId?: string) => {
  const root = new URL(getBailianImageGenerationUrl(baseUrl))
  if (root.hostname !== 'dashscope.aliyuncs.com' && !/^[a-z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(root.hostname)) fail('bailian_image_region_unsupported', 'This legacy image model is available only in Beijing.')
  if (taskId !== undefined && !/^[a-zA-Z0-9_.:-]{1,256}$/u.test(taskId)) fail('bailian_image_task_scope_invalid', 'Invalid accepted task identity.')
  root.pathname = taskId === undefined ? '/api/v1/services/aigc/image2image/image-synthesis' : '/api/v1/tasks/' + encodeURIComponent(taskId)
  return root.toString()
}
const operation = (model: string) => {
  if (!isBailianLegacyImageModel(model)) return fail('bailian_image_model_unsupported', 'Unreviewed legacy image model.')
  return model === 'wanx-x-painting' ? 'bailian-image-inpaint' : 'bailian-image-sketch'
}
const safeUrl = (value: string) => {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || /[^\x21-\x7e]/u.test(value) || ['localhost','127.0.0.1','::1'].includes(url.hostname)) fail('bailian_image_reference_invalid', 'A verified public HTTPS image URL is required.')
  return url.toString()
}
export const buildBailianLegacyImageRequest = (request: BailianLegacyImageRequest) => {
  const mode = operation(request.model), inpaint = mode === 'bailian-image-inpaint'
  if (!request.prompt.trim() || request.prompt.length > 75) fail('bailian_image_prompt_invalid', 'This legacy operation accepts at most 75 prompt characters.')
  const sizes = inpaint ? ['1024x1024','720x1280','1280x720'] : ['768x768']
  if (!sizes.includes(request.size)) fail('bailian_image_size_invalid', 'Unsupported legacy image output size.')
  const n = request.n ?? 1
  if (!Number.isInteger(n) || n < 1 || n > 4) fail('bailian_image_count_invalid', 'Legacy image output count must be between one and four.')
  if (request.quality !== undefined || request.outputFormat !== undefined || request.responseFormat !== undefined) fail('bailian_image_parameter_unsupported', 'Legacy output encoding is provider-defined.')
  const urls = request.referenceUrls ?? []
  if (urls.length !== (inpaint ? 2 : 1)) fail('bailian_image_reference_invalid', inpaint ? 'An original image and white-region mask are required.' : 'Exactly one sketch image is required.')
  const references = urls.map(safeUrl)
  if (request.artStyle !== undefined && !(BAILIAN_LEGACY_STYLES as readonly string[]).includes(request.artStyle)) fail('bailian_image_parameter_unsupported', 'Unknown legacy image style.')
  if (request.sketchWeight !== undefined && (!Number.isInteger(request.sketchWeight) || request.sketchWeight < 0 || request.sketchWeight > 10)) fail('bailian_image_parameter_unsupported', 'Sketch weight must be an integer from zero to ten.')
  if (inpaint && (request.sketchWeight !== undefined || request.sketchExtraction !== undefined || request.sketchColors !== undefined)) fail('bailian_image_parameter_unsupported', 'Sketch controls cannot be used for inpainting.')
  if (request.sketchExtraction && request.sketchColors) fail('bailian_image_parameter_unsupported', 'Sketch colors are unavailable during automatic edge extraction.')
  const colors = request.sketchColors?.split(',').map(value => value.trim())
  if (colors && (colors.length > 8 || colors.some(value => !/^#[a-fA-F0-9]{6}$/u.test(value)))) fail('bailian_image_parameter_unsupported', 'Use up to eight comma-separated six-digit HEX sketch colors.')
  return {
    model: request.model,
    input: { prompt: request.prompt, ...(inpaint ? { base_image_url: references[0], mask_image_url: references[1] } : { sketch_image_url: references[0] }) },
    parameters: { size: request.size.replace('x','*'), n,
      ...(request.artStyle ? { style: '<' + request.artStyle + '>' } : {}),
      ...(request.sketchWeight !== undefined ? { sketch_weight: request.sketchWeight } : {}),
      ...(request.sketchExtraction !== undefined ? { sketch_extraction: request.sketchExtraction } : {}),
      ...(colors ? { sketch_color: colors.map(value => [1,3,5].map(start => parseInt(value.slice(start,start + 2),16))) } : {}),
    },
  }
}
const sleep = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new Image2AdapterError({ code: 'image2_request_aborted', message: 'Local image waiting was stopped.' }))
  const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new Image2AdapterError({ code: 'image2_request_aborted', message: 'Local image waiting was stopped.' })) }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve() }, 2000)
  signal?.addEventListener('abort', abort, { once: true })
})
export const generateBailianLegacyImage = async (request: BailianLegacyImageRequest, options: Image2RequestOptions = {}): Promise<Image2GenerateResult> => {
  const mode = operation(request.model), endpoint = getBailianLegacyImageEndpoint(request.provider.baseUrl)
  const requestSummary = createProviderImageRequestSummary(request, endpoint)
  options.onRequestSummary?.(requestSummary)
  const client = new FetchProviderHttpClient({ fetch: (input, init) => (options.fetch ?? globalThis.fetch)(input, { ...init, redirect: 'error' }) })
  const invoke = async (taskId?: string, body?: Record<string, unknown>) => {
    const url = getBailianLegacyImageEndpoint(request.provider.baseUrl, taskId)
    const workspace = /^([a-z0-9-]+)\.cn-beijing\.maas\.aliyuncs\.com$/u.exec(new URL(url).hostname)?.[1]
    let response
    try {
      response = await client.request({ method: body ? 'POST' : 'GET', url: new URL(url), headers: { Authorization: 'Bearer ' + request.provider.apiKey, 'Content-Type': 'application/json', ...(body ? { 'X-DashScope-Async': 'enable' } : {}), ...(workspace ? { 'X-DashScope-WorkSpace': workspace } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), expectedContent: 'json', timeoutMs: options.timeoutMs ?? 600_000, maxResponseBytes: options.maxResponseBytes ?? 2_097_152, correlationId: 'bailian-legacy-image', ...(options.signal ? { signal: options.signal } : {}) })
    } catch {
      throw new Image2AdapterError({ code: options.signal?.aborted ? 'image2_request_aborted' : 'image2_transport_error', message: 'Bailian image request failed; do not repeat an uncertain submission.', requestSummary })
    }
    const payload = asRecord(readJsonResponse(response, requestSummary))
    if (response.status < 200 || response.status >= 300 || payload.code) throw toAdapterError(response, payload, requestSummary, request.provider.apiKey, url)
    return asRecord(payload.output)
  }
  let remote = options.resumeTask, data: Record<string, unknown> = {}
  if (remote && remote.operation !== mode) fail('bailian_image_task_scope_invalid', 'The accepted image task belongs to another operation.')
  if (!remote) {
    data = await invoke(undefined, buildBailianLegacyImageRequest(request))
    if (typeof data.task_id !== 'string' || !/^[a-zA-Z0-9_.:-]{1,256}$/u.test(data.task_id)) fail('bailian_image_protocol_error', 'The provider returned no safe accepted task identity.')
    remote = { providerTaskId: data.task_id as string, operation: mode }
    await options.onSubmitted?.(remote)
  }
  const deadline = Date.now() + (options.timeoutMs ?? 600_000)
  while (true) {
    if (data.task_status === 'SUCCEEDED') {
      const results = Array.isArray(data.results) ? data.results : []
      const images = results.flatMap((item, outputIndex) => typeof asRecord(item).url === 'string' ? [{ url: asRecord(item).url, outputIndex }] : [])
      if (!images.length) fail('bailian_image_empty_result', 'No image was generated successfully.')
      return { images: normalizeImages({ data: images }), request: { model: request.model, size: request.size, n: request.n ?? 1 }, requestSummary }
    }
    if (data.task_status === 'FAILED' || data.task_status === 'CANCELED') fail('bailian_image_task_failed', 'Bailian image generation did not succeed.')
    if (data.task_status === 'UNKNOWN') fail('image2_transport_error', 'The accepted task is temporarily unknown or expired; it must not be resubmitted.')
    if (Date.now() >= deadline) fail('image2_request_timeout', 'Image polling timed out; the accepted task can be queried without resubmission.')
    if (data.task_status) await sleep(options.signal)
    data = await invoke(remote.providerTaskId)
    if (data.task_id !== remote.providerTaskId) fail('bailian_image_task_scope_invalid', 'The provider returned a different task identity.')
    if (!['PENDING','RUNNING','SUCCEEDED','FAILED','CANCELED','UNKNOWN'].includes(String(data.task_status))) fail('bailian_image_protocol_error', 'Unknown image task state.')
  }
}
