import {
  clone,
  display,
  entityId,
  isPromptTemplatePreviewAssetId,
  nonEmpty,
  record,
  timestamp,
  validPromptTemplatePair,
} from './promptTemplatePrimitives'
import type {
  ImagePromptTemplateType,
  ImageTemplateParams,
  PromptTemplate,
  PromptTemplateCategory,
  PromptTemplateLibrary,
  PromptTemplateMediaKind,
  PromptTemplateVariable,
  VideoPromptTemplateType,
  VideoTemplateParams,
} from './promptTemplateTypes'

const keyOf = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const key = value
    .trim()
    .replace(/^\{+|\}+$/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 80)
  return key || undefined
}

const sanitizeVariable = (value: unknown): PromptTemplateVariable | undefined => {
  const candidate = record(value)
  const key = candidate && keyOf(candidate.key ?? candidate.name)
  if (!candidate || !key) return undefined
  const label = display(candidate.label) ?? key
  return {
    key,
    label,
    ...(typeof candidate.placeholder === 'string' && candidate.placeholder.trim()
      ? { placeholder: candidate.placeholder.trim() }
      : {}),
    ...(typeof candidate.required === 'boolean' ? { required: candidate.required } : {}),
    ...(typeof candidate.defaultValue === 'string' ? { defaultValue: candidate.defaultValue } : {}),
  }
}

const sanitizeVariables = (value: unknown): PromptTemplateVariable[] => {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: PromptTemplateVariable[] = []
  for (const item of value) {
    const variable = sanitizeVariable(item)
    if (variable && !seen.has(variable.key)) {
      seen.add(variable.key)
      out.push(variable)
    }
  }
  return out
}

const sanitizeParams = (
  media: PromptTemplateMediaKind,
  value: unknown,
): ImageTemplateParams | VideoTemplateParams | undefined => {
  const candidate = record(value)
  if (!candidate) return undefined
  if (media === 'image') {
    const out: ImageTemplateParams = {}
    for (const key of ['providerProfileId', 'modelConfigId', 'size'] as const)
      if (nonEmpty(candidate[key])) out[key] = (candidate[key] as string).trim()
    if (
      candidate.quality === 'auto' ||
      candidate.quality === 'low' ||
      candidate.quality === 'medium' ||
      candidate.quality === 'high' || candidate.quality === 'xhigh' || candidate.quality === 'max'
    )
      out.quality = candidate.quality
    if (candidate.outputFormat === 'png' || candidate.outputFormat === 'jpeg' || candidate.outputFormat === 'webp')
      out.outputFormat = candidate.outputFormat
    if (typeof candidate.count === 'number' && Number.isSafeInteger(candidate.count) && candidate.count > 0)
      out.count = candidate.count
    return out
  }
  const out: VideoTemplateParams = {}
  if (candidate.provider === 'hoodmagic' || candidate.provider === 'volcengine') out.provider = candidate.provider
  if (nonEmpty(candidate.model)) out.model = (candidate.model as string).trim()
  if (candidate.resolution === '480p' || candidate.resolution === '720p' || candidate.resolution === '1080p')
    out.resolution = candidate.resolution
  if (
    candidate.ratio === 'adaptive' ||
    candidate.ratio === '16:9' ||
    candidate.ratio === '9:16' ||
    candidate.ratio === '1:1' ||
    candidate.ratio === '4:3' ||
    candidate.ratio === '3:4' ||
    candidate.ratio === '21:9'
  )
    out.ratio = candidate.ratio
  if (typeof candidate.duration === 'number' && Number.isFinite(candidate.duration) && candidate.duration > 0)
    out.duration = candidate.duration
  for (const key of ['generateAudio', 'enableWebSearch', 'watermark', 'returnLastFrame'] as const)
    if (typeof candidate[key] === 'boolean') out[key] = candidate[key] as boolean
  return out
}

export const sanitizePromptTemplateCategory = (value: unknown): PromptTemplateCategory | undefined => {
  const candidate = record(value)
  const name = candidate ? display(candidate.name) : undefined
  if (
    !candidate ||
    !entityId(candidate.id) ||
    !name ||
    typeof candidate.sortOrder !== 'number' ||
    !Number.isFinite(candidate.sortOrder) ||
    !timestamp(candidate.createdAt) ||
    !timestamp(candidate.updatedAt)
  )
    return undefined
  return {
    id: candidate.id,
    name,
    parentId: entityId(candidate.parentId) ? candidate.parentId : null,
    sortOrder: candidate.sortOrder,
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
  }
}

