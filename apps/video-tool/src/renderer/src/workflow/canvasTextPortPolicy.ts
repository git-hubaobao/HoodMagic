import { resolveWorkflowTextInputPolicy, textGenerationInputLimits, type WorkflowNode } from '@hoodmagic/video-core'
import type { RendererGenerationRuntimeModelDto } from '../../../shared/video'
import type { CanvasAudioPortContext } from './canvasAudioPortPolicy'

type TextModel = Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'text' }>
export function textPortDestinationModel(
  context: CanvasAudioPortContext | undefined,
  media: 'image' | 'video' | 'audio',
): TextModel | undefined {
  const models =
    context?.catalog.models.filter(
      (model): model is TextModel =>
        model.mediaKind === 'text' &&
        model.readiness === 'ready' &&
        model.surfaces.canvas === 'ready' &&
        resolveWorkflowTextInputPolicy(model.capabilities)[media].mode !== 'blocked',
    ) ?? []
  return models.find((model) => model.modelConfigId === context?.catalog.defaults.text) ?? models[0]
}

export function textPortAcceptsReference(
  node: WorkflowNode,
  media: 'image' | 'video' | 'audio',
  context: CanvasAudioPortContext | undefined,
): boolean {
  if (node.type !== 'text_generation' || !context) return false
  const model = context.catalog.models.find(
    (candidate): candidate is TextModel =>
      candidate.mediaKind === 'text' &&
      candidate.modelConfigId === node.data.modelConfigId &&
      candidate.readiness === 'ready' &&
      candidate.surfaces.canvas === 'ready',
  )
  if (!model) return false
  const policy = resolveWorkflowTextInputPolicy(model.capabilities)
  const edges =
    context.workflow?.edges.filter((edge) => edge.targetNodeId === node.id && edge.sourceHandle !== 'text') ?? []
  const attachments = node.data.attachments ?? []
  const rule = policy[media]
  const count =
    edges.filter((edge) => edge.sourceHandle === media).length +
    attachments.filter((item) => item.kind === media).length
  return (
    rule.mode !== 'blocked' &&
    edges.length + attachments.length < textGenerationInputLimits.maxAttachments &&
    (!('maxReferences' in rule) || count < rule.maxReferences)
  )
}
