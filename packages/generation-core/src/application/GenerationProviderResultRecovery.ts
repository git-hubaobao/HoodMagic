import {
  createAcceptedGenerationRun,
  createGenerationRunEvent,
  type GenerationRun,
  generationCommandFingerprint,
  isTerminalGenerationRun,
  type JsonObject,
  type ReconcileGenerationResultCommand,
  type StartGenerationCommand,
  validateGenerationCommand,
} from '../domain'
import type { GenerationUnitOfWork, NodeRunCursor } from '../repositories'
import {
  GenerationApplicationError,
  type GenerationApplicationServiceDependencies,
} from './GenerationApplicationContracts'
import { type GenerationQueryService, GenerationRunNotFoundError } from './GenerationQueryService'

export { applyGenerationReconcileResult } from './GenerationReconcileResultProjection'

const providerResultRecheckErrorCodes = new Set([
  'video_generation_reconciliation_failed',
  'video_provider_contract_invalid',
  'video_provider_output_missing',
  'video_provider_reconcile_failed',
  'video_provider_reconcile_timeout',
])

export const isProviderResultRecoveryRun = (run: GenerationRun): boolean =>
  run.submittedBy === 'recovery' && run.retryMode === 'same_snapshot' && Boolean(run.retrySourceRunId)

const isReusableRecovery = (run: GenerationRun, sourceRunId: string): boolean =>
  isProviderResultRecoveryRun(run) &&
  run.retrySourceRunId === sourceRunId &&
  (!isTerminalGenerationRun(run) || run.status === 'succeeded')

const scanNodeRecoveries = async (
  unitOfWork: GenerationUnitOfWork,
  source: GenerationRun,
): Promise<Readonly<{ nextSubmissionSequence: number; reusable?: GenerationRun }>> => {
  let cursor: NodeRunCursor | undefined
  let maximum = -1
  let reusable: GenerationRun | undefined
  const observed = new Set<string>()
  do {
    const page = await unitOfWork.listNodeRuns(source.workflowId, source.nodeId, cursor)
    for (const run of page.items) {
      maximum = Math.max(maximum, run.submissionSequence)
      if (isReusableRecovery(run, source.id) && (!reusable || run.submissionSequence > reusable.submissionSequence)) {
        reusable = run
      }
    }
    cursor = page.nextCursor
    if (cursor) {
      const key = `${cursor.submissionSequence}\u0000${cursor.runId}`
      if (observed.has(key)) {
        throw new GenerationApplicationError(
          'provider_reconcile_recovery_ineligible',
          'Provider-result recovery run pagination repeated a cursor.',
        )
      }
      observed.add(key)
    }
  } while (cursor)
  return { nextSubmissionSequence: maximum + 1, ...(reusable ? { reusable } : {}) }
}

const recoveryStartCommand = (
  command: ReconcileGenerationResultCommand,
  source: GenerationRun,
): StartGenerationCommand => ({
  type: 'start_generation',
  commandId: command.commandId,
  workflowId: source.workflowId,
  nodeId: source.nodeId,
  mediaKind: source.mediaKind,
  ...(source.owner ? { owner: source.owner } : {}),
  inputSnapshot: source.inputSnapshot,
  configurationSnapshot: source.configurationSnapshot,
  ...(source.graphSnapshot ? { graphSnapshot: source.graphSnapshot } : {}),
  retryMode: 'same_snapshot',
  retrySourceRunId: source.id,
  submittedBy: 'recovery',
  expectedNodeRevision: source.expectedNodeRevision,
})

const assertRecoveryEligible = (source: GenerationRun): void => {
  if (source.mediaKind === 'text' && source.status === 'failed' && source.error?.recoveryAvailable === true && source.artifactIds.length === 0) return
  if (
    source.mediaKind === 'audio' &&
    source.status === 'failed' &&
    source.error?.recoveryAvailable === true &&
    source.artifactIds.length === 0
  )
    return
  if (
    source.mediaKind !== 'video' ||
    source.status !== 'failed' ||
    !source.providerBinding ||
    source.artifactIds.length > 0 ||
    !source.error ||
    !providerResultRecheckErrorCodes.has(source.error.code)
  ) {
    throw new GenerationApplicationError(
      'provider_reconcile_recovery_ineligible',
      `Run ${source.id} is not eligible for provider-result reconciliation.`,
    )
  }
}

