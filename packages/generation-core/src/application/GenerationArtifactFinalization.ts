import {
  assertRunArtifactInvariant,
  createGenerationSelection,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationRunEventType,
  type GenerationRunOutputSummary,
  type JsonObject,
  selectionCandidateFrom,
} from '../domain'
import type { NewGenerationRunEvent } from '../event'
import type { ExecutorContext, GenerationExecutor, GenerationUnitOfWork } from '../repositories'
import type { GenerationApplicationServiceDependencies } from './GenerationApplicationContracts'
import { assertGenerationArtifacts, GenerationApplicationError } from './GenerationApplicationContracts'
import { prepareGenerationMaterialization } from './GenerationMaterializationCoordinator'

type FinalizationCallbacks = Readonly<{
  context(runId: string): ExecutorContext
  requireExpectedRun(unitOfWork: GenerationUnitOfWork, runId: string, expectedRevision: number): Promise<GenerationRun>
  event(run: GenerationRun, type: GenerationRunEventType, payload: JsonObject): NewGenerationRunEvent
}>

export const finalizeGenerationArtifacts = async (
  dependencies: GenerationApplicationServiceDependencies,
  callbacks: FinalizationCallbacks,
  run: GenerationRun,
  executor: GenerationExecutor<unknown>,
  supplied?: readonly GenerationArtifact[],
  output?: JsonObject,
  outputSummary?: GenerationRunOutputSummary,
): Promise<GenerationRun> => {
  const cancellation = callbacks.context(run.id).cancellation
  cancellation.throwIfAborted()
  const session = await prepareGenerationMaterialization(
    dependencies,
    run,
    () =>
      executor.materialize?.(run, { ...callbacks.context(run.id), ...(output ? { output } : {}) }) ??
      Promise.resolve(undefined),
    supplied,
    cancellation,
  )
  cancellation.throwIfAborted()
  const { artifacts } = session
  if (artifacts.length === 0) {
    const error = new GenerationApplicationError(
      'provider_result_invalid',
      `Run ${run.id} has no artifact materializer.`,
    )
    await session.fail(error)
    throw error
  }
  assertGenerationArtifacts(run, artifacts)
  try {
    const commit = (allowAutoSelection: boolean) => dependencies.unitOfWork.transact(run.workflowId, async (unitOfWork) => {
      cancellation.throwIfAborted()
      let current = await callbacks.requireExpectedRun(unitOfWork, run.id, run.revision)
      cancellation.throwIfAborted()
      await unitOfWork.putArtifacts(artifacts)
      const events: NewGenerationRunEvent[] = []
      for (const artifact of artifacts) {
        const next = await unitOfWork.transitionRun(current.id, current.revision, {
          type: 'artifact_materialized',
          artifactId: artifact.id,
          at: dependencies.clock.now(),
        })
        if (next.revision !== current.revision) {
          events.push(callbacks.event(next, 'artifact.materialized', { artifactId: artifact.id }))
        }
        current = next
      }
      const completionSummary = outputSummary ?? current.outputSummary
      current = await unitOfWork.transitionRun(current.id, current.revision, {
        type: 'succeed',
        artifactIds: artifacts.map((artifact) => artifact.id),
        ...(completionSummary ? { outputSummary: completionSummary } : {}),
        at: dependencies.clock.now(),
      })
      assertRunArtifactInvariant(current, artifacts)
      events.push(
        callbacks.event(current, 'run.succeeded', {
          artifactCount: artifacts.length,
          ...(current.outputSummary ? { failedOutputCount: current.outputSummary.failedOutputCount } : {}),
        }),
      )
      let selection = await unitOfWork.getSelection(current.workflowId, current.nodeId)
      if (!selection) {
        selection = createGenerationSelection(current.workflowId, current.nodeId, dependencies)
        await unitOfWork.insertSelection(selection)
      }
      const selectionSource =
        (current.mediaKind === 'audio' || current.mediaKind === 'text') && current.submittedBy === 'recovery' && current.retrySourceRunId
          ? await unitOfWork.getRun(current.retrySourceRunId)
          : undefined
      const selected =
        !allowAutoSelection || selectionSource &&
        selection.submissionSequence !== undefined &&
        selection.submissionSequence > selectionSource.submissionSequence
          ? selection
          : await unitOfWork.updateSelection(selection.id, selection.revision, {
              type: 'successful_outputs_observed',
              candidates: artifacts.map((artifact) => selectionCandidateFrom(current, artifact)),
              at: dependencies.clock.now(),
            })
      if (selected.revision !== selection.revision) {
        events.push(
          callbacks.event(current, 'selection.updated', {
            artifactId: selected.artifactId ?? '',
            policy: selected.policy,
            runId: selected.runId ?? '',
          }),
        )
      }
      await unitOfWork.appendEvents(events)
      cancellation.throwIfAborted()
      return current
    })
    const completed = dependencies.withResultSelectionGuard
      ? await dependencies.withResultSelectionGuard(run, commit)
      : await commit(true)
    await session.complete()
    return completed
  } catch (error) {
    cancellation.throwIfAborted()
    try {
      await session.fail(error)
    } catch (journalError) {
      if (error instanceof Error) {
        const enriched = error as Error & { cause?: unknown }
        if (enriched.cause === undefined) enriched.cause = journalError
      } else {
        throw new AggregateError(
          [error, journalError],
          'Generation finalization failed and its materialization journal could not record the failure.',
        )
      }
    }
    // Once audio files are committed, keep this same finalizing run recoverable.
    // A new recovery run would duplicate its artifact identity after a DB failure.
    if (run.mediaKind === 'audio') {
      throw Object.assign(new Error('audio_result_save_failed'), { retryable: true, cause: error })
    }
    throw error
  }
}
