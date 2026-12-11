import type {
  CanvasOperation,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowGroup,
  WorkflowNode,
  WorkflowPosition,
  WorkflowFrameInputs,
} from '@hoodmagic/video-core'

export { synchronizeCanvasAuthoritativeWorkflow } from './canvasAuthoritativeWorkflowMutation'

import { reduceCanvasOperations, resolveWorkflowGroups } from '@hoodmagic/video-core'

export type CommitCanvasDocument<Result = boolean> = (
  workflow: WorkflowDocument,
  operations: readonly CanvasOperation[],
) => Result

export const addCanvasNodes = (nodes: readonly WorkflowNode[]): CanvasOperation => ({
  type: 'add_nodes',
  nodes,
})

export const removeCanvasNodes = (nodeIds: readonly string[]): CanvasOperation => ({
  type: 'remove_nodes',
  nodeIds,
})

export const moveCanvasNodes = (positions: Readonly<Record<string, WorkflowPosition>>): CanvasOperation => ({
  type: 'move_nodes',
  positions,
})

export const movedCanvasNodeBatch = (current: WorkflowDocument, next: WorkflowDocument): readonly CanvasOperation[] => {
  const currentNodes = new Map(current.nodes.map((node) => [node.id, node]))
  const positions = Object.fromEntries(
    next.nodes
      .filter((node) => {
        const previous = currentNodes.get(node.id)
        return previous && (previous.position.x !== node.position.x || previous.position.y !== node.position.y)
      })
      .map((node) => [node.id, node.position]),
  )
  if (Object.keys(positions).length === 0) {
    throw new Error('Canvas move mutation did not change any node positions.')
  }
  return exactCanvasOperationBatch(current, next, [moveCanvasNodes(positions)])
}

export const replaceCanvasNodes = (nodes: readonly WorkflowNode[]): CanvasOperation => ({
  type: 'replace_nodes',
  nodes,
})

/** Selection, clear and swap each replace one node in one semantic command. */
export const setCanvasFrameInputs = (workflow: WorkflowDocument, nodeId: string, frameInputs: WorkflowFrameInputs): Readonly<{ workflow: WorkflowDocument; operations: readonly CanvasOperation[] }> | undefined => {
  const node = workflow.nodes.find(node => node.id === nodeId)
  if (node?.type !== 'video_generation') return undefined
  const replacement: WorkflowNode = { ...node, data: { ...node.data, frameInputs: structuredClone(frameInputs) } }
  return { workflow: { ...workflow, nodes: workflow.nodes.map(node => node.id === nodeId ? replacement : node) }, operations: [replaceCanvasNodes([replacement])] }
}

export const connectCanvasEdges = (edges: readonly WorkflowEdge[]): CanvasOperation => ({
  type: 'connect_edges',
  edges,
})

export const disconnectCanvasEdges = (edgeIds: readonly string[]): CanvasOperation => ({
  type: 'disconnect_edges',
  edgeIds,
})

export const replaceCanvasEdges = (edges: readonly WorkflowEdge[]): CanvasOperation => ({
  type: 'replace_edges',
  edges,
})

export const replaceCanvasGroups = (groups: readonly WorkflowGroup[]): CanvasOperation => ({
  type: 'replace_groups',
  groups,
})

export const appendedCanvasNodes = (current: WorkflowDocument, next: WorkflowDocument): readonly WorkflowNode[] => {
  const currentIds = new Set(current.nodes.map((node) => node.id))
  return next.nodes.filter((node) => !currentIds.has(node.id))
}

export const appendedCanvasEdges = (current: WorkflowDocument, next: WorkflowDocument): readonly WorkflowEdge[] => {
  const currentIds = new Set(current.edges.map((edge) => edge.id))
  return next.edges.filter((edge) => !currentIds.has(edge.id))
}

const sameGraph = (left: WorkflowDocument, right: WorkflowDocument): boolean =>
  JSON.stringify(left.nodes) === JSON.stringify(right.nodes) &&
  JSON.stringify(left.edges) === JSON.stringify(right.edges) &&
  JSON.stringify(left.archivedEdges ?? []) === JSON.stringify(right.archivedEdges ?? []) &&
  JSON.stringify(resolveWorkflowGroups(left)) === JSON.stringify(resolveWorkflowGroups(right))

