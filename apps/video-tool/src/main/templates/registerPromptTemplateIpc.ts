import {
  createPromptTemplatePackV2Export,
  filterPromptTemplates,
  isPromptTemplatePreviewAssetId,
  parsePromptTemplateImportDocument,
  removePromptTemplate,
  removePromptTemplateCategory,
  sanitizePromptTemplateCategories,
  sanitizePromptTemplates,
  upsertPromptTemplate,
  upsertPromptTemplateCategory,
  type PromptTemplateCategoryDraft,
  type PromptTemplateDraft,
  type PromptTemplateFilters,
  type PromptTemplateLibrary,
  type VideoToolData,
} from '@hoodmagic/storage'

import {
  PROMPT_TEMPLATE_IPC_CHANNELS,
  type ExportPromptTemplatePackRequest,
  type PromptTemplateImportSummaryDto,
  type PromptTemplateLibraryDto,
  type PromptTemplateUpsertInput,
} from '../../shared/video'
import type { VideoToolDataStore } from '../videoToolDataStore'

export type PromptTemplateIpcHandler = (_event: unknown, ...args: unknown[]) => unknown
export type PromptTemplateIpcRegistrar = { handle(channel: string, handler: PromptTemplateIpcHandler): void }

export type PromptTemplateIpcDependencies = {
  dataStore: Pick<VideoToolDataStore, 'readStrict' | 'transact'>
  showOpenDialog(options: {
    properties: ['openFile']
    filters: Array<{ name: string; extensions: string[] }>
  }): Promise<{ canceled: boolean; filePaths: string[] }>
  showSaveDialog(options: {
    defaultPath: string
    filters: Array<{ name: string; extensions: string[] }>
  }): Promise<{ canceled: boolean; filePath?: string }>
  readTextFile(path: string): Promise<string>
  writeTextFile(path: string, content: string): Promise<void>
  now(): string
  createId(prefix: 'prompt-category' | 'prompt-template'): string
}

export class PromptTemplateIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid prompt-template IPC request: ${message}`)
    this.name = 'PromptTemplateIpcValidationError'
  }
}

type RequestRecord = Record<string, unknown>
const MAX_REQUEST_BYTES = 256 * 1024
const MAX_IMPORT_BYTES = 5 * 1024 * 1024
const categoryKeys = ['id', 'name', 'parentId', 'sortOrder'] as const
const templateKeys = [
  'id',
  'title',
  'prompt',
  'categoryId',
  'variables',
  'tags',
  'isFavorite',
  'previewImageAssetId',
  'videoCoverImageAssetId',
  'mediaKind',
  'templateType',
  'recommendedParams',
] as const
const variableKeys = ['key', 'label', 'placeholder', 'required', 'defaultValue'] as const
const imageParamKeys = ['providerProfileId', 'modelConfigId', 'size', 'quality', 'outputFormat', 'count'] as const
const videoParamKeys = [
  'provider',
  'model',
  'resolution',
  'ratio',
  'duration',
  'generateAudio',
  'enableWebSearch',
  'watermark',
  'returnLastFrame',
] as const
const filterKeys = [
  'mediaKind',
  'templateType',
  'categoryId',
  'includeDescendants',
  'isFavorite',
  'tag',
  'search',
] as const

const assertArgs = (args: unknown[], count: number): void => {
  if (args.length !== count) throw new PromptTemplateIpcValidationError(`expected ${count} argument(s).`)
}

const record = (value: unknown, required: readonly string[], optional: readonly string[] = []): RequestRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PromptTemplateIpcValidationError('request must be a plain object.')
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new PromptTemplateIpcValidationError('request must be a plain object.')
  }
  if (Object.getOwnPropertySymbols(value).length) {
    throw new PromptTemplateIpcValidationError('symbol fields are not supported.')
  }
  const descriptors = Object.getOwnPropertyDescriptors(value)
  if (Object.values(descriptors).some((item) => typeof item.get === 'function' || typeof item.set === 'function')) {
    throw new PromptTemplateIpcValidationError('accessor fields are not supported.')
  }
  const allowed = new Set([...required, ...optional])
  const unexpected = Object.keys(value).find((key) => !allowed.has(key))
  if (unexpected) throw new PromptTemplateIpcValidationError(`unexpected field "${unexpected}".`)
  const missing = required.find((key) => !Object.hasOwn(value, key))
  if (missing) throw new PromptTemplateIpcValidationError(`missing field "${missing}".`)
  const explicitUndefined = optional.find(
    (key) => Object.hasOwn(value, key) && (value as RequestRecord)[key] === undefined,
  )
  if (explicitUndefined)
    throw new PromptTemplateIpcValidationError(`field "${explicitUndefined}" must not be undefined.`)
  return value as RequestRecord
}

const assertRequestSize = (value: unknown): void => {
  let json: string
  try {
    json = JSON.stringify(value)
  } catch {
    throw new PromptTemplateIpcValidationError('request must be serializable.')
  }
  if (new TextEncoder().encode(json).byteLength > MAX_REQUEST_BYTES) {
    throw new PromptTemplateIpcValidationError('request is too large.')
  }
}

const text = (value: unknown, field: string, max: number, trim = true): string => {
  if (typeof value !== 'string') throw new PromptTemplateIpcValidationError(`field "${field}" must be text.`)
  const result = trim ? value.trim() : value
  if (!result.trim() || result.length > max) throw new PromptTemplateIpcValidationError(`field "${field}" is invalid.`)
  return result
}

const boolean = (value: unknown, field: string): boolean => {
  if (typeof value !== 'boolean') throw new PromptTemplateIpcValidationError(`field "${field}" must be boolean.`)
  return value
}

const identifier = (value: unknown, field: string): string => text(value, field, 160)

const previewAssetId = (value: unknown, field: string): string => {
  if (!isPromptTemplatePreviewAssetId(value)) {
    throw new PromptTemplateIpcValidationError(`field \"${field}\" is invalid.`)
  }
  return value
}

