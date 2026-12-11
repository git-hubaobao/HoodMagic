import type {
  ProviderHttpClient,
  VideoGenerationRequest,
  VideoProviderType,
  VideoTask,
  VideoTaskStatus,
} from '@hoodmagic/video-core'
import { asRecord, authHeaders, stringValue, VideoProviderError } from '../common'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { buildVolcengineSeedanceRequestBody } from './volcengineSeedanceProvider'
import { buildMiniMaxH3RequestBody } from './minimaxH3VideoProvider'
import { buildBailianWanRequestBody } from './bailianWanVideoProvider'
import type { VideoProviderAdapter } from './types'
import { thirdPartyOperationUrl } from './thirdPartyEndpoint'
const fail = (code: string): never => {
  throw new VideoProviderError(code, 'Third-party video operation failed.', { retryable: false })
}
export const thirdPartyVideoEndpoint = (base: string, taskId?: string): URL => {
  let url: URL
  try {
    url = new URL(thirdPartyOperationUrl(base, '/v1/video/generations'))
  } catch {
    return fail('third_party_video_endpoint_invalid')
  }
  if (
    taskId !== undefined &&
    (!taskId.trim() ||
      taskId !== taskId.trim() ||
      /[/\\\u0000-\u001f]/u.test(taskId) ||
      taskId === '.' ||
      taskId === '..')
  )
    return fail('third_party_video_task_invalid')
  if (taskId) url.pathname += `/${encodeURIComponent(taskId)}`
  return url
}
export const buildThirdPartyVideoRequestBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  if (request.mode === 'last_frame' || request.returnLastFrame || request.callbackUrl)
    return fail('third_party_video_operation_unsupported')
  if (
    request.provider !== 'volcengine' &&
    (request.mode === 'edit' || request.mode === 'extend' || request.outputFormat === 'mov')
  )
    return fail('third_party_video_operation_unsupported')
  for (const item of request.content) {
    const url =
      item.type === 'image_url'
        ? item.image_url.url
        : item.type === 'video_url'
          ? item.video_url.url
          : item.type === 'audio_url'
            ? item.audio_url.url
            : undefined
    if (url && !url.startsWith('https://') && !url.startsWith('data:image/'))
      return fail('third_party_video_reference_unsupported')
  }
  const prompt =
    request.content
      .filter((item) => item.type === 'text')
      .map((item) => item.text)
      .join('\n')
      .trim() || request.prompt.trim()
  if (request.provider === 'volcengine') {
    if (
      ![
        'doubao-seedance-2-0-260128',
        'doubao-seedance-2-0-fast-260128',
        'doubao-seedance-2-0-mini-260615',
        'doubao-seedance-2-5-260628',
      ].includes(request.model)
    )
      return fail('third_party_video_model_unsupported')
    if (!prompt) return fail('third_party_video_prompt_required')
    if (request.model === 'doubao-seedance-2-5-260628' && !['480p', '720p'].includes(request.resolution))
      return fail('third_party_video_parameter_unsupported')
    const { model, return_last_frame: _lastFrame, ...metadata } = buildVolcengineSeedanceRequestBody(request)
    return { model, prompt, metadata }
  }
  if (request.provider === 'minimax') {
    const native = buildMiniMaxH3RequestBody(request)
    const metadata: Record<string, unknown> = {}
    for (const item of request.content) {
      if (item.type === 'text') continue
      const key =
        item.type === 'image_url'
          ? item.role === 'reference_image'
            ? 'reference_images'
            : item.role === 'last_frame'
              ? 'last_frame_image'
              : 'first_frame_image'
          : item.type === 'video_url'
            ? 'reference_videos'
            : 'reference_audios'
      const url =
        item.type === 'image_url'
          ? item.image_url.url
          : item.type === 'video_url'
            ? item.video_url.url
            : item.audio_url.url
      if (key.startsWith('reference_')) metadata[key] = [...((metadata[key] as string[] | undefined) ?? []), url]
      else metadata[key] = url
    }
    return {
      model: native.model,
      prompt,
      duration: native.duration,
      resolution: native.resolution,
      ratio: native.ratio,
      ...(request.watermark !== undefined ? { watermark: request.watermark } : {}),
      ...(Object.keys(metadata).length ? { metadata } : {}),
    }
  }
  if (request.provider === 'bailian') {
    if (request.generateAudio) return fail('third_party_video_parameter_unsupported')
    const native = buildBailianWanRequestBody(request)
    const { audio: _audio, seed, ...parameters } = asRecord(native.parameters)
    return {
      model: native.model,
      ...asRecord(native.input),
      ...parameters,
      ...(seed !== undefined && seed !== -1 ? { seed } : {}),
    }
  }
  return fail('third_party_video_model_unsupported')
}
const statuses: Record<string, VideoTaskStatus> = {
  NOT_START: 'queued',
  SUBMITTED: 'queued',
  QUEUED: 'queued',
  PENDING: 'queued',
  IN_PROGRESS: 'running',
  RUNNING: 'running',
  PROCESSING: 'running',
  SUCCESS: 'succeeded',
  SUCCEEDED: 'succeeded',
  COMPLETED: 'succeeded',
  FAILURE: 'failed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  CANCELED: 'cancelled',
  EXPIRED: 'expired',
}
const business = (root: Record<string, unknown>): void => {
  if (
    root.error ||
    root.success === false ||
    (root.code !== undefined && !['success', 'SUCCESS', 0, 200, '0', '200'].includes(root.code as never))
  )
    fail('third_party_video_business_error')
}
export const mapThirdPartyVideoTask = (body: unknown, fallback: VideoTask, create = false): VideoTask => {
  const root = asRecord(body)
  business(root)
  const data = asRecord(root.data)
  const task =
    Object.keys(data).length && (data.status !== undefined || data.task_id !== undefined || data.id !== undefined)
      ? data
      : root
  const id = stringValue(task.task_id) ?? stringValue(task.id)
  if (
    !id ||
    (fallback.providerTaskId && id !== fallback.providerTaskId) ||
    (task.id && task.task_id && task.id !== task.task_id)
  )
    return fail('third_party_video_task_invalid')
  if (typeof task.model === 'string' && task.model && task.model !== fallback.model)
    return fail('third_party_video_model_mismatch')
  const rawStatus = stringValue(task.status) ?? ''
  const status = statuses[rawStatus.toUpperCase()] ?? (create && !rawStatus ? 'queued' : 'unknown')
  const upstream = asRecord(task.data)
  const output = asRecord(upstream.output)
  const content = asRecord(upstream.content)
  const nestedTaskContent = asRecord(asRecord(upstream.task).content)
  const videoUrl =
    stringValue(task.result_url) ??
    stringValue(task.video_url) ??
    stringValue(upstream.video_url) ??
    stringValue(content.video_url) ??
    stringValue(output.video_url) ??
    stringValue(nestedTaskContent.url)
  if (status === 'succeeded' && !videoUrl) return fail('third_party_video_output_missing')
  const { raw: _raw, error: _error, ...safe } = fallback
  const progress = typeof task.progress === 'number' ? `${task.progress}%` : stringValue(task.progress)
  return {
    ...safe,
    id: fallback.id || id,
    providerTaskId: id,
    status,
    rawStatus,
    updatedAt: new Date().toISOString(),
    ...(progress ? { progress } : {}),
    ...(videoUrl ? { videoUrl } : {}),
    ...(status === 'failed'
      ? { error: { code: 'third_party_video_task_failed', message: 'The upstream video task failed.' } }
      : {}),
  }
}
/** Shared transport; model-specific compilers are explicit and paid submissions are never retried. */
export const createThirdPartyVideoProvider = (
  provider: VideoProviderType,
  httpClient: ProviderHttpClient = new FetchProviderHttpClient({ maxRedirects: 0 }),
): VideoProviderAdapter => {
  let sequence = 0
  const send = async (
    method: 'GET' | 'POST',
    base: string,
    key: string,
    body?: Record<string, unknown>,
    taskId?: string,
    signal?: AbortSignal,
  ) => {
    const response = await httpClient.request({
      method,
      url: thirdPartyVideoEndpoint(base, taskId),
      headers: authHeaders(key),
      ...(body ? { body: JSON.stringify(body) } : {}),
      expectedContent: 'json',
      timeoutMs: 60_000,
      maxResponseBytes: 2_097_152,
      correlationId: `third-party-video-${++sequence}`,
      ...(signal ? { signal } : {}),
    })
    if (response.status < 200 || response.status >= 300)
      throw new VideoProviderError('third_party_video_http_error', `Video service returned HTTP ${response.status}.`, {
        status: response.status,
        retryable: false,
      })
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body)) as unknown
    } catch {
      return fail('third_party_video_response_invalid')
    }
  }
  return {
    type: provider,
    async createTask(request, config, options) {
      const body = buildThirdPartyVideoRequestBody(request)
      const response = await send('POST', config.baseUrl, config.apiKey, body, undefined, options?.signal)
      const now = new Date().toISOString()
      return mapThirdPartyVideoTask(
        response,
        {
          id: '',
          provider,
          status: 'queued',
          model: request.model,
          prompt: request.prompt,
          mode: request.mode,
          request,
          createdAt: now,
          updatedAt: now,
        },
        true,
      )
    },
    async getTask(id, config, previous, options) {
      const now = new Date().toISOString()
      return mapThirdPartyVideoTask(
        await send('GET', config.baseUrl, config.apiKey, undefined, id, options?.signal),
        previous ?? {
          id,
          providerTaskId: id,
          provider,
          status: 'unknown',
          model: config.defaultModel,
          createdAt: now,
          updatedAt: now,
        },
      )
    },
    async cancelTask() {
      return fail('third_party_video_cancel_unsupported')
    },
  }
}
