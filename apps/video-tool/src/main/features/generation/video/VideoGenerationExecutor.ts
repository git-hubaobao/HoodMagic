import type {
  CancelContext,
  CancelResult,
  GenerationArtifact,
  GenerationExecutor,
  GenerationModelCapabilities,
  GenerationRun,
  GenerationRunError,
  JsonObject,
  MaterializeContext,
  PrepareContext,
  ReconcileContext,
  ReconcileResult,
  SubmitContext,
  SubmitResult,
} from '@hoodmagic/generation-core'
import { videoSubmissionDenial } from './VideoCreationAdmission'
import type { VideoTaskStatus } from '@hoodmagic/video-core'
import { safeVideoReferencePreparationError } from '../../../videos/VideoReferencePreparationError'

import type { VideoArtifactMaterializer } from './VideoArtifactMaterializer'
import {
  type PreparedVideoBoundTask,
  type VideoBoundTaskPreparer,
  VideoBoundTaskPreparerError,
} from './VideoBoundTaskPreparer'
import { VideoGenerationExecutorError, videoGenerationMaterializationError } from './VideoGenerationExecutorErrors'
import {
  type PreparedVideoExecution,
  type VideoGenerationRequestPreparer,
  VideoGenerationRequestPreparerError,
} from './VideoGenerationRequestPreparer'
import {
  type VideoProviderGateway,
  VideoProviderGatewayError,
  type VideoProviderGatewayTask,
  type VideoProviderGatewayTaskInput,
} from './VideoProviderGateway'
import { videoProviderDiagnosticCategoryFor, videoProviderFailureCategoryFor } from './VideoProviderGatewayErrors'
import {
  isTransientReconcileFailure,
  isWithinProviderTaskLifetime,
  VIDEO_PROVIDER_TASK_LIFETIME_MS,
} from './VideoProviderTaskLifecycle'
import {
  encodeVideoProviderTaskRoutingSnapshot,
  VideoProviderTaskRoutingSnapshotError,
} from './VideoProviderTaskRoutingSnapshot'

export { VIDEO_PROVIDER_TASK_LIFETIME_MS }
export { VideoGenerationExecutorError, type VideoGenerationExecutorErrorCode } from './VideoGenerationExecutorErrors'

export type VideoGenerationExecutorDependencies = Readonly<{
  requestPreparer: Pick<VideoGenerationRequestPreparer, 'discard' | 'prepare'>
  /** Main-private preparation for task-only recover/cancel/materialize calls. */
  boundTaskPreparer: Pick<VideoBoundTaskPreparer, 'prepare'>
  gateway: VideoProviderGateway
  materializer: Pick<VideoArtifactMaterializer, 'materialize'>
  getRun?(runId: string): Promise<GenerationRun | undefined>
  /** Fixed only by trusted Main composition; production defaults to fifteen minutes. */
  providerTaskLifetimeMs?: number
}>

const providerCodePattern = /^[A-Za-z0-9_.:-]{1,128}$/u

const safeProviderCode = (value: unknown): string | undefined =>
  typeof value === 'string' && providerCodePattern.test(value) ? value : undefined

const requireVideoRun = (run: GenerationRun): void => {
  if (run.mediaKind !== 'video') throw new VideoGenerationExecutorError('video_generation_run_invalid')
}

const isPreparedExecution = (value: unknown): value is PreparedVideoExecution => {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<PreparedVideoExecution>
  const request = candidate.request
  const binding = candidate.binding
  if (!request || !binding || request.provider !== binding.provider) return false
  try {
    // The same closed route contract is used again when freezing the task sidecar.
    // Do not maintain a second provider allowlist that can reject admitted models.
    encodeVideoProviderTaskRoutingSnapshot({ binding, request })
    return true
  } catch {
    return false
  }
}

const requirePreparedExecution = (value: unknown): PreparedVideoExecution => {
  if (!isPreparedExecution(value)) {
    throw new VideoGenerationExecutorError('video_generation_prepared_request_invalid')
  }
  return value
}

