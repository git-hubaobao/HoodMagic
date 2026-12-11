import type { WorkflowDocument, WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import { retainDeletedStoryboardSourceHints } from './workflowStoryboard'
import { getNode } from './workflowDocument'

export type WorkflowImageReferenceLimitResult =
  | Readonly<{ ok: true; count: number; maxReferenceImages: number }>
  | Readonly<{
      ok: false
      code: 'current_model_reference_limit'
      count: number
      maxReferenceImages: number
    }>

export const validateWorkflowImageReferenceLimit = (
  workflow: WorkflowDocument,
  nodeId: string,
  maxReferenceImages: number,
): WorkflowImageReferenceLimitResult => {
  const node = getNode(workflow, nodeId)
  if (node?.type !== 'image_generation') {
    throw new TypeError('Workflow image generation node not found.')
  }
  if (!Number.isSafeInteger(maxReferenceImages) || maxReferenceImages < 0) {
    throw new RangeError('maxReferenceImages must be a non-negative safe integer.')
  }
  const count = workflow.edges.filter(
    (edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'referenceImages',
  ).length
  return count <= maxReferenceImages
    ? { ok: true, count, maxReferenceImages }
    : { ok: false, code: 'current_model_reference_limit', count, maxReferenceImages }
}

export const removeWorkflowNodeAndEdges = (workflow: WorkflowDocument, nodeId: string): WorkflowDocument => {
  const cloned = structuredClone(workflow)
  cloned.nodes = retainDeletedStoryboardSourceHints(cloned.nodes, cloned.edges, new Set([nodeId])).filter((node) => node.id !== nodeId)
  cloned.edges = cloned.edges.filter((edge) => edge.sourceNodeId !== nodeId && edge.targetNodeId !== nodeId)
  if (cloned.archivedEdges) cloned.archivedEdges = cloned.archivedEdges.filter(edge => edge.sourceNodeId !== nodeId && edge.targetNodeId !== nodeId)

  const groups = new Map<string, WorkflowEdge[]>()
  for (const edge of cloned.edges) {
    if (edge.targetHandle === 'prompt') {
      continue
    }
    const key = `${edge.targetNodeId}\u0000${edge.targetHandle}`
    const group = groups.get(key) ?? []
    group.push(edge)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    group
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .forEach((edge, index) => {
        edge.order = index
      })
  }
  return cloned
}

export const clearWorkflowNodeRunSelectionForClone = (node: WorkflowNode): WorkflowNode => {
  const cloned = structuredClone(node)
  if (cloned.type === 'video_generation') {
    const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...data } = cloned.data
    return { ...cloned, data }
  }
  if (cloned.type === 'image_generation') {
    const {
      selectedRunId: _selectedRunId,
      selectedOutputId: _selectedOutputId,
      selection: _selection,
      stale: _stale,
      ...data
    } = cloned.data
    return { ...cloned, data }
  }
  return cloned
}
