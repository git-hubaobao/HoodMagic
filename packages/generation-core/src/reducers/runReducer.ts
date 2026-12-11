import { sanitizeImageParameterEvidence } from '@hoodmagic/image-core'
import { sameProviderBinding } from '../binding'
import type { GenerationRunStatus, ProviderBinding } from '../domainTypes'
import { GenerationDomainError, generationInvariant } from '../errors'
import {
  type GenerationRun,
  type GenerationRunError,
  type GenerationRunOutputSummary,
  type GenerationRunProgress,
  immutableGenerationRunOutputSummary,
  immutableGenerationRunProgress,
  isTerminalGenerationRun,
  lifecycleGenerationRunProgress,
  projectGenerationRunImageOutputSize,
  sanitizeGenerationTextDiagnostic,
} from '../run'

type ActiveGenerationRunStatus = Exclude<GenerationRunStatus, 'cancelled' | 'failed' | 'interrupted' | 'succeeded'>

export type GenerationRunTransition =
  | Readonly<{
      type: 'advance'
      status: ActiveGenerationRunStatus
      at: string
      outputSummary?: GenerationRunOutputSummary
      progress?: GenerationRunProgress
      error?: GenerationRunError
    }>
  | Readonly<{
      type: 'progress'
      progress: GenerationRunProgress
      at: string
    }>
  | Readonly<{
      type: 'bind_provider'
      binding: ProviderBinding
      at: string
    }>
  | Readonly<{
      type: 'artifact_materialized'
      artifactId: string
      at: string
    }>
  | Readonly<{
      type: 'succeed'
      artifactIds?: readonly string[]
      at: string
      outputSummary?: GenerationRunOutputSummary
    }>
  | Readonly<{
      type: 'fail'
      error: GenerationRunError
      at: string
    }>
  | Readonly<{
      type: 'cancel'
      reason: 'shutdown' | 'superseded' | 'user'
      at: string
    }>
  | Readonly<{
      type: 'interrupt'
      reason: string
      at: string
    }>

export const legalGenerationRunTransitions: Readonly<Record<GenerationRunStatus, readonly GenerationRunStatus[]>> = {
  accepted: ['preparing', 'failed', 'cancelled', 'interrupted'],
  preparing: ['prepared', 'failed', 'cancelled', 'interrupted'],
  prepared: ['submitting', 'failed', 'cancelled', 'interrupted'],
  submitting: ['submission_unknown', 'queued', 'running', 'finalizing', 'failed', 'cancelled', 'interrupted'],
  submission_unknown: ['queued', 'running', 'finalizing', 'failed', 'cancelled', 'interrupted'],
  queued: ['submission_unknown', 'running', 'finalizing', 'failed', 'cancelled', 'interrupted'],
  running: ['submission_unknown', 'finalizing', 'failed', 'cancelled', 'interrupted'],
  finalizing: ['succeeded', 'failed', 'cancelled', 'interrupted'],
  succeeded: [],
  failed: [],
  cancelled: [],
  interrupted: [],
}

const assertRevision = (run: GenerationRun, expectedRevision: number): void => {
  if (run.revision !== expectedRevision) {
    throw new GenerationDomainError('revision_conflict', 'Generation run revision does not match.', {
      expectedRevision,
      actualRevision: run.revision,
    })
  }
}

const assertTransition = (run: GenerationRun, status: GenerationRunStatus): void => {
  if (status === run.status) return
  if (isTerminalGenerationRun(run)) {
    throw new GenerationDomainError(
      'terminal_regression',
      `Terminal run ${run.id} cannot transition from ${run.status} to ${status}.`,
    )
  }
  if (!legalGenerationRunTransitions[run.status].includes(status)) {
    throw new GenerationDomainError(
      'illegal_transition',
      `Run ${run.id} cannot transition from ${run.status} to ${status}.`,
    )
  }
}

const withRevision = (run: GenerationRun, patch: Partial<GenerationRun> & { updatedAt: string }): GenerationRun =>
  Object.freeze({ ...run, ...patch, revision: run.revision + 1 })

/** Terminal failure states deliberately have no active progress projection. */
const withRevisionWithoutProgress = (
  run: GenerationRun,
  patch: Omit<Partial<GenerationRun>, 'progress'> & { updatedAt: string },
): GenerationRun => {
  const { progress: _progress, ...withoutProgress } = run
  return Object.freeze({ ...withoutProgress, ...patch, revision: run.revision + 1 })
}

