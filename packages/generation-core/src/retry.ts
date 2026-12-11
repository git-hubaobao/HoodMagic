import { type RetryGenerationCommand, type StartGenerationCommand, validateGenerationCommand } from './commands'
import { GenerationDomainError } from './errors'
import type { GenerationRun } from './run'

export const compileRetryStartCommand = (
  retry: RetryGenerationCommand,
  sourceRun: GenerationRun,
): StartGenerationCommand => {
  if (sourceRun.configurationSnapshot.providerFinalizationSourceRunId !== undefined || sourceRun.configurationSnapshot.providerRegenerationSourceRunId !== undefined) {
    throw new GenerationDomainError('illegal_transition', 'An accepted provider auxiliary operation cannot be resubmitted. Reconcile its known provider task instead.')
  }
  if (!retry.commandId.trim()) {
    throw new GenerationDomainError('invalid_snapshot', 'commandId must be non-empty.')
  }
  if (retry.sourceRunId !== sourceRun.id) {
    throw new GenerationDomainError('command_conflict', 'Retry sourceRunId does not match the loaded source run.')
  }
  if (!['cancelled', 'failed', 'interrupted', 'succeeded'].includes(sourceRun.status)) {
    throw new GenerationDomainError('illegal_transition', 'Only a terminal source run can be retried.')
  }
  if (retry.mode === 'same_snapshot' && !sourceRun.graphSnapshot && sourceRun.owner?.kind !== 'chat') {
    throw new GenerationDomainError(
      'invalid_snapshot',
      'A same-snapshot retry requires the source run to contain an accepted graph snapshot.',
    )
  }
  const start: StartGenerationCommand = {
    type: 'start_generation',
    commandId: retry.commandId,
    workflowId: sourceRun.workflowId,
    nodeId: sourceRun.nodeId,
    mediaKind: sourceRun.mediaKind,
    ...(sourceRun.owner ? { owner: sourceRun.owner } : {}),
    inputSnapshot: retry.mode === 'same_snapshot' ? sourceRun.inputSnapshot : retry.inputSnapshot,
    configurationSnapshot:
      retry.mode === 'same_snapshot' ? sourceRun.configurationSnapshot : retry.configurationSnapshot,
    ...(retry.mode === 'same_snapshot' && sourceRun.graphSnapshot ? { graphSnapshot: sourceRun.graphSnapshot } : {}),
    retryMode: retry.mode,
    retrySourceRunId: sourceRun.id,
    submittedBy: 'retry',
    expectedNodeRevision: retry.mode === 'same_snapshot' ? sourceRun.expectedNodeRevision : retry.expectedNodeRevision,
  }
  validateGenerationCommand(start)
  return Object.freeze(start)
}
