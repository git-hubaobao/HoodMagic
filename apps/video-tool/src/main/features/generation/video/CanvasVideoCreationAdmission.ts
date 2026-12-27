import type { CanvasCatalogModelCapability, WorkflowDocument, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'

/** Only for new Canvas starts; historical frame bindings remain readable. */
export function canvasVideoCreationDenial(
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
  capability: CanvasCatalogModelCapability,
): string | undefined {
  const mode = node.data.generationMode ?? 'reference'
  const edit = mode === 'edit'
  const unsupported = mode !== 'reference' && !edit || node.data.functionMode === 'video_extender' ||
    node.data.functionMode === 'video_editor' && !edit || node.data.frameInputs !== undefined ||
    workflow.edges.some(edge => edge.targetNodeId === node.id && (edge.inputRole === 'first_frame' || edge.inputRole === 'last_frame'))
  return unsupported ? '旧视频模式或帧约束不能作为全能参考提交，原稿已保留。' :
    capability.videoOperations?.reference !== 'ready' ? '请重新选择已支持全能参考的视频模型。' :
    edit && capability.videoOperations.edit !== 'ready' ? '当前模型不支持视频编辑。' :
    edit && !node.data.primarySource ? '请指定需要编辑的源视频。' :
    edit && (node.data.annotationDocument || node.data.annotationPrompt) && capability.annotationEditing !== true ? '当前模型不支持标注编辑。' : undefined
}
