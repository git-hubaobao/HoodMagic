import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'

export type CanvasGenerationRunDescriptor = Readonly<{
  nodeId: string
  status: string
}>

export type CanvasGenerationDeletionImpact = Readonly<{
  activeRunCount: number
  generationNodeCount: number
  historicalRunCount: number
  nodeIds: readonly string[]
}>

const terminalRunStatuses = new Set(['cancelled', 'expired', 'failed', 'interrupted', 'succeeded'])

const isGenerationNode = (node: WorkflowNode): boolean => node.type.endsWith('_generation')

export const canvasGenerationDeletionImpact = (
  workflow: WorkflowDocument,
  nodeIds: ReadonlySet<string>,
  runs: readonly CanvasGenerationRunDescriptor[],
): CanvasGenerationDeletionImpact | undefined => {
  const generationNodeIds = workflow.nodes
    .filter((node) => nodeIds.has(node.id) && isGenerationNode(node))
    .map((node) => node.id)
  if (generationNodeIds.length === 0) return undefined

  const generationNodeIdSet = new Set(generationNodeIds)
  const affectedRuns = runs.filter((run) => generationNodeIdSet.has(run.nodeId))
  return {
    activeRunCount: affectedRuns.filter((run) => !terminalRunStatuses.has(run.status)).length,
    generationNodeCount: generationNodeIds.length,
    historicalRunCount: affectedRuns.length,
    nodeIds: generationNodeIds,
  }
}

export const shouldConfirmCanvasGenerationDeletion = (impact: CanvasGenerationDeletionImpact): boolean =>
  impact.activeRunCount > 0 || impact.historicalRunCount > 0
