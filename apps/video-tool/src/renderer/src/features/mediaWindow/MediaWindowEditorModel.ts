import type { AssetItem, VideoPrimarySourceIdentity } from '@hoodmagic/video-core'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { cloneOperationDraft, type SharedOperationDraft } from '../../components/generation/SharedOperationDraft'
import { isVideoDurationValid } from '../../components/generation/VideoDurationPicker'
import { projectVideoDurationCapabilities } from '../../components/generation/videoDurationProjection'
import { sameVideoPrimarySourceIdentity } from '../../components/generation/videoPrimarySourceIdentity'
import type { VideoEditorMessageKey } from '../../i18n/features/videoEditor'

/** UI-only values. Business sessions and submissions remain in separate Chat/Canvas controllers. */
export type MediaWindowEditorDraft =
  | { kind: 'video'; operationDraft: SharedOperationDraft }
  | {
      kind: 'image'
      modelConfigId: string
      prompt: string
      size: string
      quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
      outputFormat: 'png' | 'jpeg' | 'webp'
      mask?: { base64: string; mimeType: 'image/png' }
    }
export type MediaWindowEditorSnapshot = {
  surface: 'chat' | 'canvas'
  kind: 'image' | 'video'
  primarySource?: VideoPrimarySourceIdentity | undefined
  source?: VideoPrimarySourceIdentity | { kind: 'image_artifact'; artifactId: string } | undefined
  models: readonly RendererGenerationRuntimeModelDto[]
  originalModelConfigId?: string | undefined
  durationSeconds?: number | undefined
  language: 'zh' | 'en'
  availability: 'available' | 'missing' | 'local_save_failed'
  draft?: MediaWindowEditorDraft | undefined
}
export type VideoWindowModel = Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'video' }>
export type ImageWindowModel = Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'image' }>

export const isEditableVideoModel = (
  model: RendererGenerationRuntimeModelDto,
  surface: 'chat' | 'canvas',
): model is VideoWindowModel =>
  model.mediaKind === 'video' &&
  model.readiness === 'ready' &&
  model.surfaces[surface] === 'ready' &&
  model.capabilities.operations?.edit === 'ready'
export const isEditableImageModel = (
  model: RendererGenerationRuntimeModelDto,
  surface: 'chat' | 'canvas',
): model is ImageWindowModel =>
  model.mediaKind === 'image' &&
  model.readiness === 'ready' &&
  model.surfaces[surface] === 'ready' &&
  model.capabilities.maskedEdit

export function mediaWindowPrimarySource(session: MediaWindowEditorSnapshot): VideoPrimarySourceIdentity | undefined {
  if (session.primarySource) return session.primarySource
  return session.source?.kind === 'video_task' || session.source?.kind === 'generation_artifact'
    ? session.source
    : undefined
}

/** The only automatic model reuse is the original, explicitly Main-admitted editable model. */
export function createMediaWindowEditorDraft(session: MediaWindowEditorSnapshot): MediaWindowEditorDraft {
  if (session.draft?.kind === session.kind) return JSON.parse(JSON.stringify(session.draft)) as MediaWindowEditorDraft
  if (session.kind === 'video') {
    const model = session.models.find(
      (item) => item.modelConfigId === session.originalModelConfigId && isEditableVideoModel(item, session.surface),
    )
    const capabilities = model?.mediaKind === 'video' ? model.capabilities : undefined
    const source = mediaWindowPrimarySource(session)
    const duration = capabilities?.inputRules?.editDurationFollowsSource
      ? -1
      : capabilities
        ? projectVideoDurationCapabilities(capabilities, 'edit', [session.durationSeconds]).durationMin
        : 5
    return {
      kind: 'video',
      operationDraft: {
        modelConfigId: model?.modelConfigId ?? '',
        prompt: '',
        ...(source ? { source } : {}),
        resolution: capabilities?.supportedResolutions[0] ?? '720p',
        aspectRatio:
          capabilities?.inputRules?.operationRatioFollowsSource?.edit ||
          capabilities?.supportedRatios.includes('adaptive')
            ? 'adaptive'
            : (capabilities?.supportedRatios[0] ?? 'adaptive'),
        duration: duration ?? 5,
        outputFormat: capabilities?.outputFormats?.[0] ?? 'mp4',
        direction: 'forward',
        referenceAssetIds: [],
      },
    }
  }
  const model = session.models.find(
    (item) => item.modelConfigId === session.originalModelConfigId && isEditableImageModel(item, session.surface),
  )
  const capabilities = model?.mediaKind === 'image' ? model.capabilities : undefined
  return {
    kind: 'image',
    modelConfigId: model?.modelConfigId ?? '',
    prompt: '',
    size: capabilities?.supportedSizes[0] ?? 'auto',
    quality: capabilities?.supportedQualities[0] ?? 'auto',
    outputFormat: capabilities?.supportedFormats[0] ?? 'png',
  }
}

