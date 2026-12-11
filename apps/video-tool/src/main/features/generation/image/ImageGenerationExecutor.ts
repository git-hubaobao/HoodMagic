import {
  type CancelContext,
  type CancelResult,
  createGenerationRunOutputSummary,
  type GenerationArtifact,
  type GenerationExecutor,
  type GenerationModelCapabilities,
  type GenerationRun,
  type GenerationRunError,
  type MaterializeContext,
  type PrepareContext,
  projectGenerationRunImageOutputSize,
  type ReconcileContext,
  type ReconcileResult,
  type SubmitContext,
  type SubmitResult,
} from '@hoodmagic/generation-core'
import {
  type ImageTask,
  type ImageTaskError,
  type ImageTaskRuntimeBindingSnapshot,
  isImageTaskRuntimeAdapterId,
  sanitizeImageParameterEvidence,
} from '@hoodmagic/image-core'
import { freezeImageOutputContract } from '../../../images/imageOutputContract'
import { safeImageProviderCode, safeImageProviderFailureMessage } from '../../../images/imageProviderService.errors'
import {
  type ImageArtifactMaterializationCandidate,
  type ImageArtifactMaterializer,
  ImageArtifactMaterializerError,
} from './ImageArtifactMaterializer'
import type {
  ImageArtifactReader,
  ImageGenerationExecutorDependencies,
  ImageGenerationRequestPreparer,
  ImageTaskCoordinatorPort,
  PreparedImageExecution,
  ResolveImageRuntimeBinding,
} from './ImageGenerationExecutionContracts'

export const IMAGE_TASK_BINDING_PROVIDER = 'hoodmagic-image-task'

export type {
  ImageArtifactReader,
  ImageGenerationExecutorDependencies,
  ImageGenerationRequestPreparer,
  ImageTaskCoordinatorPort,
  PreparedImageExecution,
}

const terminalStatuses = new Set<ImageTask['status']>(['cancelled', 'failed', 'succeeded'])

const safeErrorCode = (value: unknown, fallback: string): string =>
  typeof value === 'string' && /^[a-z0-9_]{1,128}$/.test(value) ? value : fallback

const safeErrorMessage = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 1_024) : fallback

const imageProviderFailureCategory = (
  status: number | undefined,
  code: string,
): GenerationRunError['providerFailureCategory'] | undefined => {
  if (status === 401 || status === 403) return 'authorization'
  if (status === 402 || status === 429) return 'quota'
  if (code === 'image2_request_timeout' || code === 'image2_request_aborted' || code === 'image2_transport_error') {
    return 'network'
  }
  if (status !== undefined && status >= 400 && status < 500) return 'request_rejected'
  return undefined
}

const imageProviderDiagnosticCategory = (
  status: number | undefined,
  code: string,
): GenerationRunError['providerDiagnosticCategory'] | undefined => {
  // Persist only a closed Main-derived category. Provider-authored details stay on the task record.
  if (code === 'image2_protocol_error') return 'provider_protocol'
  if (status === 400 || status === 422) return 'provider_input_rejected'
  return imageProviderFailureCategory(status, code)
}

const imageTaskError = (error: ImageTaskError | undefined, fallbackCode: string): GenerationRunError => {
  const status = typeof error?.status === 'number' && Number.isSafeInteger(error.status) ? error.status : undefined
  const taskCode = safeErrorCode(error?.code, '')
  const isOutputSizeMismatch = taskCode === 'image_output_size_mismatch'
  const providerCode = safeImageProviderCode(error?.upstreamCode) ?? taskCode
  const providerFailureCategory = imageProviderFailureCategory(status, taskCode)
  const providerDiagnosticCategory = imageProviderDiagnosticCategory(status, taskCode)
  const outputSize = isOutputSizeMismatch ? projectGenerationRunImageOutputSize(error?.outputSize) : undefined
  return Object.freeze({
    code: taskCode || fallbackCode,
    message: isOutputSizeMismatch
      ? 'Image output dimensions do not match the requested output size.'
      : taskCode.startsWith('image2_')
        ? safeImageProviderFailureMessage(taskCode, status, safeImageProviderCode(error?.upstreamCode))
        : safeErrorMessage(error?.message, 'Image generation failed.'),
    retryable:
      !isOutputSizeMismatch &&
      (status === 408 ||
        status === 429 ||
        (status !== undefined && status >= 500) ||
        providerCode === 'network' ||
        providerCode === 'timeout'),
    ...(!isOutputSizeMismatch && providerCode ? { providerCode } : {}),
    ...(!isOutputSizeMismatch && providerFailureCategory ? { providerFailureCategory } : {}),
    ...(!isOutputSizeMismatch && providerDiagnosticCategory ? { providerDiagnosticCategory } : {}),
    ...(outputSize ? { outputSize } : {}),
  })
}

