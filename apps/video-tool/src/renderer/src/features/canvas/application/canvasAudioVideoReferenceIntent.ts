import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'

export type CanvasAudioVideoReferenceIntent = Readonly<{
  workflowId: string
  projectId: string
  nodeId: string
  audioIntent: 'video_to_sound'
  selectionToken: string
  context: string
  replaceEdgeId?: string
}>

export const isCanvasAudioVideoReferenceNode = (node: WorkflowNode | undefined): boolean =>
  node?.type === 'audio_generation' && node.data.audioIntent === 'video_to_sound'

/** Capture replacement explicitly before a picker or upload can yield to another edit. */
export function captureCanvasAudioVideoReferenceIntent(workflow: WorkflowDocument, nodeId: string, selectionToken: string = crypto.randomUUID()): CanvasAudioVideoReferenceIntent | undefined {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (!node || !isCanvasAudioVideoReferenceNode(node)) return undefined
  const references = workflow.edges.filter((edge) => edge.targetNodeId === nodeId && edge.sourceHandle !== 'text')
  if (references.length > 1 || references.some((edge) => edge.sourceHandle !== 'video' || edge.targetHandle !== 'referenceVideos'))
    throw Error('视频生音效只能保留一份视频，请先移除不兼容的引用。')
  return {
    workflowId: workflow.id, projectId: workflow.projectId, nodeId, audioIntent: 'video_to_sound', selectionToken,
    context: JSON.stringify({ data: node.data, references }),
    ...(references[0] ? { replaceEdgeId: references[0].id } : {}),
  }
}

export function isCurrentCanvasAudioVideoReferenceIntent(workflow: WorkflowDocument, intent: CanvasAudioVideoReferenceIntent): boolean {
  if (workflow.id !== intent.workflowId || workflow.projectId !== intent.projectId) return false
  try {
    const current = captureCanvasAudioVideoReferenceIntent(workflow, intent.nodeId, intent.selectionToken)
    return Boolean(current && current.context === intent.context && current.replaceEdgeId === intent.replaceEdgeId)
  } catch {
    return false
  }
}
