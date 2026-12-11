import { klingVideoElementCount } from './klingVideoParameters'
import { validateVideoOperationReadiness } from './videoOperationParameters'
import { resolveVideoModelConfig } from './models'
import { getReviewedVideoModelConfig, getVideoModelInputRules, getVideoOperationAvailability, getVideoOutputFormats, getVideoSourceDurationSentinel } from './videoModelRules'
import type {
  VideoContentItem,
  VideoGenerationRequest,
  VideoModelConfig,
  VideoRatio,
  VideoResolution,
} from './shared/types/videoGeneration'

export type VideoValidationIssue = {
  code: string
  message: string
}

export type VideoValidationResult =
  | {
      ok: true
    }
  | {
      ok: false
      issues: VideoValidationIssue[]
    }

const allowedResolutions = new Set<VideoResolution>(['360p', '480p', '512p', '540p', '720p', '768p', '1080p', '2k', '4k'])
const allowedRatios = new Set<VideoRatio>(['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])

export const getContentText = (content: readonly VideoContentItem[]): string => {
  return content
    .filter((item): item is Extract<VideoContentItem, { type: 'text' }> => item.type === 'text')
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join('\n')
}

const isNonEmptyUrl = (value: unknown): value is string => {
  return typeof value === 'string' && value.trim().length > 0
}

export const validateVideoGenerationRequest = (
  request: VideoGenerationRequest,
  modelConfig: VideoModelConfig = getReviewedVideoModelConfig(request.model) ?? resolveVideoModelConfig(request.model),
): VideoValidationResult => {
  const issues: VideoValidationIssue[] = []
  const inputRules = getVideoModelInputRules(request.model)
  if (request.minimax && Object.keys(request.minimax).length && (request.provider !== 'minimax' ||
    request.minimax.promptExpansionMode !== undefined && request.model !== 'MiniMax-H3-Max' ||
    request.minimax.videoAgent !== undefined && request.model !== 'minimax-video-agent')) issues.push({code:'minimax_parameters_not_supported',message:'MiniMax parameters must match their exact documented model and operation.'})
  const official = request.officialAssetReferences ?? request.officialRegistrations ?? []
  if (official.length && (request.provider !== 'volcengine' || request.mode !== 'reference' ||
      !['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'].includes(request.model)))
    issues.push({code:'official_registration_not_supported',message:'Official portraits require a verified Seedance reference model.'})
  const officialImages = official.filter(ref => ref.mediaKind === 'image').length
  const officialVideos = official.filter(ref => ref.mediaKind === 'video').length
  const officialAudios = official.filter(ref => ref.mediaKind === 'audio').length
  const elementCount = request.provider === 'kling' ? klingVideoElementCount(request.model, request.mode, request.kling) : 0
  const contentText = getContentText(request.content)
  const images = request.content.filter((item) => item.type === 'image_url')
  const videos = request.content.filter((item) => item.type === 'video_url')
  const audios = request.content.filter((item) => item.type === 'audio_url')
  const firstFrameImages = images.filter((item) => item.role === 'first_frame' || !item.role)
  const lastFrameImages = images.filter((item) => item.role === 'last_frame')
  const referenceImages = images.filter((item) => item.role === 'reference_image')

  if (request.model === 'MiniMax-H3' || request.model === 'MiniMax-H3-Max') {
    const textItems = request.content.filter(item => item.type === 'text')
    if (textItems.length !== 1 || !contentText || textItems.some(item => item.type === 'text' && item.text.length > 7000)) {
      issues.push({ code: 'invalid_prompt', message: 'This model requires one non-empty prompt of at most 7000 characters.' })
    }
  }

  if (request.attachments?.length && ((!['wan3.0-video', 'wan3.0-video-prime'].includes(request.model)) || !['reference', 'edit', 'extend'].includes(request.mode) || request.attachments.length > 1)) issues.push({ code: 'attachments_not_supported', message: 'These attachments are not supported in this operation.' })
  issues.push(...validateVideoOperationReadiness(request).map(({ code, message }) => ({ code, message })))
  const specialized = ['avatar', 'lip_sync', 'motion_control'].includes(request.mode)
  const advanced = request.mode === 'edit' || request.mode === 'extend'
  if ((advanced || specialized || request.mode === 'last_frame') && getVideoOperationAvailability(request.model, request.mode) !== 'ready') issues.push({ code: 'operation_not_supported', message: 'This operation is not available for the selected model.' })
  if (request.outputFormat && !getVideoOutputFormats(request.model).includes(request.outputFormat)) issues.push({ code: 'output_format_not_supported', message: 'This model does not support the selected video format.' })
  if (advanced && (!request.primarySource || videos.length === 0 || (inputRules.promptRequired && !contentText))) issues.push({ code: 'primary_source_required', message: 'Select one primary source video and enter an instruction.' })
  if (advanced && (firstFrameImages.length > 0 || lastFrameImages.length > 0)) issues.push({ code: 'mixed_generation_modes', message: 'Video operations require reference media roles.' })
  if (!advanced && (request.primarySource || request.editRange || request.extendDirection)) issues.push({ code: 'operation_parameters_invalid', message: 'Operation parameters are not valid in this mode.' })
  if (request.mode !== 'edit' && request.editRange) issues.push({ code: 'operation_parameters_invalid', message: 'An edit range requires edit mode.' })
  if (request.mode !== 'extend' && request.extendDirection) issues.push({ code: 'operation_parameters_invalid', message: 'An extension direction requires extend mode.' })
  if (request.mode === 'last_frame' && (images.length !== 1 || lastFrameImages.length !== 1 || videos.length + audios.length > 0)) issues.push({ code: 'invalid_last_frame_mode', message: 'Tail-frame mode requires one tail image.' })

  if (!contentText && request.mode === 'text_only') {
    issues.push({
      code: 'prompt_required',
      message: 'Prompt/content text is required.',
    })
  }

  if (!allowedResolutions.has(request.resolution)) {
    issues.push({
      code: 'invalid_resolution',
      message: 'Resolution must be 360p, 480p, 512p, 540p, 720p, 768p, 1080p, 2k, or 4k.',
    })
  } else if (
    (modelConfig.supportedResolutions !== undefined &&
      !modelConfig.supportedResolutions.includes(request.resolution)) ||
    (modelConfig.supportedResolutions === undefined &&
      ((request.resolution === '1080p' && !modelConfig.supports1080p) || request.resolution === '4k'))
  ) {
    issues.push({
      code: 'resolution_not_supported',
      message:
        request.resolution !== '1080p'
          ? `This model does not support ${request.resolution}.`
          : modelConfig.supportedResolutions === undefined
            ? 'Seedance 2.0 fast does not support 1080p.'
            : 'This model does not support 1080p.',
    })
  }

  if (!allowedRatios.has(request.ratio)) {
    issues.push({
      code: 'invalid_ratio',
      message: 'Ratio must be adaptive, 16:9, 9:16, 1:1, 4:3, 3:4, or 21:9.',
    })
  } else if (modelConfig.supportedRatios !== undefined && !modelConfig.supportedRatios.includes(request.ratio)) {
    issues.push({
      code: 'ratio_not_supported',
      message: `This model does not support ${request.ratio}.`,
    })
  }

  const isSmartDuration = request.duration === -1
  const isSourceDurationSentinel = isSmartDuration && request.provider === 'kling' && getVideoSourceDurationSentinel(request.model, request.mode) !== undefined
  if (!Number.isInteger(request.duration)) {
    issues.push({
      code: 'invalid_duration',
      message: 'Duration must be an integer.',
    })
  } else if (isSmartDuration && !isSourceDurationSentinel && !modelConfig.allowSmartDuration) {
    issues.push({
      code: 'smart_duration_not_supported',
      message: 'This model does not support smart duration -1.',
    })
  } else if (
    !isSmartDuration &&
    (request.duration < modelConfig.durationMin || request.duration > modelConfig.durationMax)
  ) {
    issues.push({
      code: 'duration_out_of_range',
      message: `Duration must be ${modelConfig.durationMin}-${modelConfig.durationMax} seconds, or -1 when supported.`,
    })
  }

  if (!['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'reference', 'edit', 'extend', 'avatar', 'lip_sync', 'motion_control'].includes(request.mode)) {
    issues.push({ code: 'invalid_mode', message: 'Unknown video generation mode.' })
  }

  if (request.watermark && modelConfig.supportsWatermark === false) {
    issues.push({ code: 'watermark_not_supported', message: 'This model does not support watermark.' })
  }

  if (request.seed !== undefined) {
    if (modelConfig.supportsSeed === false) {
      issues.push({ code: 'seed_not_supported', message: 'This model does not support seed.' })
    }
    if (!Number.isInteger(request.seed) || request.seed < -1 || request.seed > 2147483647) {
      issues.push({
        code: 'invalid_seed',
        message: 'Seed must be an integer from -1 to 2147483647.',
      })
    }
  }

  if (request.tools?.some((tool) => tool.type === 'web_search') && !modelConfig.supportsWebSearch) {
    issues.push({
      code: 'tools_not_supported',
      message: 'Web search tools are only supported by Seedance 2.0 models.',
    })
  }

  if (request.generateAudio && modelConfig.supportsAudio === false) {
    issues.push({
      code: 'audio_not_supported',
      message: 'This model does not support audio generation.',
    })
  }

  if (request.returnLastFrame && !modelConfig.supportsReturnLastFrame) {
    issues.push({
      code: 'last_frame_not_supported',
      message: 'This model does not support returning the last frame.',
    })
  }

  for (const item of images) {
    if (!isNonEmptyUrl(item.image_url.url)) {
      issues.push({ code: 'image_url_required', message: 'Image URL is required.' })
    }
  }

  for (const item of videos) {
    if (!isNonEmptyUrl(item.video_url.url)) {
      issues.push({ code: 'video_url_required', message: 'Video URL is required.' })
    }
  }

  for (const item of audios) {
    if (!isNonEmptyUrl(item.audio_url.url)) {
      issues.push({ code: 'audio_url_required', message: 'Audio URL is required.' })
    }
  }

  const hasFirstOrLastRole = images.some(
    (item) => item.role === 'first_frame' || item.role === 'last_frame' || !item.role,
  )
  const hasReferenceRole = referenceImages.length > 0 || videos.length > 0 || audios.length > 0

  if (hasFirstOrLastRole && hasReferenceRole && request.mode !== 'text_only' && !specialized) {
    issues.push({
      code: 'mixed_generation_modes',
      message: 'First-frame, first/last-frame, and reference modes cannot be mixed.',
    })
  }

  if (specialized) {
    const countValid = request.mode === 'avatar' ? images.length === 1 && audios.length === 1 && videos.length === 0
      : request.mode === 'lip_sync' ? videos.length === 1 && audios.length === 1 && images.length <= inputRules.lipSyncImageMax
      : images.length === 1 && videos.length === 1 && audios.length === 0
    const roleValid = images.every(item => item.role === 'reference_image' || (request.mode !== 'lip_sync' && item.role === 'first_frame')) &&
      videos.every(item => item.role === 'reference_video') && audios.every(item => item.role === 'reference_audio')
    if (!countValid) issues.push({ code: 'specialized_reference_count', message: 'Avatar requires one image and audio; lip sync one video and audio; motion control one image and video.' })
    if (!roleValid) issues.push({ code: 'specialized_reference_role', message: 'Specialized video operations require an explicit non-tail image role and matching video/audio reference roles.' })
  }

  if (request.mode === 'reference' && modelConfig.supportsOmniReference === false) {
    issues.push({
      code: 'reference_mode_not_supported',
      message: 'This model does not support omni-reference generation.',
    })
  }

  if (request.mode === 'first_frame' && modelConfig.supportsFirstFrame === false) {
    issues.push({
      code: 'first_frame_mode_not_supported',
      message: 'This model does not support first-frame generation.',
    })
  }

  if (request.mode === 'first_last_frame' && modelConfig.supportsFirstLastFrame === false) {
    issues.push({
      code: 'first_last_frame_mode_not_supported',
      message: 'This model does not support first/last-frame generation.',
    })
  }

  if (request.mode === 'text_only') {
    if (images.length > 0 || videos.length > 0 || audios.length > 0) {
      issues.push({
        code: 'text_only_has_media',
        message: 'Text-only mode cannot include media references.',
      })
    }
  }

  if (inputRules.frameRatioAdaptive && ['first_frame', 'last_frame', 'first_last_frame'].includes(request.mode) && request.ratio !== 'adaptive') {
    issues.push({ code: 'frame_ratio_must_be_adaptive', message: 'This model follows the first frame aspect ratio.' })
  }

  if (!inputRules.textRatioAdaptive && request.mode === 'text_only' && request.ratio === 'adaptive') {
    issues.push({ code: 'text_ratio_required', message: 'This model requires an explicit text-to-video aspect ratio.' })
  }

  if (request.mode === 'first_frame') {
    if (
      images.length !== 1 ||
      firstFrameImages.length !== 1 ||
      lastFrameImages.length > 0 ||
      videos.length > 0 ||
      audios.length > 0
    ) {
      issues.push({
        code: 'invalid_first_frame_mode',
        message: 'First-frame mode requires exactly one image with role first_frame.',
      })
    }
  }

  if (request.mode === 'first_last_frame') {
    if (
      images.length !== 2 ||
      firstFrameImages.length !== 1 ||
      lastFrameImages.length !== 1 ||
      referenceImages.length > 0 ||
      videos.length > 0 ||
      audios.length > 0
    ) {
      issues.push({
        code: 'invalid_first_last_frame_mode',
        message: 'First/last-frame mode requires two images with first_frame and last_frame roles.',
      })
    }
  }

  if (request.mode === 'reference' || request.mode === 'edit' || request.mode === 'extend') {
    if (firstFrameImages.length > 0 || lastFrameImages.length > 0) {
      issues.push({
        code: 'reference_mode_has_frame_roles',
        message: 'Reference mode cannot use first_frame or last_frame roles.',
      })
    }

    if (referenceImages.length + officialImages > inputRules.imageMax) {
      issues.push({
        code: 'too_many_reference_images',
        message: `This model supports at most ${inputRules.imageMax} reference images.`,
      })
    }

    if (videos.length + officialVideos > inputRules.videoMax) {
      issues.push({
        code: 'too_many_reference_videos',
        message: `This model supports at most ${inputRules.videoMax} reference videos.`,
      })
    }

    if (audios.length + officialAudios > inputRules.audioMax) {
      issues.push({
        code: 'too_many_reference_audios',
        message: `This model supports at most ${inputRules.audioMax} reference audio files.`,
      })
    }

    if (referenceImages.length + officialImages + videos.length + officialVideos + elementCount === 0) {
      if (audios.length + officialAudios > 0 && inputRules.audioRequiresVisualReference) {
        issues.push({
          code: 'audio_requires_visual_reference',
          message: 'Reference audio cannot be used alone; add at least one image or video.',
        })
      } else if (audios.length + officialAudios === 0 && !request.attachments?.length) {
        issues.push({
          code: 'reference_media_required',
          message: 'Reference mode requires at least one reference image or reference video.',
        })
      }
    }
  }

  return issues.length === 0 ? { ok: true } : { ok: false, issues }
}

export const validateAssetSourceUrl = (url: string): VideoValidationResult => {
  const trimmed = url.trim()
  let parsedUrl: URL
  try {
    parsedUrl = new URL(trimmed)
  } catch {
    return {
      ok: false,
      issues: [
        {
          code: 'asset_url_must_be_public',
          message: 'Asset upload currently requires a public http(s) URL; local files need object storage first.',
        },
      ],
    }
  }

  const host = parsedUrl.hostname.toLowerCase()
  const privateIp =
    /^10\./.test(host) || /^127\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)

  if ((parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') || host === 'localhost' || privateIp) {
    return {
      ok: false,
      issues: [
        {
          code: 'asset_url_must_be_public',
          message: 'Asset upload currently requires a public http(s) URL; local files need object storage first.',
        },
      ],
    }
  }

  return { ok: true }
}