const invalidOutputError = (message: string): GenerationRunError =>
  Object.freeze({
    code: 'image_task_output_invalid',
    message: message.slice(0, 1_024),
    retryable: false,
  })

const outputSizeMismatchError = (mismatch: ImageArtifactMaterializerError['outputSize']): GenerationRunError => {
  const outputSize =
    mismatch === undefined
      ? undefined
      : projectGenerationRunImageOutputSize({
          expectedWidth: mismatch.expected.width,
          expectedHeight: mismatch.expected.height,
          actualWidth: mismatch.actual.width,
          actualHeight: mismatch.actual.height,
        })
  return Object.freeze({
    code: 'image_output_size_mismatch',
    message: 'Image output dimensions do not match the requested output size.',
    retryable: false,
    ...(outputSize ? { outputSize } : {}),
  })
}

const imageOutputSummary = (task: ImageTask) => {
  const failedOutputCount = task.result?.failedOutputCount ?? 0
  if (
    !Number.isSafeInteger(task.request.count) ||
    task.request.count < 1 ||
    task.request.count > 16 ||
    !Number.isSafeInteger(failedOutputCount) ||
    failedOutputCount < 0 ||
    failedOutputCount > task.request.count
  ) {
    throw new Error('Image task failed output count is invalid.')
  }
  return createGenerationRunOutputSummary(failedOutputCount, task.parameterEvidence, task.result?.warnings)
}

const requireImageRun = (run: GenerationRun): void => {
  if (run.mediaKind !== 'image') throw new Error(`Run ${run.id} is not an image generation run.`)
}

const requireTaskIdentity = (task: ImageTask): void => {
  if (typeof task.id !== 'string' || !task.id.trim()) throw new Error('Image task identity is invalid.')
}

const taskBelongsToRun = (task: ImageTask, run: GenerationRun): boolean => {
  const origin = task.request.origin
  return (
    origin.kind === 'workflow' &&
    origin.workflowId === run.workflowId &&
    origin.nodeId === run.nodeId &&
    origin.runId === run.id
  )
}

const requirePreparedRequest = (prepared: PreparedImageExecution, run: GenerationRun): PreparedImageExecution => {
  const request = prepared?.request
  const origin = request?.origin
  if (
    !request ||
    origin?.kind !== 'workflow' ||
    origin.workflowId !== run.workflowId ||
    origin.nodeId !== run.nodeId ||
    origin.runId !== run.id
  ) {
    throw new Error('Prepared image task origin does not match the generation run.')
  }
  if (!request.providerProfileId.trim()) throw new Error('Prepared image provider profile is required.')
  const binding = request.runtimeBinding
  if (
    !binding ||
    binding.providerProfileId !== request.providerProfileId ||
    binding.modelConfigId !== request.modelConfigId ||
    !isImageTaskRuntimeAdapterId(binding.adapterId) ||
    binding.contractVersion !== 1
  ) {
    throw Object.assign(new Error('Prepared image task has no V5 runtime binding.'), {
      code: 'model_protocol_retired',
    })
  }
  if (!Number.isSafeInteger(request.count) || request.count < 1 || request.count > 16) {
    throw new Error('Prepared image output count must be an integer between 1 and 16.')
  }
  return prepared
}

const runtimeBindingChanged = (): never => {
  throw Object.assign(new Error('Resolved image runtime binding changed after the run was created.'), {
    code: 'model_runtime_binding_changed',
  })
}

const retiredBinding = (): never => {
  throw Object.assign(new Error('Image task uses a retired model protocol.'), {
    code: 'model_protocol_retired',
  })
}

const requireResolvedRuntimeBindingMatch = (
  snapshot: ImageTaskRuntimeBindingSnapshot,
  resolved: Awaited<ReturnType<ResolveImageRuntimeBinding>>,
): void => {
  if (
    resolved.modelConfigId !== snapshot.modelConfigId ||
    resolved.providerProfileId !== snapshot.providerProfileId ||
    resolved.providerConnectionId !== snapshot.providerConnectionId ||
    resolved.adapterId !== snapshot.adapterId ||
    resolved.contractVersion !== snapshot.contractVersion ||
    resolved.upstreamModel !== snapshot.upstreamModel ||
    resolved.capabilityFingerprint !== snapshot.capabilityFingerprint
  ) {
    runtimeBindingChanged()
  }
}

