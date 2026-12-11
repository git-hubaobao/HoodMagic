import {
  filterPromptTemplates,
  type PromptTemplate,
  type PromptTemplateCategory,
  type PromptTemplateDraft,
  type PromptTemplateFilters,
} from '@hoodmagic/storage'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getCopy } from '../i18n'
import { createPromptTemplateLibraryActions } from './promptTemplateLibraryActions'
import type {
  PromptTemplateLibraryController,
  PromptTemplateLibraryControllerOptions,
} from './promptTemplateLibraryControllerContracts'
import {
  loadPromptTemplateLibrary,
  type PromptTemplateLibrarySnapshot,
  reconcilePromptTemplateCategorySelection,
} from './promptTemplateLibraryOperations'

export function usePromptTemplateLibraryController({
  api,
  language,
  target,
  onApply,
}: PromptTemplateLibraryControllerOptions): PromptTemplateLibraryController {
  const copy = getCopy(language).templates
  const searchRef = useRef<HTMLInputElement | null>(null)
  const mutationGuardRef = useRef(false)
  const [categories, setCategories] = useState<PromptTemplateCategory[]>([])
  const [templates, setTemplates] = useState<PromptTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [editorDraft, setEditorDraft] = useState<PromptTemplateDraft>()
  const [editorSaveError, setEditorSaveError] = useState('')
  const [categoryEditorOpen, setCategoryEditorOpen] = useState(false)
  const [categoryDraftId, setCategoryDraftId] = useState<string>()
  const [categoryName, setCategoryName] = useState('')
  const [categoryParentId, setCategoryParentId] = useState('')
  const [deleteTemplateId, setDeleteTemplateId] = useState<string>()
  const [deleteCategoryId, setDeleteCategoryId] = useState<string>()
  const [applyTemplate, setApplyTemplate] = useState<PromptTemplate>()
  const [variableValues, setVariableValues] = useState<Record<string, string>>({})
  const [applyError, setApplyError] = useState('')
  const [exportName, setExportName] = useState(copy.defaultPackName)

  const commitLibrary = useCallback((library: PromptTemplateLibrarySnapshot): void => {
    setCategories([...library.categories])
    setTemplates([...library.templates])
    setCategoryId((current) => reconcilePromptTemplateCategorySelection(current, library.categories))
  }, [])

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      commitLibrary(await loadPromptTemplateLibrary(api))
    } catch {
      setError(copy.loadFailed)
    } finally {
      setLoading(false)
    }
  }, [api, commitLibrary, copy.loadFailed])

  useEffect(() => {
    void load()
  }, [load])

  const filters = useMemo<PromptTemplateFilters>(
    () => ({
      ...(categoryId ? { categoryId, includeDescendants: true } : {}),
      ...(search ? { search } : {}),
    }),
    [categoryId, search],
  )
  const filteredTemplates = useMemo(
    () => filterPromptTemplates(templates, categories, filters),
    [categories, filters, templates],
  )

  const mutate = async (
    operation: () => Promise<PromptTemplateLibrarySnapshot>,
    onSuccess?: () => void,
    onError?: () => void,
  ): Promise<void> => {
    if (mutationGuardRef.current) return
    mutationGuardRef.current = true
    setError('')
    try {
      commitLibrary(await operation())
      onSuccess?.()
    } catch {
      setError(copy.operationFailed)
      onError?.()
    } finally {
      mutationGuardRef.current = false
    }
  }

  const closeCategoryEditor = (): void => {
    setCategoryEditorOpen(false)
    setCategoryDraftId(undefined)
    setCategoryName('')
    setCategoryParentId('')
  }
  const submitCategory = async (): Promise<void> => {
    if (!categoryName.trim()) return
    await mutate(
      () =>
        api.upsertPromptTemplateCategory({
          category: {
            ...(categoryDraftId ? { id: categoryDraftId } : {}),
            name: categoryName,
            parentId: categoryParentId || null,
          },
        }),
      closeCategoryEditor,
    )
  }
  const submitTemplate = async (draft: PromptTemplateDraft): Promise<void> => {
    setEditorSaveError('')
    await mutate(
      () => api.upsertPromptTemplate({ template: draft }),
      () => {
        setEditorDraft(undefined)
        setEditorSaveError('')
      },
      () => setEditorSaveError(copy.operationFailed),
    )
  }
  const { importPack, exportPack, openApply, applySelectedTemplate } = createPromptTemplateLibraryActions({
    api,
    copy,
    mutationGuardRef,
    commitLibrary,
    filteredTemplates,
    exportName,
    onApply,
    applyTemplate,
    variableValues,
    setError,
    setStatus,
    setApplyTemplate,
    setVariableValues,
    setApplyError,
  })

  return {
    api,
    copy,
    target,
    onApply,
    searchRef,
    categories,
    filteredTemplates,
    loading,
    error,
    status,
    search,
    categoryId,
    editorDraft,
    editorSaveError,
    categoryEditorOpen,
    categoryDraftId,
    categoryName,
    categoryParentId,
    deleteTemplateId,
    deleteCategoryId,
    applyTemplate,
    variableValues,
    applyError,
    exportName,
    setSearch,
    setCategoryId,
    setEditorDraft,
    setEditorSaveError,
    setCategoryEditorOpen,
    setCategoryDraftId,
    setCategoryName,
    setCategoryParentId,
    setDeleteTemplateId,
    setDeleteCategoryId,
    setApplyTemplate,
    setVariableValues,
    setExportName,
    load,
    mutate,
    submitCategory,
    closeCategoryEditor,
    submitTemplate,
    importPack,
    exportPack,
    openApply,
    applySelectedTemplate,
  }
}
