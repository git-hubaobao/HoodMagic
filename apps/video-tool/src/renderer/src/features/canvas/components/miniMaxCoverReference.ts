import type { WorkflowAudioGenerationNode, WorkflowDocument, WorkflowEmbeddedAsset } from '@hoodmagic/video-core'
import type { AudioGenerationNodeViewDto } from '../../../../../shared/video'
import { generatedAudioReferencesFor } from '../../../components/workflow/audioGenerationProjection'

export type CoverReferenceState = Readonly<{ key?: string; issue?: 'missing' | 'multiple' | 'invalid' }>
const emptyViews: ReadonlyMap<string, AudioGenerationNodeViewDto> = new Map()
const assetKey = (asset: WorkflowEmbeddedAsset): string | undefined =>
  asset.status === 'Active' && asset.assetId.trim() ? JSON.stringify(['asset', asset.assetId]) : undefined

/** UX availability only. Main still verifies file metadata, content and supplier eligibility. */
export const miniMaxCoverReference = (
  workflow: WorkflowDocument,
  node: WorkflowAudioGenerationNode,
  views: ReadonlyMap<string, AudioGenerationNodeViewDto> = emptyViews,
): CoverReferenceState => {
  const edges = workflow.edges.filter((edge) => edge.targetNodeId === node.id && edge.targetHandle !== 'prompt')
  const count = edges.length + (node.data.sourceAsset ? 1 : 0)
  if (!count) return { issue: 'missing' }
  if (count > 1) return { issue: 'multiple' }
  if (node.data.sourceAsset) {
    const key = assetKey(node.data.sourceAsset)
    return key ? { key } : { issue: 'invalid' }
  }
  const edge = edges[0]!
  if (edge.targetHandle !== 'referenceAudios' || edge.sourceHandle !== 'audio') return { issue: 'invalid' }
  const source = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
  if (source?.type === 'audio_asset') {
    const key = !source.data.placeholder && assetKey(source.data)
    return key ? { key: JSON.stringify([edge.id, source.id, key]) } : { issue: 'invalid' }
  }
  const generated = generatedAudioReferencesFor(workflow, node.id, views).get(edge.id)
  return generated
    ? {
        key: JSON.stringify([
          edge.id,
          generated.sourceNodeId,
          generated.runId,
          generated.artifactId,
          generated.contentIdentity,
        ]),
      }
    : { issue: 'invalid' }
}
