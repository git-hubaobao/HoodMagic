import type {
  ImageProviderProfilePublicDto,
  ImageTask,
  ImageTaskOrigin,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'

import type { VideoToolApi } from '../../../shared/video'

export type MaskedImageEditDraft = Readonly<{
  artifactId?: string
  prompt: string
  maskBytes: ArrayBuffer
  width: number
  height: number
  parameters?: Pick<
    ImageTask['request'],
    'providerProfileId' | 'modelConfigId' | 'size' | 'quality' | 'outputFormat' | 'editSizeOverride'
  >
}>

export type MaskedImageEditApi = Pick<
  VideoToolApi,
  | 'stageImageArtifactReference'
  | 'stageLocalAssetReference'
  | 'stageImageReferences'
  | 'releaseImageReferences'
  | 'createImageTask'
>

export type MaskedImageEditRequest = Pick<
  ImageTask['request'],
  'providerProfileId' | 'modelConfigId' | 'size' | 'editSizeOverride' | 'quality' | 'outputFormat' | 'origin'
>

type CreateMaskedImageEditTaskOptions = Readonly<{
  api: MaskedImageEditApi
  sourceTask?: ImageTask
  sourceAssetId?: string
  request?: MaskedImageEditRequest
  draft: MaskedImageEditDraft
  origin?: ImageTaskOrigin
}>

const sameDimensions = (staged: StagedImageReferencePublicDto, width: number, height: number): boolean =>
  staged.width === width && staged.height === height

export const imageTaskSupportsMaskedEdit = (
  task: ImageTask,
  profiles: readonly ImageProviderProfilePublicDto[],
): boolean => {
  const provider = profiles.find(
    (candidate) => candidate.id === task.request.providerProfileId && candidate.enabled && candidate.hasApiKey,
  )
  const model = provider?.modelConfigs.find(
    (candidate) => candidate.id === task.request.modelConfigId && candidate.enabled,
  )
  return model?.capabilities.maskedEdit === true
}

export const createMaskedImageEditTask = async ({
  api,
  sourceTask,
  draft,
  sourceAssetId,
  request,
  origin,
}: CreateMaskedImageEditTaskOptions): Promise<ImageTask> => {
  const stagedReferenceIds: string[] = []
  try {
    const originalRequest = request ?? sourceTask?.request
    if (
      draft.parameters &&
      originalRequest &&
      (draft.parameters.modelConfigId !== originalRequest.modelConfigId ||
        draft.parameters.providerProfileId !== originalRequest.providerProfileId)
    )
      throw new Error('masked_edit_model_identity_mismatch')
    const sourceRequest =
      originalRequest && draft.parameters ? { ...originalRequest, ...draft.parameters } : originalRequest
    if (!sourceRequest) {
      throw new Error('masked_edit_source_request_missing')
    }
    const source = sourceAssetId
      ? await api.stageLocalAssetReference(sourceAssetId)
      : draft.artifactId
        ? await api.stageImageArtifactReference({ artifactId: draft.artifactId })
        : undefined
    if (!source) {
      throw new Error('masked_edit_source_missing')
    }
    stagedReferenceIds.push(source.referenceId)
    if (!sameDimensions(source, draft.width, draft.height)) {
      throw new Error('masked_edit_source_size_mismatch')
    }

    const stagedMasks = await api.stageImageReferences({
      entries: [
        {
          name: 'hoodmagic-masked-edit.png',
          declaredMimeType: 'image/png',
          bytes: draft.maskBytes,
        },
      ],
    })
    const mask = stagedMasks[0]
    if (mask === undefined || stagedMasks.length !== 1) {
      throw new Error('masked_edit_mask_stage_failed')
    }
    stagedReferenceIds.push(mask.referenceId)
    if (!sameDimensions(mask, source.width, source.height)) {
      throw new Error('masked_edit_mask_size_mismatch')
    }

    return await api.createImageTask({
      providerProfileId: sourceRequest.providerProfileId,
      modelConfigId: sourceRequest.modelConfigId,
      prompt: draft.prompt,
      size: sourceRequest.size,
      quality: sourceRequest.quality,
      outputFormat: sourceRequest.outputFormat,
      count: 1,
      referenceImages: [
        {
          source: 'staged_file',
          referenceId: source.referenceId,
        },
      ],
      mask: {
        source: 'staged_file',
        referenceId: mask.referenceId,
      },
      editMode: 'masked_edit',
      ...(sourceRequest.editSizeOverride !== undefined ? { editSizeOverride: sourceRequest.editSizeOverride } : {}),
      origin: origin ?? sourceRequest.origin,
    })
  } catch (error) {
    if (stagedReferenceIds.length > 0) {
      try {
        await api.releaseImageReferences({
          referenceIds: [...new Set(stagedReferenceIds)],
        })
      } catch {
        // Staged references expire automatically; preserve the actionable submission error.
      }
    }
    throw error
  }
}
