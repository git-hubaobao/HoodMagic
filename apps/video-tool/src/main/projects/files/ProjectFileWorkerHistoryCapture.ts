import type { CanvasCommandResult } from '@hoodmagic/video-core'
import type { CreativeRecord } from '../../../shared/creative/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { creativeFingerprint } from '../../creative/CreativeStore'
import { runtimeDeliveryReceipt } from '../../creative/CreativeInputDeliveryAssessment'
import type { HarnessWork } from '../../creative/runtime/HarnessScheduler'
import type { WorkerHistoryValue } from './ProjectFileWorkerHistory'

import { verifiedWorkerResult, workerInvalid } from './ProjectFileWorkerHistoryProof'
export { workerInvalid }
export const workerReasons = ['delivery_check_failed','goal_conditions_incomplete','runtime_reported_error','runtime_no_progress_stopped','cancelled_before_submission'] as const
type Operations = ReadonlyMap<string, CreativeRecord>
type Summary = Omit<WorkerHistoryValue, 'documentKind' | 'version' | 'foreignHistory' | 'replayable'>

// No command bodies, source graphs, permissions, runtime identities, error
// dumps, model profiles, or delivery payloads cross the file boundary.
export function workerProse(text: string) {
  return text.replace(/\bBearer\s+[^\s,;"']+|\bsk-[A-Za-z0-9_-]{12,}/giu, '[redacted]')
    .replace(/\b(?:api[_-]?key|authorization|access[_-]?token|password|secret)\b["']?\s*[:=]\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/giu, '[redacted]')
    .replace(/(?:\b[A-Za-z]:[\\/]|\\\\|file:\/\/)[^\n"']*/giu, '[local path omitted]')
}

function committedBatch(work: HarnessWork, owner: CreativeRecord['value'], operations: Operations, scoped: readonly CreativeRecord[]): Summary['result'] {
  const grant = work.canvasGrant!
  const receipts = work.deliveries
  if (!Array.isArray(receipts) || receipts.length > 1) throw workerInvalid()
  const batch = receipts[0]?.operationId
  const rollback = owner.canvasRollback
  if (rollback !== undefined && (!batch || typeof rollback !== 'string')) throw workerInvalid()
  for (const op of scoped) {
    const { phase, kind, tool } = op.value
    const scope = op.value.scope as CreativeToolScope
    if (scope.sessionId !== work.sessionId || scope.projectId !== work.projectId) throw workerInvalid()
    if (kind === 'canvas_semantic_history') {
      if (phase === 'canvas_rejected' && op.value.action === 'apply' && scope.operationId !== batch && scope.operationId !== rollback) continue
      if (phase !== 'canvas_applied' || !batch || (scope.operationId !== batch && scope.operationId !== rollback) ||
          op.id !== `canvas-history-${creativeFingerprint(scope.operationId)}`) throw workerInvalid()
    } else if (tool === 'canvas_apply') {
      if (phase !== 'rejected' && (phase !== 'completed' || op.id !== batch)) throw workerInvalid()
    } else if (tool || phase === 'reconciliation_required' || phase === 'executing') throw workerInvalid()
  }
  if (owner.canvasBatch !== undefined && owner.canvasBatch !== batch) {
    const rejected = typeof owner.canvasBatch === 'string' && operations.get(owner.canvasBatch)
    if (batch || !rejected || !scoped.includes(rejected) || rejected.value.tool !== 'canvas_apply' || rejected.value.phase !== 'rejected') throw workerInvalid()
  }
  if (!batch) {
    if (receipts.length || work.state === 'succeeded' || (owner.toolOperationIds !== undefined && (!Array.isArray(owner.toolOperationIds) || owner.toolOperationIds.length))) throw workerInvalid()
    return undefined
  }
  const journal = operations.get(batch)
  const receipt = journal?.value.receipt as CreativeToolReceipt | undefined
  const scope = journal?.value.scope as CreativeToolScope | undefined
  if (owner.canvasBatch !== batch || !Array.isArray(owner.toolOperationIds) || owner.toolOperationIds.length !== 1 || owner.toolOperationIds[0] !== batch ||
      journal?.value.tool !== 'canvas_apply' || journal.value.phase !== 'completed' || scope?.workItemId !== work.id || scope.operationId !== batch ||
      !receipt || receipt.tool !== 'canvas_apply' || receipt.phase !== 'completed' || receipt.operationId !== batch || receipt.projectId !== work.projectId ||
      receipt.sessionId !== work.sessionId || receipt.workItemId !== work.id || receipt.execution !== 'succeeded' || receipt.delivery !== 'ready' || receipt.effect !== 'committed' ||
      creativeFingerprint(runtimeDeliveryReceipt(receipt)) !== creativeFingerprint(receipts[0])) throw workerInvalid()
  return verifiedWorkerResult(work, operations, batch, receipt.result as CanvasCommandResult, rollback)
}

export function projectWorker(projectId: string, row: CreativeRecord, operations: Operations, scoped: readonly CreativeRecord[]): Summary {
  const work = row.value as HarnessWork, grant = work.canvasGrant, state = work.state
  if (row.kind !== 'work' || row.projectId !== projectId || work.id !== row.id || work.projectId !== projectId || work.role !== 'canvas' ||
      (state !== 'succeeded' && state !== 'failed' && state !== 'cancelled') || work.reviewRequired || work.parentWorkItemId || work.continuation ||
      !Array.isArray(work.dependsOn) || work.dependsOn.length || /unknown|reconcil|pending/i.test(work.error ?? '') ||
      (state === 'succeeded' && (work.error || (work.goalScope && work.goalAssessment?.complete !== true))) ||
      !grant || grant.projectId !== projectId || grant.workItemId !== row.id || grant.sessionId !== work.sessionId ||
      !Array.isArray(work.targetRefs) || work.targetRefs.length !== 1 || work.targetRefs[0] !== grant.boardId ||
      work.readVersions?.[grant.workflowId] !== grant.workflowRevision) throw workerInvalid()
  const parent = operations.get(grant.rootTurnId)?.value, owner = operations.get(`delegate-turn:${row.id}`)?.value
  const delegation = operations.get(row.id)?.value, receipt = delegation?.receipt as CreativeToolReceipt | undefined
  const scope = delegation?.scope as CreativeToolScope | undefined
  if (!delegation || delegation.phase !== 'completed' || delegation.tool !== 'harness_delegate' || scope?.projectId !== projectId || scope.sessionId !== work.sessionId ||
      scope.operationId !== work.id || scope.workItemId || receipt?.phase !== 'accepted' || receipt.tool !== 'harness_delegate' || receipt.operationId !== work.id ||
      receipt.sessionId !== work.sessionId || receipt.projectId !== projectId || (receipt.result as { workItemId?: string })?.workItemId !== work.id ||
      !parent || parent.sessionId !== work.sessionId || !['completed','failed','cancelled'].includes(String(parent.phase)) ||
      !owner || owner.kind !== 'canvas_worker' || owner.turnId !== grant.rootTurnId || owner.sessionId !== work.sessionId || owner.workItemId !== row.id ||
      owner.grantHash !== creativeFingerprint({ grant, objective: work.objective }) || owner.runtimeContinuationTurnId || owner.stopRequested) throw workerInvalid()
  const sidebar = parent.kind === 'canvas_parent_request'
  if (sidebar ? grant.rootTurnId !== `canvas-turn:${row.id}` || parent.boardId !== grant.boardId || parent.workItemId !== row.id || parent.text !== work.objective
    : parent.workItemId || !parent.frozenInput || !Array.isArray(parent.toolOperationIds) || !parent.toolOperationIds.includes(row.id)) throw workerInvalid()
  // A pre-dispatch cancellation/known refusal has no worker runtime reply.
  // An unconfirmed stop, in-flight input or stale answer must not be promoted.
  if (owner.phase === 'prepared') {
    if (state === 'succeeded' || owner.inputId || owner.canvasAnswer || owner.canvasBatch || work.deliveries?.length ||
        (state === 'cancelled' && (work.runtimeSessionId || work.error !== 'cancelled_before_submission'))) throw workerInvalid()
  } else if ((owner.phase !== 'completed' && !(owner.phase === 'failed' && state === 'failed') && !(owner.phase === 'cancelled' && state === 'cancelled')) ||
      !work.runtimeSessionId || owner.runtimeSessionId !== work.runtimeSessionId || owner.runtimeKey !== grant.runtimeKey || !work.inputId || owner.inputId !== work.inputId ||
      (owner.phase !== 'completed' && owner.canvasAnswer)) throw workerInvalid()
  const result = committedBatch(work, owner, operations, scoped)
  const reason = workerReasons.find(code => code === work.error)
  return { workItemId: work.id, parentId: grant.rootTurnId, parentKind: sidebar ? 'canvas' : 'conversation',
    ...(!sidebar ? { messageId: `user-${grant.rootTurnId}` } : {}), sessionId: work.sessionId,
    workspaceItemId: grant.boardId, workflowId: grant.workflowId, workflowRevision: grant.workflowRevision,
    objective: workerProse(work.objective), state, ...(reason ? { reason } : {}), ...(owner.canvasAnswer ? { answer: workerProse(owner.canvasAnswer as string) } : {}),
    ...(work.startedAt ? { startedAt: work.startedAt } : {}), ...(work.finishedAt ? { finishedAt: work.finishedAt } : {}), ...(result ? { result } : {}) }
}
