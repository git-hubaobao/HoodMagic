import {
  artifactBelongsToRun,
  assertArtifactInvariant,
  type GenerationArtifact,
  GenerationDomainError,
  type GenerationRun,
  type GenerationRunError,
  type GenerationRunEventType,
  type JsonObject,
  type MediaKind,
  type recoveryActionForRun,
  type StartGenerationCommand,
  sanitizeGenerationTextDiagnostic,
} from '../domain'
import type {
  CancellationSignal,
  Clock,
  GenerationExecutor,
  GenerationMaterializationJournal,
  GenerationRunDirectory,
  GenerationRunReference,
  GenerationUnitOfWork,
  GenerationUnitOfWorkFactory,
  IdGenerator,
  NodeRunCursor,
  SubmitResult,
} from '../repositories'
import type { GenerationRunTransition } from '../state'

export type GenerationScheduleReason = 'accepted' | 'reconcile' | 'recovery' | 'replay'

export interface GenerationExecutionScheduler {
  /** Resolves after durable, run-idempotent enqueue and observes rejection when it executes operation. */
  schedule(
    reference: GenerationRunReference,
    reason: GenerationScheduleReason,
    operation: () => Promise<GenerationRun>,
  ): Promise<void>
}

export interface GenerationNodeRevisionGuard {
  withValidatedNodeRevision<T>(
    command: StartGenerationCommand,
    operation: (validatedCommand: StartGenerationCommand) => Promise<T>,
  ): Promise<T>
}

export type GenerationPreSubmitValidationResult =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; error: GenerationRunError }>

export interface GenerationPreSubmitValidator {
  validate(run: GenerationRun): Promise<GenerationPreSubmitValidationResult>
}

export type GenerationRecoveryResult = Readonly<{
  run: GenerationRun
  action: ReturnType<typeof recoveryActionForRun>
  scheduled: boolean
}>

export type AdoptGenerationProviderBindingInput = Readonly<{
  workflowId: string
  runId: string
  provider: string
  accountScope: string
  providerTaskId: string
}>

export type GenerationApplicationServiceDependencies = Readonly<{
  unitOfWork: GenerationUnitOfWorkFactory
  runDirectory: GenerationRunDirectory
  scheduler: GenerationExecutionScheduler
  nodeRevisionGuard: GenerationNodeRevisionGuard
  preSubmitValidator: GenerationPreSubmitValidator
  materializationJournal?: GenerationMaterializationJournal
  /** Holds only a local document guard around the result transaction, never provider waiting. */
  withResultSelectionGuard?: <T>(run: GenerationRun, operation: (allowAutoSelection: boolean) => Promise<T>) => Promise<T>
  /** Atomically admits dispatch without holding the boundary while waiting for a provider. */
  withProviderDispatchAdmission?: <T>(run: GenerationRun, dispatch: () => Promise<T>) => Promise<T>
  executors: Readonly<Partial<Record<MediaKind, GenerationExecutor<unknown>>>>
  clock: Clock
  ids: IdGenerator
  cancellationFor: (runId: string) => CancellationSignal
  toRunError: (error: unknown, phase: 'prepare' | 'reconcile') => GenerationRunError
}>

export type GenerationApplicationErrorCode =
  | 'audio_preparation_failed'
  | 'submission_unknown'
  | 'cancel_unknown'
  | 'cancel_unsupported'
  | 'executor_not_found'
  | 'provider_reconcile_recovery_ineligible'
  | 'provider_result_invalid'

export class GenerationApplicationError extends Error {
  readonly code: GenerationApplicationErrorCode

  constructor(code: GenerationApplicationErrorCode, message: string) {
    super(message)
    this.name = 'GenerationApplicationError'
    this.code = code
  }
}

export const generationTerminalTransitionForSubmitResult = (
  result: SubmitResult,
  at: string,
): GenerationRunTransition | undefined => {
  if (result.disposition === 'failed') {
    if (!result.error) {
      throw new GenerationApplicationError('provider_result_invalid', 'Provider failure omitted its durable error.')
    }
    return { type: 'fail', error: result.error, at }
  }
  if (result.disposition === 'cancelled') {
    if (!result.cancellationReason) {
      throw new GenerationApplicationError(
        'provider_result_invalid',
        'Provider cancellation omitted its cancellation reason.',
      )
    }
    return { type: 'cancel', reason: result.cancellationReason, at }
  }
  return undefined
}

