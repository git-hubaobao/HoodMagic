import {
  invertCanvasOperations, reduceCanvasOperations,
  type CanvasOperation, type WorkflowDocument, type WorkflowEdge, type WorkflowNode,
} from '@hoodmagic/video-core'
import type { ChatResultCanvasTransferredEvent } from '../../../../../shared/ipc/chatResultCanvasTransfer'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'
import { sameCanvasValue } from '../application/canvasOperationDerivation'

export type PendingTransferHistory = Readonly<{
  history: WorkflowHistory
  integratedOperationIds: readonly string[]
  conflicts: readonly Readonly<{ operationId: string; error: Error }>[]
}>
const incidentEdges = (workflow: WorkflowDocument, nodeId: string): readonly WorkflowEdge[] =>
  workflow.edges.filter((edge) => edge.sourceNodeId === nodeId || edge.targetNodeId === nodeId)
const sortedEdges = (edges: readonly WorkflowEdge[]) => [...edges].sort((left, right) => left.id.localeCompare(right.id))

/**
 * Main conversion replaces the legacy node and rewrites existing outgoing
 * handle/binding fields only. The later frozen publication is not that patch:
 * it may also contain independent additions/deletions/endpoint/order changes.
 * Live integration has already merged dirty intent; dormant recovery validates
 * the target against the publication before calling this same inverse helper.
 */
export function deriveCanvasTransferInverse(
  present: WorkflowDocument, event: ChatResultCanvasTransferredEvent,
): CanvasOperation[] {
  const { receipt, beforeWorkflow, workflow } = event
  const currentNode = present.nodes.find((node) => node.id === receipt.nodeId)
  const publishedNode = workflow.nodes.find((node) => node.id === receipt.nodeId)
  const oldNode = beforeWorkflow.nodes.find((node) => node.id === receipt.nodeId)
  if (!currentNode || !publishedNode)
    throw new Error('Stale workflow revision: Canvas transfer result node is missing.')
  if (receipt.conversion !== true) {
    if (oldNode) throw new Error('Stale workflow revision: an addition cannot replace an existing node.')
    return [{ type: 'remove_nodes', nodeIds: [receipt.nodeId] }]
  }
  if (!oldNode) throw new Error('Stale workflow revision: the original converted node is missing.')
  const sourceHandle = publishedNode.type === 'image_generation' ? 'image'
    : publishedNode.type === 'video_generation' ? 'video'
    : publishedNode.type === 'audio_generation' ? 'audio' : undefined
  if (!sourceHandle || currentNode.type !== publishedNode.type)
    throw new Error('Stale workflow revision: the converted node type changed.')
  const restoredNode: WorkflowNode = {
    ...structuredClone(oldNode), position: structuredClone(currentNode.position),
  }
  if (currentNode.groupId !== undefined) restoredNode.groupId = currentNode.groupId
  else delete restoredNode.groupId
  const convertedBinding = { mode: 'follow_active', sourceNodeId: receipt.nodeId }
  const edges: WorkflowEdge[] = []
  for (const oldEdge of beforeWorkflow.edges.filter((edge) => edge.sourceNodeId === receipt.nodeId)) {
    const published = workflow.edges.find((edge) => edge.id === oldEdge.id)
    const current = present.edges.find((edge) => edge.id === oldEdge.id)
    // Deleted/retargeted edges and connections added during publication are not
    // part of the conversion. Leave them as the remote/local author intended.
    if (!published || !current || current.sourceNodeId !== receipt.nodeId) continue
    const restored = structuredClone(current)
    if (oldEdge.sourceHandle !== sourceHandle && published.sourceHandle === sourceHandle && current.sourceHandle === sourceHandle)
      restored.sourceHandle = oldEdge.sourceHandle
    if (!sameCanvasValue(oldEdge.binding, convertedBinding) &&
      sameCanvasValue(published.binding, convertedBinding) && sameCanvasValue(current.binding, convertedBinding)) {
      if (oldEdge.binding !== undefined) restored.binding = structuredClone(oldEdge.binding)
      else delete restored.binding
    }
    if (!sameCanvasValue(restored, current)) edges.push(restored)
  }
  return [
    { type: 'replace_nodes', nodes: [restoredNode] },
    ...(edges.length ? [{ type: 'replace_edges' as const, edges }] : []),
  ]
}

/** Reverse only this published semantic patch against today's graph, never replay an old whole document. */
function reverseTransfer(current: WorkflowDocument, event: ChatResultCanvasTransferredEvent): readonly CanvasOperation[] {
  const { receipt, beforeWorkflow, workflow } = event
  if (current.id !== receipt.workflowId || current.projectId !== receipt.targetWorkspaceItemId ||
    beforeWorkflow.id !== current.id || workflow.id !== current.id ||
    beforeWorkflow.projectId !== current.projectId || workflow.projectId !== current.projectId)
    throw new Error('Stale workflow revision: Canvas transfer owner mismatch.')
  const node = workflow.nodes.find((candidate) => candidate.id === receipt.nodeId)
  const currentNode = current.nodes.find((candidate) => candidate.id === receipt.nodeId)
  if (!node || !sameCanvasValue(currentNode, node))
    throw new Error('Stale workflow revision: the transferred node changed before History recovery.')
  const newEdges = incidentEdges(workflow, receipt.nodeId)
  if (!sameCanvasValue(sortedEdges(incidentEdges(current, receipt.nodeId)), sortedEdges(newEdges)))
    throw new Error('Stale workflow revision: a transferred node connection changed before History recovery.')
  return deriveCanvasTransferInverse(current, event)
}

/**
 * Pure preview for first load/receipt replay. Reverse in publication order,
 * then use the existing commitHistory batches to rebuild one entry per event.
 * Current metadata, viewport and every unrelated graph change remain intact.
 * Consumption happens only after React commits the returned History.
 */
export function previewPendingCanvasTransferHistory(
  history: WorkflowHistory,
  events: readonly ChatResultCanvasTransferredEvent[],
): PendingTransferHistory {
  const unique = new Map(events.filter((event) =>
    event.receipt.workflowId === history.present.id && event.workflow.revision <= history.present.revision,
  ).map((event) => [event.receipt.operationId, event]))
  const ordered = [...unique.values()].sort((left, right) => left.workflow.revision - right.workflow.revision)
  const steps: Array<{ event: ChatResultCanvasTransferredEvent; after: WorkflowDocument; forward: readonly CanvasOperation[] }> = []
  const conflicts: Array<{ operationId: string; error: Error }> = []
  let before = history.present
  for (const event of [...ordered].reverse()) {
    try {
      const reverse = reverseTransfer(before, event)
      const forward = invertCanvasOperations(before, reverse)
      steps.unshift({ event, after: before, forward })
      before = reduceCanvasOperations(before, reverse).workflow
    } catch (error) {
      conflicts.push({ operationId: event.receipt.operationId, error: error instanceof Error ? error : new Error('Canvas transfer History conflict.') })
    }
  }
  let next = { ...history, present: before }
  for (const step of steps) next = commitHistory(next, step.after, step.forward)
  return { history: next, integratedOperationIds: steps.map((step) => step.event.receipt.operationId), conflicts }
}
