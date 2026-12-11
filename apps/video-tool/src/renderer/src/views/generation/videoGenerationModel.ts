import { getVideoModelInputRules } from '@hoodmagic/video-core'
import type {
  AssetItem,
  AssetType,
  VideoContentRole,
  VideoGenerationMode,
  VideoRatio,
  VideoResolution,
} from '@hoodmagic/video-core'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/video'
import { findReadyRuntimeCatalogModel, runtimeCatalogDefaultModelId } from '../../media/mediaCatalogModel'

export { buildVideoGenerationRequest, toContentItem } from '../../../../shared/nativeTools/chatVideoRequest'
export type { SelectedMedia } from '../../../../shared/nativeTools/chatVideoRequest'
import type { SelectedMedia } from '../../../../shared/nativeTools/chatVideoRequest'

export const FIXED_VIDEO_RESOLUTIONS: readonly VideoResolution[] = ['360p', '540p', '480p', '512p', '720p', '768p', '1080p', '2k', '4k']

export const FIXED_VIDEO_RATIOS: readonly VideoRatio[] = ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9']

export const FIXED_VIDEO_DURATIONS: readonly number[] = [-1, ...Array.from({ length: 12 }, (_, index) => index + 4)]

export const resolveFixedVideoDuration = (duration: number): number => {
  if (!Number.isFinite(duration)) return 5
  return FIXED_VIDEO_DURATIONS.reduce((closest, candidate) =>
    Math.abs(candidate - duration) < Math.abs(closest - duration) ? candidate : closest,
  )
}

export type CatalogVideoDraft = Readonly<{
  modelConfigId: string
  model: string
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  useWebSearch: boolean
  returnLastFrame: boolean
}>

export const resolveRuntimeVideoDraft = (
  current: CatalogVideoDraft,
  catalog: ProviderRuntimeCatalogPublicDto,
): CatalogVideoDraft => {
  if (catalog.models.length === 0) return current
  let selected = findReadyRuntimeCatalogModel(catalog, current.modelConfigId, 'video', 'chat')
  if (!selected && !current.modelConfigId) {
    const defaultModelId = runtimeCatalogDefaultModelId(catalog, 'video')
    if (defaultModelId && defaultModelId !== current.modelConfigId) {
      selected = findReadyRuntimeCatalogModel(catalog, defaultModelId, 'video', 'chat')
    }
  }
  if (!selected) {
    return {
      ...current,
      modelConfigId: current.modelConfigId,
      model: current.model,
    }
  }
  const supportedResolutions =
    selected.model.mediaKind === 'video' ? selected.model.capabilities.supportedResolutions : []
  const resolution = supportedResolutions.includes(current.resolution)
    ? current.resolution
    : supportedResolutions.includes('720p')
      ? '720p'
      : (supportedResolutions[0] ?? current.resolution)
  if (selected.model.mediaKind !== 'video') return current
  const capabilities = selected.model.capabilities
  const ratio = capabilities.supportedRatios.includes(current.ratio)
    ? current.ratio
    : (capabilities.supportedRatios[0] ?? 'adaptive')
  const duration =
    current.duration === -1 && capabilities.allowSmartDuration
      ? -1
      : Math.min(
          capabilities.durationMax,
          Math.max(
            capabilities.durationMin,
            Number.isFinite(current.duration) && current.duration > 0 ? current.duration : 5,
          ),
        )
  return {
    ...current,
    modelConfigId: selected.model.modelConfigId,
    model: selected.model.display.modelLabel,
    resolution,
    ratio,
    duration,
    generateAudio: capabilities.supportsAudio && current.generateAudio,
    useWebSearch: capabilities.supportsWebSearch && current.useWebSearch,
    returnLastFrame: capabilities.supportsLastFrame && current.returnLastFrame,
  }
}

export const getDefaultRole = (assetType: AssetType): VideoContentRole => {
  if (assetType === 'Video') {
    return 'reference_video'
  }

  if (assetType === 'Audio') {
    return 'reference_audio'
  }

  return 'reference_image'
}

export const toSelectedMedia = (asset: AssetItem): SelectedMedia => ({
  id: asset.id,
  assetId: asset.id,
  name: asset.name,
  url: asset.assetUrl,
  type: asset.assetType,
  role: getDefaultRole(asset.assetType),
  ...(asset.url ? { previewUrl: asset.url } : {}),
})

