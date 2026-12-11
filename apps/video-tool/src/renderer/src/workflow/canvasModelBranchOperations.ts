import type { WorkflowDocument, WorkflowEdge, WorkflowPosition } from '@hoodmagic/video-core'

import { rendererError } from '../i18n'
import type { REFERENCE_MEDIA_BY_TARGET_HANDLE } from './canvasAssetBindings'
import { assertWorkflowCapacityFor, duplicateBranchIncomingEdges } from './canvasCapacityModel'
import { createCanvasGenerationDraftId } from './canvasModelFactories'
import { cloneCanvasModelValue as clone, createCanvasSequentialId as createSequentialId } from './canvasModelInternals'

export const duplicateVideoBranch = (
  workflow: WorkflowDocument,
  nodeId: string,
  offset: WorkflowPosition = { x: 64, y: 64 },
  _historicalRunNodeIds: ReadonlySet<string> = new Set(),
): WorkflowDocument => {
  const source = workflow.nodes.find((node) => node.id === nodeId)
  if (!source || source.type !== 'video_generation') {
    throw rendererError('selectVideoBranch')
  }

  const incomingEdges = duplicateBranchIncomingEdges(workflow, nodeId)
  assertWorkflowCapacityFor(workflow, {
    type: 'duplicate-video-branch',
    nodeId,
  })

  const id = createCanvasGenerationDraftId(workflow, 'video')
  const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...draftData } = source.data
  const duplicatedNode = {
    ...source,
    id,
    position: {
      x: source.position.x + offset.x,
      y: source.position.y + offset.y,
    },
    data: clone(draftData),
  }

  let nextWorkflow: WorkflowDocument = {
    ...workflow,
    nodes: [...workflow.nodes, duplicatedNode],
  }
  for (const incoming of incomingEdges) {
    const duplicate: WorkflowEdge = {
      ...incoming,
      id: createSequentialId(nextWorkflow, 'edge', 'edge'),
      targetNodeId: id,
    }
    nextWorkflow = {
      ...nextWorkflow,
      edges: [...nextWorkflow.edges, duplicate],
    }
  }

  return nextWorkflow
}

export const duplicateImageBranch = (
  workflow: WorkflowDocument,
  nodeId: string,
  offset: WorkflowPosition = { x: 64, y: 64 },
  _historicalRunNodeIds: ReadonlySet<string> = new Set(),
): WorkflowDocument => {
  const source = workflow.nodes.find((node) => node.id === nodeId)
  if (!source || source.type !== 'image_generation') {
    throw rendererError('canvasOperationFailed')
  }
  const incomingEdges = duplicateBranchIncomingEdges(workflow, nodeId)
  assertWorkflowCapacityFor(workflow, { type: 'duplicate-image-branch', nodeId })
  const id = createCanvasGenerationDraftId(workflow, 'image')
  const {
    selectedRunId: _selectedRunId,
    selectedOutputId: _selectedOutputId,
    selection: _selection,
    stale: _stale,
    ...draftData
  } = source.data
  let nextWorkflow: WorkflowDocument = {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        ...source,
        id,
        position: {
          x: source.position.x + offset.x,
          y: source.position.y + offset.y,
        },
        data: clone(draftData),
      },
    ],
  }
  for (const incoming of incomingEdges) {
    nextWorkflow = {
      ...nextWorkflow,
      edges: [
        ...nextWorkflow.edges,
        {
          ...incoming,
          id: createSequentialId(nextWorkflow, 'edge', 'edge'),
          targetNodeId: id,
        },
      ],
    }
  }
  return nextWorkflow
}

export const reorderWorkflowReference = (
  workflow: WorkflowDocument,
  nodeId: string,
  fromIndex: number,
  toIndex: number,
  targetHandle: keyof typeof REFERENCE_MEDIA_BY_TARGET_HANDLE = 'referenceImages',
): WorkflowDocument => {
  const references = workflow.edges
    .filter((edge) => edge.targetNodeId === nodeId && edge.targetHandle === targetHandle)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= references.length ||
    toIndex >= references.length ||
    fromIndex === toIndex
  ) {
    return workflow
  }

  const reordered = [...references]
  const [moved] = reordered.splice(fromIndex, 1)
  if (!moved) {
    return workflow
  }
  reordered.splice(toIndex, 0, moved)
  const orderByEdgeId = new Map(reordered.map((edge, index) => [edge.id, index]))

  return {
    ...workflow,
    edges: workflow.edges.map((edge) => {
      const order = orderByEdgeId.get(edge.id)
      return order === undefined || edge.order === order ? edge : { ...edge, order }
    }),
  }
}

export type WorkflowEdgeBindingMutation =
  | Readonly<{ mode: 'follow_active' }>
  | Readonly<{ mode: 'pinned'; runId: string; artifactId: string }>

export const setWorkflowEdgeBinding = (
  workflow: WorkflowDocument,
  edgeId: string,
  mutation: WorkflowEdgeBindingMutation,
): WorkflowDocument => {
  const edge = workflow.edges.find((candidate) => candidate.id === edgeId)
  if (!edge || edge.binding?.mode === 'storyboard_row') return workflow
  const outputRole = edge.binding?.outputRole
  const binding =
    mutation.mode === 'follow_active'
      ? {
          mode: 'follow_active' as const,
          sourceNodeId: edge.sourceNodeId,
          ...(outputRole ? { outputRole } : {}),
        }
      : mutation.runId.trim() && mutation.artifactId.trim()
        ? {
            mode: 'pinned' as const,
            sourceNodeId: edge.sourceNodeId,
            runId: mutation.runId,
            artifactId: mutation.artifactId,
            ...(outputRole ? { outputRole } : {}),
          }
        : undefined
  if (!binding || JSON.stringify(edge.binding) === JSON.stringify(binding)) return workflow
  return {
    ...workflow,
    edges: workflow.edges.map((candidate) => (candidate.id === edgeId ? { ...candidate, binding } : candidate)),
  }
}