const errorForGateway = (error: VideoProviderGatewayError): GenerationRunError => {
  const messages: Readonly<Record<VideoProviderGatewayError['code'], string>> = {
    model_protocol_retired: '该服务已停用，请重新选择模型。',
    video_provider_binding_invalid: 'Video provider binding is unavailable.',
    video_provider_cancel_failed: 'Video provider cancellation failed.',
    video_provider_contract_invalid: 'Video provider contract is unavailable.',
    video_provider_create_rejected: 'Video provider rejected the create request.',
    video_provider_operation_cancelled: 'Video provider operation was cancelled.',
    video_provider_output_invalid: 'Video provider returned an invalid output.',
    video_provider_output_missing: 'Video provider completed without an output.',
    video_provider_reconcile_failed: 'Video provider reconciliation failed.',
    video_provider_submission_unknown: 'Video task submission outcome is unknown.',
    video_provider_task_identity_invalid: 'Video provider returned an invalid task identity.',
    video_provider_task_identity_mismatch: 'Video provider returned a different task identity.',
    video_provider_task_model_mismatch: 'Video provider returned a task for a different model.',
  }
  const providerCode = safeProviderCode(error.providerCode)
  const providerFailureCategory = videoProviderFailureCategoryFor(error)
  const providerDiagnosticCategory = videoProviderDiagnosticCategoryFor(error)
  return Object.freeze({
    code: error.code,
    message: messages[error.code],
    retryable: error.retryable,
    ...(providerCode ? { providerCode } : {}),
    ...(providerFailureCategory ? { providerFailureCategory } : {}),
    ...(providerDiagnosticCategory ? { providerDiagnosticCategory } : {}),
    ...(error.contractPath ? { contractPath: error.contractPath } : {}),
    ...(error.contractExpected ? { contractExpected: error.contractExpected } : {}),
  })
}

const errorForProviderTimeout = (error?: VideoProviderGatewayError): GenerationRunError => {
  const providerCode = safeProviderCode(error?.providerCode)
  return Object.freeze({
    code: 'video_provider_reconcile_timeout',
    message: 'Timed out waiting for the video provider result.',
    retryable: true,
    ...(providerCode ? { providerCode } : {}),
    ...(error?.contractPath ? { contractPath: error.contractPath } : {}),
    ...(error?.contractExpected ? { contractExpected: error.contractExpected } : {}),
  })
}

const errorForTask = (task: VideoProviderGatewayTask): GenerationRunError => {
  const providerCode = safeProviderCode(task.error?.code)
  return Object.freeze({
    code: task.status === 'expired' ? 'video_provider_task_expired' : 'video_provider_task_failed',
    message:
      task.status === 'expired'
        ? 'Video provider task expired before a result was available.'
        : 'Video provider reported that video generation failed.',
    retryable: false,
    ...(providerCode ? { providerCode } : {}),
  })
}

const errorForPreparation = (error: unknown): GenerationRunError => {
  const referenceError = safeVideoReferencePreparationError(error)
  if (referenceError) return referenceError
  if (error instanceof VideoGenerationRequestPreparerError) {
    return Object.freeze({
      code: error.code,
      message: 'Video generation request is unavailable.',
      retryable: false,
    })
  }
  if (error instanceof VideoGenerationExecutorError) {
    return Object.freeze({
      code: error.code,
      message: 'Video generation request is invalid.',
      retryable: false,
    })
  }
  if (error instanceof VideoProviderTaskRoutingSnapshotError) {
    return Object.freeze({
      code: error.code,
      message: 'Video generation route is invalid.',
      retryable: false,
    })
  }
  return Object.freeze({
    code: 'video_generation_preparation_failed',
    message: 'Video generation request is unavailable.',
    retryable: false,
  })
}

const errorForBoundPreparation = (error: unknown): GenerationRunError => {
  if (error instanceof VideoBoundTaskPreparerError) {
    return Object.freeze({
      code: error.code,
      message: 'Video provider task route is unavailable.',
      retryable: false,
    })
  }
  return Object.freeze({
    code: 'video_generation_bound_task_invalid',
    message: 'Video provider task binding is unavailable.',
    retryable: false,
  })
}