const parseCategory = (value: unknown): PromptTemplateCategoryDraft => {
  const input = record(
    value,
    ['name'],
    categoryKeys.filter((key) => key !== 'name'),
  )
  const sortOrder = input.sortOrder
  if (
    sortOrder !== undefined &&
    (!Number.isSafeInteger(sortOrder) ||
      (sortOrder as number) < -1_000_000_000 ||
      (sortOrder as number) > 1_000_000_000)
  ) {
    throw new PromptTemplateIpcValidationError('field "sortOrder" is invalid.')
  }
  return {
    name: text(input.name, 'name', 120),
    ...(input.id !== undefined ? { id: identifier(input.id, 'id') } : {}),
    ...(input.parentId === null
      ? { parentId: null }
      : input.parentId !== undefined
        ? { parentId: identifier(input.parentId, 'parentId') }
        : {}),
    ...(sortOrder !== undefined ? { sortOrder: sortOrder as number } : {}),
  }
}

const parseVariables = (value: unknown): PromptTemplateDraft['variables'] => {
  if (!Array.isArray(value) || value.length > 50)
    throw new PromptTemplateIpcValidationError('field "variables" is invalid.')
  return value.map((item, index) => {
    const input = record(
      item,
      ['key', 'label'],
      variableKeys.filter((key) => key !== 'key' && key !== 'label'),
    )
    return {
      key: text(input.key, `variables[${index}].key`, 80),
      label: text(input.label, `variables[${index}].label`, 120),
      ...(input.placeholder !== undefined
        ? { placeholder: text(input.placeholder, `variables[${index}].placeholder`, 512) }
        : {}),
      ...(input.required !== undefined ? { required: boolean(input.required, `variables[${index}].required`) } : {}),
      ...(input.defaultValue !== undefined
        ? {
            defaultValue:
              typeof input.defaultValue === 'string' && input.defaultValue.length <= 4096
                ? input.defaultValue
                : (() => {
                    throw new PromptTemplateIpcValidationError(`field "variables[${index}].defaultValue" is invalid.`)
                  })(),
          }
        : {}),
    }
  })
}

const parseTags = (value: unknown): string[] => {
  if (!Array.isArray(value) || value.length > 50) throw new PromptTemplateIpcValidationError('field "tags" is invalid.')
  return value.map((item, index) => text(item, `tags[${index}]`, 120))
}

const parseParams = (mediaKind: 'image' | 'video', value: unknown): Record<string, unknown> => {
  const allowed = mediaKind === 'image' ? imageParamKeys : videoParamKeys
  const input = record(value, [], allowed)
  const output: Record<string, unknown> = {}
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) continue
    const item = input[key]
    if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') {
      throw new PromptTemplateIpcValidationError(`field "recommendedParams.${key}" is invalid.`)
    }
    output[key] = typeof item === 'string' ? text(item, `recommendedParams.${key}`, 200) : item
  }
  return output
}