export function prepareMediaWindowVideoDraft(
  session: MediaWindowEditorSnapshot,
  draft: SharedOperationDraft,
): SharedOperationDraft {
  const primarySource = mediaWindowPrimarySource(session)
  if (!primarySource || (draft.source && !sameVideoPrimarySourceIdentity(draft.source, primarySource))) {
    throw Error(
      session.language === 'zh'
        ? '主视频与窗口来源不匹配，请重新打开原结果。'
        : 'The primary video does not match this window. Reopen the original result.',
    )
  }
  const model = session.models.find((item) => item.modelConfigId === draft.modelConfigId)
  return cloneOperationDraft({
    ...draft,
    source: primarySource,
    ...(model?.mediaKind === 'video' && model.capabilities.inputRules?.editDurationFollowsSource
      ? { duration: -1 }
      : {}),
    ...(model?.mediaKind === 'video' && model.capabilities.inputRules?.operationRatioFollowsSource?.edit
      ? { aspectRatio: 'adaptive' }
      : {}),
  })
}

export type VideoWindowIssueField =
  | 'source'
  | 'model'
  | 'annotations'
  | 'resolution'
  | 'outputFormat'
  | 'aspectRatio'
  | 'references'
  | 'duration'
  | 'editRange'
  | 'seed'
  | 'prompt'

export type VideoWindowIssue = {
  code:
    | 'original_missing'
    | 'local_save_failed'
    | 'source_invalid'
    | 'model_required'
    | 'model_unavailable'
    | 'no_editing_models'
    | 'annotations_unsupported'
    | 'resolution_unsupported'
    | 'format_unsupported'
    | 'ratio_unsupported'
    | 'reference_unavailable'
    | 'references_duplicate'
    | 'duration_invalid'
    | 'edit_range_invalid'
    | 'reference_limit'
    | 'seed_invalid'
    | 'prompt_required'
  field: VideoWindowIssueField
  severity: 'info' | 'error'
  messageKey: VideoEditorMessageKey
}

/** Semantic validation only: callers place each issue beside its owning control.
 * Saving an incomplete draft remains distinct from requesting generation. */
