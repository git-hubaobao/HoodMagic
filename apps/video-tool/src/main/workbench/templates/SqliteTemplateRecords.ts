import { parseCanvasTemplatePreview } from '../../../shared/workbench/canvasTemplatePreview'
import type { DatabaseSync } from 'node:sqlite'
import type { WorkbenchTemplateFolder, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { templateTags, templateText } from '../../../shared/workbench/templateValidation'
import { canonicalWorkbenchJson, workbenchJson } from '../SqliteWorkbenchRecords'

export type TemplateRow = Record<string, string | number | null>
export const templateStateRevision = (database: DatabaseSync) => Number(database.prepare('SELECT revision FROM workbench_template_state WHERE singleton=1').get()?.revision)
export const bumpTemplateRevision = (database: DatabaseSync): number => { database.prepare('UPDATE workbench_template_state SET revision=revision+1 WHERE singleton=1').run(); return templateStateRevision(database) }
export const templateSearchText = (text: string) => text.normalize('NFKC').toLocaleLowerCase('en-US')
export function templateSummary(row: TemplateRow): WorkbenchTemplateSummary {
  if (row.kind !== 'prompt' && row.kind !== 'canvas') throw new WorkbenchInputError('template_record_invalid', 'The stored template kind is invalid.')
  const result: WorkbenchTemplateSummary = {
    id: libraryIdentity(row.id), kind: row.kind, title: libraryName(row.title), description: templateText(row.description, 8192),
    tags: templateTags(workbenchJson(row.tags_json)), favorite: row.favorite === 1, folderId: row.folder_id === null ? null : libraryIdentity(row.folder_id),
    revision: libraryRevision(row.revision), version: libraryRevision(row.current_version), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    legacyCompatibility: row.legacy_json !== null,
    ...(row.deleted_at === null ? {} : { deletedAt: String(row.deleted_at) }),
    ...(row.kind === 'prompt' ? { previewText: templateText(row.prompt_text).slice(0, 320) } : {}),
  }
  if (row.kind === 'canvas' && row.summary_json) {
    const summary = workbenchJson<unknown>(row.summary_json)
    if (!libraryRecord(summary) || !Array.isArray(summary.requiredSlots)) throw new WorkbenchInputError('template_record_invalid', 'The stored Canvas template summary is invalid.')
    return { ...result, ...(parseCanvasTemplatePreview(summary.preview) ? { preview: parseCanvasTemplatePreview(summary.preview)! } : {}), nodeCount: libraryRevision(summary.nodeCount), outputCount: libraryRevision(summary.outputCount), requiredSlotCount: summary.requiredSlots.filter((slot) => libraryRecord(slot) && slot.required).length }
  }
  return result
}
export function templateFolder(row: TemplateRow): WorkbenchTemplateFolder {
  return { id: libraryIdentity(row.id), parentId: row.parent_id === null ? null : libraryIdentity(row.parent_id), name: libraryName(row.name), position: libraryRevision(row.position), revision: libraryRevision(row.revision) }
}
export function safeTemplateJson(value: unknown, maxBytes = 16 * 1024 * 1024): string {
  const text = canonicalWorkbenchJson(value)
  if (Buffer.byteLength(text) > maxBytes) throw new WorkbenchInputError('template_document_too_large', 'The template document exceeds its supported size.')
  return text
}