const uniqueArtifactIds = (artifactIds: readonly string[]): readonly string[] => {
  const result: string[] = []
  const observed = new Set<string>()
  for (const artifactId of artifactIds) {
    generationInvariant(artifactId.trim().length > 0, 'artifact_invariant', 'Artifact id is required.')
    if (!observed.has(artifactId)) result.push(artifactId)
    observed.add(artifactId)
  }
  return Object.freeze(result)
}

const terminalPatch = (
  status: GenerationRunStatus,
  at: string,
): Pick<GenerationRun, 'completedAt' | 'status' | 'updatedAt'> => ({
  status,
  completedAt: at,
  updatedAt: at,
})

const resolveOutputSummary = (
  run: GenerationRun,
  supplied: GenerationRunOutputSummary | undefined,
): GenerationRunOutputSummary | undefined => {
  if (!supplied) return run.outputSummary
  const normalized = immutableGenerationRunOutputSummary(supplied)
  if (run.outputSummary && run.outputSummary.failedOutputCount !== normalized.failedOutputCount) {
    throw new GenerationDomainError(
      'invalid_output_summary',
      `Generation output summary for run ${run.id} is immutable once recorded.`,
    )
  }
  return normalized
}

const lifecyclePhaseForStatus = (status: GenerationRunStatus): GenerationRunProgress['phase'] | undefined => {
  if (status === 'accepted') return 'accepted'
  if (status === 'preparing') return 'preparing'
  if (status === 'prepared') return 'submitting'
  if (status === 'submitting' || status === 'submission_unknown') return 'submitting'
  if (status === 'queued') return 'queued'
  if (status === 'running') return 'running'
  if (status === 'finalizing') return 'finalizing'
  return status === 'succeeded' ? 'completed' : undefined
}

const lifecycleProgressFor = (
  run: GenerationRun,
  status: GenerationRunStatus,
  at: string,
): GenerationRunProgress | undefined => {
  const phase = lifecyclePhaseForStatus(status)
  if (!phase) return undefined
  const candidate = lifecycleGenerationRunProgress(phase, at)
  if (run.progress && run.progress.percent > candidate.percent) return run.progress
  return candidate
}