export function videoWindowIssues(
  session: MediaWindowEditorSnapshot,
  draft: SharedOperationDraft,
  assets: readonly AssetItem[],
  requirePrompt = true,
): VideoWindowIssue[] {
  const issues: VideoWindowIssue[] = []
  const add = (
    code: VideoWindowIssue['code'],
    field: VideoWindowIssueField,
    messageKey: VideoEditorMessageKey,
    severity: VideoWindowIssue['severity'] = 'error',
  ) => issues.push({ code, field, severity, messageKey })
  const source = mediaWindowPrimarySource(session)
  if (session.availability === 'missing') add('original_missing', 'source', 'originalMissing')
  else if (session.availability === 'local_save_failed') add('local_save_failed', 'source', 'localSaveFailed')
  else if (!sameVideoPrimarySourceIdentity(source, draft.source))
    add('source_invalid', 'source', 'sourceInvalid')
  const model = session.models.find((item) => item.modelConfigId === draft.modelConfigId)
  if (!draft.modelConfigId) {
    const available = session.models.some((model) => isEditableVideoModel(model, session.surface))
    add(
      available ? 'model_required' : 'no_editing_models',
      'model',
      available ? 'modelRequired' : 'noEditingModels',
      'info',
    )
  } else if (!model || !isEditableVideoModel(model, session.surface))
    add('model_unavailable', 'model', 'modelUnavailable')
  if (!model || !isEditableVideoModel(model, session.surface)) {
    // Missing prompt is still locally explainable before choosing a model.
    // Keep it last so source/model/parameter failures remain the submit reason.
    if (requirePrompt && !draft.prompt.trim()) add('prompt_required', 'prompt', 'promptRequired', 'info')
    return issues
  }
  const capabilities = model.capabilities
  if (draft.annotationDocument && !capabilities.annotationEditing)
    add('annotations_unsupported', 'annotations', 'annotationsUnsupported')
  if (!capabilities.supportedResolutions.includes(draft.resolution))
    add('resolution_unsupported', 'resolution', 'resolutionUnsupported')
  if (!(capabilities.outputFormats ?? ['mp4']).includes(draft.outputFormat))
    add('format_unsupported', 'outputFormat', 'formatUnsupported')
  if (
    !capabilities.inputRules?.operationRatioFollowsSource?.edit &&
    draft.aspectRatio &&
    !capabilities.supportedRatios.includes(draft.aspectRatio)
  )
    add('ratio_unsupported', 'aspectRatio', 'ratioUnsupported')
  const references = (draft.referenceAssetIds ?? []).map((id) => assets.find((asset) => asset.id === id))
  if (references.some((asset) => !asset)) add('reference_unavailable', 'references', 'referenceUnavailable')
  if (
    new Set(draft.referenceAssetIds).size !== (draft.referenceAssetIds?.length ?? 0) ||
    (source?.kind === 'asset' && draft.referenceAssetIds?.includes(source.assetId))
  )
    add('references_duplicate', 'references', 'referencesDuplicate')
  const durations = [
    session.durationSeconds,
    ...references
      .filter((asset) => asset?.assetType === 'Video')
      .map((asset) => asset?.videoInputMediaFacts?.durationSeconds),
  ]
  const projected = projectVideoDurationCapabilities(capabilities, 'edit', durations)
  if (
    !isVideoDurationValid(
      capabilities.inputRules?.editDurationFollowsSource ? -1 : draft.duration,
      projected,
      !!capabilities.inputRules?.editDurationFollowsSource,
    )
  )
    add('duration_invalid', 'duration', 'durationInvalid')
  if (
    draft.editRange &&
    (!Number.isFinite(draft.editRange.startSeconds) ||
      !Number.isFinite(draft.editRange.endSeconds) ||
      draft.editRange.startSeconds < 0 ||
      draft.editRange.endSeconds <= draft.editRange.startSeconds ||
      (session.durationSeconds !== undefined && draft.editRange.endSeconds > session.durationSeconds))
  )
    add('edit_range_invalid', 'editRange', 'editRangeInvalid')
  for (const [type, max, primary] of [
    ['Image', capabilities.inputRules?.imageMax ?? 0, 0],
    ['Video', capabilities.inputRules?.videoMax ?? 0, 1],
    ['Audio', capabilities.inputRules?.audioMax ?? 0, 0],
  ] as const) {
    if (references.filter((asset) => asset?.assetType === type).length + primary > max)
      if (!issues.some((issue) => issue.code === 'reference_limit'))
        add('reference_limit', 'references', 'referenceLimit')
  }
  if (
    draft.seed !== undefined &&
    (!capabilities.supportsSeed || !Number.isInteger(draft.seed) || draft.seed < -1 || draft.seed > 4294967295)
  )
    add('seed_invalid', 'seed', 'seedInvalid')
  if (requirePrompt && !draft.prompt.trim()) add('prompt_required', 'prompt', 'promptRequired', 'info')
  return issues
}

export function videoWindowIssue(
  session: MediaWindowEditorSnapshot,
  draft: SharedOperationDraft,
  assets: readonly AssetItem[],
  requirePrompt = true,
): VideoWindowIssue | undefined {
  return videoWindowIssues(session, draft, assets, requirePrompt)[0]
}

export function imageWindowIssue(
  session: MediaWindowEditorSnapshot,
  draft: Extract<MediaWindowEditorDraft, { kind: 'image' }>,
): string | undefined {
  const zh = session.language === 'zh'
  if (session.availability !== 'available')
    return zh ? '图片原件不可用，请恢复原件后再编辑。' : 'Restore the original image before editing.'
  const model = session.models.find((item) => item.modelConfigId === draft.modelConfigId)
  if (!model || !isEditableImageModel(model, session.surface))
    return zh
      ? '请选择支持蒙版编辑的图片模型；不会自动切换厂商。'
      : 'Choose an image model supporting masked editing. Providers are never switched automatically.'
  if (
    !model.capabilities.supportedSizes.includes(draft.size) ||
    !model.capabilities.supportedFormats.includes(draft.outputFormat) ||
    !model.capabilities.supportedQualities.includes(draft.quality)
  )
    return zh ? '图片参数与当前模型冲突，请手动调整。' : 'Choose image parameters supported by this model.'
  return undefined
}
