import type { CanvasIntentReceipt } from '../../../shared/creative/canvasIntent'
import type { CreativeRecord } from '../../../shared/creative/contracts'
import type { CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { creativeFingerprint } from '../../creative/CreativeStore'

const invalid = () => new Error('Unsupported or inconsistent Canvas action history.')
export const intentHistory = 'canvas_intent_history'

/** Never serialize a dispatch claim, preflight fingerprint, command, provider binding or locator. */
function summary(r: CanvasIntentReceipt, state: CanvasIntentReceipt['state']) {
  if (!r || !['image', 'video'].includes(r.kind) || !Array.isArray(r.sourceNodeIds) || r.sourceNodeIds.some(id => typeof id !== 'string') ||
      ![r.projectId, r.boardId, r.sessionId, r.workflowId, r.nodeId, r.operationId, r.prompt, r.modelLabel].every(v => typeof v === 'string') ||
      !Number.isSafeInteger(r.workflowRevision) || (r.videoMode !== undefined && !['reference','edit'].includes(r.videoMode))) throw invalid()
  return { projectId: r.projectId, boardId: r.boardId, sessionId: r.sessionId, workflowId: r.workflowId, nodeId: r.nodeId,
    operationId: r.operationId, workflowRevision: r.workflowRevision, kind: r.kind, prompt: r.prompt, modelLabel: r.modelLabel,
    sourceNodeIds: r.sourceNodeIds, ...(r.videoMode ? { videoMode: r.videoMode } : {}), state }
}

export function captureIntents(records: readonly CreativeRecord[], projections: Map<string, AtomicGenerationRuntimeProjection>): CreativeRecord[] {
  return records.filter(record => record.value.kind === 'canvas_intent' || record.value.documentKind === intentHistory).map(record => {
    const r = record.value.receipt as CanvasIntentReceipt
    const projection = projections.get(r.workflowId)
    if (!projection || record.projectId !== r.projectId) throw invalid()
    const run = projection.runs.find(run => run.id === r.runId || (record.kind === 'operation' && run.commandId === record.value.commandId))
    if (run && (run.nodeId !== r.nodeId || run.workflowId !== r.workflowId || run.mediaKind !== r.kind)) throw invalid()
    const state = run?.status === 'succeeded' || run?.status === 'failed' || run?.status === 'cancelled' ? run.status
      : r.state === 'ready' || r.state === 'rejected' ? 'rejected' : 'unknown'
    const id = record.kind === 'document' ? record.id : `history-${creativeFingerprint(record.id)}`
    return { ...record, kind: 'document', id, value: { documentKind: intentHistory, foreignHistory: true, receipt: summary(r, state),
      ...(run ? { submissionSequence: run.submissionSequence } : {}) } }
  })
}

export function validateIntent(record: CreativeRecord, payload: CreativeArchivePayload) {
  const r = record.value.receipt as CanvasIntentReceipt, sequence = record.value.submissionSequence
  if (!r || !['unknown', 'succeeded', 'failed', 'cancelled', 'rejected'].includes(r.state) || r.projectId !== payload.project.sourceId ||
      // A task records the board creator, not the only conversation allowed to address it.
      !payload.sessions.some(s => s.kind === 'session' && s.id === r.sessionId && s.projectId === r.projectId && s.value.role === 'primary') ||
      !payload.tasks.some(t => t.kind === 'canvas' && t.workspaceItemId === r.boardId && t.sourceWorkflowId === r.workflowId) ||
      (sequence !== undefined && !Number.isSafeInteger(sequence)) || creativeFingerprint(summary(r, r.state)) !== creativeFingerprint(r)) throw invalid()
}

/** Only bind immutable imported generations; a historical record is not an operation journal. */
export function restoreIntent(record: CreativeRecord, projections: Map<string, AtomicGenerationRuntimeProjection>) {
  const r = record.value.receipt as CanvasIntentReceipt
  const projection = projections.get(r.workflowId)
  const run = projection?.runs.find(item => item.nodeId === r.nodeId && item.mediaKind === r.kind && item.submissionSequence === record.value.submissionSequence && item.purpose === 'result_transfer')
  const outputRefs = run ? projection!.artifacts.filter(a => a.runId === run.id && a.nodeId === r.nodeId && a.mediaKind === r.kind && a.availability === 'available')
    .map(a => ({ runId: run.id, artifactId: a.id, outputIndex: a.outputIndex })) : []
  if (r.state === 'succeeded' && (!run || !outputRefs.length)) throw invalid()
  const receipt: CanvasIntentReceipt = { ...summary(r, r.state), scopeId: r.projectId, ...(run ? { runId: run.id } : {}), outputRefs, diagnostics: [] }
  return { documentKind: intentHistory, foreignHistory: true, executable: false, receipt }
}
