import { createMiniMaxVideoAgentProvider } from './minimaxVideoAgentProvider'
import { createMiniMaxClassicVideoProvider, MINIMAX_CLASSIC_VIDEO_MODELS } from './minimaxClassicVideoProvider'
import {
  DEFAULT_PROVIDER_RETRY_POLICY,
  parseVideoOperationParameters,
  validateVideoGenerationRequest,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type ProviderHttpResponse,
  type ProviderRetryPolicy,
  type VideoContentItem,
  type VideoGenerationRequest,
  type VideoRatio,
  type VideoTask,
  ProviderTransportError,
} from '@hoodmagic/video-core'

import {
  asRecord,
  authHeaders,
  type FetchLike,
  getFetch,
  stringValue,
  toProviderContent,
  VideoProviderError,
} from '../common'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { requestProviderReadWithRetry } from '../http/providerReadRetry'
import { mapMiniMaxH3TaskResponse } from './minimaxH3TaskResponse'
import type { VideoProviderAdapter, VideoProviderCallOptions } from './types'

export { mapMiniMaxH3TaskResponse } from './minimaxH3TaskResponse'

const DEFAULT_MINIMAX_BASE_URL = 'https://api.minimax.cn'

export const DEFAULT_MINIMAX_H3_TIMEOUT_MS = 30_000
export const DEFAULT_MINIMAX_H3_MAX_RESPONSE_BYTES = 1_048_576

export type MiniMaxH3ProviderHttpOptions = Readonly<{
  httpClient?: ProviderHttpClient
  timeoutMs?: number
  maxResponseBytes?: number
  correlationIdPrefix?: string
  retryPolicy?: ProviderRetryPolicy
}>

export type MiniMaxHttpOperation = 'create' | 'get' | 'cancel'
type MiniMaxResolution = '480P' | '768P' | '2K'

const invalidProviderUrl = (): VideoProviderError =>
  new VideoProviderError('minimax_provider_url_invalid', 'MiniMax provider base URL is invalid.')

const baseEndpoint = (baseUrl?: string): URL => {
  let url: URL
  try {
    url = new URL(baseUrl?.trim() || DEFAULT_MINIMAX_BASE_URL)
  } catch {
    throw invalidProviderUrl()
  }

  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw invalidProviderUrl()
  }
  return url
}

export const minimaxH3RouteUrl = (baseUrl: string | undefined, path: string): URL => {
  const url = baseEndpoint(baseUrl)
  const normalizedBasePath = url.pathname.replace(/\/+$/u, '')
  // The grouped MiniMax connection accepts a chat-model `/v1` root, while H3 uses `/v2`.
  const h3BasePath = normalizedBasePath.endsWith('/v1') ? normalizedBasePath.slice(0, -3) : normalizedBasePath
  url.pathname = `${h3BasePath}${path}`
  return url
}

const taskRouteUrl = (baseUrl: string | undefined, route: 'query' | 'delete', taskId: string): URL => {
  const normalizedTaskId = taskId.trim()
  if (!normalizedTaskId) {
    throw new VideoProviderError('minimax_task_id_missing', 'MiniMax task id is required.')
  }

  return minimaxH3RouteUrl(
    baseUrl,
    route === 'query'
      ? `/v2/query/video_generation/${encodeURIComponent(normalizedTaskId)}`
      : `/v2/video_generation/${encodeURIComponent(normalizedTaskId)}`,
  )
}

export const getMiniMaxH3CreateUrl = (baseUrl?: string): string => minimaxH3RouteUrl(baseUrl, '/v2/video_generation').toString()

export const getMiniMaxH3QueryUrl = (baseUrl: string | undefined, taskId: string): string =>
  taskRouteUrl(baseUrl, 'query', taskId).toString()

export const getMiniMaxH3DeleteUrl = (baseUrl: string | undefined, taskId: string): string =>
  taskRouteUrl(baseUrl, 'delete', taskId).toString()

const minimaxResolution = (resolution: VideoGenerationRequest['resolution']): MiniMaxResolution => {
  if (resolution === '480p') return '480P'
  if (resolution === '768p') return '768P'
  if (resolution === '2k') return '2K'
  throw new VideoProviderError(
    'minimax_resolution_unsupported',
    'MiniMax H3 supports only its documented 480P, 768P, and 2K resolutions.',
  )
}

