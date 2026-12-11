/* Prompt-template domain types. */

export type PromptTemplateMediaKind = 'image' | 'video'
export type ImagePromptTemplateType = 'text_to_image' | 'reference_to_image' | 'image_edit'
export type VideoPromptTemplateType =
  | 'text_to_video'
  | 'first_frame_to_video'
  | 'first_last_frame_to_video'
  | 'reference_to_video'
export type PromptTemplateType = ImagePromptTemplateType | VideoPromptTemplateType

export type PromptTemplateVariable = {
  key: string
  label: string
  placeholder?: string
  required?: boolean
  defaultValue?: string
}

export type PromptTemplateCategory = {
  id: string
  name: string
  parentId: string | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export type ImageTemplateParams = {
  providerProfileId?: string
  modelConfigId?: string
  size?: string
  quality?: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  outputFormat?: 'png' | 'jpeg' | 'webp'
  count?: number
}

export type VideoTemplateParams = {
  provider?: 'hoodmagic' | 'volcengine'
  model?: string
  resolution?: '480p' | '720p' | '1080p'
  ratio?: 'adaptive' | '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9'
  duration?: number
  generateAudio?: boolean
  enableWebSearch?: boolean
  watermark?: boolean
  returnLastFrame?: boolean
}

export type PromptTemplateBase = {
  id: string
  title: string
  prompt: string
  categoryId?: string
  variables: PromptTemplateVariable[]
  tags: string[]
  isFavorite: boolean
  previewImageAssetId?: string
  videoCoverImageAssetId?: string
  source: 'user' | 'imported'
  createdAt: string
  updatedAt: string
}

export type PromptTemplate =
  | (PromptTemplateBase & {
      mediaKind: 'image'
      templateType: ImagePromptTemplateType
      recommendedParams: ImageTemplateParams
    })
  | (PromptTemplateBase & {
      mediaKind: 'video'
      templateType: VideoPromptTemplateType
      recommendedParams: VideoTemplateParams
    })

export type PromptTemplateLibrary = Readonly<{
  categories: readonly PromptTemplateCategory[]
  templates: readonly PromptTemplate[]
}>

export type PromptTemplateMutationContext = Readonly<{
  now: string
  createId: (prefix: 'prompt-category' | 'prompt-template') => string
}>

export type PromptTemplateCategoryDraft = Readonly<{
  id?: string
  name: string
  parentId?: string | null
  sortOrder?: number
}>

type DraftFields<T> = Omit<T, 'id' | 'createdAt' | 'updatedAt' | 'source' | 'variables' | 'tags'> & {
  variables: readonly PromptTemplateVariable[]
  tags: readonly string[]
  id?: string
  source?: PromptTemplateBase['source']
}

export type PromptTemplateDraft = Readonly<
  | DraftFields<Extract<PromptTemplate, { mediaKind: 'image' }>>
  | DraftFields<Extract<PromptTemplate, { mediaKind: 'video' }>>
>

export type PromptTemplateFilters = Readonly<{
  mediaKind?: PromptTemplateMediaKind
  templateType?: PromptTemplateType
  categoryId?: string
  includeDescendants?: boolean
  isFavorite?: boolean
  tag?: string
  search?: string
}>
