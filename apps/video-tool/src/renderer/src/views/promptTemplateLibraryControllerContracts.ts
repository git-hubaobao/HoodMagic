import type { PromptTemplate, PromptTemplateCategory, PromptTemplateDraft } from '@hoodmagic/storage'
import type { Dispatch, RefObject, SetStateAction } from 'react'

import type { VideoToolApi } from '../../../shared/video'
import type { getCopy } from '../i18n'
import type {
  PromptTemplateApplication,
  PromptTemplateApplyResult,
  PromptTemplateApplyTarget,
  PromptTemplateLibrarySnapshot,
} from './promptTemplateLibraryOperations'

export type PromptTemplateLibraryControllerOptions = Readonly<{
  api: VideoToolApi
  language: 'zh' | 'en'
  target?: PromptTemplateApplyTarget
  onApply?: (application: PromptTemplateApplication) => PromptTemplateApplyResult | Promise<PromptTemplateApplyResult>
}>

export type PromptTemplateLibraryController = Readonly<{
  api: VideoToolApi
  copy: ReturnType<typeof getCopy>['templates']
  target: PromptTemplateApplyTarget | undefined
  onApply: PromptTemplateLibraryControllerOptions['onApply'] | undefined
  searchRef: RefObject<HTMLInputElement | null>
  categories: PromptTemplateCategory[]
  filteredTemplates: PromptTemplate[]
  loading: boolean
  error: string
  status: string
  search: string
  categoryId: string
  editorDraft: PromptTemplateDraft | undefined
  editorSaveError: string
  categoryEditorOpen: boolean
  categoryDraftId: string | undefined
  categoryName: string
  categoryParentId: string
  deleteTemplateId: string | undefined
  deleteCategoryId: string | undefined
  applyTemplate: PromptTemplate | undefined
  variableValues: Record<string, string>
  applyError: string
  exportName: string
  setSearch: Dispatch<SetStateAction<string>>
  setCategoryId: Dispatch<SetStateAction<string>>
  setEditorDraft: Dispatch<SetStateAction<PromptTemplateDraft | undefined>>
  setEditorSaveError: Dispatch<SetStateAction<string>>
  setCategoryEditorOpen: Dispatch<SetStateAction<boolean>>
  setCategoryDraftId: Dispatch<SetStateAction<string | undefined>>
  setCategoryName: Dispatch<SetStateAction<string>>
  setCategoryParentId: Dispatch<SetStateAction<string>>
  setDeleteTemplateId: Dispatch<SetStateAction<string | undefined>>
  setDeleteCategoryId: Dispatch<SetStateAction<string | undefined>>
  setApplyTemplate: Dispatch<SetStateAction<PromptTemplate | undefined>>
  setVariableValues: Dispatch<SetStateAction<Record<string, string>>>
  setExportName: Dispatch<SetStateAction<string>>
  load: () => Promise<void>
  mutate: (
    operation: () => Promise<PromptTemplateLibrarySnapshot>,
    onSuccess?: () => void,
    onError?: () => void,
  ) => Promise<void>
  submitCategory: () => Promise<void>
  closeCategoryEditor: () => void
  submitTemplate: (draft: PromptTemplateDraft) => Promise<void>
  importPack: () => Promise<void>
  exportPack: () => Promise<void>
  openApply: (template: PromptTemplate) => void
  applySelectedTemplate: () => Promise<void>
}>
