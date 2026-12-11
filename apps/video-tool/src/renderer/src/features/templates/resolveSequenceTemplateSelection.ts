import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasTemplateSaveRequest } from '../../../../shared/workbench/templates'

/** Identify the capture target. Main verifies the recipe, its sources and the frozen cuts. */
export function resolveSequenceTemplateSelection(graph: WorkflowDocument, selected: readonly string[]): CanvasTemplateSaveRequest['sequenceSelection'] {
  const ids = new Set(selected)
  const nodes = graph.nodes.filter(node => ids.has(node.id))
  const timelines = nodes.filter(node => node.type === 'edit_sequence')
  const recipes = nodes.filter(node => node.type === 'local_media_recipe')
  const renders = recipes.filter(node => node.data.recipe.kind === 'render_sequence')
  if (timelines.length > 1 || renders.length > 1) return undefined

  let timeline = timelines[0]
  const render = renders[0]
  if (render) {
    const links = graph.edges.filter(edge => edge.targetNodeId === render.id && edge.targetHandle === 'localMedia')
    const link = links[0]
    if (links.length !== 1 || link?.sourceHandle !== 'sequence' || (timeline && timeline.id !== link.sourceNodeId)) return undefined
    const linked = graph.nodes.find(node => node.id === link.sourceNodeId)
    timeline = linked?.type === 'edit_sequence' ? linked : undefined
  }
  if (!timeline) return undefined

  const adoptedSources = new Set(timeline.data.sequence.tracks.flatMap(track =>
    track.clips.filter(clip => clip.source.output).map(clip => clip.source.nodeId)))
  if (recipes.some(node => node !== render && (node.data.recipe.kind !== 'separate_av' || !adoptedSources.has(node.id)))) return undefined
  return { outputNodeId: timeline.id, nodeIds: [...new Set([...ids, timeline.id])] }
}
