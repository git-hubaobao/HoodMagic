import { isCanvasAvTrack } from './canvasAvRoutes'
import type { WorkflowEdge, WorkflowNode } from '@hoodmagic/video-core'
import type { Edge, EdgeChange, Node, NodeChange } from '@xyflow/react'

type ToFlowNode<NodeType extends WorkflowNode> = NodeType extends WorkflowNode
  ? Node<NodeType['data'], NodeType['type']>
  : never

export type WorkflowFlowNode = ToFlowNode<WorkflowNode>

export type WorkflowFlowEdge = Edge<{ order: number }, 'default'>

const semanticallyEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => semanticallyEqual(value, right[index]))
    )
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
    return false
  }

  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const leftKeys = Object.keys(leftRecord)
  const rightKeys = Object.keys(rightRecord)
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(rightRecord, key) && semanticallyEqual(leftRecord[key], rightRecord[key]),
    )
  )
}

const toFlowNode = (node: WorkflowNode): WorkflowFlowNode =>
  ({
    id: node.id,
    type: node.type,
    position: structuredClone(node.position),
    data: structuredClone(node.data),
    ...(node.groupId ? { className: 'workflow-flow-node-grouped' } : {}),
  }) as WorkflowFlowNode

export const toFlowNodes = (nodes: readonly WorkflowNode[]): WorkflowFlowNode[] => nodes.map(toFlowNode)

export const reconcileFlowNodes = (
  previous: WorkflowFlowNode[],
  domainNodes: readonly WorkflowNode[],
  selectedNodeId: string | undefined,
): WorkflowFlowNode[] => {
  const previousById = new Map(previous.map((node) => [node.id, node]))
  const reconciled = domainNodes.map((node) => {
    const previousNode = previousById.get(node.id)
    if (previousNode?.id !== node.id) {
      return {
        ...toFlowNode(node),
        selected: node.id === selectedNodeId,
      } as WorkflowFlowNode
    }
    if (previousNode.type !== node.type) {
      return {
        ...toFlowNode(node),
        ...(previousNode.selected === undefined ? {} : { selected: previousNode.selected }),
      } as WorkflowFlowNode
    }
    const positionMatches =
      previousNode.dragging === true ||
      (previousNode.position.x === node.position.x && previousNode.position.y === node.position.y)
    const dataMatches = semanticallyEqual(previousNode.data, node.data)
    const expectedClassName = node.groupId ? 'workflow-flow-node-grouped' : undefined
    const groupMatches = previousNode.className === expectedClassName
    if (positionMatches && dataMatches && groupMatches) {
      return previousNode
    }
    return {
      ...previousNode,
      ...(positionMatches ? {} : { position: structuredClone(node.position) }),
      ...(dataMatches ? {} : { data: structuredClone(node.data) }),
      ...(groupMatches ? {} : { className: expectedClassName }),
    } as WorkflowFlowNode
  })

  return reconciled.length === previous.length && reconciled.every((node, index) => node === previous[index])
    ? previous
    : reconciled
}

const toFlowEdge = (edge: WorkflowEdge): WorkflowFlowEdge => ({
  id: edge.id,
  source: edge.sourceNodeId,
  sourceHandle: edge.targetHandle === 'shotInput' || edge.sourceHandle === 'sequence' || isCanvasAvTrack(edge.targetHandle)
    ? edge.sourceHandle : 'reference-out',
  target: edge.targetNodeId,
  targetHandle: edge.targetHandle === 'sequenceMedia' || edge.targetHandle === 'localMedia' || isCanvasAvTrack(edge.targetHandle)
    ? edge.targetHandle : 'context-in',
  type: 'default',
  data: { order: edge.order },
})

export const toFlowEdges = (edges: readonly WorkflowEdge[]): WorkflowFlowEdge[] => edges.map(toFlowEdge)

export const reconcileFlowEdges = (
  previous: WorkflowFlowEdge[],
  domainEdges: readonly WorkflowEdge[],
  selectedEdgeIds: ReadonlySet<string>,
): WorkflowFlowEdge[] => {
  const previousById = new Map(previous.map((edge) => [edge.id, edge]))
  const reconciled = domainEdges.map((edge) => {
    const previousEdge = previousById.get(edge.id)
    const selected = selectedEdgeIds.has(edge.id)
    if (!previousEdge) {
      return {
        ...toFlowEdge(edge),
        selected,
      }
    }

    const expected = toFlowEdge(edge)
    const handlesMatch = previousEdge.sourceHandle === expected.sourceHandle && previousEdge.targetHandle === expected.targetHandle
    const sourceMatches = previousEdge.source === edge.sourceNodeId
    const targetMatches = previousEdge.target === edge.targetNodeId
    const orderMatches = previousEdge.data?.order === edge.order
    const selectionMatches = Boolean(previousEdge.selected) === selected
    if (handlesMatch && sourceMatches && targetMatches && orderMatches && selectionMatches) {
      return previousEdge
    }

    return {
      ...previousEdge,
      ...(handlesMatch ? {} : {sourceHandle:expected.sourceHandle,targetHandle:expected.targetHandle}),
      ...(sourceMatches ? {} : { source: edge.sourceNodeId }),
      ...(targetMatches ? {} : { target: edge.targetNodeId }),
      ...(orderMatches ? {} : { data: { order: edge.order } }),
      ...(selectionMatches ? {} : { selected }),
    }
  })

  return reconciled.length === previous.length && reconciled.every((edge, index) => edge === previous[index])
    ? previous
    : reconciled
}

export const applyFlowNodeChanges = <NodeType extends WorkflowFlowNode = WorkflowFlowNode>(
  changes: readonly NodeChange<NodeType>[],
  nodes: readonly WorkflowNode[],
): WorkflowNode[] => {
  const removedIds = new Set<string>()
  const positionById = new Map<string, Readonly<{ x: number; y: number }>>()
  for (const change of changes) {
    if (change.type === 'remove') {
      removedIds.add(change.id)
      positionById.delete(change.id)
      continue
    }
    if (change.type !== 'position' && change.type !== 'replace') {
      continue
    }
    const position = change.type === 'position' ? change.position : change.item.position
    if (position && !removedIds.has(change.id)) {
      positionById.set(change.id, { x: position.x, y: position.y })
    }
  }
  return nodes.flatMap((node) => {
    if (removedIds.has(node.id)) return []
    const position = positionById.get(node.id)
    return position ? [{ ...node, position }] : [node]
  })
}

export const applyFlowEdgeChanges = <EdgeType extends WorkflowFlowEdge = WorkflowFlowEdge>(
  changes: readonly EdgeChange<EdgeType>[],
  edges: readonly WorkflowEdge[],
): WorkflowEdge[] => {
  const removedIds = new Set<string>()
  for (const change of changes) {
    if (change.type === 'remove') {
      removedIds.add(change.id)
    }
  }
  return edges.filter((edge) => !removedIds.has(edge.id))
}
