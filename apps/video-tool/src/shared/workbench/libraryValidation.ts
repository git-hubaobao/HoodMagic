import { LIBRARY_CONTENT_KINDS, type LibraryContentKind, type LibraryListQuery, type LibraryMutation, type LibraryScope, type LibrarySourceRef } from './libraryContracts'

export class WorkbenchInputError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'WorkbenchInputError' }
}
export const libraryRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
export function libraryIdentity(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 240 || /[\u0000-\u001f\u007f]/u.test(value)) throw new WorkbenchInputError('invalid_identity', 'Invalid workbench identity.')
  return value
}
export function libraryName(value: unknown): string {
  if (typeof value !== 'string') throw new WorkbenchInputError('invalid_name', 'A name is required.')
  const name = value.trim().normalize('NFC')
  if (!name || name.length > 240 || /[\u0000-\u001f\u007f]/u.test(name)) throw new WorkbenchInputError('invalid_name', 'Names must be between 1 and 240 characters without control characters.')
  return name
}
export function libraryRevision(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new WorkbenchInputError('invalid_revision', 'Invalid content revision.')
  return Number(value)
}
export function libraryScope(value: unknown): LibraryScope {
  if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_scope', 'A library scope is required.')
  if (value.kind === 'local' && Object.keys(value).length === 1) return { kind: 'local' }
  if (value.kind === 'cloud' && Object.keys(value).every((key) => key === 'kind' || key === 'connectionId')) return { kind: 'cloud', connectionId: libraryIdentity(value.connectionId) }
  throw new WorkbenchInputError('invalid_scope', 'Unknown library scope.')
}
export function libraryScopeKey(value: LibraryScope): string {
  const scope = libraryScope(value)
  return scope.kind === 'local' ? 'local' : `cloud:${scope.connectionId}`
}
export function libraryScopeFromKey(value: string): LibraryScope {
  if (value === 'local') return { kind: 'local' }
  if (value.startsWith('cloud:')) return { kind: 'cloud', connectionId: libraryIdentity(value.slice(6)) }
  throw new WorkbenchInputError('invalid_scope', 'Corrupted library scope.')
}
export function librarySourceKey(source: LibrarySourceRef): string {
  if (!libraryRecord(source)) throw new WorkbenchInputError('invalid_source', 'A source identity is required.')
  switch (source.kind) {
    case 'legacy_asset': return JSON.stringify(['legacy_asset', libraryIdentity(source.assetId)])
    case 'text_item': return JSON.stringify(['text_item', libraryIdentity(source.textItemId)])
    case 'generation_artifact': case 'legacy_image_artifact': return JSON.stringify([source.kind, libraryIdentity(source.artifactId)])
    case 'legacy_video_task': return JSON.stringify(['legacy_video_task', libraryIdentity(source.taskId)])
    case 'creative_text': case 'managed_file': return JSON.stringify([source.kind, libraryIdentity(source.fileId)])
    case 'director_export': return JSON.stringify(['director_export', libraryIdentity(source.exportId)])
    case 'imported_result': return JSON.stringify(['imported_result', libraryIdentity(source.snapshotId), libraryIdentity(source.outputId)])
    default: throw new WorkbenchInputError('invalid_source', 'Unknown library content source.')
  }
}
export function libraryContentKind(value: unknown): LibraryContentKind {
  if (!LIBRARY_CONTENT_KINDS.includes(value as LibraryContentKind)) throw new WorkbenchInputError('invalid_kind', 'Unsupported library content kind.')
  return value as LibraryContentKind
}
export const librarySearchText = (value: string): string => value.normalize('NFKC').toLocaleLowerCase('en-US')
export function parseLibraryListQuery(value: unknown): LibraryListQuery {
  if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_query', 'Invalid library query.')
  const scope = libraryScope(value.scope)
  const category = value.category ?? 'all'
  if (value.collection !== undefined && value.collection !== 'portrait' && value.collection !== 'outputs') throw new WorkbenchInputError('invalid_category', 'Unknown library collection.')
  if (!['all', 'text', 'image', 'video', 'audio', 'other'].includes(String(category))) throw new WorkbenchInputError('invalid_category', 'Unknown library category.')
  if (value.search !== undefined && (typeof value.search !== 'string' || value.search.length > 500)) throw new WorkbenchInputError('invalid_search', 'Search text is too long.')
  if (value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > 2048)) throw new WorkbenchInputError('invalid_cursor', 'Invalid library cursor.')
  const limit = value.limit === undefined ? 60 : libraryRevision(value.limit)
  if (limit < 1 || limit > 100) throw new WorkbenchInputError('invalid_page_size', 'Page size must be between 1 and 100.')
  return {
    scope, category: category as NonNullable<LibraryListQuery['category']>, limit,
    ...(value.collection === 'portrait' || value.collection === 'outputs' ? { collection: value.collection } : {}),
    ...(Object.hasOwn(value, 'folderId') ? { folderId: value.folderId === null ? null : libraryIdentity(value.folderId) } : {}),
    ...(value.search !== undefined ? { search: value.search as string } : {}),
    ...(value.cursor !== undefined ? { cursor: value.cursor as string } : {}),
    recursive: value.recursive === true, trash: value.trash === true,
  }
}
export function parseLibraryMutation(value: unknown): LibraryMutation {
  if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_mutation', 'Invalid library action.')
  const operationId = libraryIdentity(value.operationId)
  const type = value.type
  if (type === 'set_entry_category') {
    if (value.category !== 'portrait' || typeof value.included !== 'boolean') throw new WorkbenchInputError('invalid_category', 'Unknown library category.')
    return { operationId, type, entryId: libraryIdentity(value.entryId), expectedRevision: libraryRevision(value.expectedRevision), category: 'portrait', included: value.included }
  }
  const nullableId = (input: unknown) => input === null ? null : libraryIdentity(input)
  if (type === 'rename_entry') return { operationId, type, entryId: libraryIdentity(value.entryId), expectedRevision: libraryRevision(value.expectedRevision), title: libraryName(value.title) }
  if (type === 'create_folder') return { operationId, type, scope: libraryScope(value.scope), parentId: nullableId(value.parentId), name: libraryName(value.name) }
  if (type === 'rename_folder') return { operationId, type, folderId: libraryIdentity(value.folderId), expectedRevision: libraryRevision(value.expectedRevision), name: libraryName(value.name) }
  if (type === 'move_folder') return { operationId, type, folderId: libraryIdentity(value.folderId), expectedRevision: libraryRevision(value.expectedRevision), parentId: nullableId(value.parentId), position: libraryRevision(value.position) }
  if (type === 'delete_folder') {
    if (!['empty_only', 'move_to_root', 'trash_contents'].includes(String(value.mode))) throw new WorkbenchInputError('invalid_delete_mode', 'Choose what to do with folder contents.')
    if (typeof value.expectedImpactFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(value.expectedImpactFingerprint)) throw new WorkbenchInputError('folder_impact_required', 'Review the current folder contents before deleting this folder.')
    return { operationId, type, folderId: libraryIdentity(value.folderId), expectedRevision: libraryRevision(value.expectedRevision), mode: value.mode as 'empty_only' | 'move_to_root' | 'trash_contents', confirmedPlacementCount: libraryRevision(value.confirmedPlacementCount), expectedImpactFingerprint: value.expectedImpactFingerprint }
  }
  if (type === 'move_placements' || type === 'trash_placements' || type === 'restore_placements') {
    if (!Array.isArray(value.placementIds) || !Array.isArray(value.expectedRevisions) || value.placementIds.length < 1 || value.placementIds.length > 500 || value.placementIds.length !== value.expectedRevisions.length) throw new WorkbenchInputError('invalid_selection', 'Select between 1 and 500 current library entries.')
    const placementIds = value.placementIds.map(libraryIdentity)
    if (new Set(placementIds).size !== placementIds.length) throw new WorkbenchInputError('duplicate_selection', 'A library entry was selected more than once.')
    const selection = { operationId, placementIds, expectedRevisions: value.expectedRevisions.map(libraryRevision) }
    return type === 'move_placements' ? { ...selection, type, folderId: nullableId(value.folderId) } : { ...selection, type }
  }
  throw new WorkbenchInputError('unknown_action', 'Unknown library action.')
}
