import { normalizeWorkflowGroups, type WorkflowDocument } from '@hoodmagic/video-core'

import type { CanvasDeleteCommand } from '../../../workflow/canvasCommandModel'
import { removeWorkflowEdges, removeWorkflowNode } from '../../../workflow/canvasModel'
import {
  type CommitCanvasDocument,
  disconnectCanvasEdges,
  exactCanvasOperationBatch,
  removeCanvasNodes,
  replaceCanvasGroups,
  replaceCanvasEdges,
  replaceCanvasNodes,
} from './canvasSemanticOperations'

type ExecuteCanvasSemanticDeleteOptions = Readonly<{
  command: CanvasDeleteCommand
  commitDocument: CommitCanvasDocument
  confirmNodeRemoval?: (nodeIds: ReadonlySet<string>) => boolean
  selectedEdgeIds: ReadonlySet<string>
  selectedNodeIds: ReadonlySet<string>
  workflow: WorkflowDocument
}>

export const executeCanvasSemanticDelete = ({
  command,
  commitDocument,
  confirmNodeRemoval,
  selectedEdgeIds,
  selectedNodeIds,
  workflow,
}: ExecuteCanvasSemanticDeleteOptions): boolean => {
  const nodeIds =
    command.type === 'delete-node'
      ? new Set(workflow.nodes.some((node) => node.id === command.nodeId) ? [command.nodeId] : [])
      : command.type === 'delete-selection'
        ? new Set([...selectedNodeIds].filter((id) => workflow.nodes.some((node) => node.id === id)))
        : new Set<string>()
  const edgeIds =
    command.type === 'delete-edge'
      ? workflow.edges.some((edge) => edge.id === command.edgeId)
        ? [command.edgeId]
        : []
      : command.type === 'delete-selection'
        ? [...selectedEdgeIds].filter((id) => workflow.edges.some((edge) => edge.id === id))
        : []
  if (nodeIds.size === 0 && edgeIds.length === 0) return false
  if (nodeIds.size > 0 && confirmNodeRemoval?.(nodeIds) === false) return false

  // remove_nodes owns its incident edges (and their inverse). Disconnect only
  // separately selected edges that survive that operation, exactly once.
  const independentEdgeIds = edgeIds.filter((id) => {
    const edge = workflow.edges.find((candidate) => candidate.id === id)
    return edge && !nodeIds.has(edge.sourceNodeId) && !nodeIds.has(edge.targetNodeId)
  })

  let next = workflow
  for (const nodeId of nodeIds) next = removeWorkflowNode(next, nodeId)
  next = removeWorkflowEdges(next, edgeIds)
  const groupMemberWasRemoved = [...nodeIds].some((nodeId) =>
    Boolean(workflow.nodes.find((node) => node.id === nodeId)?.groupId),
  )
  if (groupMemberWasRemoved) next = normalizeWorkflowGroups(next)
  const replacementNodes = next.nodes.filter((node) => {
    const current = workflow.nodes.find((candidate) => candidate.id === node.id)
    return current !== undefined && JSON.stringify(current) !== JSON.stringify(node)
  })
  const replacementEdges = next.edges.filter((edge) => {
    const previous = workflow.edges.find((candidate) => candidate.id === edge.id)
    return previous && JSON.stringify(previous) !== JSON.stringify(edge)
  })
  const operations = [
    ...(nodeIds.size > 0 ? [removeCanvasNodes([...nodeIds])] : []),
    ...(replacementNodes.length > 0 ? [replaceCanvasNodes(replacementNodes)] : []),
    ...(independentEdgeIds.length > 0 ? [disconnectCanvasEdges(independentEdgeIds)] : []),
    ...(replacementEdges.length > 0 ? [replaceCanvasEdges(replacementEdges)] : []),
    ...(groupMemberWasRemoved ? [replaceCanvasGroups(next.groups ?? [])] : []),
  ]
  return commitDocument(next, exactCanvasOperationBatch(workflow, next, operations))
}