const parseTemplate = (value: unknown): PromptTemplateUpsertInput => {
  const required = [
    'title',
    'prompt',
    'variables',
    'tags',
    'isFavorite',
    'mediaKind',
    'templateType',
    'recommendedParams',
  ]
  const input = record(
    value,
    required,
    templateKeys.filter((key) => !required.includes(key)),
  )
  if (input.mediaKind !== 'image' && input.mediaKind !== 'video') {
    throw new PromptTemplateIpcValidationError('field "mediaKind" is invalid.')
  }
  const legalTypes =
    input.mediaKind === 'image'
      ? ['text_to_image', 'reference_to_image', 'image_edit']
      : ['text_to_video', 'first_frame_to_video', 'first_last_frame_to_video', 'reference_to_video']
  if (!legalTypes.includes(input.templateType as string)) {
    throw new PromptTemplateIpcValidationError('field "templateType" is invalid.')
  }
  const base = {
    title: text(input.title, 'title', 120),
    prompt: text(input.prompt, 'prompt', 32_768, false),
    variables: parseVariables(input.variables),
    tags: parseTags(input.tags),
    isFavorite: boolean(input.isFavorite, 'isFavorite'),
    ...(input.id !== undefined ? { id: identifier(input.id, 'id') } : {}),
    ...(input.categoryId !== undefined ? { categoryId: identifier(input.categoryId, 'categoryId') } : {}),
    ...(input.previewImageAssetId !== undefined
      ? { previewImageAssetId: previewAssetId(input.previewImageAssetId, 'previewImageAssetId') }
      : {}),
    ...(input.videoCoverImageAssetId !== undefined
      ? { videoCoverImageAssetId: previewAssetId(input.videoCoverImageAssetId, 'videoCoverImageAssetId') }
      : {}),
  }
  return input.mediaKind === 'image'
    ? {
        ...base,
        mediaKind: 'image',
        templateType: input.templateType as 'text_to_image' | 'reference_to_image' | 'image_edit',
        recommendedParams: parseParams('image', input.recommendedParams),
      }
    : {
        ...base,
        mediaKind: 'video',
        templateType: input.templateType as
          | 'text_to_video'
          | 'first_frame_to_video'
          | 'first_last_frame_to_video'
          | 'reference_to_video',
        recommendedParams: parseParams('video', input.recommendedParams),
      }
}

const parseFilters = (value: unknown): PromptTemplateFilters => {
  const input = record(value, [], filterKeys)
  const output: Record<string, unknown> = {}
  for (const key of filterKeys) {
    if (!Object.hasOwn(input, key)) continue
    const item = input[key]
    if (key === 'includeDescendants' || key === 'isFavorite') output[key] = boolean(item, key)
    else output[key] = text(item, key, key === 'search' ? 512 : 160)
  }
  return output as PromptTemplateFilters
}

const parsePackRequest = (value: unknown): ExportPromptTemplatePackRequest => {
  const input = record(value, ['templateIds', 'name'], ['description'])
  if (!Array.isArray(input.templateIds) || !input.templateIds.length || input.templateIds.length > 500) {
    throw new PromptTemplateIpcValidationError('field "templateIds" is invalid.')
  }
  return {
    templateIds: [...new Set(input.templateIds.map((item, index) => identifier(item, `templateIds[${index}]`)))],
    name: text(input.name, 'name', 120),
    ...(input.description !== undefined ? { description: text(input.description, 'description', 2000) } : {}),
  }
}

const libraryFromData = (data: VideoToolData): PromptTemplateLibraryDto => {
  const categories = sanitizePromptTemplateCategories(data.promptTemplateCategories)
  return structuredClone({ categories, templates: sanitizePromptTemplates(data.promptTemplates, categories) })
}

const domainLibrary = (data: VideoToolData): PromptTemplateLibrary => ({
  categories: data.promptTemplateCategories,
  templates: data.promptTemplates,
})

const withLibrary = (data: VideoToolData, library: PromptTemplateLibrary): VideoToolData => ({
  ...data,
  promptTemplateCategories: [...library.categories],
  promptTemplates: [...library.templates],
})