const requireH3Model = (model: string): 'MiniMax-H3' | 'MiniMax-H3-Max' => {
  if (model === 'MiniMax-H3' || model === 'MiniMax-H3-Max') {
    return model
  }
  throw new VideoProviderError(
    'minimax_model_unsupported',
    'MiniMax provider model is not supported by the H3 V2 contract.',
  )
}

const requireDuration = (duration: number, model: 'MiniMax-H3' | 'MiniMax-H3-Max'): number => {
  const minimum = model === 'MiniMax-H3' ? 4 : 5
  if (!Number.isInteger(duration) || duration < minimum || duration > 15) {
    throw new VideoProviderError('minimax_duration_unsupported', 'MiniMax H3 duration is outside the documented range.')
  }
  return duration
}

export const validateMiniMaxH3Content = (
  content: readonly VideoContentItem[],
  _model: 'MiniMax-H3' | 'MiniMax-H3-Max',
  maximumPromptLength = 7000,
): 'text' | 'frame' | 'reference' => {
  let textCount = 0
  let hasText = false
  let firstFrames = 0
  let lastFrames = 0
  let referenceImages = 0
  let referenceVideos = 0
  let referenceAudio = 0

  for (const item of content) {
    if (item.type === 'text') {
      textCount += 1
      if (item.text.length > maximumPromptLength) throw new VideoProviderError('minimax_prompt_too_long', 'The prompt exceeds the model limit.')
      if (item.text.trim()) hasText = true
      continue
    }

    if (item.type === 'image_url') {
      if (item.role === 'reference_image') {
        referenceImages += 1
      } else if (item.role === 'last_frame') {
        lastFrames += 1
      } else if (!item.role || item.role === 'first_frame') {
        firstFrames += 1
      } else {
        throw new VideoProviderError('minimax_content_role_invalid', 'Unsupported image role.')
      }
      continue
    }

    if (item.type === 'video_url') {
      if (item.role !== 'reference_video') throw new VideoProviderError('minimax_content_role_invalid','Reference video requires its explicit role.')
      referenceVideos += 1
      continue
    }

    if (item.role !== 'reference_audio') throw new VideoProviderError('minimax_content_role_invalid','Reference audio requires its explicit role.')
    referenceAudio += 1
  }

  if (!hasText || textCount !== 1) {
    throw new VideoProviderError('minimax_content_text_missing', 'MiniMax H3 content requires a non-empty text item.')
  }
  if (firstFrames > 1 || lastFrames > 1 || referenceImages > 9 || referenceVideos > 3 || referenceAudio > 3) {
    throw new VideoProviderError(
      'minimax_content_limits_invalid',
      'MiniMax H3 content exceeds documented media limits.',
    )
  }

  const hasFrames = firstFrames > 0 || lastFrames > 0
  const hasReferences = referenceImages > 0 || referenceVideos > 0 || referenceAudio > 0
  if (hasFrames && hasReferences) {
    throw new VideoProviderError(
      'minimax_content_combination_invalid',
      'MiniMax H3 frame images and multimodal references cannot be mixed.',
    )
  }
  return hasReferences ? 'reference' : hasFrames ? 'frame' : 'text'
}

export const miniMaxH3OutputRatio = (ratio: VideoRatio, contentKind: 'text' | 'frame' | 'reference'): VideoRatio => {
  if (contentKind === 'text' && ratio === 'adaptive') {
    throw new VideoProviderError(
      'minimax_ratio_required',
      'MiniMax H3 text-to-video requests require a non-adaptive documented ratio.',
    )
  }
  if (contentKind === 'frame' && ratio !== 'adaptive') throw new VideoProviderError('minimax_frame_ratio_invalid', 'Frame generation follows the first frame ratio.')
  return ratio
}

