import type { TemplateMetadataInput, TemplateRequiredSlot, WorkbenchTemplateMutation, WorkbenchTemplateQuery } from './templates'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from './libraryValidation'

export const MAX_TEMPLATE_TEXT_BYTES = 256 * 1024
export const templateText = (value: unknown, maxBytes = MAX_TEMPLATE_TEXT_BYTES): string => {
  if (typeof value !== 'string' || new TextEncoder().encode(value).byteLength > maxBytes || value.includes('\u0000') || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)) throw new WorkbenchInputError('invalid_template_text', 'Template text is too large or contains unsupported null characters.')
  return value
}
export const templateNullableId = (value: unknown) => value === null ? null : libraryIdentity(value)
export const templateTags = (value: unknown): readonly string[] => {
  if (!Array.isArray(value) || value.length > 50 || value.some((tag) => typeof tag !== 'string' || tag.trim().length < 1 || tag.trim().length > 120 || /[\u0000-\u001f\u007f]/u.test(tag))) throw new WorkbenchInputError('invalid_template_tags', 'Use at most 50 non-empty tags, each no longer than 120 characters.')
  return [...new Set((value as string[]).map((tag) => tag.trim().normalize('NFC')))]
}
export function parseTemplateSlots(value: unknown): readonly TemplateRequiredSlot[] {
  if (!Array.isArray(value) || value.length > 10000) throw new WorkbenchInputError('invalid_template_slots', 'The template has too many input slots.')
  const seen = new Set<string>()
  return value.map((slot) => {
    if (!libraryRecord(slot) || Object.keys(slot).some((key) => !['id', 'nodeId', 'field', 'label', 'mediaKind', 'required', 'reason'].includes(key)) || typeof slot.required !== 'boolean' || !['missing_original', 'example_not_included', 'rebind_model', 'rebind_voice', 'bind_sequence_video', 'bind_sequence_media'].includes(String(slot.reason)) || (slot.mediaKind !== undefined && !['text', 'image', 'video', 'audio'].includes(String(slot.mediaKind)))) throw new WorkbenchInputError('invalid_template_slots', 'The template input slot is invalid.')
    const id = libraryIdentity(slot.id)
    if (seen.has(id)) throw new WorkbenchInputError('invalid_template_slots', 'A template input slot was listed more than once.')
    seen.add(id)
    return { id, nodeId: libraryIdentity(slot.nodeId), field: libraryIdentity(slot.field), label: libraryName(slot.label), required: slot.required, reason: slot.reason as TemplateRequiredSlot['reason'], ...(slot.mediaKind ? { mediaKind: slot.mediaKind as NonNullable<TemplateRequiredSlot['mediaKind']> } : {}) }
  })
}
export function parseTemplateMetadata(value: unknown): TemplateMetadataInput {
  if (!libraryRecord(value) || typeof value.favorite !== 'boolean') throw new WorkbenchInputError('invalid_template_metadata', 'Template metadata is invalid.')
  return { title: libraryName(value.title), description: templateText(value.description, 8192), tags: templateTags(value.tags), favorite: value.favorite, folderId: templateNullableId(value.folderId) }
}
export function parseTemplateQuery(value: unknown): WorkbenchTemplateQuery {
  if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_query', 'Invalid template query.')
  if (value.kind !== undefined && value.kind !== 'prompt' && value.kind !== 'canvas') throw new WorkbenchInputError('invalid_template_kind', 'Choose prompt or Canvas templates.')
  const limit = value.limit === undefined ? 60 : libraryRevision(value.limit)
  if (limit < 1 || limit > 100 || (value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > 2048))) throw new WorkbenchInputError('invalid_template_page', 'Invalid template pagination.')
  for (const name of ['favorite', 'trash', 'recursive']) if (value[name] !== undefined && typeof value[name] !== 'boolean') throw new WorkbenchInputError('invalid_template_query', 'Template filters must be booleans.')
  return {
    limit, ...(value.kind === undefined ? {} : { kind: value.kind }),
    ...(Object.hasOwn(value, 'folderId') ? { folderId: templateNullableId(value.folderId) } : {}),
    ...(value.search === undefined ? {} : { search: templateText(value.search, 2048) }),
    ...(value.tag === undefined ? {} : { tag: libraryName(value.tag) }),
    ...(value.favorite === undefined ? {} : { favorite: value.favorite as boolean }),
    ...(value.cursor === undefined ? {} : { cursor: value.cursor as string }),
    trash: value.trash === true, recursive: value.recursive === true,
  }
}
export function parseTemplateMutation(value: unknown): WorkbenchTemplateMutation {
  if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_mutation', 'Invalid template action.')
  const operationId = libraryIdentity(value.operationId), type = value.type
  if (type === 'save_prompt') {
    if ((value.id === undefined) !== (value.expectedRevision === undefined)) throw new WorkbenchInputError('invalid_template_revision', 'Editing an existing template requires its current revision.')
    return { type, operationId, prompt: templateText(value.prompt), metadata: parseTemplateMetadata(value.metadata), ...(value.id === undefined ? {} : { id: libraryIdentity(value.id), expectedRevision: libraryRevision(value.expectedRevision) }) }
  }
  if (type === 'metadata') return { type, operationId, id: libraryIdentity(value.id), expectedRevision: libraryRevision(value.expectedRevision), metadata: parseTemplateMetadata(value.metadata) }
  if (type === 'trash' || type === 'restore' || type === 'purge') {
    if (!Array.isArray(value.ids) || !Array.isArray(value.expectedRevisions) || !value.ids.length || value.ids.length > 500 || value.ids.length !== value.expectedRevisions.length) throw new WorkbenchInputError('invalid_template_selection', 'Choose between 1 and 500 current templates.')
    const ids = value.ids.map(libraryIdentity)
    if (new Set(ids).size !== ids.length) throw new WorkbenchInputError('invalid_template_selection', 'A template was selected twice.')
    return { type, operationId, ids, expectedRevisions: value.expectedRevisions.map(libraryRevision) }
  }
  if (type === 'create_folder') return { type, operationId, name: libraryName(value.name), parentId: templateNullableId(value.parentId) }
  if (type === 'rename_folder') return { type, operationId, id: libraryIdentity(value.id), expectedRevision: libraryRevision(value.expectedRevision), name: libraryName(value.name) }
  if (type === 'move_folder') return { type, operationId, id: libraryIdentity(value.id), expectedRevision: libraryRevision(value.expectedRevision), parentId: templateNullableId(value.parentId), position: libraryRevision(value.position) }
  if (type === 'delete_folder' && ['empty_only', 'move_to_root', 'trash_contents'].includes(String(value.mode))) return { type, operationId, id: libraryIdentity(value.id), expectedRevision: libraryRevision(value.expectedRevision), mode: value.mode as 'empty_only' | 'move_to_root' | 'trash_contents', confirmedTemplateCount: libraryRevision(value.confirmedTemplateCount) }
  throw new WorkbenchInputError('unknown_template_action', 'Unknown template action.')
}
