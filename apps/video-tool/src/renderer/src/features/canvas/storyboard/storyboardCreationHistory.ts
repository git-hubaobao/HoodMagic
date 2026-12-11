import { reduceCanvasOperations, type CanvasOperation, type WorkflowDocument } from '@hoodmagic/video-core'
import type { StoryboardCanvasCreationReceipt } from '../../../../../shared/workbench/canvasStoryboardCreationContracts'
import { commitHistory, type WorkflowHistory } from '../../../workflow/history'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import { sameCanvasValue } from '../application/canvasOperationDerivation'
import type { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { mergeCanvasPublication } from '../hooks/canvasTransferHistory'

/** Validate before rebasing any deferred edits or acknowledging a document. */
export function assertCurrentStoryboardPublication(acknowledged: WorkflowDocument, publication: WorkflowDocument): void {
  if (acknowledged.id !== publication.id || acknowledged.projectId !== publication.projectId)
    throw Error('storyboard_canvas_owner_mismatch')
  if (publication.revision < acknowledged.revision ||
      (publication.revision === acknowledged.revision && !sameCanvasValue(acknowledged, publication)))
    throw Error('storyboard_canvas_local_merge_conflict')
}

/** A document event can acknowledge this publication before its IPC reply. */
export function acceptStoryboardCreationPublication(
  autosave: Pick<WorkflowAutosaveQueue, 'acceptRemote' | 'getAcknowledgedWorkflow'>,
  publication: WorkflowDocument,
): boolean {
  const acknowledged = autosave.getAcknowledgedWorkflow()
  assertCurrentStoryboardPublication(acknowledged, publication)
  if (autosave.acceptRemote(publication)) return true
  // false means no newer revision was accepted. Only the identical already
  // acknowledged publication is safe; an older or conflicting graph is not.
  const current = autosave.getAcknowledgedWorkflow()
  if (current.revision !== publication.revision || !sameCanvasValue(current, publication))
    throw Error('storyboard_canvas_local_merge_conflict')
  return false
}

export function integrateStoryboardCreationHistory(
  history: WorkflowHistory, acknowledged: WorkflowDocument, publication: WorkflowDocument,
  receipt: StoryboardCanvasCreationReceipt, alreadyIntegrated: boolean, workspaceItemId: string,
): { history: WorkflowHistory; operationsToSave: readonly CanvasOperation[] } {
  if (receipt.workspaceItemId !== workspaceItemId || [history.present, acknowledged, publication].some(workflow =>
    workflow.id !== receipt.workflowId || workflow.projectId !== acknowledged.projectId))
    throw Error('storyboard_canvas_owner_mismatch')
  const present = mergeCanvasPublication(acknowledged, history.present, publication)
  const node = present.nodes.find(item => item.id === receipt.nodeId)
  if (node && (node.type !== 'storyboard_source' || node.data.bookId !== receipt.bookId))
    throw Error('storyboard_canvas_receipt_mismatch')
  let next = { ...history, present }
  // A late/duplicate receipt never resurrects a node removed after publication.
  if (!alreadyIntegrated && node && publication.nodes.some(item => item.id === node.id)) {
    const attached = present.edges.filter(edge => edge.sourceNodeId === node.id || edge.targetNodeId === node.id)
    const inverse: CanvasOperation[] = [
      ...(attached.length ? [{ type: 'disconnect_edges' as const, edgeIds: attached.map(edge => edge.id) }] : []),
      { type: 'remove_nodes', nodeIds: [node.id] },
    ]
    const before = reduceCanvasOperations(present, inverse).workflow
    const forward: CanvasOperation[] = [
      { type: 'restore_nodes', nodes: [node], insertAt: present.nodes.findIndex(item => item.id === node.id) },
      ...(attached.length ? [{ type: 'connect_edges' as const, edges: attached }] : []),
    ]
    next = commitHistory({ ...history, present: before }, present, forward)
  }
  return { history: next, operationsToSave: deriveCanvasOperations(publication, present) }
}