export const generationTransitionEventType = (transition: GenerationRunTransition): GenerationRunEventType => {
  if (transition.type === 'progress') return 'run.progressed'
  if (transition.type === 'bind_provider') return 'provider.bound'
  if (transition.type === 'artifact_materialized') return 'artifact.materialized'
  if (transition.type === 'succeed') return 'run.succeeded'
  if (transition.type === 'fail') return 'run.failed'
  if (transition.type === 'cancel') return 'run.cancelled'
  if (transition.type === 'interrupt') return 'run.interrupted'
  return 'run.status_changed'
}

export const generationTransitionPayload = (transition: GenerationRunTransition): JsonObject => {
  if (transition.type === 'progress') {
    return {
      percent: transition.progress.percent,
      source: transition.progress.source,
      phase: transition.progress.phase,
      ...(transition.progress.providerPercent === undefined
        ? {}
        : { providerPercent: transition.progress.providerPercent }),
    }
  }
  if (transition.type === 'advance') {
    const textDiagnostic = sanitizeGenerationTextDiagnostic(transition.error?.textDiagnostic)
    return {
      status: transition.status,
      ...(transition.error ? { code: transition.error.code, retryable: transition.error.retryable } : {}),
      ...(textDiagnostic ? { textDiagnostic: { ...textDiagnostic } } : {}),
      ...(transition.outputSummary ? { failedOutputCount: transition.outputSummary.failedOutputCount } : {}),
      ...(transition.progress
        ? {
            percent: transition.progress.percent,
            source: transition.progress.source,
            phase: transition.progress.phase,
            ...(transition.progress.providerPercent === undefined
              ? {}
              : { providerPercent: transition.progress.providerPercent }),
          }
        : {}),
    }
  }
  if (transition.type === 'artifact_materialized') return { artifactId: transition.artifactId }
  if (transition.type === 'bind_provider') {
    return {
      accountScope: transition.binding.accountScope,
      provider: transition.binding.provider,
      providerTaskId: transition.binding.providerTaskId,
    }
  }
  if (transition.type === 'fail') {
    const textDiagnostic = sanitizeGenerationTextDiagnostic(transition.error.textDiagnostic)
    return { code: transition.error.code, retryable: transition.error.retryable, ...(textDiagnostic ? { textDiagnostic: { ...textDiagnostic } } : {}) }
  }
  if (transition.type === 'cancel') return { reason: transition.reason }
  if (transition.type === 'interrupt') return { reason: transition.reason }
  return {
    artifactCount: transition.artifactIds?.length ?? 0,
    ...(transition.outputSummary ? { failedOutputCount: transition.outputSummary.failedOutputCount } : {}),
  }
}

export const nextGenerationSubmissionSequence = async (
  unitOfWork: GenerationUnitOfWork,
  command: StartGenerationCommand,
): Promise<number> => {
  let cursor: NodeRunCursor | undefined
  let maximum = -1
  const observed = new Set<string>()
  do {
    const page = await unitOfWork.listNodeRuns(command.workflowId, command.nodeId, cursor)
    for (const run of page.items) maximum = Math.max(maximum, run.submissionSequence)
    cursor = page.nextCursor
    if (cursor) {
      const key = `${cursor.submissionSequence}\u0000${cursor.runId}`
      if (observed.has(key)) {
        throw new GenerationDomainError('revision_conflict', 'Node run pagination repeated a cursor.')
      }
      observed.add(key)
    }
  } while (cursor)
  return maximum + 1
}

export const assertGenerationArtifacts = (run: GenerationRun, artifacts: readonly GenerationArtifact[]): void => {
  const identities = new Set<string>()
  for (const artifact of artifacts) {
    assertArtifactInvariant(artifact)
    if (!artifactBelongsToRun(artifact, run) || identities.has(artifact.id)) {
      throw new GenerationDomainError(
        'artifact_invariant',
        `Artifact ${artifact.id} is not unique and owned by run ${run.id}.`,
      )
    }
    identities.add(artifact.id)
  }
}
