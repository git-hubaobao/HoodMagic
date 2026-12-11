import type { WorkflowDocument } from '@hoodmagic/video-core'

export const MAX_WORKFLOW_NODES = 500
export const MAX_WORKFLOW_EDGES = 1_000

export type WorkflowCapacityRequirement = Readonly<{
  nodes?: number
  edges?: number
}>

type WorkflowCapacityKind = 'nodes' | 'edges'

const exceededWorkflowCapacity = (
  workflow: WorkflowDocument,
  requirement: WorkflowCapacityRequirement,
): WorkflowCapacityKind | undefined => {
  if (workflow.nodes.length + (requirement.nodes ?? 0) > MAX_WORKFLOW_NODES) {
    return 'nodes'
  }
  return workflow.edges.length + (requirement.edges ?? 0) > MAX_WORKFLOW_EDGES ? 'edges' : undefined
}

export const hasWorkflowCapacity = (workflow: WorkflowDocument, requirement: WorkflowCapacityRequirement): boolean =>
  exceededWorkflowCapacity(workflow, requirement) === undefined

export const assertWorkflowCapacity = (workflow: WorkflowDocument, requirement: WorkflowCapacityRequirement): void => {
  const exceeded = exceededWorkflowCapacity(workflow, requirement)
  if (exceeded === 'nodes') {
    throw new Error(`Magic Canvas supports at most ${MAX_WORKFLOW_NODES} nodes.`)
  }
  if (exceeded === 'edges') {
    throw new Error(`Magic Canvas supports at most ${MAX_WORKFLOW_EDGES.toLocaleString('en-US')} edges.`)
  }
}

export const WORKFLOW_CAPACITY = {
  has: hasWorkflowCapacity,
  assert: assertWorkflowCapacity,
} as const
