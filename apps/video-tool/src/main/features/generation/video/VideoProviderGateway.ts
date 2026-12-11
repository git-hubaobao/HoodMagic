import type { VideoTaskService } from '@hoodmagic/provider-adapters'
import type {
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoProviderType,
  VideoTask,
  VideoTaskError,
  VideoTaskStatus,
  VideoTaskUsage,
} from '@hoodmagic/video-core'

import { toVideoProviderGatewayError, VideoProviderGatewayError } from './VideoProviderGatewayErrors'
import {
  safeVideoProviderOutputUrl,
  safeVideoProviderTaskError,
  safeVideoProviderTaskUsage,
} from './VideoProviderGatewayTaskValues'

export { VideoProviderGatewayError, type VideoProviderGatewayErrorCode } from './VideoProviderGatewayErrors'

/**
 * Narrow Main-process boundary around the contract-backed video task adapters.
 *
 * The credential-bearing `config` is used only for the immediate provider call.
 * Callers persist the returned task identity, never this binding or a remote
 * output URL.
 */
export const VIDEO_GATEWAY_CONTRACTS = ['third-party.volcengine.v1', 'third-party.minimax.v1', 'third-party.bailian.v1', 'volcengine.seedance.v1', 'hoodmagic.seedance.v1', 'minimax.h3.v1', 'bailian.wan.v1', 'kling.video.v1', 'google.video.v1', 'moyu.video.v1'] as const
/** @deprecated Compatibility export; active values are V5 contracts only. */
export const HOODMAGIC_VIDEO_GATEWAY_CONTRACTS = VIDEO_GATEWAY_CONTRACTS

/**
 * Trusted Main-process contract identities. Renderer and IPC payloads do not
 * carry protocol names or paths; composition resolves one of these literals.
 */
export type VideoProviderGatewayContract = string

export type VideoProviderGatewayBinding = Readonly<{
  provider: VideoProviderType
  /** Stable V5 Connection identity, never a credential ID or model name. */
  accountScope: string
  providerProfileId?: string
  modelConfigId?: string
  adapterId?: 'volcengine.seedance' | 'hoodmagic.seedance' | 'minimax.h3' | 'bailian.wan' | 'kling.video' | 'google.video' | 'moyu.video'
  contractVersion?: 1
  /**
   * Explicit trusted contract identity. The gateway never derives it from a
   * model name or provider display name.
   */
  contract: VideoProviderGatewayContract
  config: VideoProviderConfig
}>

/** The non-secret, closed routing descriptor supplied to the injected adapter. */
export type VideoProviderGatewayServiceRoute = Readonly<{
  provider: VideoProviderType
  contract: VideoProviderGatewayContract
  createPath: string
  reconcilePath: string
  cancelPath: string
}>

export type VideoProviderGatewayTaskOperation = 'cancel' | 'reconcile'

/** A deliberately small, credential-free projection of a provider task. */
export type VideoProviderGatewayTask = Readonly<{
  provider: VideoProviderType
  providerTaskId: string
  status: VideoTaskStatus
  model: string
  rawStatus?: string
  progress?: string
  /** Ephemeral transport data. Materialize immediately; do not persist it in a V2 run. */
  videoUrl?: string
  videoBase64?: string
  videoMimeType?: 'video/mp4'
  usage?: VideoTaskUsage
  error?: VideoTaskError
}>

export type VideoProviderGatewayCreateInput = Readonly<{
  binding: VideoProviderGatewayBinding
  request: VideoGenerationRequest
}>

export type VideoProviderGatewayTaskInput = Readonly<{
  binding: VideoProviderGatewayBinding
  /** Existing tasks never re-send a generation request or its media transports. */
  task: Pick<VideoProviderGatewayTask, 'provider' | 'providerTaskId' | 'status' | 'model'>
}>

export type VideoTaskServicePort = Pick<VideoTaskService, 'createTask' | 'refreshTask' | 'cancelTask'>