export const getAssetTypeFromFile = (file: File): AssetType | undefined => {
  if (file.type.startsWith('image/')) {
    return 'Image'
  }

  if (file.type.startsWith('video/')) {
    return 'Video'
  }

  if (file.type.startsWith('audio/')) {
    return 'Audio'
  }

  const name = file.name.toLowerCase()
  if (/\.(jpe?g|png|webp|bmp|gif|tiff?)$/.test(name)) {
    return 'Image'
  }

  if (/\.(mp4|mov)$/.test(name)) {
    return 'Video'
  }

  if (/\.(mp3|wav)$/.test(name)) {
    return 'Audio'
  }

  return undefined
}

export const videoModeSupported = (
  mode: VideoGenerationMode,
  capabilities?: Readonly<{
    operations?: Partial<Record<VideoGenerationMode, 'ready' | 'unsupported' | 'unintegrated'>> | undefined
    supportsFirstFrame: boolean
    supportsFirstLastFrame: boolean
    supportsOmniReference: boolean
  }>,
): boolean => {
  if (!capabilities) return false
  if (capabilities.operations?.[mode] !== undefined) return capabilities.operations[mode] === 'ready'
  return mode === 'text_only' || (mode === 'first_frame' && capabilities.supportsFirstFrame) ||
    (mode === 'first_last_frame' && capabilities.supportsFirstLastFrame) ||
    (mode === 'reference' && capabilities.supportsOmniReference)
}

/** Material readiness is separate from model availability. Never discard draft media. */
export const videoMaterialIssue = (
  mode: VideoGenerationMode,
  media: readonly SelectedMedia[],
  prompt: string,
  uploading: boolean,
  model: string | import('@hoodmagic/video-core').VideoModelInputRules = '',
  providerResources: readonly Pick<import('@hoodmagic/video-core').ProviderResourceReference,'mediaKind'>[] = [],
  elementCount = 0,
): string | undefined => {
  const limits = typeof model === 'string' ? getVideoModelInputRules(model) : model
  if (providerResources.length && mode !== 'reference') return 'provider_resources'
  if (uploading) return 'uploading'
  if (mode === 'text_only') return prompt.trim() ? undefined : 'prompt'
  if (media.some((item) => item.missing)) return 'source_missing'
  const images = media.filter((item) => item.type === 'Image')
  const videos = media.filter((item) => item.type === 'Video')
  const audios = media.filter((item) => item.type === 'Audio')
  if (mode === 'avatar') return images.length === 1 && audios.length === 1 && videos.length === 0 ? undefined : 'avatar'
  if (mode === 'lip_sync') return videos.length === 1 && audios.length === 1 && images.length <= (limits.lipSyncImageMax ?? 0) && images.every(item => item.role === 'reference_image') ? undefined : 'lip_sync'
  if (mode === 'motion_control') return images.length === 1 && videos.length === 1 && audios.length === 0 ? undefined : 'motion_control'
  if (mode === 'last_frame')
    return media.length === 1 && images.length === 1 && images[0]?.role === 'last_frame'
      ? undefined
      : 'first_last_frame'
  if (mode === 'first_frame')
    return media.length === 1 && images.length === 1 && images[0]?.role === 'first_frame' ? undefined : 'first_frame'
  if (mode === 'first_last_frame')
    return media.length === 2 &&
      images.length === 2 &&
      images.filter((item) => item.role === 'first_frame').length === 1 &&
      images.filter((item) => item.role === 'last_frame').length === 1
      ? undefined
      : 'first_last_frame'
  const imageCount = images.length + providerResources.filter(r=>r.mediaKind==='image').length
  const videoCount = videos.length + providerResources.filter(r=>r.mediaKind==='video').length
  const audioCount = audios.length + providerResources.filter(r=>r.mediaKind==='audio').length
  if (imageCount > limits.imageMax || videoCount > limits.videoMax || audioCount > limits.audioMax)
    return 'limit'
  const visualElements = mode === 'reference' && Number.isInteger(elementCount) && elementCount > 0 ? elementCount : 0
  if (imageCount + videoCount + audioCount + visualElements === 0 || (limits.audioRequiresVisualReference && imageCount + videoCount + visualElements === 0)) return 'visual'
  if (
    images.some((item) => item.role !== 'reference_image') ||
    videos.some((item) => item.role !== 'reference_video') ||
    audios.some((item) => item.role !== 'reference_audio')
  )
    return 'roles'
  return undefined
}