export const projectImageTaskArtifacts = async (
  run: GenerationRun,
  task: ImageTask,
  reader: ImageArtifactReader,
  artifactMaterializer: Pick<ImageArtifactMaterializer, 'materialize'>,
  context: ReconcileContext | MaterializeContext,
): Promise<readonly GenerationArtifact[]> => {
  requireImageRun(run)
  if (!taskBelongsToRun(task, run)) throw new Error('Image task origin does not match the generation run.')
  if (task.status !== 'succeeded') throw new Error(`Image task ${task.id} has not succeeded.`)
  const outputContract = freezeImageOutputContract(task)
  const artifactIds = task.result?.artifactIds
  if (!artifactIds?.length || new Set(artifactIds).size !== artifactIds.length) {
    throw new Error(`Image task ${task.id} has no unique successful artifacts.`)
  }
  const artifacts = await Promise.all(
    artifactIds.map(async (artifactId) => {
      const artifact = await reader.getArtifact(artifactId)
      if (!artifact) throw new Error(`Image artifact ${artifactId} is unavailable.`)
      return artifact
    }),
  )
  const outputIndexes = new Set<number>()
  for (const artifact of artifacts) {
    if (
      artifact.taskId !== task.id ||
      !Number.isSafeInteger(artifact.outputIndex) ||
      artifact.outputIndex < 0 ||
      outputIndexes.has(artifact.outputIndex)
    ) {
      throw new Error(`Image artifact ${artifact.id} ownership or output index is invalid.`)
    }
    if (!artifact.id.trim() || !artifact.contentIdentity.trim() || !artifact.createdAt.trim()) {
      throw new Error(`Image artifact ${artifact.id || '<unknown>'} identity is invalid.`)
    }
    outputIndexes.add(artifact.outputIndex)
  }
  const candidates: ImageArtifactMaterializationCandidate[] = []
  for (const artifact of artifacts) {
    const bytes = await reader.readArtifact(artifact)
    candidates.push(
      Object.freeze({
        outputIndex: artifact.outputIndex,
        bytes,
        content: Object.freeze({
          contentHash: artifact.contentHash,
          contentIdentity: artifact.contentIdentity,
          mimeType: artifact.mimeType,
          sizeBytes: artifact.sizeBytes,
          ...(artifact.width === undefined ? {} : { width: artifact.width }),
          ...(artifact.height === undefined ? {} : { height: artifact.height }),
          ...(artifact.revisedPrompt === undefined ? {} : { revisedPrompt: artifact.revisedPrompt }),
          ...(artifact.layer ? { layer: artifact.layer } : {}),
        }),
      }),
    )
  }
  return artifactMaterializer.materialize(run, candidates, context, outputContract)
}

const definitiveCreateFailureCodes = new Set([
  'image_task_configuration_changed',
  'image_task_coordinator_disposed',
  'image_task_id_collision',
  'image_task_persist_failed',
  'image_task_prepare_failed',
  'image_task_storage_failed',
])

export class ImageGenerationExecutor implements GenerationExecutor<PreparedImageExecution> {
  readonly mediaKind = 'image' as const
  readonly capabilities: GenerationModelCapabilities = Object.freeze({
    mediaKind: 'image',
    asynchronous: true,
    supportsCancellation: true,
    supportsReconciliation: true,
    supportsMultipleOutputs: true,
    supportsIdempotencyKey: false,
    maxOutputs: 17,
    acceptedInputMedia: Object.freeze(['text', 'image'] as const),
  })

  constructor(private readonly dependencies: ImageGenerationExecutorDependencies) {}

  async prepare(context: PrepareContext): Promise<PreparedImageExecution> {
    context.cancellation.throwIfAborted()
    requireImageRun(context.run)
    return requirePreparedRequest(await this.dependencies.requestPreparer.prepare(context.run, context), context.run)
  }

  async discardPrepared(prepared: PreparedImageExecution, context: PrepareContext): Promise<void> {
    requireImageRun(context.run)
    await this.dependencies.requestPreparer.discard(requirePreparedRequest(prepared, context.run))
  }

