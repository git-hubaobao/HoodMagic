import { clone, display, entityId, timestamp, validPromptTemplateMutationContext } from './promptTemplatePrimitives'
import {
  sanitizePromptTemplate,
  sanitizePromptTemplateCategories,
  sanitizePromptTemplateLibrary,
  sanitizePromptTemplates,
} from './promptTemplateSanitizers'
import type {
  PromptTemplate,
  PromptTemplateCategory,
  PromptTemplateCategoryDraft,
  PromptTemplateDraft,
  PromptTemplateFilters,
  PromptTemplateLibrary,
  PromptTemplateMutationContext,
} from './promptTemplateTypes'

const categoryDescendants = (categories: readonly PromptTemplateCategory[], root: string): Set<string> => {
  const out = new Set<string>([root])
  let changed = true
  while (changed) {
    changed = false
    for (const category of categories)
      if (category.parentId && out.has(category.parentId) && !out.has(category.id)) {
        out.add(category.id)
        changed = true
      }
  }
  return out
}

export const upsertPromptTemplateCategory = (
  library: PromptTemplateLibrary,
  draft: PromptTemplateCategoryDraft,
  context: PromptTemplateMutationContext,
): PromptTemplateLibrary => {
  const current = sanitizePromptTemplateLibrary(library)
  const name = display(draft?.name)
  if (!validPromptTemplateMutationContext(context) || !name) return current
  const existing = draft.id ? current.categories.find((category) => category.id === draft.id) : undefined
  let id = existing?.id ?? (entityId(draft.id) ? draft.id : undefined)
  if (!id) {
    id = context.createId('prompt-category')
    if (!entityId(id) || current.categories.some((category) => category.id === id)) return current
  }
  const parentId =
    draft.parentId === null
      ? null
      : entityId(draft.parentId) && current.categories.some((category) => category.id === draft.parentId)
        ? draft.parentId
        : null
  if (existing && parentId && categoryDescendants(current.categories, existing.id).has(parentId)) return current
  const sortOrder =
    draft.sortOrder === undefined
      ? (existing?.sortOrder ??
        (current.categories.length ? Math.max(...current.categories.map((category) => category.sortOrder)) + 1 : 0))
      : draft.sortOrder
  if (typeof sortOrder !== 'number' || !Number.isFinite(sortOrder)) return current
  const next: PromptTemplateCategory = {
    id,
    name,
    parentId,
    sortOrder,
    createdAt: existing?.createdAt ?? context.now,
    updatedAt: context.now,
  }
  return {
    categories: sanitizePromptTemplateCategories([
      ...current.categories.filter((category) => category.id !== id),
      next,
    ]),
    templates: current.templates.map(clone),
  }
}

export const removePromptTemplateCategory = (
  library: PromptTemplateLibrary,
  categoryId: string,
  updatedAt: string,
): PromptTemplateLibrary => {
  const current = sanitizePromptTemplateLibrary(library)
  if (
    !timestamp(updatedAt) ||
    !entityId(categoryId) ||
    !current.categories.some((category) => category.id === categoryId)
  )
    return current
  const removed = categoryDescendants(current.categories, categoryId)
  return {
    categories: current.categories.filter((category) => !removed.has(category.id)).map(clone),
    templates: current.templates.map((template) => {
      if (!removed.has(template.categoryId ?? '')) return clone(template)
      const { categoryId: _categoryId, ...withoutCategory } = clone(template)
      return { ...withoutCategory, updatedAt } as PromptTemplate
    }),
  }
}

export const upsertPromptTemplate = (
  library: PromptTemplateLibrary,
  draft: PromptTemplateDraft,
  context: PromptTemplateMutationContext,
): PromptTemplateLibrary => {
  const current = sanitizePromptTemplateLibrary(library)
  if (
    !validPromptTemplateMutationContext(context) ||
    !draft ||
    !display(draft.title) ||
    typeof draft.prompt !== 'string' ||
    !draft.prompt.trim()
  )
    return current
  const existing = draft.id ? current.templates.find((template) => template.id === draft.id) : undefined
  let id = existing?.id ?? (entityId(draft.id) ? draft.id : undefined)
  if (!id) {
    id = context.createId('prompt-template')
    if (!entityId(id) || current.templates.some((template) => template.id === id)) return current
  }
  const candidate: Record<string, unknown> = {
    ...draft,
    id,
    createdAt: existing?.createdAt ?? context.now,
    updatedAt: context.now,
    source: existing?.source ?? draft.source ?? 'user',
  }
  const next = sanitizePromptTemplate(candidate, current.categories)
  if (!next) return current
  return {
    categories: current.categories.map(clone),
    templates: sanitizePromptTemplates(
      [...current.templates.filter((template) => template.id !== id), next],
      current.categories,
    ),
  }
}

export const removePromptTemplate = (library: PromptTemplateLibrary, templateId: string): PromptTemplateLibrary => {
  const current = sanitizePromptTemplateLibrary(library)
  if (!entityId(templateId)) return current
  return {
    categories: current.categories.map(clone),
    templates: current.templates.filter((template) => template.id !== templateId).map(clone),
  }
}

export const filterPromptTemplates = (
  templates: readonly PromptTemplate[],
  categories: readonly PromptTemplateCategory[],
  filters: PromptTemplateFilters = {},
): PromptTemplate[] => {
  const descendants =
    filters.categoryId && filters.includeDescendants ? categoryDescendants(categories, filters.categoryId) : undefined
  const search = filters.search?.toLocaleLowerCase()
  return templates
    .filter((template) => {
      if (filters.mediaKind && template.mediaKind !== filters.mediaKind) return false
      if (filters.templateType && template.templateType !== filters.templateType) return false
      if (
        filters.categoryId &&
        (descendants ? !descendants.has(template.categoryId ?? '') : template.categoryId !== filters.categoryId)
      )
        return false
      if (filters.isFavorite !== undefined && template.isFavorite !== filters.isFavorite) return false
      if (filters.tag && !template.tags.includes(filters.tag)) return false
      if (
        search &&
        ![
          template.title,
          template.prompt,
          template.tags.join(' '),
          ...template.variables.flatMap((variable) => [
            variable.key,
            variable.label,
            variable.placeholder ?? '',
            variable.defaultValue ?? '',
          ]),
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(search)
      )
        return false
      return true
    })
    .map(clone)
}

export const renderPromptTemplatePrompt = (
  template: Pick<PromptTemplate, 'prompt' | 'variables'>,
  values: Record<string, string> = {},
): string => {
  const defaults: Record<string, string> = {}
  for (const variable of template.variables)
    if (typeof variable.defaultValue === 'string') defaults[variable.key] = variable.defaultValue
  const resolved = { ...defaults, ...values }
  return template.prompt.replace(/\{([^{}]+)\}/g, (match, key: string) => {
    const value = resolved[key]
    return typeof value === 'string' ? value : match
  })
}