export const buildMiniMaxH3RequestBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  if (!validateVideoGenerationRequest(request).ok) throw new VideoProviderError('minimax_request_invalid','The exact H3 request is invalid.')
  if (request.outputFormat === 'mov' || request.mode === 'edit' || request.mode === 'extend') throw new VideoProviderError('minimax_operation_unsupported', 'The operation is not integrated for this model.')
  const model = requireH3Model(request.model)
  const resolution = minimaxResolution(request.resolution)
  if ((model === 'MiniMax-H3' && resolution === '480P') || (model === 'MiniMax-H3-Max' && resolution === '2K')) {
    throw new VideoProviderError(
      'minimax_resolution_unsupported',
      'MiniMax model does not support the selected resolution.',
    )
  }
  const contentKind = validateMiniMaxH3Content(request.content, model)
  if (!parseVideoOperationParameters(request as unknown as Record<string,unknown>) || request.kling || request.bailian || request.avatar || request.lipSync || request.motionControl || request.providerResources?.length || request.attachments?.length || request.primarySource || request.annotationDocument || request.annotationPrompt ||
    (request.minimax?.promptExpansionMode !== undefined && model !== 'MiniMax-H3-Max')) throw new VideoProviderError('minimax_parameter_unsupported','Parameters are not supported by this exact operation.')
  if (request.minimax?.videoAgent || request.returnLastFrame || request.generateAudio || request.tools?.length || request.seed !== undefined) throw new VideoProviderError('minimax_parameter_unsupported', 'The selected H3 operation does not support this parameter.')

  return {
    model,
    content: toProviderContent(request.content),
    resolution,
    duration: requireDuration(request.duration, model),
    ratio: miniMaxH3OutputRatio(request.ratio, contentKind),
    ...(request.callbackUrl?.trim() ? { callback_url: request.callbackUrl.trim() } : {}),
    ...(request.watermark !== undefined ? { aigc_watermark: request.watermark } : {}),
    ...(request.minimax?.promptExpansionMode !== undefined ? {extra:{prompt_expansion_mode:request.minimax.promptExpansionMode}} : {}),
  }
}

const isSuccessfulStatus = (status: number): boolean => status >= 200 && status < 300

const responseFailure = (response: ProviderHttpResponse, errorCode: string): VideoProviderError =>
  new VideoProviderError(errorCode, `MiniMax provider request failed with HTTP ${response.status}.`, {
    status: response.status,
    ...(response.providerRequestId ? { providerRequestId: response.providerRequestId } : {}),
  })

const decodeProviderJsonResponse = (response: ProviderHttpResponse, errorCode: string): unknown => {
  if (!isSuccessfulStatus(response.status)) throw responseFailure(response, errorCode)
  if (response.body.byteLength === 0) {
    throw new VideoProviderError(errorCode, 'MiniMax provider returned an empty JSON response.', {
      status: response.status,
      ...(response.providerRequestId ? { providerRequestId: response.providerRequestId } : {}),
    })
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(response.body)
    if (!text.trim()) throw new Error('empty')
    return JSON.parse(text) as unknown
  } catch {
    throw new VideoProviderError(errorCode, 'MiniMax provider returned invalid JSON.', {
      status: response.status,
      ...(response.providerRequestId ? { providerRequestId: response.providerRequestId } : {}),
    })
  }
}

const toVideoProviderTransportError = (errorCode: string, error: unknown): VideoProviderError => {
  if (error instanceof VideoProviderError) return error
  if (error instanceof ProviderTransportError) {
    return new VideoProviderError(errorCode, error.messageKey, {
      transportCode: error.code,
      retryable: error.retryable,
      correlationId: error.correlationId,
      ...(error.providerRequestId ? { providerRequestId: error.providerRequestId } : {}),
    })
  }
  return new VideoProviderError(errorCode, 'MiniMax provider request failed.')
}

export const requestMiniMaxH3Json = async (
  httpClient: ProviderHttpClient,
  request: ProviderHttpRequest,
  errorCode: string,
  retryPolicy: ProviderRetryPolicy,
  isSafeRead: boolean,
): Promise<unknown> => {
  try {
    if (isSafeRead) {
      return await requestProviderReadWithRetry(httpClient, request, retryPolicy, (response) =>
        decodeProviderJsonResponse(response, errorCode),
      )
    }
    return decodeProviderJsonResponse(await httpClient.request(request), errorCode)
  } catch (error) {
    throw toVideoProviderTransportError(errorCode, error)
  }
}

