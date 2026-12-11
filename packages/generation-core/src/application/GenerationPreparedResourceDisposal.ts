import type { GenerationExecutor, PrepareContext } from '../ports/GenerationExecutor'
import { type GenerationRun, isTerminalGenerationRun } from '../run'

export const discardPreparedGeneration = async (
  executor: GenerationExecutor<unknown>,
  prepared: unknown,
  context: PrepareContext,
  cause?: unknown,
): Promise<void> => {
  try {
    await executor.discardPrepared?.(prepared, context)
  } catch (cleanupError) {
    if (cause !== undefined) {
      throw new AggregateError(
        [cause, cleanupError],
        'Generation execution failed and prepared resource cleanup failed.',
      )
    }
    throw cleanupError
  }
  if (cause !== undefined) throw cause
}

export const advancePreparedGeneration = async (
  executor: GenerationExecutor<unknown>,
  prepared: unknown,
  contextFor: (run: GenerationRun) => PrepareContext,
  current: GenerationRun,
  transition: () => Promise<GenerationRun>,
): Promise<GenerationRun> => {
  let run: GenerationRun
  try {
    run = await transition()
  } catch (error) {
    await discardPreparedGeneration(executor, prepared, contextFor(current), error)
    throw error
  }
  if (isTerminalGenerationRun(run)) await discardPreparedGeneration(executor, prepared, contextFor(run))
  return run
}
