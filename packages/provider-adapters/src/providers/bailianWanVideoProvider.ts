import { buildAnimateAnyonePlan, assertAnimateAnyoneDetection, type AnimateAnyoneTemplate } from './bailianAnimateAnyoneVideo'
import { BAILIAN_PORTRAIT_MODELS, buildBailianPortraitPlan, completeBailianPortraitPlan, assertBailianPortraitRegion } from './bailianPortraitVideo'
import { BAILIAN_VACE_MODELS, buildBailianVaceBody } from './bailianVaceVideo'
import { BAILIAN_TRANSFORM_VIDEO_MODELS, buildBailianTransformBody, assertBailianTransformRegion } from './bailianTransformVideo'
import { WAN_GENERATION_CONTRACTS } from '@hoodmagic/video-core'
import { isBailianGenerationModel, buildBailianGenerationBody, assertBailianGenerationRegion } from './bailianGenerationVideo'
import { BAILIAN_SPECIAL_VIDEO_MODELS, buildBailianSpecialVideoBody } from './bailianSpecialVideo'
import { validateVideoGenerationRequest } from '@hoodmagic/video-core'
import {
  DEFAULT_PROVIDER_RETRY_POLICY, type ProviderHttpClient, type ProviderHttpRequest,
  type ProviderHttpResponse, type VideoGenerationRequest, type VideoTask, type VideoTaskStatus,
} from '@hoodmagic/video-core'
import { asRecord, authHeaders, stringValue, VideoProviderError } from '../common'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { requestProviderReadWithRetry } from '../http/providerReadRetry'
import type { VideoProviderAdapter, VideoProviderCallOptions } from './types'