const isBoundTaskPreparationUnavailable = (error: unknown): boolean =>
  error instanceof VideoBoundTaskPreparerError &&
  (error.code === 'video_bound_task_credential_unavailable' ||
    error.code === 'video_bound_task_routing_snapshot_unavailable')

const providerStatusForRun = (status: GenerationRun['status']): VideoTaskStatus => {
  if (status === 'queued') return 'queued'
  if (status === 'running') return 'running'
  if (status === 'finalizing') return 'succeeded'
  return 'unknown'
}

const taskInputFor = (
  run: GenerationRun,
  prepared: PreparedVideoBoundTask,
): VideoProviderGatewayTaskInput | undefined => {
  const durableBinding = run.providerBinding
  if (
    !durableBinding ||
    durableBinding.provider !== prepared.binding.provider ||
    durableBinding.accountScope !== prepared.binding.accountScope ||
    durableBinding.providerTaskId !== prepared.providerTaskId
  ) {
    return undefined
  }
  return Object.freeze({
    binding: prepared.binding,
    task: Object.freeze({
      provider: prepared.binding.provider,
      providerTaskId: durableBinding.providerTaskId,
      status: providerStatusForRun(run.status),
      model: prepared.model,
    }),
  })
}

const providerOwnerForRun = async (
  run: GenerationRun,
  getRun: VideoGenerationExecutorDependencies['getRun'],
): Promise<GenerationRun> => {
  if (run.providerBinding) return run
  if (run.submittedBy !== 'recovery' || run.retryMode !== 'same_snapshot' || !run.retrySourceRunId) {
    throw new VideoGenerationExecutorError('video_generation_bound_task_invalid')
  }
  const source = await getRun?.(run.retrySourceRunId)
  if (
    !source ||
    source.mediaKind !== 'video' ||
    !source.providerBinding ||
    source.workflowId !== run.workflowId ||
    source.nodeId !== run.nodeId
  ) {
    throw new VideoGenerationExecutorError('video_generation_bound_task_invalid')
  }
  return source
}

/**
 * V2-only video executor. Provider credentials, signed input URLs and signed
 * output URLs remain in Main-process memory; the durable run keeps only the
 * provider task identity and local materialized artifact metadata.
 */
export class VideoGenerationExecutor implements GenerationExecutor<PreparedVideoExecution> {
  readonly mediaKind = 'video' as const
  readonly capabilities: GenerationModelCapabilities = Object.freeze({
    mediaKind: 'video',
    asynchronous: true,
    supportsCancellation: true,
    supportsReconciliation: true,
    supportsMultipleOutputs: false,
    supportsIdempotencyKey: false,
    maxOutputs: 1,
    acceptedInputMedia: Object.freeze(['text', 'image', 'video', 'audio'] as const),
  })

  private readonly providerTaskLifetimeMs: number

  constructor(private readonly dependencies: VideoGenerationExecutorDependencies) {
    this.providerTaskLifetimeMs = dependencies.providerTaskLifetimeMs ?? VIDEO_PROVIDER_TASK_LIFETIME_MS
    if (!Number.isSafeInteger(this.providerTaskLifetimeMs) || this.providerTaskLifetimeMs < 1) {
      throw new RangeError('providerTaskLifetimeMs must be a positive safe integer.')
    }
  }

  async prepare(context: PrepareContext): Promise<PreparedVideoExecution> {
    context.cancellation.throwIfAborted()
    requireVideoRun(context.run)
    const prepared = requirePreparedExecution(
      await this.dependencies.requestPreparer.prepare(context.run, context.cancellation.signal),
    )
    context.cancellation.throwIfAborted()
    return prepared
  }

  async discardPrepared(prepared: PreparedVideoExecution, context: PrepareContext): Promise<void> {
    requireVideoRun(context.run)
    await this.dependencies.requestPreparer.discard(requirePreparedExecution(prepared))
  }

