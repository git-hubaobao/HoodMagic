import {
  resolveWorkflowGroups,
  sourceJsonValueEqual as sameCanvasValue,
  type CanvasOperation,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '@hoodmagic/video-core'

export { sourceJsonValueEqual as sameCanvasValue } from '@hoodmagic/video-core'

export const sameCanvasGraph = (left: WorkflowDocument, right: WorkflowDocument): boolean =>
  sameCanvasValue(left.nodes, right.nodes) &&
  sameCanvasValue(left.edges, right.edges) &&
  sameCanvasValue(left.archivedEdges ?? [], right.archivedEdges ?? []) &&
  sameCanvasValue(resolveWorkflowGroups(left), resolveWorkflowGroups(right))

const sameStoredGroups = (left: WorkflowDocument, right: WorkflowDocument): boolean =>
  sameCanvasValue(left.groups ?? [], right.groups ?? [])

const sameNodeConfiguration = (left: WorkflowNode, right: WorkflowNode): boolean =>
  left.id === right.id &&
  left.type === right.type &&
  left.groupId === right.groupId &&
  sameCanvasValue(left.data, right.data)

const changedEdges = (current: readonly WorkflowEdge[], next: readonly WorkflowEdge[]): readonly WorkflowEdge[] => {
  const currentById = new Map(current.map((edge) => [edge.id, edge]))
  return next.filter((edge) => {
    const previous = currentById.get(edge.id)
    return previous && !sameCanvasValue(previous, edge)
  })
}

export const deriveCanvasOperations = (
  current: WorkflowDocument,
  next: WorkflowDocument,
): readonly CanvasOperation[] => {
  if (current.id !== next.id) throw new Error('Canvas command cannot change workflow identity.')
  const currentNodes = new Map(current.nodes.map((node) => [node.id, node]))
  const nextNodes = new Map(next.nodes.map((node) => [node.id, node]))
  const currentEdges = new Map(current.edges.map((edge) => [edge.id, edge]))
  const nextEdges = new Map(next.edges.map((edge) => [edge.id, edge]))
  const removedNodeIds = current.nodes.filter((node) => !nextNodes.has(node.id)).map((node) => node.id)
  const addedNodes = next.nodes.filter((node) => !currentNodes.has(node.id))
  const replacementNodes = next.nodes.filter((node) => {
    const previous = currentNodes.get(node.id)
    return previous && !sameNodeConfiguration(previous, node)
  })
  const positions = Object.fromEntries(
    next.nodes.flatMap((node) => {
      const previous = currentNodes.get(node.id)
      return previous && (previous.position.x !== node.position.x || previous.position.y !== node.position.y)
        ? [[node.id, node.position] as const]
        : []
    }),
  )
  const removedEdgeIds = current.edges
    .filter(
      (edge) =>
        !nextEdges.has(edge.id) &&
        !removedNodeIds.includes(edge.sourceNodeId) &&
        !removedNodeIds.includes(edge.targetNodeId),
    )
    .map((edge) => edge.id)
  const addedEdges = next.edges.filter((edge) => !currentEdges.has(edge.id))
  const replacementEdges = changedEdges(current.edges, next.edges)
  return [
    ...(removedEdgeIds.length > 0 ? [{ type: 'disconnect_edges' as const, edgeIds: removedEdgeIds }] : []),
    ...(removedNodeIds.length > 0 ? [{ type: 'remove_nodes' as const, nodeIds: removedNodeIds }] : []),
    ...(addedNodes.length > 0 ? [{ type: 'add_nodes' as const, nodes: addedNodes }] : []),
    ...(Object.keys(positions).length > 0 ? [{ type: 'move_nodes' as const, positions }] : []),
    ...(replacementNodes.length > 0 ? [{ type: 'replace_nodes' as const, nodes: replacementNodes }] : []),
    ...(addedEdges.length > 0 ? [{ type: 'connect_edges' as const, edges: addedEdges }] : []),
    ...(replacementEdges.length > 0 ? [{ type: 'replace_edges' as const, edges: replacementEdges }] : []),
    ...(!sameCanvasValue(current.archivedEdges ?? [], next.archivedEdges ?? []) ? [{ type: 'replace_archived_edges' as const, edges: next.archivedEdges ?? [] }] : []),
    ...(!sameStoredGroups(current, next) ? [{ type: 'replace_groups' as const, groups: next.groups ?? [] }] : []),
  ]
}
