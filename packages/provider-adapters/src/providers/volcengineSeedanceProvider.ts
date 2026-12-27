import { getVideoModelOperationContract, validateVideoGenerationRequest } from '@hoodmagic/video-core'
import {
  DEFAULT_PROVIDER_RETRY_POLICY,
  normalizeVideoTaskStatus,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type ProviderHttpResponse,
  type ProviderRetryPolicy,
  ProviderTransportError,
  type VideoGenerationRequest,
  type VideoTask,
  type VideoTaskListFilter,
} from '@hoodmagic/video-core'

import {
  asRecord,
  authHeaders,
  extractUsage,
  type FetchLike,
  getFetch,
  getPath,
  secondsToIso,
  stringValue,
  toProviderContent,
  VideoProviderError,
} from '../common'
import { FetchProviderHttpClient } from '../http/providerHttpClient'
import { requestProviderReadWithRetry } from '../http/providerReadRetry'
import type { VideoProviderAdapter, VideoProviderCallOptions } from './types'

const DEFAULT_VOLCENGINE_BASE_URL = 'https://ark.cn-beijing.volces.com'

export const DEFAULT_VOLCENGINE_SEEDANCE_TIMEOUT_MS = 30_000
export const DEFAULT_VOLCENGINE_SEEDANCE_MAX_RESPONSE_BYTES = 1_048_576

export type VolcengineSeedanceProviderHttpOptions = Readonly<{
  /** Injected transport port; omitted callers use FetchProviderHttpClient. */
  httpClient?: ProviderHttpClient
  timeoutMs?: number
  maxResponseBytes?: number
  correlationIdPrefix?: string
  /** Only readonly get/list calls are eligible for automatic retries. */
  retryPolicy?: ProviderRetryPolicy
}>

type TaskFallback = Pick<VideoTask, 'provider' | 'model' | 'createdAt' | 'updatedAt'> & Partial<VideoTask>
type VolcengineHttpOperation = 'create' | 'get' | 'cancel' | 'list'

const invalidProviderUrl = (): VideoProviderError =>
  new VideoProviderError('volcengine_provider_url_invalid', 'Volcengine provider base URL is invalid.')