export const sanitizePromptTemplateCategories = (value: unknown): PromptTemplateCategory[] => {
  const seen = new Set<string>()
  const base: PromptTemplateCategory[] = []
  if (Array.isArray(value))
    for (const item of value) {
      const category = sanitizePromptTemplateCategory(item)
      if (category && !seen.has(category.id)) {
        seen.add(category.id)
        base.push(category)
      }
    }
  const ids = new Set(base.map((category) => category.id))
  for (const category of base)
    if (!category.parentId || !ids.has(category.parentId) || category.parentId === category.id) category.parentId = null
  // Break every cycle deterministically by detaching the lexicographically smallest node.
  for (const start of base) {
    const path: string[] = []
    const index = new Map<string, number>()
    let current: string | null = start.id
    while (current) {
      if (index.has(current)) {
        const cycle = path.slice(index.get(current))
        const detach = [...cycle].sort()[0]
        const node = base.find((category) => category.id === detach)
        if (node) node.parentId = null
        break
      }
      index.set(current, path.length)
      path.push(current)
      current = base.find((category) => category.id === current)?.parentId ?? null
    }
  }
  return base
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map(clone)
}

export const sanitizePromptTemplate = (
  value: unknown,
  categories?: readonly PromptTemplateCategory[],
): PromptTemplate | undefined => {
  const candidate = record(value)
  const title = candidate ? display(candidate.title) : undefined
  if (
    !candidate ||
    !entityId(candidate.id) ||
    !validPromptTemplatePair(candidate.mediaKind, candidate.templateType) ||
    !title ||
    typeof candidate.prompt !== 'string' ||
    !candidate.prompt.trim() ||
    typeof candidate.isFavorite !== 'boolean' ||
    !timestamp(candidate.createdAt) ||
    !timestamp(candidate.updatedAt)
  )
    return undefined
  const params = sanitizeParams(candidate.mediaKind, candidate.recommendedParams)
  if (!params) return undefined
  const tags = Array.isArray(candidate.tags)
    ? [
        ...new Set(
          candidate.tags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ].slice(0, 50)
    : []
  const base = {
    id: candidate.id,
    title,
    prompt: candidate.prompt,
    ...(typeof candidate.categoryId === 'string' &&
    entityId(candidate.categoryId) &&
    (!categories || categories.some((category) => category.id === candidate.categoryId))
      ? { categoryId: candidate.categoryId }
      : {}),
    variables: sanitizeVariables(candidate.variables),
    tags,
    isFavorite: candidate.isFavorite,
    ...(isPromptTemplatePreviewAssetId(candidate.previewImageAssetId)
      ? { previewImageAssetId: candidate.previewImageAssetId }
      : {}),
    ...(isPromptTemplatePreviewAssetId(candidate.videoCoverImageAssetId)
      ? { videoCoverImageAssetId: candidate.videoCoverImageAssetId }
      : {}),
    source: candidate.source === 'imported' ? ('imported' as const) : ('user' as const),
    createdAt: candidate.createdAt,
    updatedAt: candidate.updatedAt,
  }
  return candidate.mediaKind === 'image'
    ? {
        ...base,
        mediaKind: 'image',
        templateType: candidate.templateType as ImagePromptTemplateType,
        recommendedParams: params as ImageTemplateParams,
      }
    : {
        ...base,
        mediaKind: 'video',
        templateType: candidate.templateType as VideoPromptTemplateType,
        recommendedParams: params as VideoTemplateParams,
      }
}

export const sanitizePromptTemplates = (
  value: unknown,
  categories?: readonly PromptTemplateCategory[],
): PromptTemplate[] => {
  const seen = new Set<string>()
  const out: PromptTemplate[] = []
  if (Array.isArray(value))
    for (const item of value) {
      const template = sanitizePromptTemplate(item, categories)
      if (template && !seen.has(template.id)) {
        seen.add(template.id)
        out.push(template)
      }
    }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).map(clone)
}

export const sanitizePromptTemplateLibrary = (library: PromptTemplateLibrary): PromptTemplateLibrary => {
  const categories = sanitizePromptTemplateCategories(library?.categories)
  return { categories, templates: sanitizePromptTemplates(library?.templates, categories) }
}