export const videoReadinessLabel = (issue: string | undefined, chinese: boolean): string | undefined => {
  const messages: Record<string, readonly [string, string]> = {
    minimax_unsupported: ['请移除当前型号不支持的 MiniMax 参数', 'Remove unsupported MiniMax settings'],
    minimax_invalid: ['请选择有效的提示词扩展模式', 'Choose a valid prompt expansion mode'],
    kling_session_required: ['请先初始化、选择并应用当前视频选区', 'Initialize, select and apply the current video selection first'],
    kling_unsupported: ['请移除当前操作不支持的可灵参数', 'Remove unsupported Kling settings'],
    kling_reference_video: ['参考视频需要关闭声音并启用多镜头', 'Reference video requires audio off and multiple shots on'],
    emoji_required: ['请选择表情模板', 'Choose an expression preset'],
    vace_required: ['请选择视频处理功能', 'Choose a video processing function'],
    vace_invalid: ['请检查视频处理角色与必填参数', 'Check video processing roles and required parameters'],
    resource_unsupported: ['当前模式不支持所选远端资源，请明确移除或更换', 'Remove or replace provider resources unsupported by this mode'],
    bailian_unsupported: ['移除当前操作不支持的服务参数', 'Remove unsupported service parameters'],
    provider_resources: ['当前型号或模式不能使用已保存的账号素材，请移除或返回原配置', 'Remove saved account resources or restore the original model and reference mode'],
    motion_orientation: ['请选择人物朝向', 'Choose the character orientation'],
    face_required: ['请先检测并选择目标人脸', 'Detect and select the target face first'],
    lip_sync_invalid: ['请检查对嘴型时间与音量参数；音频终点必须晚于起点', 'Check lip-sync timing and volume; audio end must be after start'],
    draft_unsupported: ['当前型号不支持草稿，请明确关闭草稿预览', 'Turn off the unsupported draft preview explicitly'],
    specialized_unsupported: ['请移除当前型号不支持的专用参数', 'Remove unsupported model-specific parameters'],
    avatar: ['请选择一张人物图片和一段驱动音频', 'Select one portrait image and one driving audio'],
    lip_sync: ['请选择一段原视频和一段音频', 'Select one source video and one audio'],
    motion_control: ['请选择一张人物图片和一段动作视频', 'Select one character image and one motion video'],
    parameters: [
      '当前参数不适用于所选模型，请调整清晰度、比例或时长',
      'Adjust resolution, ratio or duration for the selected model',
    ],
    seed: [
      '随机种子不适用于当前模型或数值无效，请清空或调整',
      'Clear or adjust the seed; it is unsupported or invalid',
    ],
    source_missing: ['部分素材无法恢复，请重新选择标记的素材；其他草稿已保留', 'Reselect missing materials; the rest of your draft is preserved'],
    uploading: ['素材正在上传，请稍候', 'Wait for materials to finish uploading'],
    prompt: ['请输入视频描述', 'Enter a video description'],
    first_frame: ['请选择恰好一张图片，并将角色设为首帧', 'Select exactly one image with the first-frame role'],
    first_last_frame: [
      '请选择两张图片，分别指定首帧和尾帧；其他素材保留在草稿中，请移除后提交',
      'Select two images with distinct first/last-frame roles; remove other draft materials before submitting',
    ],
    limit: ['素材数量超出所选型号限制，请调整素材', 'Reference count exceeds the selected model limits'],
    visual: ['全能参考至少需要一张图片或一段视频，不能只有音频', 'Add an image or video; audio alone cannot be used'],
    roles: ['素材角色与全能参考不一致，请将首尾帧改为参考图片', 'Change first/last-frame roles to reference image'],
    model: [
      '当前模型不支持此生成方式，请选择其他方式；素材草稿已保留',
      'This model does not support this mode; draft materials are preserved',
    ],
    configuration: ['请先选择已就绪的视频模型', 'Choose a configured video model'],
  }
  return issue ? messages[issue]?.[chinese ? 0 : 1] : undefined
}
