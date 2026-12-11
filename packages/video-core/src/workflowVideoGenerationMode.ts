import { getWorkflowVideoInputRules as getVideoModelInputRules } from './videoModelRules'
import { getReferenceMediaLimit } from './referenceMedia'
import type { VideoContentItem, VideoGenerationMode } from './shared/types/videoGeneration'
import type { WorkflowInputReferenceSnapshot, WorkflowVideoGenerationNode } from './shared/types/workflow'

const VIDEO_GENERATION_MODES = new Set<VideoGenerationMode>([
  'avatar',
  'lip_sync',
  'motion_control',
  'text_only',
  'first_frame',
  'last_frame',
  'edit',
  'extend',
  'first_last_frame',
  'reference',
])

export const isVideoGenerationMode = (value: unknown): value is VideoGenerationMode =>
  typeof value === 'string' && VIDEO_GENERATION_MODES.has(value as VideoGenerationMode)

export const resolveWorkflowVideoGenerationMode = (
  node: WorkflowVideoGenerationNode,
  referenceCount: number,
): VideoGenerationMode => node.data.generationMode ?? (referenceCount === 0 ? 'text_only' : 'reference')

export type WorkflowVideoGenerationModeErrorCode =
  | 'text_only_has_media'
  | 'invalid_first_frame_mode'
  | 'invalid_first_last_frame_mode'
  | 'reference_media_required'
  | 'audio_requires_visual_reference'
  | 'invalid_avatar_inputs'
  | 'invalid_lip_sync_inputs'
  | 'invalid_motion_control_inputs'

export class WorkflowVideoGenerationModeError extends Error {
  constructor(readonly code: WorkflowVideoGenerationModeErrorCode) {
    super(code)
    this.name = 'WorkflowVideoGenerationModeError'
  }
}

export const assertWorkflowVideoGenerationModeInputs = (
  mode: VideoGenerationMode,
  imageCount: number,
  videoCount: number,
  audioCount: number,
  model = '',
  hasAttachments = false,
  inputRules?: { audioRequiresVisualReference: boolean; lipSyncImageMax?: number },
  elementCount = 0,
): void => {
  if (mode === 'avatar' && (imageCount !== 1 || audioCount !== 1 || videoCount !== 0)) throw new WorkflowVideoGenerationModeError('invalid_avatar_inputs')
  if (mode === 'lip_sync' && (videoCount !== 1 || audioCount !== 1 || imageCount > (inputRules?.lipSyncImageMax ?? getVideoModelInputRules(model).lipSyncImageMax))) throw new WorkflowVideoGenerationModeError('invalid_lip_sync_inputs')
  if (mode === 'motion_control' && (imageCount !== 1 || videoCount !== 1 || audioCount !== 0)) throw new WorkflowVideoGenerationModeError('invalid_motion_control_inputs')
  const total = imageCount + videoCount + audioCount
  if (mode === 'text_only' && total !== 0) {
    throw new WorkflowVideoGenerationModeError('text_only_has_media')
  }
  if ((mode === 'edit' || mode === 'extend') && videoCount === 0) throw new WorkflowVideoGenerationModeError('reference_media_required')
  if ((mode === 'last_frame' || mode === 'first_frame') && (imageCount !== 1 || videoCount !== 0 || audioCount !== 0)) {
    throw new WorkflowVideoGenerationModeError('invalid_first_frame_mode')
  }
  if (mode === 'first_last_frame' && (imageCount !== 2 || videoCount !== 0 || audioCount !== 0)) {
    throw new WorkflowVideoGenerationModeError('invalid_first_last_frame_mode')
  }
  if (mode === 'reference' || mode === 'edit' || mode === 'extend') {
    if (total + elementCount === 0 && !hasAttachments) {
      throw new WorkflowVideoGenerationModeError('reference_media_required')
    }
    if ((inputRules?.audioRequiresVisualReference ?? getVideoModelInputRules(model).audioRequiresVisualReference) && audioCount > 0 && imageCount + videoCount + elementCount === 0) {
      throw new WorkflowVideoGenerationModeError('audio_requires_visual_reference')
    }
  }
}

export const resolveWorkflowImageRole = (
  mode: VideoGenerationMode,
  order: number,
  explicitRole?: 'first_frame' | 'last_frame',
): 'first_frame' | 'last_frame' | 'reference_image' => {
  if (explicitRole && ['first_frame', 'last_frame', 'first_last_frame'].includes(mode)) return explicitRole
  if (mode === 'last_frame') return 'last_frame'
  if (mode === 'first_frame') return 'first_frame'
  if (mode === 'first_last_frame') return order === 0 ? 'first_frame' : 'last_frame'
  return 'reference_image'
}

