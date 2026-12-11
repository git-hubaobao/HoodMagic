import {
  clone,
  display,
  entityId,
  record,
  timestamp,
  validPromptTemplateMutationContext,
} from './promptTemplatePrimitives'
import {
  sanitizePromptTemplate,
  sanitizePromptTemplateCategories,
  sanitizePromptTemplates,
} from './promptTemplateSanitizers'
import type { PromptTemplate, PromptTemplateCategory } from './promptTemplateTypes'

export type PromptTemplatePortabilityErrorCode = 'unsafe_portable_value'

export class PromptTemplatePortabilityError extends TypeError {
  readonly code: PromptTemplatePortabilityErrorCode

  constructor(code: PromptTemplatePortabilityErrorCode = 'unsafe_portable_value') {
    super('Prompt template contains content that is not safe for a portable document.')
    this.name = 'PromptTemplatePortabilityError'
    this.code = code
  }
}

export type PromptTemplateImportErrorCode =
  | 'invalid_document'
  | 'unsupported_schema'
  | 'invalid_content'
  | 'invalid_generated_value'

const importMessages: Record<PromptTemplateImportErrorCode, string> = {
  invalid_document: 'Prompt template import must be a supported JSON object.',
  unsupported_schema: 'Prompt template import uses an unsupported schema version or kind.',
  invalid_content: 'Prompt template import does not contain valid template content.',
  invalid_generated_value: 'Prompt template import could not allocate valid unique generated metadata.',
}

export class PromptTemplateImportError extends TypeError {
  readonly code: PromptTemplateImportErrorCode

  constructor(code: PromptTemplateImportErrorCode) {
    super(importMessages[code])
    this.name = 'PromptTemplateImportError'
    this.code = code
  }
}

export type PortablePromptTemplate = Omit<PromptTemplate, 'previewImageAssetId' | 'videoCoverImageAssetId'>

export type MediaPromptTemplateFileV2 = Readonly<{
  schemaVersion: 2
  kind: 'media-prompt-template'
  categories: readonly PromptTemplateCategory[]
  template: PortablePromptTemplate
}>

export type MediaPromptTemplatePackFileV2 = Readonly<{
  schemaVersion: 2
  kind: 'media-prompt-pack'
  name: string
  description?: string
  categories: readonly PromptTemplateCategory[]
  templates: readonly PortablePromptTemplate[]
}>

export type PromptTemplateImportDocument = Readonly<{
  schemaVersion: 1 | 2
  kind: 'image-prompt-template' | 'image-prompt-pack' | 'media-prompt-template' | 'media-prompt-pack'
  name?: string
  description?: string
  categories: readonly PromptTemplateCategory[]
  templates: readonly PromptTemplate[]
}>

export type PromptTemplateImportContext = Readonly<{
  now: string
  createId: (prefix: 'prompt-category' | 'prompt-template') => string
}>

