import type { WorkflowDocument, WorkflowEdge } from '@hoodmagic/video-core'

import { rendererError } from '../i18n'
import { WORKFLOW_CAPACITY } from './workflowCapacity'

export type WorkflowCapacityMutation =
  | Readonly<{ type: 'add-node' }>
  | Readonly<{ type: 'duplicate-video-branch'; nodeId: string }>
  | Readonly<{ type: 'duplicate-image-branch'; nodeId: string }>

export const duplicateBranchIncomingEdges = (workflow: WorkflowDocument, nodeId: string): WorkflowEdge[] =>
  workflow.edges
    .filter((edge) => edge.targetNodeId === nodeId)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

const workflowCapacityRequirementFor = (
  workflow: WorkflowDocument,
  mutation: WorkflowCapacityMutation,
): Readonly<{ nodes: number; edges?: number }> | undefined => {
  if (mutation.type === 'add-node') {
    return { nodes: 1 }
  }
  const source = workflow.nodes.find((node) => node.id === mutation.nodeId)
  return source?.type === 'video_generation' || source?.type === 'image_generation'
    ? {
        nodes: 1,
        edges: duplicateBranchIncomingEdges(workflow, mutation.nodeId).length,
      }
    : undefined
}

export const hasWorkflowCapacityFor = (workflow: WorkflowDocument, mutation: WorkflowCapacityMutation): boolean => {
  const requirement = workflowCapacityRequirementFor(workflow, mutation)
  return requirement ? WORKFLOW_CAPACITY.has(workflow, requirement) : false
}

export const assertWorkflowCapacityFor = (workflow: WorkflowDocument, mutation: WorkflowCapacityMutation): void => {
  const requirement = workflowCapacityRequirementFor(workflow, mutation)
  if (!requirement) {
    throw rendererError('selectVideoBranch')
  }
  WORKFLOW_CAPACITY.assert(workflow, requirement)
}

export const assertCanAppendWorkflowEdges = (workflow: WorkflowDocument, count = 1): void => {
  WORKFLOW_CAPACITY.assert(workflow, { edges: count })
}