export const reduceGenerationRun = (
  run: GenerationRun,
  expectedRevision: number,
  transition: GenerationRunTransition,
): GenerationRun => {
  assertRevision(run, expectedRevision)
  generationInvariant(transition.at.trim().length > 0, 'illegal_transition', 'Run transition time is required.')

  if (transition.type === 'advance') {
    assertTransition(run, transition.status)
    if (transition.outputSummary) {
      generationInvariant(
        transition.status === 'finalizing',
        'illegal_transition',
        'Generation output summary can be recorded only while finalizing.',
      )
    }
    const outputSummary = resolveOutputSummary(run, transition.outputSummary)
    if (run.status === transition.status && outputSummary === run.outputSummary && !transition.error) return run
    generationInvariant(!transition.error || ['submission_unknown', 'finalizing'].includes(transition.status), 'illegal_transition', 'An observation error requires unknown submission or local finalization.')
    const textDiagnostic = sanitizeGenerationTextDiagnostic(transition.error?.textDiagnostic)
    const { textDiagnostic: _rawDiagnostic, ...errorFields } = transition.error ?? {}
    const error = transition.error ? Object.freeze({ ...errorFields, ...(textDiagnostic ? { textDiagnostic } : {}) }) as GenerationRunError : undefined
    const suppliedProgress = transition.progress ? immutableGenerationRunProgress(transition.progress) : undefined
    generationInvariant(
      !suppliedProgress || !run.progress || suppliedProgress.percent >= run.progress.percent,
      'invalid_progress',
      'Generation progress must be monotonic.',
    )
    const progress = suppliedProgress ?? lifecycleProgressFor(run, transition.status, transition.at)
    // Once a complete local/provider observation resolves uncertainty, the old
    // observation remains in events rather than masquerading as a current error.
    const { error: _previousError, ...withoutError } = run
    const base = run.status === 'submission_unknown' && transition.status !== 'submission_unknown' && !transition.error
      ? withoutError : run
    const patch = {
      status: transition.status,
      ...(outputSummary ? { outputSummary } : {}),
      ...(progress && transition.status !== 'submission_unknown' ? { progress } : {}),
      ...(error ? { error } : {}),
      updatedAt: transition.at,
    }
    return transition.status === 'submission_unknown'
      ? withRevisionWithoutProgress(base, patch)
      : withRevision(base, patch)
  }

  if (transition.type === 'progress') {
    generationInvariant(!isTerminalGenerationRun(run), 'terminal_regression', 'Terminal runs cannot report progress.')
    const progress = immutableGenerationRunProgress(transition.progress)
    generationInvariant(
      !run.progress || progress.percent >= run.progress.percent,
      'invalid_progress',
      'Generation progress must be monotonic.',
    )
    if (
      run.progress &&
      run.progress.percent === progress.percent &&
      run.progress.source === progress.source &&
      run.progress.phase === progress.phase &&
      run.progress.providerPercent === progress.providerPercent
    ) {
      return run
    }
    return withRevision(run, { progress, updatedAt: transition.at })
  }

  if (transition.type === 'bind_provider') {
    generationInvariant(
      ['submitting', 'submission_unknown', 'queued', 'running', 'finalizing'].includes(run.status),
      'illegal_transition',
      `Provider binding cannot be saved while run ${run.id} is ${run.status}.`,
    )
    generationInvariant(
      transition.binding.provider.trim().length > 0 &&
        transition.binding.accountScope.trim().length > 0 &&
        transition.binding.providerTaskId.trim().length > 0,
      'provider_binding_conflict',
      'Provider binding requires provider, account scope, and task identity.',
    )
    if (run.providerBinding) {
      if (sameProviderBinding(run.providerBinding, transition.binding)) return run
      throw new GenerationDomainError(
        'provider_binding_conflict',
        `Provider binding for run ${run.id} is immutable once confirmed.`,
      )
    }
    return withRevision(run, { providerBinding: Object.freeze({ ...transition.binding }), updatedAt: transition.at })
  }

  if (transition.type === 'artifact_materialized') {
    generationInvariant(
      run.status === 'finalizing' || run.status === 'succeeded',
      'illegal_transition',
      'Artifacts can be materialized only while finalizing or as explicit terminal enrichment.',
    )
    const artifactIds = uniqueArtifactIds([...run.artifactIds, transition.artifactId])
    if (artifactIds.length === run.artifactIds.length) return run
    return withRevision(run, { artifactIds, updatedAt: transition.at })
  }

  if (transition.type === 'succeed') {
    assertTransition(run, 'succeeded')
    const outputSummary = resolveOutputSummary(run, transition.outputSummary)
    const artifactIds = uniqueArtifactIds([...run.artifactIds, ...(transition.artifactIds ?? [])])
    generationInvariant(
      artifactIds.length > 0,
      'artifact_invariant',
      'A run cannot succeed before at least one artifact is identified.',
    )
    return withRevision(run, {
      ...terminalPatch('succeeded', transition.at),
      artifactIds,
      progress: lifecycleGenerationRunProgress('completed', transition.at),
      ...(outputSummary ? { outputSummary } : {}),
    })
  }

  if (transition.type === 'fail') {
    assertTransition(run, 'failed')
    generationInvariant(transition.error.code.trim().length > 0, 'illegal_transition', 'Run error code is required.')
    generationInvariant(
      transition.error.message.trim().length > 0,
      'illegal_transition',
      'Run error message is required.',
    )
    const { outputSize: _outputSize, parameterEvidence: rawEvidence, textDiagnostic: rawTextDiagnostic, ...errorWithoutOutputSize } = transition.error
    const textDiagnostic = sanitizeGenerationTextDiagnostic(rawTextDiagnostic)
    const parameterEvidence = sanitizeImageParameterEvidence(rawEvidence)
    const outputSize =
      transition.error.code === 'image_output_size_mismatch'
        ? projectGenerationRunImageOutputSize(transition.error.outputSize)
        : undefined
    const error =
      transition.error.code === 'image_output_size_mismatch'
        ? Object.freeze({
            code: 'image_output_size_mismatch',
            message: 'Image output dimensions do not match the requested output size.',
            retryable: false,
            ...(outputSize ? { outputSize } : {}),
            ...(parameterEvidence ? { parameterEvidence } : {}),
          })
        : Object.freeze({ ...errorWithoutOutputSize, ...(parameterEvidence ? { parameterEvidence } : {}), ...(textDiagnostic ? { textDiagnostic } : {}) })
    return withRevisionWithoutProgress(run, {
      ...terminalPatch('failed', transition.at),
      error,
    })
  }

  if (transition.type === 'cancel') {
    assertTransition(run, 'cancelled')
    return withRevisionWithoutProgress(run, {
      ...terminalPatch('cancelled', transition.at),
      cancellationReason: transition.reason,
    })
  }

  generationInvariant(transition.reason.trim().length > 0, 'illegal_transition', 'Interruption reason is required.')
  assertTransition(run, 'interrupted')
  return withRevisionWithoutProgress(run, {
    ...terminalPatch('interrupted', transition.at),
    interruptionReason: transition.reason,
  })
}