export const registerPromptTemplateIpc = (
  registrar: PromptTemplateIpcRegistrar,
  dependencies: PromptTemplateIpcDependencies,
): void => {
  const { handle } = registrar
  const context = () => ({ now: dependencies.now(), createId: dependencies.createId })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.listCategories, async (_event, ...args) => {
    assertArgs(args, 0)
    return libraryFromData(await dependencies.dataStore.readStrict()).categories
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.upsertCategory, async (_event, ...args) => {
    assertArgs(args, 1)
    assertRequestSize(args[0])
    const request = record(args[0], ['category'])
    const category = parseCategory(request.category)
    return libraryFromData(
      await dependencies.dataStore.transact((data) =>
        withLibrary(data, upsertPromptTemplateCategory(domainLibrary(data), category, context())),
      ),
    )
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.removeCategory, async (_event, ...args) => {
    assertArgs(args, 1)
    assertRequestSize(args[0])
    const request = record(args[0], ['categoryId'])
    const categoryId = identifier(request.categoryId, 'categoryId')
    const updatedAt = dependencies.now()
    return libraryFromData(
      await dependencies.dataStore.transact((data) =>
        withLibrary(data, removePromptTemplateCategory(domainLibrary(data), categoryId, updatedAt)),
      ),
    )
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.listTemplates, async (_event, ...args) => {
    if (args.length > 1) throw new PromptTemplateIpcValidationError('expected 0 or 1 argument(s).')
    const filters = args.length ? (assertRequestSize(args[0]), parseFilters(args[0])) : undefined
    const library = libraryFromData(await dependencies.dataStore.readStrict())
    return filterPromptTemplates(library.templates, library.categories, filters)
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.upsertTemplate, async (_event, ...args) => {
    assertArgs(args, 1)
    assertRequestSize(args[0])
    const request = record(args[0], ['template'])
    const template = parseTemplate(request.template)
    return libraryFromData(
      await dependencies.dataStore.transact((data) => {
        const next = upsertPromptTemplate(domainLibrary(data), template as PromptTemplateDraft, context())
        const saved = next.templates.find((item) => item.id === template.id) ?? next.templates[0]
        if (saved)
          createPromptTemplatePackV2Export({ name: 'Template', templates: [saved], categories: next.categories })
        return withLibrary(data, next)
      }),
    )
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.removeTemplate, async (_event, ...args) => {
    assertArgs(args, 1)
    assertRequestSize(args[0])
    const request = record(args[0], ['templateId'])
    const templateId = identifier(request.templateId, 'templateId')
    return libraryFromData(
      await dependencies.dataStore.transact((data) =>
        withLibrary(data, removePromptTemplate(domainLibrary(data), templateId)),
      ),
    )
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.importFile, async (_event, ...args) => {
    assertArgs(args, 0)
    const selection = await dependencies.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Prompt template JSON', extensions: ['json'] }],
    })
    const path = selection.filePaths[0]
    if (selection.canceled || !path) return { cancelled: true as const }
    const source = await dependencies.readTextFile(path)
    if (new TextEncoder().encode(source).byteLength > MAX_IMPORT_BYTES) {
      throw new PromptTemplateIpcValidationError('import file is too large.')
    }
    let raw: unknown
    try {
      raw = JSON.parse(source)
    } catch {
      throw new PromptTemplateIpcValidationError('import file is not valid JSON.')
    }
    const parsed = parsePromptTemplateImportDocument(raw, context())
    let summary: PromptTemplateImportSummaryDto = { importedCount: 0, updatedCount: 0, skippedCount: 0, errorCount: 0 }
    const committed = await dependencies.dataStore.transact((data) => {
      const current = libraryFromData(data)
      const categoryIds = new Set(current.categories.map((item) => item.id))
      const templateIds = new Set(current.templates.map((item) => item.id))
      const newCategories = parsed.categories.filter((item) => !categoryIds.has(item.id))
      const newTemplates = parsed.templates.filter((item) => !templateIds.has(item.id))
      const categories = sanitizePromptTemplateCategories([...current.categories, ...newCategories])
      const templates = sanitizePromptTemplates([...current.templates, ...newTemplates], categories)
      const survivingCategoryIds = new Set(categories.map((item) => item.id))
      const survivingTemplateIds = new Set(templates.map((item) => item.id))
      const importedCount =
        newCategories.filter((item) => survivingCategoryIds.has(item.id)).length +
        newTemplates.filter((item) => survivingTemplateIds.has(item.id)).length
      summary = {
        importedCount,
        updatedCount: 0,
        skippedCount: parsed.categories.length + parsed.templates.length - importedCount,
        errorCount: 0,
      }
      return { ...data, promptTemplateCategories: categories, promptTemplates: templates }
    })
    return { cancelled: false as const, value: { library: libraryFromData(committed), summary } }
  })

  handle(PROMPT_TEMPLATE_IPC_CHANNELS.exportPack, async (_event, ...args) => {
    assertArgs(args, 1)
    assertRequestSize(args[0])
    const request = parsePackRequest(args[0])
    const selection = await dependencies.showSaveDialog({
      defaultPath: `${request.name}.json`,
      filters: [{ name: 'Prompt template JSON', extensions: ['json'] }],
    })
    if (selection.canceled || !selection.filePath) return { cancelled: true as const }
    const library = libraryFromData(await dependencies.dataStore.readStrict())
    const ids = new Set(request.templateIds)
    const document = createPromptTemplatePackV2Export({
      name: request.name,
      ...(request.description ? { description: request.description } : {}),
      templates: library.templates.filter((item) => ids.has(item.id)),
      categories: library.categories,
    })
    await dependencies.writeTextFile(selection.filePath, `${JSON.stringify(document, null, 2)}\n`)
    return {
      cancelled: false as const,
      value: {
        schemaVersion: 2 as const,
        kind: 'media-prompt-pack' as const,
        templateCount: document.templates.length,
        categoryCount: document.categories.length,
      },
    }
  })
}