const requireTaskId = (responseBody: unknown, errorCode: string): string => {
  const taskId = stringValue(asRecord(responseBody).task_id)
  if (!taskId) throw new VideoProviderError(errorCode, 'MiniMax provider response is missing a task id.')
  return taskId
}

const requireMatchingTaskId = (expectedTaskId: string, actualTaskId: string): void => {
  if (expectedTaskId !== actualTaskId) {
    throw new VideoProviderError('minimax_task_id_mismatch', 'MiniMax provider returned a different task id.')
  }
}

const withoutRaw = (task: VideoTask): Omit<VideoTask, 'raw'> => {
  const { raw: _raw, ...safeTask } = task
  return safeTask
}

const requestOptionsFor = (
  operation: MiniMaxHttpOperation,
  callOptions: VideoProviderCallOptions | undefined,
  defaults: MiniMaxH3ProviderHttpOptions,
  nextCorrelationId: (operation: MiniMaxHttpOperation, override?: string) => string,
): Pick<ProviderHttpRequest, 'timeoutMs' | 'maxResponseBytes' | 'correlationId' | 'signal'> => ({
  timeoutMs: callOptions?.timeoutMs ?? defaults.timeoutMs ?? DEFAULT_MINIMAX_H3_TIMEOUT_MS,
  maxResponseBytes: callOptions?.maxResponseBytes ?? defaults.maxResponseBytes ?? DEFAULT_MINIMAX_H3_MAX_RESPONSE_BYTES,
  correlationId: nextCorrelationId(operation, callOptions?.correlationId),
  ...(callOptions?.signal ? { signal: callOptions.signal } : {}),
})

