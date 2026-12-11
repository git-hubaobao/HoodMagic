import type { AssetType, VideoContentItem, VideoContentRole, VideoGenerationMode, VideoGenerationRequest, VideoRatio, VideoResolution } from '@hoodmagic/video-core'

export type SelectedMedia = {
  /** UI selection identity, not the identity of its underlying content. */
  id: string
  /** Optional only while reading pre-identity-split in-memory drafts. */
  assetId?: string
  missing?: boolean
  name: string
  url: string
  previewUrl?: string
  type: AssetType
  role: VideoContentRole
}

type BuildVideoGenerationRequestOptions = Readonly<{
  specializedVideoParameters?: Pick<import('@hoodmagic/video-core').VideoOperationParameters, 'avatar' | 'lipSync' | 'motionControl' | 'draft' | 'providerResources' | 'officialRegistrations' | 'bailian' | 'kling' | 'minimax'>
  outputFormat?: 'mp4' | 'mov'
  attachments?: VideoGenerationRequest['attachments']
  workspaceItemId: string
  modelConfigId: string
  model: string
  prompt: string
  videoGenerationMode: VideoGenerationMode
  selectedMedia: readonly SelectedMedia[]
  resolution: VideoResolution
  ratio: VideoRatio
  duration: string
  generateAudio: boolean
  seed: string
  watermark: boolean
  returnLastFrame: boolean
  useWebSearch: boolean
}>

export const buildVideoGenerationRequest = ({
  specializedVideoParameters,
  outputFormat,
  attachments,
  workspaceItemId,
  modelConfigId,
  model,
  resolution,
  ratio,
  generateAudio,
  watermark,
  returnLastFrame,
  prompt,
  selectedMedia,
  videoGenerationMode,
  duration,
  seed,
  useWebSearch,
}: BuildVideoGenerationRequestOptions): VideoGenerationRequest => {
  const seedValue = seed.trim() ? Number(seed) : undefined

  return {
    ...(specializedVideoParameters?.providerResources ? {providerResources:structuredClone(specializedVideoParameters.providerResources)} : {}),
    ...(specializedVideoParameters?.officialRegistrations ? {officialRegistrations:structuredClone(specializedVideoParameters.officialRegistrations)} : {}),
    ...(specializedVideoParameters?.bailian ? {bailian:structuredClone(specializedVideoParameters.bailian)} : {}),
    ...(specializedVideoParameters?.minimax ? { minimax: structuredClone(specializedVideoParameters.minimax) } : {}),
    ...(specializedVideoParameters?.kling ? {kling:structuredClone(specializedVideoParameters.kling)} : {}),
    ...(videoGenerationMode === 'avatar' && specializedVideoParameters?.avatar ? { avatar: specializedVideoParameters.avatar } : {}),
    ...(videoGenerationMode === 'lip_sync' && specializedVideoParameters?.lipSync ? { lipSync: specializedVideoParameters.lipSync } : {}),
    ...(videoGenerationMode === 'motion_control' ? { motionControl: specializedVideoParameters?.motionControl ?? {} } : {}),
    ...(specializedVideoParameters?.draft !== undefined ? { draft: specializedVideoParameters.draft } : {}),
    ...(outputFormat ? { outputFormat } : {}),
    ...(attachments?.length ? { attachments } : {}),
    modelConfigId: modelConfigId.trim(),
    conversationId: workspaceItemId,
    model,
    prompt,
    mode: videoGenerationMode,
    content: [
      { type: 'text', text: prompt },
      ...(videoGenerationMode === 'text_only' ? [] : selectedMedia.map(toContentItem)),
    ],
    resolution,
    ratio,
    duration: Number(duration),
    generateAudio,
    ...(seedValue !== undefined && Number.isInteger(seedValue) ? { seed: seedValue } : {}),
    watermark,
    returnLastFrame,
    ...(useWebSearch ? { tools: [{ type: 'web_search' }] } : {}),
  }
}

export const toContentItem = (media: SelectedMedia): VideoContentItem => {
  if (media.type === 'Image') {
    return {
      type: 'image_url',
      image_url: { url: media.url },
      role: media.role === 'reference_video' || media.role === 'reference_audio' ? 'reference_image' : media.role,
      name: media.name,
    }
  }

  if (media.type === 'Video') {
    return {
      type: 'video_url',
      video_url: { url: media.url },
      role: 'reference_video',
      name: media.name,
    }
  }

  return {
    type: 'audio_url',
    audio_url: { url: media.url },
    role: 'reference_audio',
    name: media.name,
  }
}