const fail = (code: string): never => { throw new VideoProviderError(code, 'Bailian video operation failed.') }
const endpoint = (base: string, path: string): URL => {
  let url: URL
  try { url = new URL(base) } catch { return fail('bailian_endpoint_invalid') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    return fail('bailian_endpoint_invalid')
  const root = url.pathname.replace(/\/+$/u, '')
  if (!['', '/api/v1', '/compatible-mode/v1'].includes(root)) return fail('bailian_endpoint_invalid')
  url.pathname = `/api/v1${path}`
  return url
}
const taskPath = (id: string): string => {
  if (!id.trim() || id !== id.trim() || /[/\\\u0000-\u001f]/u.test(id)) return fail('bailian_task_id_invalid')
  return `/tasks/${encodeURIComponent(id)}`
}

/** Wan 3 official nested input/media contract; no Ark fields or inferred aliases. */
export const buildBailianWanRequestBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  if ((BAILIAN_PORTRAIT_MODELS as readonly string[]).includes(request.model)) return buildBailianPortraitPlan(request).payload
  if ((BAILIAN_VACE_MODELS as readonly string[]).includes(request.model)) return buildBailianVaceBody(request)
  if ((BAILIAN_TRANSFORM_VIDEO_MODELS as readonly string[]).includes(request.model)) return buildBailianTransformBody(request)
  if (isBailianGenerationModel(request.model)) return buildBailianGenerationBody(request)
  if ((BAILIAN_SPECIAL_VIDEO_MODELS as readonly string[]).includes(request.model)) return buildBailianSpecialVideoBody(request)
  if (!validateVideoGenerationRequest(request).ok) return fail('bailian_parameters_invalid')
  if (!['wan3.0-video', 'wan3.0-video-prime'].includes(request.model)) return fail('bailian_model_unsupported')
  if (!['480p', '720p', '1080p'].includes(request.resolution) ||
      !['adaptive', '16:9', '4:3', '1:1', '3:4', '9:16'].includes(request.ratio) ||
      !Number.isInteger(request.duration) || (request.duration !== -1 && (request.duration < 2 || request.duration > 30)))
    return fail('bailian_parameters_invalid')
  if (request.returnLastFrame || request.tools?.length || request.callbackUrl) return fail('bailian_operation_unsupported')
  if (request.seed !== undefined && (!Number.isInteger(request.seed) || request.seed < -1 || request.seed > 2147483647))
    return fail('bailian_parameters_invalid')
  const prompt = request.content.filter(item => item.type === 'text').map(item => item.text).join('\n')
  if (prompt.length > 20_000) return fail('bailian_prompt_too_long')
  const media: { type: string; url: string }[] = request.content.flatMap(item => {
    if (item.type === 'text') return []
    const type = item.type === 'image_url' ? item.role ?? 'first_frame' : item.role
    const url = item.type === 'image_url' ? item.image_url.url : item.type === 'video_url' ? item.video_url.url : item.audio_url.url
    if (!/^https:\/\//u.test(url)) return fail('bailian_media_url_invalid')
    return [{ type, url }]
  })
  for (const attachment of request.providerAttachments ?? []) {
    if (!['file', 'link'].includes(attachment.type) || !/^https?:\/\//u.test(attachment.url)) return fail('bailian_attachment_invalid')
    media.push({ type: attachment.type, url: attachment.url })
  }
  if ((request.attachments?.length ?? 0) !== (request.providerAttachments?.length ?? 0) || (request.providerAttachments?.length ?? 0) > 1) return fail('bailian_attachment_invalid')
  const count = (type: string) => media.filter(item => item.type === type).length
  if (count('first_frame') > 1 || count('last_frame') > 1 || count('reference_image') > 10 ||
      count('reference_video') > 5 || count('reference_audio') > 5 ||
      ((count('first_frame') + count('last_frame')) > 0 && media.some(item => item.type.startsWith('reference_') || item.type === 'file' || item.type === 'link')))
    return fail('bailian_media_combination_invalid')
  if (!prompt.trim() && !media.length) return fail('bailian_input_required')
  return {
    model: request.model,
    input: { ...(prompt ? { prompt } : {}), ...(media.length ? { media } : {}) },
    parameters: {
      resolution: request.resolution.toUpperCase(), ratio: request.ratio, duration: request.duration,
      audio: request.generateAudio,
      ...(request.seed !== undefined ? { seed: request.seed } : {}),
      ...(request.watermark !== undefined ? { watermark: request.watermark } : {}),
    },
  }
}

const statuses: Readonly<Record<string, VideoTaskStatus>> = {
  PENDING: 'queued', PRE_PROCESSING: 'running', POST_PROCESSING: 'running', SUSPENDED: 'unknown', RUNNING: 'running', SUCCEEDED: 'succeeded', FAILED: 'failed', CANCELED: 'cancelled', UNKNOWN: 'unknown',
}
export const mapBailianWanTaskResponse = (body: unknown, fallback: VideoTask): VideoTask => {
  const root = asRecord(body)
  const output = asRecord(root.output)
  const id = stringValue(output.task_id)
  if (!id || (fallback.providerTaskId && id !== fallback.providerTaskId)) return fail('bailian_task_id_mismatch')
  const rawStatus = stringValue(output.task_status) ?? 'PENDING'
  const status = statuses[rawStatus] ?? 'unknown'
  const videoUrl = stringValue(output.video_url) ?? stringValue(output.output_video_url) ?? stringValue(asRecord(output.results).video_url)
  if (status === 'succeeded' && !videoUrl) return fail('bailian_output_missing')
  const { raw: _raw, error: _error, ...safe } = fallback
  const now = new Date().toISOString()
  return {
    ...safe, provider: 'bailian', providerTaskId: id, status, rawStatus, updatedAt: now,
    ...(videoUrl ? { videoUrl } : {}),
    ...(['succeeded', 'failed', 'cancelled', 'expired'].includes(status) ? { completedAt: now } : {}),
    ...(status === 'failed' ? { error: { code: stringValue(output.code) ?? 'bailian_task_failed', message: 'Bailian video generation failed.' } } : {}),
  }
}
const decode = (response: ProviderHttpResponse): unknown => {
  if (response.status < 200 || response.status >= 300) throw new VideoProviderError('bailian_http_error', 'Bailian video request failed.', { status: response.status })
  try {
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body)) as unknown
    if (stringValue(asRecord(body).code)) return fail('bailian_api_error')
    return body
  } catch (error) { if (error instanceof VideoProviderError) throw error; return fail('bailian_response_invalid') }
}
export type BailianVideoResourceOptions = Readonly<{
  resolveAnimateAnyoneTemplate?: (request: VideoGenerationRequest, config: Parameters<VideoProviderAdapter['createTask']>[1]) => Promise<AnimateAnyoneTemplate>
}>
export const createBailianWanVideoProvider = (httpClient: ProviderHttpClient = new FetchProviderHttpClient({ maxRedirects: 0 }), resources: BailianVideoResourceOptions = {}): VideoProviderAdapter => {
  let sequence = 0
  const call = async (request: Omit<ProviderHttpRequest, 'timeoutMs' | 'maxResponseBytes' | 'correlationId' | 'expectedContent'>, options?: VideoProviderCallOptions) => {
    const final: ProviderHttpRequest = { ...request, expectedContent: 'json', timeoutMs: options?.timeoutMs ?? 30_000,
      maxResponseBytes: options?.maxResponseBytes ?? 1_048_576, correlationId: options?.correlationId ?? `bailian-wan-${++sequence}`,
      ...(options?.signal ? { signal: options.signal } : {}) }
    // Only query is retried. Never retry creation or an unknown cancellation outcome.
    return request.method === 'GET' ? requestProviderReadWithRetry(httpClient, final, DEFAULT_PROVIDER_RETRY_POLICY, decode) : decode(await httpClient.request(final))
  }
  return {
    type: 'bailian',
    async createTask(request, config, options) {
      assertBailianPortraitRegion(request.model, config.baseUrl)
      assertBailianTransformRegion(request.model, config.baseUrl)
      assertBailianGenerationRegion(request.model, config.baseUrl)
      const animateAnyone = request.model === 'animate-anyone-gen2'
        ? buildAnimateAnyonePlan(request, await resources.resolveAnimateAnyoneTemplate?.(request, config), config.baseUrl) : undefined
      let payload = animateAnyone?.payload ?? buildBailianWanRequestBody(request)
      if (animateAnyone) {
        const detected = await call({method:'POST',url:endpoint(config.baseUrl,'/services/aigc/image2video/aa-detect'),headers:authHeaders(config.apiKey),body:JSON.stringify(animateAnyone.detection)},options)
        assertAnimateAnyoneDetection(detected)
      }
      if ((BAILIAN_PORTRAIT_MODELS as readonly string[]).includes(request.model)) {
        const plan = buildBailianPortraitPlan(request)
        const detected = await call({ method: 'POST', url: endpoint(config.baseUrl, '/services/aigc/image2video/face-detect'), headers: authHeaders(config.apiKey), body: JSON.stringify(plan.detection) }, options)
        payload = completeBailianPortraitPlan(plan, detected)
      }
      if (request.model === 'wan2.2-s2v') {
        const host = new URL(config.baseUrl).hostname
        if (!/^[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com$/u.test(host)) return fail('bailian_avatar_beijing_workspace_required')
        const detected = await call({ method: 'POST', url: endpoint(config.baseUrl, '/services/aigc/image2video/face-detect'), headers: authHeaders(config.apiKey),
          body: JSON.stringify({ model: 'wan2.2-s2v-detect', input: { image_url: asRecord(payload.input).image_url } }) }, options)
        if (asRecord(asRecord(detected).output).check_pass !== true) return fail('bailian_avatar_detection_failed')
      }
      const body = await call({ method: 'POST', url: endpoint(config.baseUrl, (['animate-anyone-gen2','emoji-v1','emo-v1','liveportrait','videoretalk','wan2.2-s2v','wan2.2-animate-move','wan2.2-animate-mix'].includes(request.model) || WAN_GENERATION_CONTRACTS[request.model]?.kind === 'frames') ? '/services/aigc/image2video/video-synthesis' : '/services/aigc/video-generation/video-synthesis'),
        headers: { ...authHeaders(config.apiKey), 'X-DashScope-Async': 'enable' }, body: JSON.stringify(payload) }, options)
      const id = stringValue(asRecord(asRecord(body).output).task_id)
      if (!id) return fail('bailian_task_id_missing')
      const now = new Date().toISOString()
      return mapBailianWanTaskResponse(body, { id, providerTaskId: id, provider: 'bailian', model: request.model,
        status: 'queued', prompt: request.prompt, mode: request.mode, request, createdAt: now, updatedAt: now })
    },
    async getTask(id, config, previous, options) {
      const body = await call({ method: 'GET', url: endpoint(config.baseUrl, taskPath(id)), headers: authHeaders(config.apiKey) }, options)
      const now = new Date().toISOString()
      return mapBailianWanTaskResponse(body, previous ?? { id, providerTaskId: id, provider: 'bailian', model: config.defaultModel, status: 'unknown', createdAt: now, updatedAt: now })
    },
    async cancelTask(id, config, previous, options) {
      if (previous && previous.status !== 'queued') return fail('bailian_cancel_only_queued')
      const body = await call({ method: 'POST', url: endpoint(config.baseUrl, `${taskPath(id)}/cancel`), headers: authHeaders(config.apiKey) }, options)
      if (!stringValue(asRecord(body).request_id)) return fail('bailian_cancel_response_invalid')
      const now = new Date().toISOString()
      return { ...(previous ?? { id, model: config.defaultModel, createdAt: now }), provider: 'bailian', providerTaskId: id,
        status: 'cancelled', rawStatus: 'CANCELED', updatedAt: now, completedAt: now }
    },
  }
}

