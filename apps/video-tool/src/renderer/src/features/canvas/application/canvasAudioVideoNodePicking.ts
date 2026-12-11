import { deriveCanvasOperations } from './CanvasCommandClient'
import { pickCanvasNode } from './canvasNodePicking'

/** Preserve the original graph until one exact disconnect/connect command is accepted. */
export function pickCanvasAudioVideoNode(
  workflow: Parameters<typeof pickCanvasNode>[0],
  intent: Parameters<typeof pickCanvasNode>[1] & { replaceEdgeId?: string },
  capabilities: Parameters<typeof pickCanvasNode>[2],
  selection?: Parameters<typeof pickCanvasNode>[3],
  binding?: Parameters<typeof pickCanvasNode>[4],
): ReturnType<typeof pickCanvasNode> {
  const target = workflow.nodes.find((node) => node.id === intent.targetNodeId)
  if (target?.type !== 'audio_generation' || target.data.audioIntent !== 'video_to_sound')
    throw Error('目标不再是视频生音效输入 / The target is no longer a video-to-sound input')
  const references = workflow.edges.filter((edge) => edge.targetNodeId === intent.targetNodeId && edge.sourceHandle !== 'text')
  if (intent.replaceEdgeId) {
    if (references.length !== 1 || references[0]?.id !== intent.replaceEdgeId || references[0]?.sourceHandle !== 'video' || references[0]?.targetHandle !== 'referenceVideos')
      throw Error('视频引用已变化，请重新选择 / The video reference changed. Choose again.')
  } else if (references.length) throw Error('已有视频输入，请使用替换操作 / Use Replace for the existing video input')
  const candidate = intent.replaceEdgeId ? { ...workflow, edges: workflow.edges.filter((edge) => edge.id !== intent.replaceEdgeId) } : workflow
  const result = pickCanvasNode(candidate, intent, capabilities, selection, binding)
  // Derive against the original base, so removing the old edge is part of the same command.
  return { ...result, operations: deriveCanvasOperations(workflow, result.workflow) }
}
