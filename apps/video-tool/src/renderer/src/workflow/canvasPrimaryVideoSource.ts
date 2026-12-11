import type { WorkflowDocument, WorkflowEdge, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'

/** Match the fixed source identity, never every video reference on an edit node. */
export function isCanvasPrimaryVideoEdge(
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
  edge: WorkflowEdge,
): boolean {
  if (edge.targetNodeId !== node.id || edge.targetHandle !== 'referenceVideos') return false
  const source = node.data.primarySource
  if (source?.kind === 'generation_artifact')
    return (
      edge.binding?.mode === 'pinned' &&
      edge.binding.runId === source.runId &&
      edge.binding.artifactId === source.artifactId
    )
  const assetId = source?.kind === 'asset' ? source.assetId : node.data.sourceAsset?.assetId
  if (assetId) {
    if (edge.binding?.mode === 'asset') return edge.binding.assetId === assetId
    if (edge.binding) return false
    const upstream = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
    return upstream?.type === 'video_asset' && upstream.data.assetId === assetId
  }
  if (node.data.primarySourceNodeId) return edge.sourceNodeId === node.data.primarySourceNodeId
  // Legacy operation graphs without an explicit source use their first video input.
  return (
    !source &&
    workflow.edges
      .filter((candidate) => candidate.targetNodeId === node.id && candidate.targetHandle === 'referenceVideos')
      .sort((left, right) => left.order - right.order)[0]?.id === edge.id
  )
}
