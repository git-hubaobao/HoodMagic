import type {
  ImageTemplateParams,
  PromptTemplate,
  PromptTemplateCategory,
  PromptTemplateDraft,
  PromptTemplateMediaKind,
  PromptTemplateType,
  VideoTemplateParams,
} from '@hoodmagic/storage'
import type { RefObject } from 'react'

import type { VideoToolApi } from '../../../shared/video'

export type PromptTemplateApplyField = 'prompt' | keyof ImageTemplateParams | keyof VideoTemplateParams

export type PromptTemplateApplySkipReason =
  | 'media_mismatch'
  | 'target_missing'
  | 'target_unsupported'
  | 'recommendation_unavailable'

export type PromptTemplateApplyNotice =
  | 'references_not_included'
  | 'mask_not_included'
  | 'existing_references_preserved'

export type PromptTemplateApplyResult = Readonly<{
  appliedFields: readonly PromptTemplateApplyField[]
  skippedFields: readonly Readonly<{
    field: PromptTemplateApplyField
    reason: PromptTemplateApplySkipReason
  }>[]
  notices: readonly PromptTemplateApplyNotice[]
}>

export type PromptTemplateApplication = Readonly<{
  template: PromptTemplate
  renderedPrompt: string
}>

export type PromptTemplateApplyTarget =
  | Readonly<{ kind: 'chat'; workspaceItemId: string; label: string }>
  | Readonly<{
      kind: 'canvas'
      workspaceItemId: string
      workflowId: string
      nodeId: string
      mediaKind: 'image' | 'video'
      label: string
    }>

export type PromptTemplateOpenRequest = Readonly<{
  target: import('../features/templates/TemplateTextTarget').CapturedTemplateTextTarget
  openerRef: RefObject<HTMLElement | null>
}>

const IMAGE_RECOMMENDATION_FIELDS = [
  'providerProfileId',
  'modelConfigId',
  'size',
  'quality',
  'outputFormat',
  'count',
] as const satisfies readonly (keyof ImageTemplateParams)[]

const VIDEO_RECOMMENDATION_FIELDS = [
  'provider',
  'model',
  'resolution',
  'ratio',
  'duration',
  'generateAudio',
  'enableWebSearch',
  'watermark',
  'returnLastFrame',
] as const satisfies readonly (keyof VideoTemplateParams)[]

const hasOwn = (value: object, key: PropertyKey): boolean => Object.hasOwn(value, key)

const recommendationFields = (template: PromptTemplate): PromptTemplateApplyField[] =>
  (template.mediaKind === 'image' ? IMAGE_RECOMMENDATION_FIELDS : VIDEO_RECOMMENDATION_FIELDS).filter((field) =>
    hasOwn(template.recommendedParams, field),
  )

export const templateOperationNotices = (type: PromptTemplateType): PromptTemplateApplyNotice[] => {
  if (type === 'image_edit') return ['mask_not_included']
  if (
    type === 'reference_to_image' ||
    type === 'first_frame_to_video' ||
    type === 'first_last_frame_to_video' ||
    type === 'reference_to_video'
  ) {
    return ['references_not_included']
  }
  return []
}

export const buildPromptTemplateApplyResult = (
  template: PromptTemplate,
  targetMediaKind: PromptTemplateMediaKind,
): PromptTemplateApplyResult => {
  const fields: PromptTemplateApplyField[] = ['prompt', ...recommendationFields(template)]
  if (template.mediaKind !== targetMediaKind) {
    return {
      appliedFields: [],
      skippedFields: fields.map((field) => ({
        field,
        reason: 'media_mismatch' as const,
      })),
      notices: templateOperationNotices(template.templateType),
    }
  }
  return {
    appliedFields: fields,
    skippedFields: [],
    notices: templateOperationNotices(template.templateType),
  }
}

type PromptTemplateListApi = Pick<VideoToolApi, 'listPromptTemplateCategories' | 'listPromptTemplates'>

export type PromptTemplateLibrarySnapshot = Readonly<{
  categories: readonly PromptTemplateCategory[]
  templates: readonly PromptTemplate[]
}>

export const loadPromptTemplateLibrary = async (api: PromptTemplateListApi): Promise<PromptTemplateLibrarySnapshot> => {
  const [categories, templates] = await Promise.all([api.listPromptTemplateCategories(), api.listPromptTemplates()])
  return { categories, templates }
}

export const reconcilePromptTemplateCategorySelection = (
  categoryId: string,
  categories: readonly PromptTemplateCategory[],
): string => (categoryId && categories.some((category) => category.id === categoryId) ? categoryId : '')

export const promptTemplateToDraft = (template: PromptTemplate): PromptTemplateDraft => {
  const { createdAt: _createdAt, updatedAt: _updatedAt, ...draft } = template
  return draft
}

export const createEmptyPromptTemplateDraft = (): PromptTemplateDraft => ({
  title: '',
  prompt: '',
  mediaKind: 'image',
  templateType: 'text_to_image',
  variables: [],
  tags: [],
  isFavorite: false,
  recommendedParams: {},
})