export interface VideoProviderGateway {
  create(input: VideoProviderGatewayCreateInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask>
  reconcile(input: VideoProviderGatewayTaskInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask>
  cancel(input: VideoProviderGatewayTaskInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask | undefined>
}

export type ContractBackedVideoProviderGatewayOptions = Readonly<{
  createTaskService(route: VideoProviderGatewayServiceRoute): VideoTaskServicePort
  now?: () => string
}>

const taskStatuses = new Set<VideoTaskStatus>([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'unknown',
])
const contractRouteTemplates: Readonly<
  Partial<Record<VideoProviderGatewayContract, Omit<VideoProviderGatewayServiceRoute, 'contract' | 'provider'>>>
> = Object.freeze({
  ...Object.fromEntries(['volcengine', 'minimax', 'bailian'].map(provider => [`third-party.${provider}.v1`, Object.freeze({ createPath: '/v1/video/generations', reconcilePath: '/v1/video/generations/{taskId}', cancelPath: '/v1/video/generations/{taskId}' })])),
  'kling.video.v1': Object.freeze({ createPath: '/text-to-video/kling-3.0', reconcilePath: '/tasks/{taskId}', cancelPath: '/tasks/{taskId}' }),
  'google.video.v1': Object.freeze({ createPath: '/v1beta/interactions', reconcilePath: '/v1beta/{taskId}', cancelPath: '/v1beta/{taskId}' }),
  'volcengine.seedance.v1': Object.freeze({
    createPath: '/api/v3/contents/generations/tasks',
    reconcilePath: '/api/v3/contents/generations/tasks/{taskId}',
    cancelPath: '/api/v3/contents/generations/tasks/{taskId}',
  }),
  'bailian.wan.v1': Object.freeze({ createPath: '/api/v1/services/aigc/video-generation/video-synthesis', reconcilePath: '/api/v1/tasks/{taskId}', cancelPath: '/api/v1/tasks/{taskId}/cancel' }),
  'minimax.h3.v1': Object.freeze({
    createPath: '/v2/video_generation',
    reconcilePath: '/v2/query/video_generation/{taskId}',
    cancelPath: '/v2/video_generation/{taskId}',
  }),
})

const nonBlankString = (value: unknown, maximumLength: number): string | undefined =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= maximumLength
    ? value
    : undefined

const safeContractPath = (value: unknown, requiresTaskId: boolean): string | undefined => {
  const path = nonBlankString(value, 512)
  if (!path || !path.startsWith('/') || path.includes('://') || path.includes('?') || path.includes('#')) {
    return undefined
  }
  const taskIdCount = path.split('{taskId}').length - 1
  if ((requiresTaskId && taskIdCount !== 1) || (!requiresTaskId && taskIdCount !== 0)) return undefined
  return path
}

const routeForContract = (contract: unknown): VideoProviderGatewayServiceRoute => {
  if (contract === 'moyu.video.v1' || contract === 'hoodmagic.seedance.v1') throw new VideoProviderGatewayError('model_protocol_retired', '该服务已停用。', { retryable: false })
  const template =
    typeof contract === 'string' ? contractRouteTemplates[contract as VideoProviderGatewayContract] : undefined
  const createPath = template && safeContractPath(template.createPath, false)
  const reconcilePath = template && safeContractPath(template.reconcilePath, true)
  const cancelPath = template && safeContractPath(template.cancelPath, true)
  if (!template || !createPath || !reconcilePath || !cancelPath) {
    throw new VideoProviderGatewayError(
      'video_provider_contract_invalid',
      'Video provider contract route is invalid.',
      {
        retryable: false,
      },
    )
  }
  return Object.freeze({
    provider:
      contract === 'kling.video.v1' ? 'kling' : contract === 'google.video.v1' ? 'google' : (contract === 'volcengine.seedance.v1' || contract === 'third-party.volcengine.v1') ? 'volcengine' : (contract === 'minimax.h3.v1' || contract === 'third-party.minimax.v1') ? 'minimax' : (contract === 'bailian.wan.v1' || contract === 'third-party.bailian.v1') ? 'bailian' : (() => { throw new VideoProviderGatewayError('video_provider_contract_invalid', 'Video provider contract route is invalid.', { retryable: false }) })(),
    contract: contract as VideoProviderGatewayContract,
    createPath,
    reconcilePath,
    cancelPath,
  })
}

const safeTaskIdentity = (value: unknown): string | undefined => {
  const identity = nonBlankString(value, 512)
  const hasControlCharacter =
    identity !== undefined &&
    [...identity].some((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint < 32 || codePoint === 127
    })
  return identity && !hasControlCharacter ? identity : undefined
}

/**
 * Builds a documented task endpoint from a closed Main-process descriptor.
 * This is intentionally unavailable to Renderer/IPC contracts.
 */
export const videoProviderGatewayTaskPath = (
  route: VideoProviderGatewayServiceRoute,
  operation: VideoProviderGatewayTaskOperation,
  providerTaskId: string,
): string => {
  const trusted = routeForContract(route.contract)
  if (
    route.provider !== trusted.provider ||
    route.createPath !== trusted.createPath ||
    route.reconcilePath !== trusted.reconcilePath ||
    route.cancelPath !== trusted.cancelPath
  ) {
    throw new VideoProviderGatewayError(
      'video_provider_contract_invalid',
      'Video provider contract route is invalid.',
      {
        retryable: false,
      },
    )
  }
  const identity = safeTaskIdentity(providerTaskId)
  if (!identity) {
    throw new VideoProviderGatewayError(
      'video_provider_task_identity_invalid',
      'Video provider task identity is invalid.',
      {
        retryable: false,
      },
    )
  }
  const template = operation === 'reconcile' ? trusted.reconcilePath : trusted.cancelPath
  return template.replace('{taskId}', encodeURIComponent(identity))
}

const assertNotAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) {
    throw new VideoProviderGatewayError('video_provider_operation_cancelled', 'Video operation was cancelled.', {
      retryable: false,
    })
  }
}

const assertBinding = (binding: VideoProviderGatewayBinding): VideoProviderGatewayServiceRoute => {
  const route = routeForContract(binding.contract)
  if (
    binding.config.provider !== binding.provider ||
    binding.contractVersion !== 1 ||
    (binding.adapterId !== 'volcengine.seedance' &&
      binding.adapterId !== 'minimax.h3' && binding.adapterId !== 'bailian.wan' && binding.adapterId !== 'kling.video' && binding.adapterId !== 'google.video') ||
    (binding.adapterId === 'kling.video' && binding.contract !== 'kling.video.v1') ||
    (binding.adapterId === 'google.video' && binding.contract !== 'google.video.v1') ||
    (binding.adapterId === 'volcengine.seedance' && !['volcengine.seedance.v1', 'third-party.volcengine.v1'].includes(binding.contract)) ||
    (binding.adapterId === 'minimax.h3' && !['minimax.h3.v1', 'third-party.minimax.v1'].includes(binding.contract)) ||
    (binding.adapterId === 'bailian.wan' && !['bailian.wan.v1', 'third-party.bailian.v1'].includes(binding.contract))
  ) {
    throw new VideoProviderGatewayError('video_provider_binding_invalid', 'Video provider identity is invalid.', {
      retryable: false,
    })
  }
  if (
    !nonBlankString(binding.accountScope, 256) ||
    !nonBlankString(binding.providerProfileId, 256) ||
    !nonBlankString(binding.modelConfigId, 256)
  ) {
    throw new VideoProviderGatewayError('video_provider_binding_invalid', 'Video provider account scope is invalid.', {
      retryable: false,
    })
  }
  if (route.provider !== binding.provider) {
    throw new VideoProviderGatewayError('video_provider_binding_invalid', 'Video provider identity is invalid.', {
      retryable: false,
    })
  }
  if (!binding.config.apiKey.trim()) {
    throw new VideoProviderGatewayError('video_provider_binding_invalid', 'Video provider credential is unavailable.', {
      retryable: false,
    })
  }
  try {
    const baseUrl = new URL(binding.config.baseUrl.trim())
    if (
      (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') ||
      baseUrl.username ||
      baseUrl.password ||
      baseUrl.search ||
      baseUrl.hash
    ) {
      throw new Error('unsafe')
    }
  } catch {
    throw new VideoProviderGatewayError('video_provider_binding_invalid', 'Video provider base URL is invalid.', {
      retryable: false,
    })
  }
  return route
}

const modelIsBound = (binding: VideoProviderGatewayBinding, model: unknown): model is string =>
  Boolean(
    nonBlankString(model, 512) &&
      binding.config.defaultModel === model &&
      binding.config.models.filter(
        (configured) =>
          configured.id === model && (configured.provider === binding.provider || configured.provider === 'both'),
      ).length === 1,
  )

const assertCreateInput = (input: VideoProviderGatewayCreateInput): VideoProviderGatewayServiceRoute => {
  if (input.request.provider !== input.binding.provider || !modelIsBound(input.binding, input.request.model)) {
    throw new VideoProviderGatewayError('video_provider_binding_invalid', 'Video provider identity is invalid.', {
      retryable: false,
    })
  }
  return assertBinding(input.binding)
}

const assertBoundTask = (input: VideoProviderGatewayTaskInput): VideoProviderGatewayServiceRoute => {
  const route = assertBinding(input.binding)
  const taskId = safeTaskIdentity(input.task.providerTaskId)
  if (!taskId || input.task.provider !== input.binding.provider) {
    throw new VideoProviderGatewayError(
      'video_provider_task_identity_invalid',
      'Video provider task binding is invalid.',
      {
        retryable: false,
      },
    )
  }
  if (!taskStatuses.has(input.task.status) || !modelIsBound(input.binding, input.task.model)) {
    throw new VideoProviderGatewayError('video_provider_task_model_mismatch', 'Video provider task binding changed.', {
      retryable: false,
    })
  }
  return route
}

const taskForProviderCall = (input: VideoProviderGatewayTaskInput, now: string): VideoTask => ({
  id: input.task.providerTaskId,
  providerTaskId: input.task.providerTaskId,
  provider: input.binding.provider,
  status: input.task.status,
  model: input.task.model,
  createdAt: now,
  updatedAt: now,
})

const gatewayTask = (
  task: VideoTask,
  model: string,
  binding: VideoProviderGatewayBinding,
  expectedTaskId: string | undefined,
  requireSuccessOutput: boolean,
  createResponse: boolean,
): VideoProviderGatewayTask => {
  const providerTaskId = safeTaskIdentity(task.providerTaskId)
  if (!providerTaskId || task.provider !== binding.provider) {
    throw new VideoProviderGatewayError(
      'video_provider_task_identity_invalid',
      'Video provider response did not include a valid task identity.',
      { retryable: false, ...(createResponse ? { submissionOutcomeUnknown: true } : {}) },
    )
  }
  if (expectedTaskId && providerTaskId !== expectedTaskId) {
    throw new VideoProviderGatewayError(
      'video_provider_task_identity_mismatch',
      'Video provider response belongs to a different task.',
      { retryable: false },
    )
  }
  if (!taskStatuses.has(task.status)) {
    throw new VideoProviderGatewayError('video_provider_task_identity_invalid', 'Video provider status is invalid.', {
      retryable: false,
      ...(createResponse ? { submissionOutcomeUnknown: true } : {}),
    })
  }
  if (task.model !== model) {
    throw new VideoProviderGatewayError(
      'video_provider_task_model_mismatch',
      'Video provider response changed the selected model.',
      { retryable: false, ...(createResponse ? { submissionOutcomeUnknown: true } : {}) },
    )
  }

  const output = safeVideoProviderOutputUrl(task.videoUrl)
  const inline = binding.provider === 'google' && task.videoMimeType === 'video/mp4' && typeof task.videoBase64 === 'string' && task.videoBase64.length <= 180 * 1024 * 1024 && task.videoBase64.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/u.test(task.videoBase64) ? task.videoBase64 : undefined
  if (requireSuccessOutput && task.status === 'succeeded') {
    if (!output && !inline) {
      throw new VideoProviderGatewayError(
        task.videoUrl ? 'video_provider_output_invalid' : 'video_provider_output_missing',
        'Video provider succeeded without a valid output.',
        { retryable: false },
      )
    }
  }

  const rawStatus = nonBlankString(task.rawStatus, 128)
  const progress = nonBlankString(task.progress, 128)
  const error =
    task.status === 'failed' || task.status === 'expired' ? safeVideoProviderTaskError(task.error) : undefined
  const usage = safeVideoProviderTaskUsage(task.usage)
  return Object.freeze({
    provider: binding.provider,
    providerTaskId,
    status: task.status,
    model,
    ...(rawStatus ? { rawStatus } : {}),
    ...(progress ? { progress } : {}),
    ...(requireSuccessOutput && task.status === 'succeeded' && output ? { videoUrl: output } : {}),
    ...(requireSuccessOutput && task.status === 'succeeded' && inline ? { videoBase64: inline, videoMimeType: 'video/mp4' as const } : {}),
    ...(usage ? { usage } : {}),
    ...(error ? { error } : {}),
  })
}

/**
 * Adapts existing strict provider codecs without importing legacy task persistence
 * or allowing provider raw payloads to cross the V2 boundary.
 */
export class ContractBackedVideoProviderGateway implements VideoProviderGateway {
  private readonly now: () => string

  constructor(private readonly options: ContractBackedVideoProviderGatewayOptions) {
    this.now = options.now ?? (() => new Date().toISOString())
  }

  async create(input: VideoProviderGatewayCreateInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask> {
    assertNotAborted(signal)
    const route = assertCreateInput(input)
    try {
      const service = this.options.createTaskService(route)
      const task = signal
        ? await service.createTask(structuredClone(input.request), input.binding.config, { signal })
        : await service.createTask(structuredClone(input.request), input.binding.config)
      return gatewayTask(task, input.request.model, input.binding, undefined, false, true)
    } catch (error) {
      throw toVideoProviderGatewayError(error, 'create')
    }
  }

  async reconcile(input: VideoProviderGatewayTaskInput, signal?: AbortSignal): Promise<VideoProviderGatewayTask> {
    assertNotAborted(signal)
    const route = assertBoundTask(input)
    try {
      const service = this.options.createTaskService(route)
      const task = signal
        ? await service.refreshTask(taskForProviderCall(input, this.now()), input.binding.config, { signal })
        : await service.refreshTask(taskForProviderCall(input, this.now()), input.binding.config)
      return gatewayTask(task, input.task.model, input.binding, input.task.providerTaskId, true, false)
    } catch (error) {
      throw toVideoProviderGatewayError(error, 'reconcile')
    }
  }

  async cancel(
    input: VideoProviderGatewayTaskInput,
    signal?: AbortSignal,
  ): Promise<VideoProviderGatewayTask | undefined> {
    assertNotAborted(signal)
    const route = assertBoundTask(input)
    try {
      const service = this.options.createTaskService(route)
      const task = signal
        ? await service.cancelTask(taskForProviderCall(input, this.now()), input.binding.config, { signal })
        : await service.cancelTask(taskForProviderCall(input, this.now()), input.binding.config)
      return task
        ? gatewayTask(task, input.task.model, input.binding, input.task.providerTaskId, false, false)
        : undefined
    } catch (error) {
      throw toVideoProviderGatewayError(error, 'cancel')
    }
  }
}