export const exactCanvasOperationBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
  operations: readonly CanvasOperation[],
): readonly CanvasOperation[] => {
  if (operations.length === 0) throw new Error('Canvas semantic operation batch cannot be empty.')
  const reduced = reduceCanvasOperations(current, operations).workflow
  if (!sameGraph(reduced, next)) {
    throw new Error('Canvas semantic operation batch does not exactly reproduce the target graph.')
  }
  return operations
}

export const addedCanvasGraphBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
  nodeIds: readonly string[],
  edgeIds: readonly string[],
): readonly CanvasOperation[] => {
  const selectedNodeIds = new Set(nodeIds)
  const selectedEdgeIds = new Set(edgeIds)
  const nodes = next.nodes.filter((node) => selectedNodeIds.has(node.id))
  const edges = next.edges.filter((edge) => selectedEdgeIds.has(edge.id))
  const groupsChanged = JSON.stringify(current.groups ?? []) !== JSON.stringify(next.groups ?? [])
  return exactCanvasOperationBatch(current, next, [
    ...(nodes.length > 0 ? [addCanvasNodes(nodes)] : []),
    ...(edges.length > 0 ? [connectCanvasEdges(edges)] : []),
    ...(groupsChanged ? [replaceCanvasGroups(next.groups ?? [])] : []),
    ...(JSON.stringify(current.archivedEdges ?? []) !== JSON.stringify(next.archivedEdges ?? []) ? [{ type: 'replace_archived_edges' as const, edges: next.archivedEdges ?? [] }] : []),
  ])
}

export const replaceCanvasNodeBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
  nodeIds: readonly string[],
): readonly CanvasOperation[] => {
  const selectedIds = new Set(nodeIds)
  const nodes = next.nodes.filter((node) => selectedIds.has(node.id))
  return exactCanvasOperationBatch(current, next, [replaceCanvasNodes(nodes)])
}

export const replaceCanvasEdgeBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
  edgeIds: readonly string[],
): readonly CanvasOperation[] => {
  const selectedIds = new Set(edgeIds)
  const edges = next.edges.filter((edge) => selectedIds.has(edge.id))
  return exactCanvasOperationBatch(current, next, [replaceCanvasEdges(edges)])
}

export const replaceCanvasGroupBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
): readonly CanvasOperation[] => exactCanvasOperationBatch(current, next, [replaceCanvasGroups(next.groups ?? [])])

export const referenceAssetMutationBatch = (
  current: WorkflowDocument,
  next: WorkflowDocument,
  assetId: string,
): readonly CanvasOperation[] => {
  const node = next.nodes.find(
    (candidate) =>
      (candidate.type === 'image_asset' || candidate.type === 'video_asset' || candidate.type === 'audio_asset') &&
      candidate.data.assetId === assetId,
  )
  if (!node) throw new Error('Canvas reference mutation did not produce the expected asset node.')
  const exists = current.nodes.some((candidate) => candidate.id === node.id)
  const addedEdges = appendedCanvasEdges(current, next)
  return exactCanvasOperationBatch(current, next, [
    exists ? replaceCanvasNodes([node]) : addCanvasNodes([node]),
    ...(addedEdges.length > 0 ? [connectCanvasEdges(addedEdges)] : []),
  ])
}

export const changedReferenceAssetNodes = (
  current: WorkflowDocument,
  next: WorkflowDocument,
): readonly WorkflowNode[] =>
  next.nodes.filter((node) => {
    if (node.type !== 'image_asset' && node.type !== 'video_asset' && node.type !== 'audio_asset') {
      return false
    }
    const previous = current.nodes.find((candidate) => candidate.id === node.id)
    return previous !== undefined && JSON.stringify(previous) !== JSON.stringify(node)
  })

export const commitChangedReferenceAssetNodes = (
  commit: CommitCanvasDocument,
  current: WorkflowDocument,
  next: WorkflowDocument,
): boolean => {
  const changed = changedReferenceAssetNodes(current, next)
  if (changed.length === 0) return false
  return commit(
    next,
    replaceCanvasNodeBatch(
      current,
      next,
      changed.map((node) => node.id),
    ),
  )
}

export const commitAddedCanvasGraph = (
  commit: CommitCanvasDocument,
  current: WorkflowDocument,
  next: WorkflowDocument,
): boolean => {
  const nodes = appendedCanvasNodes(current, next)
  const edges = appendedCanvasEdges(current, next)
  if (nodes.length === 0 && edges.length === 0) return false
  return commit(
    next,
    addedCanvasGraphBatch(
      current,
      next,
      nodes.map((node) => node.id),
      edges.map((edge) => edge.id),
    ),
  )
}