export const isWorkflowReferenceSetCompatibleWithMode = (
  mode: VideoGenerationMode,
  references: readonly WorkflowInputReferenceSnapshot[],
  model = '',
): boolean => {
  const images = references.filter((reference) => reference.mediaType === 'Image')
  const videos = references.filter((reference) => reference.mediaType === 'Video')
  const audios = references.filter((reference) => reference.mediaType === 'Audio')
  const firstFrames = images.filter((reference) => reference.role === 'first_frame')
  const lastFrames = images.filter((reference) => reference.role === 'last_frame')
  const referenceImages = images.filter((reference) => reference.role === 'reference_image')

  if (mode === 'avatar') return images.length === 1 && audios.length === 1 && videos.length === 0
  if (mode === 'lip_sync') return videos.length === 1 && audios.length === 1 && images.length <= getVideoModelInputRules(model).lipSyncImageMax && referenceImages.length === images.length
  if (mode === 'motion_control') return images.length === 1 && videos.length === 1 && audios.length === 0
  if (mode === 'text_only') return references.length === 0
  if (mode === 'last_frame') return images.length === 1 && lastFrames.length === 1 && videos.length === 0 && audios.length === 0
  if ((mode === 'edit' || mode === 'extend') && videos.length === 0) return false
  if (mode === 'first_frame') {
    return images.length === 1 && firstFrames.length === 1 && videos.length === 0 && audios.length === 0
  }
  if (mode === 'first_last_frame') {
    return (
      images.length === 2 &&
      firstFrames.length === 1 &&
      lastFrames.length === 1 &&
      referenceImages.length === 0 &&
      videos.length === 0 &&
      audios.length === 0
    )
  }
  return (
    firstFrames.length === 0 &&
    lastFrames.length === 0 &&
    referenceImages.length === images.length &&
    referenceImages.length <= getReferenceMediaLimit('Image', model) &&
    videos.length <= getReferenceMediaLimit('Video', model) &&
    audios.length <= getReferenceMediaLimit('Audio', model) &&
    (referenceImages.length + videos.length + audios.length > 0 && (!getVideoModelInputRules(model).audioRequiresVisualReference || referenceImages.length + videos.length > 0))
  )
}

export const isVideoContentCompatibleWithMode = (
  mode: VideoGenerationMode,
  content: readonly VideoContentItem[],
  model = '',
): boolean => {
  const images = content.filter((item) => item.type === 'image_url')
  const videos = content.filter((item) => item.type === 'video_url')
  const audios = content.filter((item) => item.type === 'audio_url')
  const firstFrames = images.filter((item) => item.role === 'first_frame' || item.role === undefined)
  const lastFrames = images.filter((item) => item.role === 'last_frame')
  const referenceImages = images.filter((item) => item.role === 'reference_image')
  const mediaCount = images.length + videos.length + audios.length

  if (mode === 'text_only') return mediaCount === 0
  if (mediaCount > 0 && mode === 'avatar') return images.length === 1 && audios.length === 1 && videos.length === 0
  if (mediaCount > 0 && mode === 'lip_sync') return videos.length === 1 && audios.length === 1 && images.length <= getVideoModelInputRules(model).lipSyncImageMax && referenceImages.length === images.length
  if (mediaCount > 0 && mode === 'motion_control') return images.length === 1 && videos.length === 1 && audios.length === 0
  // A preparing workflow run can persist a request skeleton before generated images
  // receive transport URLs. Its immutable snapshot still carries and validates the roles.
  if (mediaCount === 0) return true
  if (mode === 'last_frame') return images.length === 1 && lastFrames.length === 1 && videos.length === 0 && audios.length === 0
  if ((mode === 'edit' || mode === 'extend') && videos.length === 0) return false
  if (mode === 'first_frame') {
    return (
      images.length === 1 &&
      firstFrames.length === 1 &&
      lastFrames.length === 0 &&
      referenceImages.length === 0 &&
      videos.length === 0 &&
      audios.length === 0
    )
  }
  if (mode === 'first_last_frame') {
    return (
      images.length === 2 &&
      firstFrames.length === 1 &&
      lastFrames.length === 1 &&
      referenceImages.length === 0 &&
      videos.length === 0 &&
      audios.length === 0
    )
  }
  return (
    firstFrames.length === 0 &&
    lastFrames.length === 0 &&
    referenceImages.length === images.length &&
    referenceImages.length <= getReferenceMediaLimit('Image', model) &&
    videos.length <= getReferenceMediaLimit('Video', model) &&
    audios.length <= getReferenceMediaLimit('Audio', model) &&
    (referenceImages.length + videos.length + audios.length > 0 && (!getVideoModelInputRules(model).audioRequiresVisualReference || referenceImages.length + videos.length > 0))
  )
}
