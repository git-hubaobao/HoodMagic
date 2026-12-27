import { createHash } from 'node:crypto'
import { normalizeManagedContentPreviewUrl } from '../../shared/workbench/managedContentLocator'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { LibraryEntry, LibraryFolder, LibraryPlacement, LibrarySourceRef } from '../../shared/workbench/libraryContracts'
import { libraryContentKind, libraryIdentity, libraryRecord, libraryScopeFromKey, librarySourceKey, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { ManagedWorkbenchContent, WorkbenchCloudObject, WorkbenchOperation } from './WorkbenchStoreContracts'

export type WorkbenchRow = Record<string, SQLOutputValue>
export const workbenchJson = <T>(value: SQLOutputValue | undefined): T => {
  if (typeof value !== 'string') throw new WorkbenchInputError('invalid_record', 'A persisted workbench record is malformed.')
  return JSON.parse(value) as T
}
export function canonicalWorkbenchJson(value: unknown): string {
  let count = 0
  const normalize = (item: unknown, depth: number): unknown => {
    if (++count > 500_000 || depth > 100) throw new WorkbenchInputError('input_too_large', 'Workbench input exceeds its structural limit.')
    if (Array.isArray(item)) return item.map((entry) => normalize(entry, depth + 1))
    if (libraryRecord(item)) return Object.fromEntries(Object.keys(item).sort().filter((key) => item[key] !== undefined).map((key) => [key, normalize(item[key], depth + 1)]))
    if (item === null || typeof item === 'boolean' || typeof item === 'string' || (typeof item === 'number' && Number.isFinite(item))) return item
    throw new WorkbenchInputError('invalid_json', 'Workbench input must be finite JSON data.')
  }
  const serialized = JSON.stringify(normalize(value, 0))
  if (Buffer.byteLength(serialized) > 32 * 1024 * 1024) throw new WorkbenchInputError('input_too_large', 'Workbench input exceeds the size limit.')
  return serialized
}
export const workbenchFingerprint = (value: unknown): string => createHash('sha256').update(canonicalWorkbenchJson(value)).digest('hex')
export function normalizedLibrarySource(source: LibrarySourceRef): LibrarySourceRef {
  librarySourceKey(source)
  switch (source.kind) {
    case 'legacy_asset': return { kind: source.kind, assetId: source.assetId }
    case 'text_item': return { kind: source.kind, textItemId: source.textItemId }
    case 'generation_artifact': case 'legacy_image_artifact': return { kind: source.kind, artifactId: source.artifactId }
    case 'legacy_video_task': return { kind: source.kind, taskId: source.taskId }
    case 'creative_text': case 'managed_file': return { kind: source.kind, fileId: source.fileId }
    case 'director_export': return { kind: source.kind, exportId: source.exportId }
    case 'imported_result': return { kind: source.kind, snapshotId: source.snapshotId, outputId: source.outputId }
  }
}
export function safeLibraryPreviewUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined
  try {
    const url = new URL(value)
    if (url.username || url.password || url.search || url.hash) return undefined
    if (['hoodmagic-image:', 'hoodmagic-media:', 'hoodmagic-text:', 'hoodmagic-workbench:'].includes(url.protocol)) return normalizeManagedContentPreviewUrl(value)
    if (url.protocol === 'https:') return value
  } catch { /* An invalid locator is not a preview. */ }
  return undefined
}
export function safeLibraryMetadata(value: unknown): Pick<LibraryEntry, 'availability' | 'mimeType' | 'sizeBytes' | 'width' | 'height' | 'durationMs' | 'previewUrl' | 'legacyRegistrationUnavailable'> {
  if (!libraryRecord(value) || !['available', 'missing', 'remote', 'unknown'].includes(String(value.availability))) throw new WorkbenchInputError('invalid_metadata', 'Invalid library metadata.')
  const result: Record<string, unknown> = { availability: value.availability }
  if (value.legacyRegistrationUnavailable === true) result.legacyRegistrationUnavailable = true
  if (typeof value.mimeType === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu.test(value.mimeType)) result.mimeType = value.mimeType
  for (const key of ['sizeBytes', 'width', 'height', 'durationMs']) {
    if (value[key] === undefined) continue
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Number(value[key]) < 0) throw new WorkbenchInputError('invalid_metadata', 'Invalid library content dimensions.')
    result[key] = value[key]
  }
  const previewUrl = safeLibraryPreviewUrl(value.previewUrl)
  if (previewUrl) result.previewUrl = previewUrl
  return result as ReturnType<typeof safeLibraryMetadata>
}
export function entryFromRow(row: WorkbenchRow): LibraryEntry {
  return {
    id: String(row.id), contentKind: libraryContentKind(row.content_kind), source: normalizedLibrarySource(workbenchJson<LibrarySourceRef>(row.source_json)),
    title: String(row.title), revision: Number(row.revision), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    ...safeLibraryMetadata(workbenchJson(row.metadata_json)),
  }
}
export const folderFromRow = (row: WorkbenchRow): LibraryFolder => ({
  id: String(row.id), name: String(row.name), scope: libraryScopeFromKey(String(row.scope_key)), parentId: row.parent_id === null ? null : String(row.parent_id), position: Number(row.position), revision: Number(row.revision),
})
export const placementFromRow = (row: WorkbenchRow): LibraryPlacement => ({
  id: String(row.id), entryId: String(row.entry_id), scope: libraryScopeFromKey(String(row.scope_key)), folderId: row.folder_id === null ? null : String(row.folder_id), revision: Number(row.revision), ...(typeof row.deleted_at === 'string' ? { deletedAt: row.deleted_at } : {}),
})
export const operationFromRow = (row: WorkbenchRow): WorkbenchOperation => ({
  id: String(row.id), kind: String(row.kind) as WorkbenchOperation['kind'], fingerprint: String(row.fingerprint), state: String(row.state),
  privateData: workbenchJson(row.private_json), publicResult: workbenchJson(row.result_json), revision: Number(row.revision), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
})
export const managedContentFromRow = (row: WorkbenchRow): ManagedWorkbenchContent => ({
  id: String(row.id), sha256: String(row.content_hash), mimeType: String(row.mime_type), contentKind: libraryContentKind(row.content_kind), relativePath: String(row.relative_path), sizeBytes: Number(row.size_bytes), originalName: String(row.original_name), createdAt: String(row.created_at),
})
export function getLibraryRevision(database: DatabaseSync): number {
  return Number(database.prepare('SELECT revision FROM workbench_library_state WHERE singleton=1').get()?.revision)
}
export function bumpLibraryRevision(database: DatabaseSync): number {
  database.prepare('UPDATE workbench_library_state SET revision=revision+1 WHERE singleton=1').run()
  return getLibraryRevision(database)
}
export function safeWorkbenchCloudObject(value: WorkbenchCloudObject | undefined): WorkbenchCloudObject | undefined {
  if (!value) return undefined
  const publicUrl = safeLibraryPreviewUrl(value.publicUrl)
  if (!publicUrl?.startsWith('https://') || !/^[a-f0-9]{64}$/u.test(value.contentHash)) throw new WorkbenchInputError('invalid_cloud_object', 'Cloud objects require a stable public HTTPS URL and verified content identity.')
  return { connectionId: libraryIdentity(value.connectionId), vendor: libraryIdentity(value.vendor), bucket: libraryIdentity(value.bucket), key: (() => { if (typeof value.key !== 'string' || !value.key || value.key.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value.key)) throw new WorkbenchInputError('invalid_cloud_object', 'Invalid exact cloud object key.'); return value.key })(), publicUrl, contentHash: value.contentHash }
}
