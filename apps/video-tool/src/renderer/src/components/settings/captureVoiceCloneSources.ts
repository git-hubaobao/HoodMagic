import type { WorkflowAudioGenerationNode, WorkflowDocument } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../../shared/video'
import type { VoiceCloneSourceOption } from './VoiceCloneForm'

/** Resolve only existing local projections. No upload or provider call occurs while opening. */
export async function captureCanvasVoiceSources(api: VideoToolApi, workflow: WorkflowDocument, node: WorkflowAudioGenerationNode): Promise<readonly VoiceCloneSourceOption[]> {
  const options: VoiceCloneSourceOption[] = []
  const assetIds = new Set((node.data.audioReferenceAssets ?? []).filter(item => item.mediaType === 'Audio').map(item => item.assetId))
  for (const edge of workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.sourceHandle === 'audio')) {
    const source = workflow.nodes.find(item => item.id === edge.sourceNodeId)
    if (source?.type === 'audio_asset') assetIds.add(source.data.assetId)
    if (source?.type === 'audio_result') options.push({ label: source.data.name, source: { kind: 'generation_artifact', workflowId: workflow.id, nodeId: source.data.binding.sourceNodeId, runId: source.data.binding.runId, artifactId: source.data.binding.artifactId } })
    if (source?.type === 'audio_generation') {
      const view = await api.getAudioGenerationNodeView({ workflowId: workflow.id, nodeId: source.id })
      const artifact = view.activeArtifact
      if (artifact?.availability === 'available' && artifact.mediaKind === 'audio' && artifact.nodeId === source.id && artifact.workflowId === workflow.id)
        options.push({ label: source.data.label || source.id, source: { kind: 'generation_artifact', workflowId: workflow.id, nodeId: source.id, runId: artifact.runId, artifactId: artifact.id } })
    }
  }
  for (const id of assetIds) {
    const asset = await api.getAsset(id)
    if (asset.assetType === 'Audio' && asset.contentHash) options.push({ label: asset.name, source: { kind: 'asset', assetId: asset.id, contentHash: asset.contentHash } })
  }
  const seen = new Set<string>()
  return options.filter(item => { const key = JSON.stringify(item.source); if (seen.has(key)) return false; seen.add(key); return true })
}
