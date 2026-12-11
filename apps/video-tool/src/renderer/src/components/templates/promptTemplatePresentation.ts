import type { AssetItem } from '@hoodmagic/video-core'
import type {
  PromptTemplate,
  PromptTemplateDraft,
  PromptTemplateMediaKind,
  PromptTemplateType,
} from '@hoodmagic/storage'
import { isPromptTemplatePreviewAssetId } from '@hoodmagic/storage'

type PromptTemplatePreviewSource = Pick<
  PromptTemplate | PromptTemplateDraft,
  'mediaKind' | 'previewImageAssetId' | 'videoCoverImageAssetId'
>

const imageTemplateTypes = new Set<PromptTemplateType>(['text_to_image', 'reference_to_image', 'image_edit'])
const videoTemplateTypes = new Set<PromptTemplateType>([
  'text_to_video',
  'first_frame_to_video',
  'first_last_frame_to_video',
  'reference_to_video',
])
const referenceTemplateTypes = new Set<PromptTemplateType>([
  'reference_to_image',
  'image_edit',
  'first_frame_to_video',
  'first_last_frame_to_video',
  'reference_to_video',
])

export const hasPromptTemplateReference = (type: PromptTemplateType): boolean => referenceTemplateTypes.has(type)

export const promptTemplateTypeForReference = (
  mediaKind: PromptTemplateMediaKind,
  hasReference: boolean,
  currentType?: PromptTemplateType,
): PromptTemplateType => {
  const mediaTypes = mediaKind === 'image' ? imageTemplateTypes : videoTemplateTypes
  if (currentType && mediaTypes.has(currentType) && hasPromptTemplateReference(currentType) === hasReference) {
    return currentType
  }
  if (mediaKind === 'image') {
    return hasReference ? 'reference_to_image' : 'text_to_image'
  }
  return hasReference ? 'reference_to_video' : 'text_to_video'
}

export const getPromptTemplatePreviewAssetId = (templateOrDraft: PromptTemplatePreviewSource): string | undefined => {
  const assetId =
    templateOrDraft.mediaKind === 'image' ? templateOrDraft.previewImageAssetId : templateOrDraft.videoCoverImageAssetId
  return isPromptTemplatePreviewAssetId(assetId) ? assetId : undefined
}

export const safePromptTemplatePreviewUrl = (asset: Pick<AssetItem, 'url' | 'assetUrl'>): string | undefined => {
  const value = asset.url?.trim() || asset.assetUrl?.trim()
  if (!value) return undefined

  try {
    const { protocol } = new URL(value)
    return protocol === 'https:' || protocol === 'hoodmagic-image:' ? value : undefined
  } catch {
    return undefined
  }
}

export const resolvePromptTemplatePreview = (
  templateOrDraft: PromptTemplatePreviewSource,
  assets: readonly AssetItem[],
): string | undefined => {
  const previewAssetId = getPromptTemplatePreviewAssetId(templateOrDraft)
  const asset = previewAssetId
    ? assets.find((candidate) => candidate.id === previewAssetId && candidate.assetType === 'Image')
    : undefined
  return asset ? safePromptTemplatePreviewUrl(asset) : undefined
}
