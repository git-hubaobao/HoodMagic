import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import type { ProviderRuntimeCatalogPublicDto, RendererGenerationRuntimeModelDto } from '../../../shared/video'

type AudioModel = Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'audio' }>
export type CanvasAudioPortContext = Readonly<{
  catalog: ProviderRuntimeCatalogPublicDto
  workflow?: WorkflowDocument
}>

const accepts = (model: AudioModel, media: 'audio' | 'image' | 'video'): boolean =>
  model.readiness === 'ready' &&
  model.surfaces.canvas === 'ready' &&
  model.capabilities.referencePolicy?.acceptedMedia.includes(media) === true &&
  (model.capabilities.referencePolicy.maxByMedia[media] ?? 0) > 0

/** Pick a capable destination, preferring the saved default; never inherit the source model. */
export const audioPortDestinationModel = (
  context: CanvasAudioPortContext | undefined,
  media: 'audio' | 'image' | 'video',
): AudioModel | undefined => {
  const models =
    context?.catalog.models.filter(
      (model): model is AudioModel =>
        model.mediaKind === 'audio' && (media === 'video' ? model.capabilities.audioIntent === 'video_to_sound' : model.capabilities.audioIntent === 'speech') && accepts(model, media),
    ) ?? []
  return (
    models.find(
      (model) => model.modelConfigId === (media === 'video' ? context?.catalog.defaults.video_to_sound : context?.catalog.defaults.speech ?? context?.catalog.defaults.audio),
    ) ?? models[0]
  )
}

export const audioPortAcceptsReference = (
  node: WorkflowNode,
  media: 'audio' | 'image' | 'video',
  context: CanvasAudioPortContext | undefined,
): boolean => {
  if (node.type !== 'audio_generation') return false
  const model = context?.catalog.models.find(
    (candidate): candidate is AudioModel =>
      candidate.mediaKind === 'audio' && candidate.modelConfigId === node.data.modelConfigId,
  )
  if (
    !model ||
    !accepts(model, media) ||
    (node.data.audioIntent !== undefined && node.data.audioIntent !== model.capabilities.audioIntent)
  )
    return false
  const policy = model.capabilities.referencePolicy!
  const counts = { audio: node.data.sourceAsset ? 1 : 0, image: 0, video: 0 }
  for (const edge of context?.workflow?.edges ?? []) {
    if (edge.targetNodeId !== node.id) continue
    if (edge.targetHandle === 'referenceAudios') counts.audio += 1
    if (edge.targetHandle === 'referenceImages') counts.image += 1
    if (edge.targetHandle === 'referenceVideos') counts.video += 1
  }
  return (
    counts[media] < (policy.maxByMedia[media] ?? 0) &&
    (policy.allowsMixedMedia || Object.entries(counts).every(([kind, count]) => kind === media || count === 0))
  )
}