  async submit(prepared: PreparedVideoExecution, context: SubmitContext): Promise<SubmitResult> {
    context.cancellation.throwIfAborted()
    requireVideoRun(context.run)
    let validated: PreparedVideoExecution
    try {
      validated = requirePreparedExecution(prepared)
      const denial = videoSubmissionDenial(validated, context.run)
      if (denial) throw new VideoGenerationRequestPreparerError(denial)
    } catch (error) {
      return Object.freeze({ disposition: 'failed', error: errorForPreparation(error) })
    }
    let routingSnapshot: JsonObject
    try {
      routingSnapshot = encodeVideoProviderTaskRoutingSnapshot({
        binding: validated.binding,
        request: validated.request,
      })
    } catch (error) {
      return Object.freeze({ disposition: 'failed', error: errorForPreparation(error) })
    }
    try {
      const task = await this.dependencies.gateway.create(
        { binding: validated.binding, request: validated.request },
        context.cancellation.signal,
      )
      // Once a provider task identity is returned, persist it even if local shutdown
      // follows immediately; otherwise a paid task could be left untraceable.
      return Object.freeze({
        disposition: 'provider_accepted',
        provider: task.provider,
        accountScope: validated.binding.accountScope,
        providerTaskId: task.providerTaskId,
        providerTaskRoutingSnapshot: routingSnapshot,
      })
    } catch (error) {
      if (error instanceof VideoProviderGatewayError) {
        if (error.submissionOutcomeUnknown) return Object.freeze({ disposition: 'submission_unknown' })
        // `create` was already invoked. A cancellation observed here cannot prove
        // the upstream request was never accepted, so keep it recoverable instead
        // of losing a potentially billable task identity.
        if (error.code === 'video_provider_operation_cancelled')
          return Object.freeze({ disposition: 'submission_unknown' })
        return Object.freeze({ disposition: 'failed', error: errorForGateway(error) })
      }
      return Object.freeze({ disposition: 'submission_unknown' })
    }
  }