  async submit(prepared: PreparedImageExecution, context: SubmitContext): Promise<SubmitResult> {
    context.cancellation.throwIfAborted()
    requireImageRun(context.run)
    const validated = requirePreparedRequest(prepared, context.run)
    try {
      const resolveRuntimeBinding =
        this.dependencies.resolveRuntimeBinding ?? ((_: string) => Promise.resolve(retiredBinding()))
      const resolved = await resolveRuntimeBinding(validated.request.modelConfigId)
      requireResolvedRuntimeBindingMatch(validated.request.runtimeBinding as ImageTaskRuntimeBindingSnapshot, resolved)
    } catch (error) {
      const code = safeErrorCode((error as { code?: unknown })?.code, 'model_protocol_retired')
      return Object.freeze({
        disposition: 'failed',
        error: Object.freeze({
          code,
          message: safeErrorMessage(
            (error as { message?: unknown })?.message,
            'Image model binding is unavailable for execution.',
          ),
          retryable: false,
        }),
      })
    }
    let task: ImageTask
    try {
      task = await this.dependencies.coordinator.create(validated.request)
    } catch (error) {
      const code = safeErrorCode((error as { code?: unknown })?.code, '')
      if (!definitiveCreateFailureCodes.has(code)) throw error
      return Object.freeze({
        disposition: 'failed',
        error: Object.freeze({
          code,
          message: safeErrorMessage((error as { message?: unknown })?.message, 'Image task could not be created.'),
          retryable: false,
        }),
      })
    }
    requireTaskIdentity(task)
    return Object.freeze({
      disposition: 'provider_accepted',
      provider: IMAGE_TASK_BINDING_PROVIDER,
      accountScope: task.request.providerProfileId,
      providerTaskId: task.id,
    })
  }

  async reconcile(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult> {
    context.cancellation.throwIfAborted()
    requireImageRun(run)
    const task = await this.findBoundTask(run)
    if (!task) {
      return Object.freeze({
        status: 'failed',
        error: invalidOutputError(`Image task ${run.providerBinding?.providerTaskId ?? '<unknown>'} is unavailable.`),
      })
    }
    if (!taskBelongsToRun(task, run)) {
      return Object.freeze({
        status: 'failed',
        error: invalidOutputError(`Image task ${task.id} origin does not match run ${run.id}.`),
      })
    }
    if (task.status === 'queued' || task.status === 'running') return Object.freeze({ status: task.status })
    if (task.status === 'submission_unknown') return Object.freeze({ status: 'submission_unknown' })
    if (task.status === 'cancelled') {
      return Object.freeze({ status: 'cancelled', cancellationReason: run.cancellationReason ?? 'user' })
    }
    if (task.status === 'failed') {
      const parameterEvidence = sanitizeImageParameterEvidence(task.parameterEvidence)
      return Object.freeze({
        status: 'failed',
        error: {
          ...imageTaskError(task.error, 'image_task_failed'),
          ...(parameterEvidence ? { parameterEvidence } : {}),
        },
      })
    }
    try {
      const artifacts = await projectImageTaskArtifacts(
        run,
        task,
        this.dependencies.artifacts,
        this.dependencies.artifactMaterializer,
        context,
      )
      const outputSummary = imageOutputSummary(task)
      return Object.freeze({
        status: 'provider_succeeded',
        artifacts,
        ...(outputSummary ? { outputSummary } : {}),
      })
    } catch (error) {
      if (error instanceof ImageArtifactMaterializerError && error.code === 'image_output_size_mismatch') {
        return Object.freeze({
          status: 'failed',
          error: outputSizeMismatchError(error.outputSize),
        })
      }
      return Object.freeze({
        status: 'failed',
        error: invalidOutputError(
          safeErrorMessage((error as { message?: unknown })?.message, 'Image output is invalid.'),
        ),
      })
    }
  }

  async cancel(run: GenerationRun, context: CancelContext): Promise<CancelResult> {
    context.cancellation.throwIfAborted()
    requireImageRun(run)
    const taskId = run.providerBinding?.providerTaskId
    if (!taskId) return Object.freeze({ disposition: 'unknown' })
    const task = await this.dependencies.coordinator.cancel(taskId)
    if (!task || !taskBelongsToRun(task, run)) return Object.freeze({ disposition: 'unknown' })
    if (task.status === 'cancelled') return Object.freeze({ disposition: 'cancelled' })
    if (terminalStatuses.has(task.status)) return Object.freeze({ disposition: 'already_terminal' })
    return Object.freeze({ disposition: 'unknown' })
  }

  async materialize(run: GenerationRun, context: MaterializeContext): Promise<readonly GenerationArtifact[]> {
    context.cancellation.throwIfAborted()
    requireImageRun(run)
    const task = await this.findBoundTask(run)
    if (!task) throw new Error(`Image task ${run.providerBinding?.providerTaskId ?? '<unknown>'} is unavailable.`)
    return projectImageTaskArtifacts(
      run,
      task,
      this.dependencies.artifacts,
      this.dependencies.artifactMaterializer,
      context,
    )
  }

  private async findBoundTask(run: GenerationRun): Promise<ImageTask | undefined> {
    const binding = run.providerBinding
    if (!binding || binding.provider !== IMAGE_TASK_BINDING_PROVIDER) return undefined
    const task = (await this.dependencies.coordinator.list()).find(
      (candidate) => candidate.id === binding.providerTaskId,
    )
    if (task && task.request.providerProfileId !== binding.accountScope) return undefined
    return task
  }
}
