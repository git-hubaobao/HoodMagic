import type { GenerationExecutor, PrepareContext } from '../ports/GenerationExecutor'
import { type GenerationRun, type GenerationRunError, isTerminalGenerationRun } from '../run'
import type { GenerationRunTransition } from '../state'
import type { GenerationPreSubmitValidator } from './GenerationApplicationContracts'
import { advancePreparedGeneration, discardPreparedGeneration } from './GenerationPreparedResourceDisposal'

type Transition = (run: GenerationRun, transition: GenerationRunTransition) => Promise<GenerationRun>

const failValidationAndDiscard = async (
  executor: GenerationExecutor<unknown>,
  prepared: unknown,
  contextFor: (run: GenerationRun) => PrepareContext,
  run: GenerationRun,
  transition: Transition,
  error: unknown,
  toRunError: (error: unknown) => GenerationRunError,
  now: () => string,
): Promise<never> => {
  const failures: unknown[] = [error]
  let cleanupRun = run
  try {
    cleanupRun = await transition(run, {
      type: 'fail',
      error: toRunError(error),
      at: now(),
    })
  } catch (transitionError) {
    failures.push(transitionError)
  }
  try {
    await discardPreparedGeneration(executor, prepared, contextFor(cleanupRun))
  } catch (cleanupError) {
    failures.push(cleanupError)
  }
  if (failures.length === 1) throw error
  throw new AggregateError(failures, 'Generation validation or prepared resource cleanup failed.')
}

export const validatePreparedGenerationSubmission = async (
  validator: GenerationPreSubmitValidator,
  executor: GenerationExecutor<unknown>,
  prepared: unknown,
  contextFor: (run: GenerationRun) => PrepareContext,
  run: GenerationRun,
  transition: Transition,
  toRunError: (error: unknown) => GenerationRunError,
  now: () => string,
): Promise<GenerationRun> => {
  if (run.status === 'preparing') {
    run = await advancePreparedGeneration(executor, prepared, contextFor, run, () =>
      transition(run, { type: 'advance', status: 'prepared', at: now() }),
    )
    if (isTerminalGenerationRun(run)) return run
  }
  let validation: Awaited<ReturnType<GenerationPreSubmitValidator['validate']>>
  try {
    validation = await validator.validate(run)
  } catch (error) {
    return failValidationAndDiscard(executor, prepared, contextFor, run, transition, error, toRunError, now)
  }
  if (!validation.ok) {
    return advancePreparedGeneration(executor, prepared, contextFor, run, () =>
      transition(run, { type: 'fail', error: validation.error, at: now() }),
    )
  }
  return advancePreparedGeneration(executor, prepared, contextFor, run, () =>
    transition(run, { type: 'advance', status: 'submitting', at: now() }),
  )
}
