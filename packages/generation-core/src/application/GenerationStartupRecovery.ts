import { createGenerationRunEvent, type GenerationRun, isTerminalGenerationRun, recoveryActionForRun } from '../domain'
import type { GenerationRunReference } from '../repositories'
import type { GenerationRunTransition } from '../state'
import type {
  GenerationApplicationServiceDependencies,
  GenerationRecoveryResult,
  GenerationScheduleReason,
} from './GenerationApplicationContracts'
import { reconcileCommittedGenerationMaterializations } from './GenerationMaterializationCoordinator'
import { type GenerationQueryService, requireExpectedGenerationRun } from './GenerationQueryService'

export const LEGACY_GRAPH_SNAPSHOT_MISSING_INTERRUPTION_REASON = 'legacy_graph_snapshot_missing'
export const UNCLEAN_PREPARATION_INTERRUPTION_REASON = 'unclean_shutdown_preparing'

export type GenerationStartupRecoveryOptions = Readonly<{
  strict?: boolean
}>

type RecoverableReconcileInterruption = 'lease_lost' | 'shutdown'

const recoverableReconcileInterruption = (error: unknown): RecoverableReconcileInterruption | undefined => {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return code === 'lease_lost' || code === 'shutdown' ? code : undefined
}

const isPreSubmitRunMissingGraphSnapshot = (run: GenerationRun): boolean =>
  !run.graphSnapshot && (run.status === 'accepted' || run.status === 'preparing' || run.status === 'prepared')

type StartupRecoveryCallbacks = Readonly<{
  requireRun(reference: GenerationRunReference): Promise<GenerationRun>
  commitAfterExternal(run: GenerationRun, transition: GenerationRunTransition): Promise<GenerationRun>
  schedule(run: GenerationRun, reason: GenerationScheduleReason): Promise<void>
  canRecoverLocalOutput?(run: GenerationRun): boolean
}>

export const recoverGenerationRunsOnStartup = async (
  dependencies: Pick<GenerationApplicationServiceDependencies, 'clock' | 'runDirectory'>,
  callbacks: StartupRecoveryCallbacks,
  options: GenerationStartupRecoveryOptions = {},
): Promise<readonly GenerationRecoveryResult[]> => {
  const references = await dependencies.runDirectory.listActiveRunReferences()
  return Promise.all(
    references.map(async (reference): Promise<GenerationRecoveryResult> => {
      let run = await callbacks.requireRun(reference)
      if (isPreSubmitRunMissingGraphSnapshot(run)) {
        run = await callbacks.commitAfterExternal(run, {
          type: 'interrupt',
          reason: LEGACY_GRAPH_SNAPSHOT_MISSING_INTERRUPTION_REASON,
          at: dependencies.clock.now(),
        })
        return { run, action: recoveryActionForRun(run.status), scheduled: false }
      }
      if (options.strict && run.status === 'preparing') {
        run = await callbacks.commitAfterExternal(run, {
          type: 'interrupt',
          reason: UNCLEAN_PREPARATION_INTERRUPTION_REASON,
          at: dependencies.clock.now(),
        })
        return { run, action: recoveryActionForRun(run.status), scheduled: false }
      }
      const action = recoveryActionForRun(run.status)
      if (run.status === 'submitting') {
        run = await callbacks.commitAfterExternal(run, {
          type: 'advance',
          status: 'submission_unknown',
          at: dependencies.clock.now(),
        })
        const scheduled =
          Boolean(run.providerBinding) || run.mediaKind === 'audio' || callbacks.canRecoverLocalOutput?.(run) === true
        if (scheduled) await callbacks.schedule(run, 'recovery')
        return { run, action: 'inspect_unknown_submission', scheduled }
      }
      const safeToSchedule =
        action === 'resume_prepare' ||
        action === 'resume_submit' ||
        action === 'reconcile_provider' ||
        action === 'materialize_artifacts' ||
        (action === 'inspect_unknown_submission' &&
          (Boolean(run.providerBinding) ||
            run.mediaKind === 'audio' ||
            callbacks.canRecoverLocalOutput?.(run) === true))
      if (safeToSchedule) await callbacks.schedule(run, 'recovery')
      return { run, action, scheduled: safeToSchedule }
    }),
  )
}

export const recoverGenerationApplicationOnStartup = async (
  dependencies: GenerationApplicationServiceDependencies,
  queries: Pick<GenerationQueryService, 'getArtifacts' | 'getRun'>,
  callbacks: StartupRecoveryCallbacks,
  options: GenerationStartupRecoveryOptions = {},
): Promise<readonly GenerationRecoveryResult[]> => {
  await reconcileCommittedGenerationMaterializations(dependencies, queries.getRun, queries.getArtifacts)
  return recoverGenerationRunsOnStartup(dependencies, callbacks, options)
}

export const preserveRecoverableReconcileInterruption = async (
  error: unknown,
  run: GenerationRun,
  dependencies: Pick<GenerationApplicationServiceDependencies, 'unitOfWork' | 'clock' | 'ids'>,
): Promise<boolean> => {
  const interruption = recoverableReconcileInterruption(error)
  if (!interruption) return false
  await dependencies.unitOfWork.transact(run.workflowId, async (unitOfWork) => {
    const current = await requireExpectedGenerationRun(unitOfWork, run.id, run.revision)
    if (isTerminalGenerationRun(current)) return
    await unitOfWork.appendEvents([
      createGenerationRunEvent(
        {
          workflowId: current.workflowId,
          nodeId: current.nodeId,
          runId: current.id,
          type: 'run.retry_scheduled',
          revision: current.revision,
          payload: { reason: interruption, retryPolicy: 'startup_recovery' },
        },
        dependencies,
      ),
    ])
  })
  return true
}