  async reconcile(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult> {
    context.cancellation.throwIfAborted()
    requireVideoRun(run)
    let owner: GenerationRun
    try {
      owner = await providerOwnerForRun(run, this.dependencies.getRun)
    } catch (error) {
      return Object.freeze({ status: 'failed', error: errorForBoundPreparation(error) })
    }
    let prepared: PreparedVideoBoundTask
    try {
      prepared = await this.dependencies.boundTaskPreparer.prepare(owner, context.cancellation.signal)
    } catch (error) {
      if (context.cancellation.aborted) return Object.freeze({ status: 'unknown' })
      if (isBoundTaskPreparationUnavailable(error)) return Object.freeze({ status: 'unknown' })
      return Object.freeze({ status: 'failed', error: errorForBoundPreparation(error) })
    }
    const input = taskInputFor(owner, prepared)
    if (!input) {
      return Object.freeze({
        status: 'failed',
        error: Object.freeze({
          code: 'video_generation_bound_task_invalid',
          message: 'Video provider task binding is unavailable.',
          retryable: false,
        }),
      })
    }
    try {
      const task = await this.dependencies.gateway.reconcile(input, context.cancellation.signal)
      context.cancellation.throwIfAborted()
      if (task.status === 'queued' || task.status === 'running') {
        const providerPercent = /^\s*(100|[1-9]?\d)(?:\.0+)?\s*%?\s*$/u.exec(task.progress ?? '')
        const normalizedProviderPercent = providerPercent ? Number(providerPercent[1]) : undefined
        return isWithinProviderTaskLifetime(run, owner, context.clock.now(), this.providerTaskLifetimeMs)
          ? Object.freeze({
              status: task.status,
              ...(normalizedProviderPercent === undefined ? {} : { providerPercent: normalizedProviderPercent }),
            })
          : Object.freeze({ status: 'failed', error: errorForProviderTimeout() })
      }
      if (task.status === 'cancelled') {
        return Object.freeze({ status: 'cancelled', cancellationReason: run.cancellationReason ?? 'user' })
      }
      if (task.status === 'failed' || task.status === 'expired') {
        return Object.freeze({ status: 'failed', error: errorForTask(task) })
      }
      if (task.status === 'succeeded') {
        /* The short-lived output URL remains in `task` only; materialize re-queries it immediately. */
        return Object.freeze({ status: 'provider_succeeded' })
      }
      return Object.freeze({ status: 'unknown' })
    } catch (error) {
      if (context.cancellation.aborted) return Object.freeze({ status: 'unknown' })
      if (error instanceof VideoProviderGatewayError) {
        if (error.code === 'video_provider_operation_cancelled') {
          return Object.freeze({ status: 'cancelled', cancellationReason: run.cancellationReason ?? 'user' })
        }
        if (isTransientReconcileFailure(error)) {
          return isWithinProviderTaskLifetime(run, owner, context.clock.now(), this.providerTaskLifetimeMs)
            ? Object.freeze({ status: 'unknown' })
            : Object.freeze({ status: 'failed', error: errorForProviderTimeout(error) })
        }
        return Object.freeze({ status: 'failed', error: errorForGateway(error) })
      }
      return Object.freeze({
        status: 'failed',
        error: Object.freeze({
          code: 'video_generation_reconciliation_failed',
          message: 'Video provider reconciliation failed.',
          retryable: false,
        }),
      })
    }
  }

  async cancel(run: GenerationRun, context: CancelContext): Promise<CancelResult> {
    requireVideoRun(run)
    let owner: GenerationRun
    try {
      owner = await providerOwnerForRun(run, this.dependencies.getRun)
    } catch {
      return Object.freeze({ disposition: 'unknown' })
    }
    let prepared: PreparedVideoBoundTask
    try {
      prepared = await this.dependencies.boundTaskPreparer.prepare(owner, context.cancellation.signal)
    } catch {
      // Without a fresh, identity-checked request we cannot prove a cancel result.
      return Object.freeze({ disposition: 'unknown' })
    }
    const input = taskInputFor(owner, prepared)
    if (!input) return Object.freeze({ disposition: 'unknown' })
    try {
      const task = await this.dependencies.gateway.cancel(input, context.cancellation.signal)
      if (!task) return Object.freeze({ disposition: 'unknown' })
      if (task.status === 'cancelled') return Object.freeze({ disposition: 'cancelled' })
      if (task.status === 'succeeded' || task.status === 'failed' || task.status === 'expired') {
        return Object.freeze({ disposition: 'already_terminal' })
      }
      return Object.freeze({ disposition: 'unknown' })
    } catch {
      // A failed cancel transport must not be reported as a successful provider cancellation.
      return Object.freeze({ disposition: 'unknown' })
    }
  }

  async materialize(run: GenerationRun, context: MaterializeContext): Promise<readonly GenerationArtifact[]> {
    context.cancellation.throwIfAborted()
    requireVideoRun(run)
    let owner: GenerationRun | undefined
    try {
      owner = await providerOwnerForRun(run, this.dependencies.getRun)
      const prepared = await this.dependencies.boundTaskPreparer.prepare(owner, context.cancellation.signal)
      const input = taskInputFor(owner, prepared)
      if (!input) throw new VideoGenerationExecutorError('video_generation_bound_task_invalid')
      const task = await this.dependencies.gateway.reconcile(input, context.cancellation.signal)
      context.cancellation.throwIfAborted()
      if (task.status !== 'succeeded' || (!task.videoUrl && !task.videoBase64)) {
        throw new VideoGenerationExecutorError('video_generation_materialization_invalid')
      }
      const artifact = await this.dependencies.materializer.materialize({
        artifactId: context.ids.nextId('artifact'),
        run,
        ...(task.videoUrl ? { outputUrl: task.videoUrl } : { outputBase64: task.videoBase64!, outputMimeType: 'video/mp4' as const }),
        createdAt: context.clock.now(),
      })
      return Object.freeze([artifact])
    } catch (error) {
      const retryableDownloadAllowed =
        owner !== undefined &&
        isWithinProviderTaskLifetime(run, owner, context.clock.now(), this.providerTaskLifetimeMs)
      throw videoGenerationMaterializationError(error, retryableDownloadAllowed)
    }
  }
}