const portableSafe = (text: string): boolean =>
  !/(?:^|\s)(?:file:\/\/|data:|\\\\|[A-Za-z]:\\|Bearer\s+|Basic\s+)/i.test(text) &&
  !/https?:\/\/[^\s?]+\?(?:[^\s#]*?(?:signature|credential|security-token|token|expires)=)/i.test(text)

const categoryPath = (
  template: PromptTemplate,
  categories: readonly PromptTemplateCategory[],
): PromptTemplateCategory[] => {
  const byId = new Map(categories.map((category) => [category.id, category]))
  const chain: PromptTemplateCategory[] = []
  const seen = new Set<string>()
  let id = template.categoryId
  while (id && !seen.has(id)) {
    seen.add(id)
    const category = byId.get(id)
    if (!category) break
    chain.unshift(clone(category))
    id = category.parentId ?? undefined
  }
  return chain
}

const portable = (template: PromptTemplate, categories: readonly PromptTemplateCategory[]): PortablePromptTemplate => {
  const safeStrings = [
    template.title,
    template.prompt,
    ...template.tags,
    ...template.variables.flatMap((variable) => [
      variable.key,
      variable.label,
      variable.placeholder ?? '',
      variable.defaultValue ?? '',
    ]),
    ...Object.values(template.recommendedParams).filter((value): value is string => typeof value === 'string'),
  ]
  if (!safeStrings.every(portableSafe) || !categories.every((category) => portableSafe(category.name)))
    throw new PromptTemplatePortabilityError()
  const { previewImageAssetId: _preview, videoCoverImageAssetId: _cover, ...rest } = clone(template)
  return rest
}

export const createPromptTemplateV2Export = (
  template: PromptTemplate,
  categories: readonly PromptTemplateCategory[],
): MediaPromptTemplateFileV2 => {
  const sanitizedCategories = sanitizePromptTemplateCategories(categories)
  const sanitized = sanitizePromptTemplate(template, sanitizedCategories)
  if (!sanitized) throw new PromptTemplateImportError('invalid_content')
  const included = categoryPath(sanitized, sanitizedCategories)
  return {
    schemaVersion: 2,
    kind: 'media-prompt-template',
    categories: included,
    template: portable(sanitized, included),
  }
}

export const createPromptTemplatePackV2Export = (
  input: Readonly<{
    name: string
    description?: string
    templates: readonly PromptTemplate[]
    categories: readonly PromptTemplateCategory[]
  }>,
): MediaPromptTemplatePackFileV2 => {
  const categories = sanitizePromptTemplateCategories(input.categories)
  const templates = sanitizePromptTemplates(input.templates, categories)
  const name = display(input.name)
  if (!name || !templates.length) throw new PromptTemplateImportError('invalid_content')
  const ids = new Set<string>()
  for (const template of templates) for (const category of categoryPath(template, categories)) ids.add(category.id)
  const included = categories.filter((category) => ids.has(category.id))
  const out: {
    schemaVersion: 2
    kind: 'media-prompt-pack'
    name: string
    description?: string
    categories: readonly PromptTemplateCategory[]
    templates: readonly PortablePromptTemplate[]
  } = {
    schemaVersion: 2,
    kind: 'media-prompt-pack',
    name,
    categories: included,
    templates: templates.map((template) => portable(template, included)),
  }
  if (input.description && portableSafe(input.description)) out.description = input.description
  return out
}

const parseOne = (
  raw: unknown,
  context: PromptTemplateImportContext,
  categories: PromptTemplateCategory[],
): PromptTemplate | undefined => {
  const source = record(raw)
  if (!source) return undefined
  const templateType = source.templateType === 'image_to_image' ? 'reference_to_image' : source.templateType
  const mediaKind = source.mediaKind ?? 'image'
  const candidate: Record<string, unknown> = {
    ...source,
    mediaKind,
    templateType,
    variables: Array.isArray(source.variables) ? source.variables : [],
    tags: Array.isArray(source.tags) ? source.tags : [],
    isFavorite: typeof source.isFavorite === 'boolean' ? source.isFavorite : false,
    recommendedParams: record(source.recommendedParams) ?? {},
    source: 'imported',
    createdAt: timestamp(source.createdAt) ? source.createdAt : context.now,
    updatedAt: timestamp(source.updatedAt) ? source.updatedAt : context.now,
  }
  delete candidate.previewImageAssetId
  delete candidate.videoCoverImageAssetId
  let id = entityId(candidate.id) ? candidate.id : undefined
  if (!id) {
    id = context.createId('prompt-template')
    if (!entityId(id)) throw new PromptTemplateImportError('invalid_generated_value')
  }
  return sanitizePromptTemplate({ ...candidate, id }, categories)
}

const buildV1Categories = (
  raws: readonly unknown[],
  context: PromptTemplateImportContext,
): { categories: PromptTemplateCategory[]; categoryIds: Array<string | undefined> } => {
  const categories: PromptTemplateCategory[] = []
  const byPath = new Map<string, string>()
  const reserved = new Set<string>()
  const categoryIds: Array<string | undefined> = []
  for (const raw of raws) {
    const source = record(raw)
    const segments = Array.isArray(source?.categoryPath)
      ? source.categoryPath
          .slice(0, 12)
          .map(display)
          .filter((item): item is string => Boolean(item))
      : []
    let parentId: string | null = null
    const path: string[] = []
    for (const name of segments) {
      path.push(name)
      const pathKey = JSON.stringify(path)
      let id = byPath.get(pathKey)
      if (!id) {
        id = context.createId('prompt-category')
        if (!entityId(id) || reserved.has(id)) throw new PromptTemplateImportError('invalid_generated_value')
        reserved.add(id)
        categories.push({
          id,
          name,
          parentId,
          sortOrder: categories.length,
          createdAt: context.now,
          updatedAt: context.now,
        })
        byPath.set(pathKey, id)
      }
      parentId = id
    }
    categoryIds.push(parentId ?? undefined)
  }
  return { categories: sanitizePromptTemplateCategories(categories), categoryIds }
}

export const parsePromptTemplateImportDocument = (
  value: unknown,
  context?: PromptTemplateImportContext,
): PromptTemplateImportDocument => {
  const resolvedContext: PromptTemplateImportContext = context ?? {
    now: new Date().toISOString(),
    createId: (prefix: 'prompt-category' | 'prompt-template') =>
      `${prefix}-import-${Math.random().toString(36).slice(2, 8)}`,
  }
  if (!validPromptTemplateMutationContext(resolvedContext) || !record(value))
    throw new PromptTemplateImportError('invalid_document')
  const root = value as Record<string, unknown>
  if (root.schemaVersion !== 1 && root.schemaVersion !== 2) throw new PromptTemplateImportError('unsupported_schema')
  const validKind =
    (root.schemaVersion === 1 && (root.kind === 'image-prompt-template' || root.kind === 'image-prompt-pack')) ||
    (root.schemaVersion === 2 && (root.kind === 'media-prompt-template' || root.kind === 'media-prompt-pack'))
  if (!validKind) throw new PromptTemplateImportError('unsupported_schema')
  const raws =
    root.kind === 'image-prompt-template' || root.kind === 'media-prompt-template' ? [root.template] : root.templates
  if (!Array.isArray(raws)) throw new PromptTemplateImportError('invalid_content')
  const v1 = root.schemaVersion === 1 ? buildV1Categories(raws, resolvedContext) : undefined
  const categories = v1?.categories ?? sanitizePromptTemplateCategories(root.categories)
  const templates: PromptTemplate[] = []
  const seen = new Set<string>()
  for (let index = 0; index < raws.length; index += 1) {
    const raw = record(raws[index])
    const projected = raw && v1?.categoryIds[index] ? { ...raw, categoryId: v1.categoryIds[index] } : raw
    const template = parseOne(projected, resolvedContext, categories)
    if (template && !seen.has(template.id)) {
      seen.add(template.id)
      templates.push(template)
    }
  }
  if (!templates.length) throw new PromptTemplateImportError('invalid_content')
  for (const template of templates) portable(template, categories)
  const kind = root.kind as PromptTemplateImportDocument['kind']
  const result: PromptTemplateImportDocument = {
    schemaVersion: root.schemaVersion as 1 | 2,
    kind,
    categories,
    templates,
  }
  if (typeof root.name === 'string' && root.name.trim()) (result as { name?: string }).name = root.name.trim()
  if (typeof root.description === 'string' && root.description.trim() && portableSafe(root.description))
    (result as { description?: string }).description = root.description.trim()
  return result
}

// Compatibility aliases used by the legacy image prompt UI.
export const createImagePromptTemplateExport = (template: PortablePromptTemplate) => ({
  schemaVersion: 2 as const,
  kind: 'media-prompt-template' as const,
  categories: [],
  template,
})

export const createImagePromptPackExport = (input: {
  name: string
  description?: string
  templates: readonly PortablePromptTemplate[]
}) => ({
  schemaVersion: 2 as const,
  kind: 'media-prompt-pack' as const,
  name: input.name,
  ...(input.description ? { description: input.description } : {}),
  categories: [],
  templates: input.templates,
})