export const reconcileGenerationProviderResult = async (
  command: ReconcileGenerationResultCommand,
  queries: GenerationQueryService,
  dependencies: GenerationApplicationServiceDependencies,
  schedule: (run: GenerationRun) => Promise<void>,
): Promise<GenerationRun> => {
  validateGenerationCommand(command)
  const requestedSource = await queries.requireRun(command.sourceRunId)
  // An ordinary retry owns a new provider request and its own durable receipt.
  // Only a local recovery run points back to the receipt that it materializes.
  const source = isProviderResultRecoveryRun(requestedSource) && requestedSource.retrySourceRunId
    ? await queries.requireRun(requestedSource.retrySourceRunId)
    : requestedSource
  assertRecoveryEligible(source)
  if (source.mediaKind === 'text' && await dependencies.executors.text?.hasLocalOutput?.(source) !== true) {
    throw new GenerationApplicationError('provider_reconcile_recovery_ineligible', 'No complete local text checkpoint is available. No provider request was made.')
  }

  const start = recoveryStartCommand(command, source)
  validateGenerationCommand(start)
  const fingerprint = generationCommandFingerprint(command)
  const accepted = await dependencies.unitOfWork.transact(source.workflowId, async (unitOfWork) => {
    if (source.mediaKind !== 'audio' && source.mediaKind !== 'text' && !(await unitOfWork.getProviderTaskRoutingSnapshot(source.id))) {
      throw new GenerationApplicationError(
        'provider_reconcile_recovery_ineligible',
        `Run ${source.id} has no durable provider route.`,
      )
    }
    const scan = await scanNodeRecoveries(unitOfWork, source)
    const candidate =
      scan.reusable ??
      Object.freeze({
        ...createAcceptedGenerationRun(start, scan.nextSubmissionSequence, dependencies),
        commandFingerprint: fingerprint,
      })
    const claimedAt = scan.reusable ? dependencies.clock.now() : candidate.acceptedAt
    const decision = await unitOfWork.claimCommand({
      commandId: command.commandId,
      fingerprint,
      runId: candidate.id,
      claimedAt,
    })
    if (decision.kind === 'conflict') throw decision.error
    if (decision.kind === 'replay') {
      const existing = await unitOfWork.getRun(decision.runId)
      if (!existing) throw new GenerationRunNotFoundError(decision.runId)
      return existing
    }

    const event = (run: GenerationRun, type: 'command.claimed' | 'run.accepted', payload: JsonObject) =>
      createGenerationRunEvent(
        { workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, type, revision: run.revision, payload },
        dependencies,
      )
    if (scan.reusable) {
      await unitOfWork.appendEvents([event(candidate, 'command.claimed', { commandId: command.commandId })])
      return candidate
    }

    await unitOfWork.insertRun(candidate)
    const events = [
      event(candidate, 'command.claimed', { commandId: command.commandId }),
      event(candidate, 'run.accepted', { mediaKind: candidate.mediaKind, submittedBy: candidate.submittedBy }),
    ]
    let current = candidate
    for (const status of ['preparing', 'prepared', 'submitting', 'queued'] as const) {
      current = await unitOfWork.transitionRun(current.id, current.revision, {
        type: 'advance',
        status,
        at: dependencies.clock.now(),
      })
      events.push(
        createGenerationRunEvent(
          {
            workflowId: current.workflowId,
            nodeId: current.nodeId,
            runId: current.id,
            type: 'run.status_changed',
            revision: current.revision,
            payload: { status },
          },
          dependencies,
        ),
      )
    }
    await unitOfWork.appendEvents(events)
    return current
  })
  if (!isTerminalGenerationRun(accepted)) await schedule(accepted)
  return accepted
}