export const createMiniMaxH3VideoProvider = (
  fetchLike?: FetchLike,
  httpOptions: MiniMaxH3ProviderHttpOptions = {},
): VideoProviderAdapter => {
  const runFetch = httpOptions.httpClient ? undefined : getFetch(fetchLike)
  const httpClient =
    httpOptions.httpClient ??
    new FetchProviderHttpClient({
      fetch: (input, init) => {
        const target = typeof input === 'string' || input instanceof URL ? input : input.url
        return runFetch?.(target, init) ?? Promise.reject(new Error('fetch is not available in this runtime.'))
      },
    })
  let correlationSequence = 0
  const nextCorrelationId = (operation: MiniMaxHttpOperation, override?: string): string => {
    const explicit = override?.trim()
    if (explicit) return explicit
    correlationSequence += 1
    return `${httpOptions.correlationIdPrefix?.trim() || 'minimax-h3'}-${operation}-${correlationSequence}`
  }

  return {
    type: 'minimax',
    async createTask(request, config, callOptions) {
      if (request.model === 'minimax-video-agent') return createMiniMaxVideoAgentProvider(httpClient).createTask(request, config, callOptions)
      if ((MINIMAX_CLASSIC_VIDEO_MODELS as readonly string[]).includes(request.model)) return createMiniMaxClassicVideoProvider(httpClient).createTask(request, config, callOptions)
      const responseBody = await requestMiniMaxH3Json(
        httpClient,
        {
          method: 'POST',
          url: minimaxH3RouteUrl(config.baseUrl, '/v2/video_generation'),
          headers: authHeaders(config.apiKey),
          body: JSON.stringify(buildMiniMaxH3RequestBody(request)),
          expectedContent: 'json',
          ...requestOptionsFor('create', callOptions, httpOptions, nextCorrelationId),
        },
        'minimax_create_task_failed',
        httpOptions.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
        false,
      )
      const providerTaskId = requireTaskId(responseBody, 'minimax_create_response_invalid')
      const now = new Date().toISOString()
      return {
        id: providerTaskId,
        providerTaskId,
        provider: 'minimax',
        status: 'queued',
        rawStatus: 'queued',
        model: request.model,
        prompt: request.prompt,
        mode: request.mode,
        request,
        createdAt: now,
        updatedAt: now,
      }
    },
    async getTask(taskId, config, previousTask, callOptions) {
      if (config.defaultModel === 'minimax-video-agent') return createMiniMaxVideoAgentProvider(httpClient).getTask(taskId, config, previousTask, callOptions)
      if ((MINIMAX_CLASSIC_VIDEO_MODELS as readonly string[]).includes(config.defaultModel)) return createMiniMaxClassicVideoProvider(httpClient).getTask(taskId, config, previousTask, callOptions)
      const expectedTaskId = taskId.trim()
      const responseBody = await requestMiniMaxH3Json(
        httpClient,
        {
          method: 'GET',
          url: taskRouteUrl(config.baseUrl, 'query', taskId),
          headers: authHeaders(config.apiKey),
          expectedContent: 'json',
          ...requestOptionsFor('get', callOptions, httpOptions, nextCorrelationId),
        },
        'minimax_get_task_failed',
        httpOptions.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
        true,
      )
      const now = new Date().toISOString()
      const task = mapMiniMaxH3TaskResponse(responseBody, {
        id: previousTask?.id ?? expectedTaskId,
        providerTaskId: previousTask?.providerTaskId ?? expectedTaskId,
        provider: 'minimax',
        status: previousTask?.status ?? 'unknown',
        model: previousTask?.model ?? config.defaultModel,
        createdAt: previousTask?.createdAt ?? now,
        updatedAt: now,
        ...(previousTask?.prompt !== undefined ? { prompt: previousTask.prompt } : {}),
        ...(previousTask?.mode !== undefined ? { mode: previousTask.mode } : {}),
        ...(previousTask?.request !== undefined ? { request: previousTask.request } : {}),
        ...(previousTask?.videoUrl !== undefined ? { videoUrl: previousTask.videoUrl } : {}),
        ...(previousTask?.usage !== undefined ? { usage: previousTask.usage } : {}),
      })
      requireMatchingTaskId(expectedTaskId, task.providerTaskId ?? '')
      return task
    },
    async cancelTask(taskId, config, previousTask, callOptions) {
      if (config.defaultModel === 'minimax-video-agent') throw new VideoProviderError('video_remote_cancel_unsupported','This service has no documented cancellation.')
      if ((MINIMAX_CLASSIC_VIDEO_MODELS as readonly string[]).includes(config.defaultModel)) throw new VideoProviderError('video_remote_cancel_unsupported','This service has no documented cancellation.')
      if (
        previousTask &&
        previousTask.status !== 'queued' &&
        previousTask.status !== 'succeeded' &&
        previousTask.status !== 'failed'
      ) {
        throw new VideoProviderError(
          'minimax_cancel_task_unsupported_status',
          'MiniMax can cancel queued tasks or delete succeeded and failed task records only.',
        )
      }
      const expectedTaskId = taskId.trim()
      const responseBody = await requestMiniMaxH3Json(
        httpClient,
        {
          method: 'DELETE',
          url: taskRouteUrl(config.baseUrl, 'delete', taskId),
          headers: authHeaders(config.apiKey),
          expectedContent: 'json',
          ...requestOptionsFor('cancel', callOptions, httpOptions, nextCorrelationId),
        },
        'minimax_cancel_task_failed',
        httpOptions.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
        false,
      )
      const response = asRecord(responseBody)
      const providerTaskId = requireTaskId(responseBody, 'minimax_cancel_response_invalid')
      requireMatchingTaskId(expectedTaskId, providerTaskId)
      const action = stringValue(response.action)
      const status = stringValue(response.status)
      if (action === 'deleted' && status === 'deleted') return undefined
      if (action !== 'cancelled' || status !== 'cancelled') {
        throw new VideoProviderError(
          'minimax_cancel_response_invalid',
          'MiniMax provider returned an undocumented cancel or delete response.',
        )
      }

      const now = new Date().toISOString()
      if (!previousTask) {
        return {
          id: providerTaskId,
          providerTaskId,
          provider: 'minimax',
          status: 'cancelled',
          rawStatus: 'cancelled',
          model: config.defaultModel,
          createdAt: now,
          updatedAt: now,
          completedAt: now,
        }
      }
      return {
        ...withoutRaw(previousTask),
        provider: 'minimax',
        providerTaskId,
        status: 'cancelled',
        rawStatus: 'cancelled',
        updatedAt: now,
        completedAt: now,
      }
    },
  }
}
