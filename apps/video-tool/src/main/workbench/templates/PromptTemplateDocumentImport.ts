import { randomUUID } from 'node:crypto'
import { parsePromptTemplateImportDocument } from '@hoodmagic/storage'
import { parsePurePromptTemplatePack, type PurePromptTemplatePack } from '../../../shared/workbench/promptTemplatePack'
import { libraryName, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { templateText } from '../../../shared/workbench/templateValidation'

export function parsePromptTemplateDocument(value: unknown): { document: PurePromptTemplatePack; compatibility: Readonly<Record<string, unknown>>; compatibilityCount: number } {
  if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_pack', 'A text-template import must be a JSON object.')
  if (value.format === 'hoodmagic-text-templates') return { document: parsePurePromptTemplatePack(value), compatibility: {}, compatibilityCount: 0 }
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2) throw new WorkbenchInputError('unsupported_template_pack', 'This template schema is not supported. The original file was not changed.')
  const isSingle = value.kind === 'image-prompt-template' || value.kind === 'media-prompt-template'
  const rawTemplates = isSingle ? [value.template] : value.templates
  if (!Array.isArray(rawTemplates) || rawTemplates.length < 1 || rawTemplates.length > 500 || rawTemplates.some((item) => !libraryRecord(item))) throw new WorkbenchInputError('template_pack_size_limit', 'Import between 1 and 500 valid templates at a time.')
  if (value.categories !== undefined && (!Array.isArray(value.categories) || value.categories.length > 1000)) throw new WorkbenchInputError('template_pack_size_limit', 'A legacy pack can contain at most 1,000 categories.')
  for (const raw of rawTemplates) if (libraryRecord(raw) && Array.isArray(raw.categoryPath) && raw.categoryPath.length > 12) throw new WorkbenchInputError('template_pack_category_depth', 'The legacy category path is too deep to import without losing information.')
  const parsed = parsePromptTemplateImportDocument(value, { now: new Date().toISOString(), createId: (prefix) => `${prefix}-${randomUUID()}` })
  // The historical parser ignores malformed rows. A new import must not quietly
  // accept a subset; all originals are kept and the user receives an explicit error.
  if (parsed.templates.length !== rawTemplates.length || (value.schemaVersion === 2 && Array.isArray(value.categories) && parsed.categories.length !== value.categories.length)) throw new WorkbenchInputError('legacy_template_import_incomplete', 'One or more legacy templates or categories are invalid. Nothing was imported; the source file is unchanged.')
  const compatibility: Record<string, unknown> = Object.create(null)
  const templates = parsed.templates.map((template, index) => {
    const raw = rawTemplates[index] as Record<string, unknown>
    const prompt = templateText(raw.prompt)
    // Keep every unknown original field under a private compatibility record.
    // Preview asset IDs are never dereferenced against this machine's library.
    compatibility[template.id] = { version: 1, original: structuredClone(raw), originalCategories: structuredClone(value.categories ?? []), sourceSchema: value.schemaVersion, previewReferencesNotBound: true }
    return { id: template.id, title: template.title, description: typeof raw.description === 'string' ? templateText(raw.description, 8192) : '', prompt, tags: template.tags, favorite: template.isFavorite, folderId: template.categoryId ?? null }
  })
  const document = parsePurePromptTemplatePack({ format: 'hoodmagic-text-templates', formatVersion: 1, title: typeof parsed.name === 'string' ? libraryName(parsed.name) : 'Imported prompt templates', folders: parsed.categories.map((category) => ({ id: category.id, name: category.name, parentId: category.parentId, position: category.sortOrder })), templates })
  return { document, compatibility, compatibilityCount: templates.length }
}
