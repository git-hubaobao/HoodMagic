import type { WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { WorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'

/** Resolve only stable local identities. Main verifies the controlled original and account scope. */
export function canvasVideoFaceSource(
  workflow: Pick<WorkflowNodeActions['workflow'], 'nodes' | 'edges'>,
  node: WorkflowVideoGenerationNode,
) {
  const edges = workflow.edges.filter(
    (edge) => edge.targetNodeId === node.id && edge.targetHandle === 'referenceVideos',
  )
  if (edges.length > 1) return undefined
  const edge = edges[0]
  if (edge) {
    if (edge.binding?.mode === 'pinned')
      return { kind: 'generation_artifact' as const, runId: edge.binding.runId, artifactId: edge.binding.artifactId }
    const source = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
    if (source?.type === 'video_asset') return { kind: 'asset' as const, assetId: source.data.assetId }
    if (source?.type === 'video_generation' && source.data.selection?.runId && source.data.selection.artifactId)
      return {
        kind: 'generation_artifact' as const,
        runId: source.data.selection.runId,
        artifactId: source.data.selection.artifactId,
      }
    return undefined
  }
  if (node.data.primarySource?.kind === 'asset' || node.data.primarySource?.kind === 'generation_artifact')
    return node.data.primarySource
  if (node.data.primarySource) return undefined
  if (node.data.sourceAsset?.assetId) return { kind: 'asset' as const, assetId: node.data.sourceAsset.assetId }
  return undefined
}
