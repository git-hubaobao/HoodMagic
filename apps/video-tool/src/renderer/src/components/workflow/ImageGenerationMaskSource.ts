import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import type { ImageGenerationNodeViewDto } from '../../../../shared/video'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowImageMaskEditSource } from '../../workflow/imageGenerationState'
import { resolveImageEditorSourceBinding } from './imageEditorSourceBinding'

type ImageGenerationMaskSourceContext = Readonly<{
  imageArtifacts: readonly ImageArtifactPublicDto[]
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto> | undefined
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>
  workflow: WorkflowDocument
}>

export const resolveImageGenerationMaskSource = (
  context: ImageGenerationMaskSourceContext,
  nodeId: string,
): WorkflowImageMaskEditSource | undefined => {
  const result = resolveImageEditorSourceBinding(context, nodeId)
  return result.ok ? result.binding.maskSource : undefined
}
