import { reduceCanvasOperations, remapCanvasOperationNodeIdentities, type CanvasCommandEnvelope,
  type CanvasCommandResult, type CanvasOperation, type WorkflowDocument } from '@hoodmagic/video-core'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import type { CreativeRecord } from '../../../shared/creative/contracts'
import { projectNativeChatCanvasResult } from '../../creative/tools/NativeChatCanvasResultSchemas'
import { creativeFingerprint } from '../../creative/CreativeStore'
import type { HarnessWork } from '../../creative/runtime/HarnessScheduler'
import { canvasCommandFingerprint } from '../../workflows/canvasCommandFingerprint'
import type { WorkerHistoryValue } from './ProjectFileWorkerHistory'

export const workerInvalid = () => new Error('Unsupported, pending or inconsistent Canvas worker history. The previous checkpoint was not replaced.')
type Operations = ReadonlyMap<string, CreativeRecord>
type Result = NonNullable<WorkerHistoryValue['result']>

// Text guard counters are intentionally monotonic even across an exact undo.
// Compare the editable graph, not its journal, timestamps or server counters.
function graph(w: WorkflowDocument) {
  const nodes = w.nodes.map(n => {
    if (n.type !== 'text_generation') return n
    const { documentGuard: _guard, ...data } = n.data
    return { ...n, data }
  })
  return { nodes, edges: w.edges, groups: w.groups ?? [], archivedEdges: w.archivedEdges ?? [] }
}

/** The owner claim precedes native dispatch. It proves neither publication nor
 * reversal. Demand the exact semantic record AND its native command ledger entry. */
function publication(work: HarnessWork, operations: Operations, operationId: string, sourceOperationId?: string) {
  const grant = work.canvasGrant!, action = sourceOperationId ? 'undo' : 'apply'
  const scope = { projectId: work.projectId, sessionId: work.sessionId, workItemId: work.id, operationId }
  const v = operations.get(`canvas-history-${creativeFingerprint(operationId)}`)?.value
  const command = v?.command as CanvasCommandEnvelope, inverse = v?.inverse as readonly CanvasOperation[]
  const before = v?.before as WorkflowDocument, result = v?.result as CanvasCommandResult
  const revision = grant.workflowRevision + (sourceOperationId ? 1 : 0)
  if (!v || v.kind !== 'canvas_semantic_history' || v.phase !== 'canvas_applied' || v.action !== action || v.sourceOperationId !== sourceOperationId ||
      v.dispatchState !== 'dispatch_started' || v.protocolVersion !== 1 || v.canvasWorkItemId !== grant.boardId || !same(v.scope, scope) ||
      command?.commandId !== operationId || command.workflowId !== grant.workflowId || command.expectedGraphRevision !== revision ||
      v.fingerprint !== creativeFingerprint({ command, scope, action, sourceOperationId }) || v.payloadFingerprint !== canvasCommandFingerprint(command) ||
      !Array.isArray(inverse) || !inverse.length || before?.id !== grant.workflowId || before.revision !== revision ||
      before.appliedCanvasCommands?.some(r => r.commandId === operationId) || result?.commandId !== operationId || result.graphRevision !== revision + 1 ||
      result.workflow?.id !== grant.workflowId || result.workflow.projectId !== before.projectId || result.workflow.revision !== result.graphRevision ||
      !Array.isArray(result.changedNodeIds) || !Array.isArray(result.changedEdgeIds) || !Array.isArray(result.nodeIdentityAssignments)) throw workerInvalid()
  const records = result.workflow.appliedCanvasCommands?.filter(r => r.commandId === operationId)
  const native = records?.[0]
  if (records?.length !== 1 || !native || native !== result.workflow.appliedCanvasCommands?.at(-1) || native.payloadFingerprint !== v.payloadFingerprint ||
      native.graphRevision !== result.graphRevision || !same(native.changedNodeIds, result.changedNodeIds) || !same(native.changedEdgeIds, result.changedEdgeIds) ||
      !same(native.nodeIdentityAssignments ?? [], result.nodeIdentityAssignments)) throw workerInvalid()
  return { result, before, command, inverse, native }
}

export function verifiedWorkerResult(work: HarnessWork, operations: Operations, batch: string, reported: CanvasCommandResult, rollback: unknown): Result {
  const applied = publication(work, operations, batch), { result } = applied
  if (!same(projectNativeChatCanvasResult('canvas_apply', result), reported)) throw workerInvalid()
  const nodes = result.changedNodeIds.map(id => ({ kind: 'canvas_node' as const, parentId: work.canvasGrant!.workflowId, id }))
  const edges = result.changedEdgeIds.map(id => ({ id }))
  const summary = { operationId: batch, graphRevision: result.graphRevision, nodes, edges }
  if (rollback === undefined) return summary
  if (work.state !== 'succeeded' || typeof rollback !== 'string' || !/^canvas-rollback-[a-f0-9]{64}$/u.test(rollback) || rollback === batch) throw workerInvalid()
  const undo = publication(work, operations, rollback, batch)
  if (!same(undo.before, result.workflow) || !same(undo.command.operations, applied.inverse) || undo.result.nodeIdentityAssignments.length ||
      !same(undo.result.workflow.appliedCanvasCommands?.at(-2), applied.native) || !same(graph(undo.result.workflow), graph(applied.before))) throw workerInvalid()
  // Pure in-memory reductions only. No persistence, command dispatch or runtime.
  for (const step of [applied, undo]) {
    const ops = remapCanvasOperationNodeIdentities(step.command.operations, step.result.nodeIdentityAssignments)
    const reduced = reduceCanvasOperations(step.before, ops)
    if (!same(reduced.changedNodeIds, step.result.changedNodeIds) || !same(reduced.changedEdgeIds, step.result.changedEdgeIds) ||
        !same(graph(reduced.workflow), graph(step.result.workflow))) throw workerInvalid()
  }
  const removedNodes = nodes.filter(n => !applied.before.nodes.some(old => old.id === n.id)).map(({ id }) => ({ id }))
  if (removedNodes.length === 4) {
    const shots=work.canvasGrant?.shots?.command
    const [source,...targets]=removedNodes
    const attached=result.workflow.nodes.find(n=>n.id===source?.id)
    if (!shots?.attachSource || attached?.type!=='storyboard_source' || attached.data.bookId!==shots.bookId ||
        attached.data.rowScope.kind!=='selected' || !same(attached.data.rowScope.rowIds,shots.shots.map(s=>s.rowId)) ||
        !targets.every(({id},i)=>result.workflow.nodes.some(n=>n.id===id && n.type==='video_generation') &&
          result.workflow.edges.some(e=>e.sourceNodeId===attached.id && e.targetNodeId===id && e.binding?.mode==='storyboard_row' &&
            e.binding.bookId===shots.bookId && e.binding.rowId===shots.shots[i]?.rowId))) throw workerInvalid()
  }
  const removedEdges = edges.filter(e => !applied.before.edges.some(old => old.id === e.id))
  if (removedNodes.some(n => !result.workflow.nodes.some(x => x.id === n.id) || !undo.result.changedNodeIds.includes(n.id)) ||
      removedEdges.some(e => !result.workflow.edges.some(x => x.id === e.id) || !undo.result.changedEdgeIds.includes(e.id))) throw workerInvalid()
  return { ...summary, nodes: nodes.filter(n => !removedNodes.some(r => r.id === n.id)), edges: edges.filter(e => !removedEdges.includes(e)),
    rollback: { operationId: rollback, graphRevision: undo.result.graphRevision, removedNodes, removedEdges } }
}
