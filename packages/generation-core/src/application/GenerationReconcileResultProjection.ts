import {
  immutableGenerationRunOutputSummary,
  isTerminalGenerationRun,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationRunError,
  type JsonObject,
} from '../domain'
import type { GenerationExecutor, ReconcileResult } from '../repositories'
import type { GenerationRunTransition } from '../state'
import {
  GenerationApplicationError,
  type GenerationApplicationServiceDependencies,
} from './GenerationApplicationContracts'

export type GenerationReconcileResultProjectionPort = Readonly<{
  clock: GenerationApplicationServiceDependencies['clock']
  toRunError: GenerationApplicationServiceDependencies['toRunError']
  commitAfterExternal: (run: GenerationRun, transition: GenerationRunTransition) => Promise<GenerationRun>
  markSubmissionUnknown: (run: GenerationRun, error?: GenerationRunError) => Promise<GenerationRun>
  finalize: (
    run: GenerationRun,
    executor: GenerationExecutor<unknown>,
    supplied?: readonly GenerationArtifact[],
    output?: JsonObject,
    outputSummary?: GenerationRun['outputSummary'],
  ) => Promise<GenerationRun>
}>

const providerProgressFor = (result: ReconcileResult, phase: 'queued' | 'running', updatedAt: string) => {
  if (result.providerPercent === undefined) return undefined
  if (!Number.isSafeInteger(result.providerPercent) || result.providerPercent < 0 || result.providerPercent > 100) {
    throw new GenerationApplicationError('provider_result_invalid', 'Provider progress is invalid.')
  }
  return Object.freeze({
    percent: Math.round(40 + result.providerPercent * 0.5),
    source: 'provider' as const,
    phase,
    providerPercent: result.providerPercent,
    updatedAt,
  })
}

/** Applies only observed provider lifecycle/progress facts to a durable run. */
export const applyGenerationReconcileResult = async (
  run: GenerationRun,
  executor: GenerationExecutor<unknown>,
  result: ReconcileResult,
  port: GenerationReconcileResultProjectionPort,
): Promise<GenerationRun> => {
  if (result.status === 'unknown') return run
  if (result.status === 'submission_unknown') {
    return run.status === 'submission_unknown' && !result.error ? run : port.markSubmissionUnknown(run, result.error)
  }
  if (result.status === 'queued') {
    const progress = providerProgressFor(result, 'queued', port.clock.now())
    if (run.status === 'submission_unknown') {
      return port.commitAfterExternal(run, {
        type: 'advance',
        status: 'queued',
        ...(progress ? { progress } : {}),
        at: port.clock.now(),
      })
    }
    return progress && (!run.progress || progress.percent > run.progress.percent)
      ? port.commitAfterExternal(run, { type: 'progress', progress, at: port.clock.now() })
      : run
  }
  if (result.status === 'running') {
    const progress = providerProgressFor(result, 'running', port.clock.now())
    if (run.status !== 'running') {
      return port.commitAfterExternal(run, {
        type: 'advance',
        status: 'running',
        ...(progress ? { progress } : {}),
        at: port.clock.now(),
      })
    }
    return progress && (!run.progress || progress.percent > run.progress.percent)
      ? port.commitAfterExternal(run, { type: 'progress', progress, at: port.clock.now() })
      : run
  }
  if (result.status === 'failed') {
    const error = result.error ?? port.toRunError(new Error('Provider reported generation failure.'), 'reconcile')
    return port.commitAfterExternal(run, { type: 'fail', error, at: port.clock.now() })
  }
  if (result.status === 'cancelled') {
    if (!result.cancellationReason) {
      throw new GenerationApplicationError('provider_result_invalid', 'Provider cancellation omitted its reason.')
    }
    return port.commitAfterExternal(run, {
      type: 'cancel',
      reason: result.cancellationReason,
      at: port.clock.now(),
    })
  }
  let outputSummary: GenerationRun['outputSummary']
  try {
    outputSummary = result.outputSummary ? immutableGenerationRunOutputSummary(result.outputSummary) : undefined
  } catch {
    return port.commitAfterExternal(run, {
      type: 'fail',
      error: { code: 'provider_result_invalid', message: 'Provider output summary is invalid.', retryable: false },
      at: port.clock.now(),
    })
  }
  const finalizing = await port.commitAfterExternal(run, {
    type: 'advance',
    status: 'finalizing',
    ...(outputSummary ? { outputSummary } : {}),
    at: port.clock.now(),
  })
  return isTerminalGenerationRun(finalizing)
    ? finalizing
    : port.finalize(finalizing, executor, result.artifacts, result.output, outputSummary)
}