const getVolcengineTasksEndpoint = (baseUrl?: string): URL => {
  let url: URL
  try {
    url = new URL(baseUrl?.trim() || DEFAULT_VOLCENGINE_BASE_URL)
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

  const normalizedPath = url.pathname.replace(/\/+$/u, '')
  if (/\/api\/v3\//iu.test(normalizedPath)) {
    throw invalidProviderUrl()
  }
  const basePath = /\/v1$/iu.test(normalizedPath) ? normalizedPath.slice(0, -3) : normalizedPath
  const apiRoot = /\/api\/v3$/iu.test(basePath) ? basePath : `${basePath}/api/v3`
  url.pathname = `${apiRoot}/contents/generations/tasks`
  return url
}

export const getVolcengineTasksUrl = (baseUrl?: string): string => getVolcengineTasksEndpoint(baseUrl).toString()

const taskUrl = (baseUrl: string, taskId: string): URL => {
  const normalizedTaskId = taskId.trim()
  if (!normalizedTaskId) {
    throw new VideoProviderError('volcengine_task_id_missing', 'Volcengine task id is required.')
  }

  const url = getVolcengineTasksEndpoint(baseUrl)
  url.pathname = `${url.pathname.replace(/\/+$/u, '')}/${encodeURIComponent(normalizedTaskId)}`
  return url
}

export const buildVolcengineSeedanceRequestBody = (request: VideoGenerationRequest): Record<string, unknown> => {
  const official = request.officialAssetReferences ?? []
  if ((request.officialRegistrations?.length ?? 0) !== official.length || official.some((ref, index) =>
    request.provider !== 'volcengine' || ref.registrationId !== request.officialRegistrations?.[index]?.registrationId ||
    ref.mediaKind !== request.officialRegistrations?.[index]?.mediaKind || ref.role !== request.officialRegistrations?.[index]?.role ||
    !/^[a-zA-Z0-9_-]{1,256}$/u.test(ref.assetId) || !/^sha256:[a-f0-9]{64}$/u.test(ref.contentIdentity) ||
    !ref.scope.connectionId || !ref.scope.managementScope || !ref.scope.projectName ||
    ref.role !== `reference_${ref.mediaKind}` || !Number.isFinite(Date.parse(ref.verifiedAt))))
    throw new VideoProviderError('official_registration_unverified', 'Official registration must be verified by Main.')
  const content = [...toProviderContent(request.content), ...official.map(ref => ({
    type: `${ref.mediaKind}_url`, [`${ref.mediaKind}_url`]: { url: `asset://${ref.assetId}` }, role: ref.role,
  }))]
  if (getVideoModelOperationContract(request.model) && !validateVideoGenerationRequest(request).ok) {
    throw new VideoProviderError('volcengine_model_parameters_invalid', 'The selected Seedance model does not support these parameters or media roles.')
  }

  return {
    model: request.model,
    ...(request.model === 'doubao-seedance-2-5-260628' && (request.mode === 'reference' || request.mode === 'edit' || request.mode === 'extend') ? { omni_reference_task_type: request.mode } : {}),
    ...(request.outputFormat && request.model === 'doubao-seedance-2-5-260628' ? { output_format: request.outputFormat } : {}),
    content,
    resolution: request.resolution,
    ratio: request.ratio,
    duration: request.duration,
    ...(['doubao-seedance-1-0-pro-250528','doubao-seedance-1-0-pro-fast-251015'].includes(request.model) ? {} : { generate_audio: request.generateAudio }),
    ...(request.seed !== undefined ? { seed: request.seed } : {}),
    ...(request.watermark !== undefined ? { watermark: request.watermark } : {}),
    ...(request.returnLastFrame !== undefined ? { return_last_frame: request.returnLastFrame } : {}),
    ...(request.tools?.length ? { tools: request.tools } : {}),
    ...(request.callbackUrl?.trim() ? { callback_url: request.callbackUrl.trim() } : {}),
  }
}

const urlAtPath = (value: unknown, path: readonly string[]): string | undefined => {
  const candidate = getPath(value, path)
  return stringValue(candidate) ?? stringValue(asRecord(candidate).url)
}

const extractVolcengineVideoUrl = (value: unknown): string | undefined => urlAtPath(value, ['content', 'video_url'])

const extractVolcengineLastFrameUrl = (value: unknown): string | undefined =>
  urlAtPath(value, ['content', 'last_frame_url'])

const requireVolcengineTaskId = (responseBody: unknown): string => {
  const providerTaskId = stringValue(asRecord(responseBody).id)
  if (!providerTaskId) {
    throw new VideoProviderError('volcengine_task_id_missing', 'Volcengine provider response is missing a task id.')
  }
  return providerTaskId
}

const requireMatchingProviderTaskId = (expectedTaskId: string, actualTaskId: string | undefined): void => {
  if (actualTaskId !== expectedTaskId) {
    throw new VideoProviderError('volcengine_task_id_mismatch', 'Volcengine provider returned a different task id.')
  }
}

export const mapVolcengineTaskResponse = (responseBody: unknown, fallback: TaskFallback): VideoTask => {
  const { error: fallbackError, raw: _raw, ...fallbackWithoutError } = fallback
  const root = asRecord(responseBody)
  const providerTaskId = requireVolcengineTaskId(responseBody)
  const rawStatus = stringValue(root.status) ?? fallback.rawStatus ?? 'queued'
  const status = normalizeVideoTaskStatus(rawStatus)
  const errorMessage = stringValue(getPath(root, ['error', 'message'])) ?? fallback.error?.message
  const errorCode = stringValue(getPath(root, ['error', 'code'])) ?? fallback.error?.code
  const mappedError =
    status === 'succeeded'
      ? undefined
      : errorMessage
        ? { ...(errorCode ? { code: errorCode } : {}), message: errorMessage }
        : fallbackError
  const createdAt = secondsToIso(root.created_at) ?? fallback.createdAt
  const updatedAt = secondsToIso(root.updated_at) ?? new Date().toISOString()
  const usage = extractUsage(root.usage)
  const responseVideoUrl = extractVolcengineVideoUrl(root)
  if (status === 'succeeded' && responseVideoUrl === undefined) {
    throw new VideoProviderError(
      'volcengine_output_missing',
      'Volcengine provider reported success without the contract video output.',
    )
  }
  const videoUrl = responseVideoUrl ?? fallback.videoUrl
  const lastFrameUrl = extractVolcengineLastFrameUrl(root) ?? fallback.lastFrameUrl
  const completedAt =
    status === 'succeeded' || status === 'failed' || status === 'cancelled' || status === 'expired'
      ? updatedAt
      : fallback.completedAt

  return {
    ...fallbackWithoutError,
    id: fallback.id ?? providerTaskId,
    provider: 'volcengine',
    providerTaskId,
    status,
    rawStatus,
    model: stringValue(root.model) ?? fallback.model,
    createdAt,
    updatedAt,
    ...(videoUrl !== undefined ? { videoUrl } : {}),
    ...(lastFrameUrl !== undefined ? { lastFrameUrl } : {}),
    ...(usage !== undefined ? { usage } : {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
    ...(mappedError ? { error: mappedError } : {}),
  }
}

const appendListFilter = (url: URL, filter?: VideoTaskListFilter): void => {
  if (!filter) {
    return
  }

  if (filter.pageNumber) {
    url.searchParams.set('page_num', String(filter.pageNumber))
  }

  if (filter.pageSize) {
    url.searchParams.set('page_size', String(filter.pageSize))
  }

  if (filter.status) {
    url.searchParams.set('filter.status', filter.status)
  }

  if (filter.model) {
    url.searchParams.set('filter.model', filter.model)
  }

  for (const taskId of filter.taskIds ?? []) {
    url.searchParams.append('filter.task_ids', taskId)
  }
}

const isSuccessfulStatus = (status: number): boolean => status >= 200 && status < 300

const responseFailure = (response: ProviderHttpResponse, errorCode: string): VideoProviderError =>
  new VideoProviderError(errorCode, `Volcengine provider request failed with HTTP ${response.status}.`, {
    status: response.status,
    ...(response.providerRequestId ? { providerRequestId: response.providerRequestId } : {}),
  })

const decodeProviderJsonResponse = (response: ProviderHttpResponse, errorCode: string): unknown => {
  if (!isSuccessfulStatus(response.status)) {
    throw responseFailure(response, errorCode)
  }

  if (response.body.byteLength === 0) {
    return undefined
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(response.body)
    return text.trim() ? (JSON.parse(text) as unknown) : undefined
  } catch {
    throw new VideoProviderError(errorCode, 'Volcengine provider returned invalid JSON.', {
      status: response.status,
      ...(response.providerRequestId ? { providerRequestId: response.providerRequestId } : {}),
    })
  }
}

const toVideoProviderTransportError = (errorCode: string, error: unknown): VideoProviderError => {
  if (error instanceof VideoProviderError) {
    return error
  }

  if (error instanceof ProviderTransportError) {
    return new VideoProviderError(errorCode, error.messageKey, {
      transportCode: error.code,
      retryable: error.retryable,
      correlationId: error.correlationId,
      ...(error.providerRequestId ? { providerRequestId: error.providerRequestId } : {}),
    })
  }

  return new VideoProviderError(errorCode, 'Volcengine provider request failed.')
}

const requestProviderJson = async (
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

const requestProviderEmpty = async (
  httpClient: ProviderHttpClient,
  request: ProviderHttpRequest,
  errorCode: string,
): Promise<void> => {
  try {
    const response = await httpClient.request(request)
    if (!isSuccessfulStatus(response.status)) {
      throw responseFailure(response, errorCode)
    }
  } catch (error) {
    throw toVideoProviderTransportError(errorCode, error)
  }
}

const requestOptionsFor = (
  operation: VolcengineHttpOperation,
  callOptions: VideoProviderCallOptions | undefined,
  defaults: VolcengineSeedanceProviderHttpOptions,
  nextCorrelationId: (operation: VolcengineHttpOperation, override?: string) => string,
): Pick<ProviderHttpRequest, 'timeoutMs' | 'maxResponseBytes' | 'correlationId' | 'signal'> => ({
  timeoutMs: callOptions?.timeoutMs ?? defaults.timeoutMs ?? DEFAULT_VOLCENGINE_SEEDANCE_TIMEOUT_MS,
  maxResponseBytes:
    callOptions?.maxResponseBytes ?? defaults.maxResponseBytes ?? DEFAULT_VOLCENGINE_SEEDANCE_MAX_RESPONSE_BYTES,
  correlationId: nextCorrelationId(operation, callOptions?.correlationId),
  ...(callOptions?.signal ? { signal: callOptions.signal } : {}),
})

const withoutRaw = (task: VideoTask): Omit<VideoTask, 'raw'> => {
  const { raw: _raw, ...safeTask } = task
  return safeTask
}

export const createVolcengineSeedanceProvider = (
  fetchLike?: FetchLike,
  httpOptions: VolcengineSeedanceProviderHttpOptions = {},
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
  const nextCorrelationId = (operation: VolcengineHttpOperation, override?: string): string => {
    const explicit = override?.trim()
    if (explicit) {
      return explicit
    }
    correlationSequence += 1
    const prefix = httpOptions.correlationIdPrefix?.trim() || 'volcengine-seedance'
    return `${prefix}-${operation}-${correlationSequence}`
  }

  return {
    type: 'volcengine',
    async createTask(request, config, callOptions) {
      const responseBody = await requestProviderJson(
        httpClient,
        {
          method: 'POST',
          url: getVolcengineTasksEndpoint(config.baseUrl),
          headers: authHeaders(config.apiKey),
          body: JSON.stringify(buildVolcengineSeedanceRequestBody(request)),
          expectedContent: 'json',
          ...requestOptionsFor('create', callOptions, httpOptions, nextCorrelationId),
        },
        'volcengine_create_task_failed',
        httpOptions.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
        false,
      )
      const now = new Date().toISOString()

      return mapVolcengineTaskResponse(responseBody, {
        provider: 'volcengine',
        status: 'queued',
        model: request.model,
        prompt: request.prompt,
        mode: request.mode,
        request,
        createdAt: now,
        updatedAt: now,
      })
    },
    async getTask(taskId, config, previousTask, callOptions) {
      const expectedTaskId = taskId.trim()
      const responseBody = await requestProviderJson(
        httpClient,
        {
          method: 'GET',
          url: taskUrl(config.baseUrl, taskId),
          headers: authHeaders(config.apiKey),
          expectedContent: 'json',
          ...requestOptionsFor('get', callOptions, httpOptions, nextCorrelationId),
        },
        'volcengine_get_task_failed',
        httpOptions.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
        true,
      )
      const now = new Date().toISOString()

      const task = mapVolcengineTaskResponse(responseBody, {
        id: previousTask?.id ?? expectedTaskId,
        providerTaskId: previousTask?.providerTaskId ?? expectedTaskId,
        provider: 'volcengine',
        status: previousTask?.status ?? 'unknown',
        model: previousTask?.model ?? config.defaultModel,
        createdAt: previousTask?.createdAt ?? now,
        updatedAt: now,
        ...(previousTask?.prompt !== undefined ? { prompt: previousTask.prompt } : {}),
        ...(previousTask?.mode !== undefined ? { mode: previousTask.mode } : {}),
        ...(previousTask?.request !== undefined ? { request: previousTask.request } : {}),
        ...(previousTask?.videoUrl !== undefined ? { videoUrl: previousTask.videoUrl } : {}),
        ...(previousTask?.lastFrameUrl !== undefined ? { lastFrameUrl: previousTask.lastFrameUrl } : {}),
        ...(previousTask?.usage !== undefined ? { usage: previousTask.usage } : {}),
      })
      requireMatchingProviderTaskId(expectedTaskId, task.providerTaskId)
      return task
    },
    async cancelTask(taskId, config, previousTask, callOptions) {
      if (previousTask && previousTask.status !== 'queued') {
        throw new VideoProviderError(
          'volcengine_cancel_only_queued',
          'Volcengine official API can only cancel queued tasks. Running tasks cannot be cancelled; completed tasks would be deleted instead.',
        )
      }

      await requestProviderEmpty(
        httpClient,
        {
          method: 'DELETE',
          url: taskUrl(config.baseUrl, taskId),
          headers: authHeaders(config.apiKey),
          expectedContent: 'empty',
          ...requestOptionsFor('cancel', callOptions, httpOptions, nextCorrelationId),
        },
        'volcengine_cancel_task_failed',
      )

      const now = new Date().toISOString()
      return previousTask
        ? {
            ...withoutRaw(previousTask),
            status: 'cancelled',
            rawStatus: 'cancelled',
            updatedAt: now,
            completedAt: now,
          }
        : undefined
    },
    async listTasks(config, filter, callOptions) {
      const url = getVolcengineTasksEndpoint(config.baseUrl)
      appendListFilter(url, filter)
      const responseBody = await requestProviderJson(
        httpClient,
        {
          method: 'GET',
          url,
          headers: authHeaders(config.apiKey),
          expectedContent: 'json',
          ...requestOptionsFor('list', callOptions, httpOptions, nextCorrelationId),
        },
        'volcengine_list_tasks_failed',
        httpOptions.retryPolicy ?? DEFAULT_PROVIDER_RETRY_POLICY,
        true,
      )
      const items = asRecord(responseBody).items
      if (!Array.isArray(items)) {
        throw new VideoProviderError(
          'volcengine_list_tasks_invalid',
          'Volcengine provider returned an invalid task list.',
        )
      }

      return items.map((item) => {
        const now = new Date().toISOString()
        return mapVolcengineTaskResponse(item, {
          provider: 'volcengine',
          status: 'unknown',
          model: stringValue(getPath(item, ['model'])) ?? config.defaultModel,
          createdAt: secondsToIso(getPath(item, ['created_at'])) ?? now,
          updatedAt: secondsToIso(getPath(item, ['updated_at'])) ?? now,
        })
      })
    },
  }
}
