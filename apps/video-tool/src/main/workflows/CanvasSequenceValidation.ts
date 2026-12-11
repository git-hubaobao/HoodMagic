import { editSequenceSourceKey, type EditSequenceSource, type WorkflowDocument } from '@hoodmagic/video-core'
import { validateWorkflowConnection } from '@hoodmagic/video-core/src/workflowDocument'
import { sourceJsonValueEqual } from '@hoodmagic/video-core/src/workflowGraph'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'

/** New original references are checked against the exact controlled originals under the graph write lock. */
export async function validateCanvasSequenceChanges(
  current: WorkflowDocument,
  next: WorkflowDocument,
  dependencies?: CanvasFrameInputValidationDependencies,
): Promise<void> {
  const previous = new Map(current.nodes.map(node => [node.id, node]))
  const previousEdges = new Map(current.edges.map(edge => [edge.id, edge]))
  const inputs = new Map<string, Set<string>>()
  for (const edge of next.edges) {
    if (edge.targetHandle !== 'sequenceMedia') continue
    const sources = inputs.get(edge.targetNodeId) ?? new Set<string>()
    sources.add(edge.sourceNodeId)
    inputs.set(edge.targetNodeId, sources)
    if (sourceJsonValueEqual(previousEdges.get(edge.id), edge)) continue
    const connection = validateWorkflowConnection(next, edge)
    if (!connection.ok) throw Object.assign(new Error(connection.issues[0]?.message), {
      code: 'canvas_reference_invalid', nodeId: edge.targetNodeId, edgeId: edge.id,
    })
  }
  const nextNodes = new Map(next.nodes.map(node => [node.id, node]))
  const resolved = new Map<string, EditSequenceSource>()
  for (const node of next.nodes) {
    if (node.type !== 'edit_sequence') continue
    const prior = previous.get(node.id)
    const originals = new Map(prior?.type === 'edit_sequence' ? prior.data.sequence.tracks.flatMap(track =>
      track.clips.map(clip => [`${track.kind}:${editSequenceSourceKey(clip.source)}`, clip.source] as const)) : [])
    for (const track of node.data.sequence.tracks) for (const clip of track.clips) {
      const priorOriginal = originals.get(`${track.kind}:${editSequenceSourceKey(clip.source)}`)
      if (sourceJsonValueEqual(priorOriginal, clip.source)) continue
      try {
        if (clip.source.output) {
          const key = editSequenceSourceKey(clip.source)
          const source = resolved.get(key) ?? (clip.source.archive
            ? await dependencies?.resolveArchivedSequenceOutput?.(next, clip.source)
            : await dependencies?.resolveSequenceOutput?.(next, clip.source.nodeId, clip.source.output, false))
          if (!source || !sourceJsonValueEqual(source, clip.source)) throw new Error('sequence_output_identity_mismatch')
          resolved.set(key, source)
          continue
        }
        const sourceNode = nextNodes.get(clip.source.nodeId)
        if (track.kind === 'audio' ? sourceNode?.type !== 'audio_asset' && sourceNode?.type !== 'video_asset'
          : track.kind !== 'video' || (sourceNode?.type !== 'video_asset' && sourceNode?.type !== 'image_asset'))
          throw new Error('sequence_source_kind_mismatch')
        if (!inputs.get(node.id)?.has(clip.source.nodeId)) throw new Error('sequence_source_not_connected')
        const source = resolved.get(clip.source.nodeId) ?? await dependencies?.resolveSequenceSource?.(next, clip.source.nodeId)
        if (!source || !sourceJsonValueEqual(source, clip.source)) throw new Error('sequence_original_identity_mismatch')
        resolved.set(source.nodeId, source)
      } catch (error) {
        throw Object.assign(new Error(error instanceof Error ? error.message : 'sequence_original_unavailable'), {
          code: 'canvas_reference_invalid', nodeId: node.id, field: `sequence.clips.${clip.id}.source`,
        })
      }
    }
  }
}
