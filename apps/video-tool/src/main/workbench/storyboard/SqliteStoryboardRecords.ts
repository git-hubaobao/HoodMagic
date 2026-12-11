import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { StoryboardBook, StoryboardCell, StoryboardCellVersion, StoryboardColumn, StoryboardRow, StoryboardWriteGuard } from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError, storyboardIdentity, storyboardRecord, storyboardText, storyboardEnum, parseStoryboardValue } from '../../../shared/workbench/storyboardValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
export { workbenchFingerprint as storyboardFingerprint }
export type Row = Record<string, string | number | bigint | null>
export type Entity = 'storyboard_books' | 'storyboard_rows' | 'storyboard_columns' | 'storyboard_cells'
export type Patch = { table: Entity; id: string; before: Row; after: Row }
export const sbId = (): string => randomUUID()
export const sbFail = (code: string, message: string): never => { throw new StoryboardInputError(code, message) }
export const sbJson = (value: unknown): string => {
 const visit = (v: unknown, depth: number): unknown => {
  if (depth > 32) return sbFail('storyboard_input_invalid', 'The document is too deeply nested.')
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (Array.isArray(v)) return v.map(item => visit(item, depth + 1))
  if (v && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)) return Object.fromEntries(Object.entries(v).filter(([, item]) => item !== undefined).sort(([a],[b]) => a.localeCompare(b)).map(([key,item]) => [key,visit(item,depth+1)]))
  return sbFail('storyboard_input_invalid', 'The document contains unsupported data.')
 }
 const result = JSON.stringify(visit(value, 0))
 if (result.length > 8000000) return sbFail('storyboard_input_invalid', 'The document exceeds the supported size.')
 return result
}
export const sbParse = <T>(value: unknown): T => JSON.parse(String(value)) as T
export const bookFromRow = (r: Row): StoryboardBook => ({ bookId: String(r.id), title: String(r.title), schemaVersion: 1, revision: Number(r.revision), structureRevision: Number(r.structure_revision), defaultsRevision: Number(r.defaults_revision), defaults: sbParse(r.defaults_json), globalContext: String(r.global_context), createdAt: String(r.created_at), updatedAt: String(r.updated_at), ...(r.deleted_at ? { deletedAt: String(r.deleted_at) } : {}) })
export const columnFromRow = (r: Row): StoryboardColumn => ({ columnId: String(r.id), bookId: String(r.book_id), kind: String(r.kind) as StoryboardColumn['kind'], binding: sbParse(r.binding_json), title: String(r.title), options: sbParse(r.options_json), generationDefaults: sbParse(r.generation_defaults_json), revision: Number(r.revision), ...(r.deleted_at ? { deletedAt: String(r.deleted_at) } : {}) })
export const rowFromRow = (r: Row): StoryboardRow => ({ rowId: String(r.id), bookId: String(r.book_id), orderKey: Number(r.order_key), shotNumber: String(r.shot_number), title: String(r.title), revision: Number(r.revision), ...(r.deleted_at ? { deletedAt: String(r.deleted_at) } : {}) })
export const cellFromRow = (r: Row): StoryboardCell => ({ cellId: String(r.id), bookId: String(r.book_id), rowId: String(r.row_id), columnId: String(r.column_id), value: sbParse(r.value_json), ...(r.current_value_version_id ? { currentValueVersionId: String(r.current_value_version_id) } : {}), valueRevision: Number(r.value_revision), draft: sbParse(r.draft_json), draftRevision: Number(r.draft_revision), revision: Number(r.revision) })
export class StoryboardRows {
 constructor(readonly db: DatabaseSync, readonly now: () => string) {}
 raw(table: Entity, id: string): Row { return this.db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(storyboardIdentity(id)) as Row ?? sbFail('storyboard_missing', 'The requested document item is unavailable.') }
 book(id: string, includeDeleted = false): StoryboardBook {
  const b = bookFromRow(this.raw('storyboard_books',id))
  if(this.db.prepare('SELECT operation_id FROM workbench_mutation_receipts WHERE operation_id=?').get('storyboard-purged:'+id))return sbFail('storyboard_purged','This document was permanently removed from the catalog.')
  if (b.deletedAt && !includeDeleted) return sbFail('storyboard_deleted','This document is in the recycle bin.'); return b
 }
 cell(id: string, bookId: string, includeDeleted = false): StoryboardCell {
  const r = this.raw('storyboard_cells',id)
  if (r.book_id !== bookId) return sbFail('storyboard_owner_invalid','The cell belongs to another document.')
  this.book(bookId, includeDeleted)
  const row = this.raw('storyboard_rows',String(r.row_id)), column = this.raw('storyboard_columns',String(r.column_id))
  if (!includeDeleted && (row.deleted_at || column.deleted_at)) return sbFail('storyboard_deleted','The target row or column is deleted.')
  return cellFromRow(r)
 }
 checkGuard(bookId: string, guard: StoryboardWriteGuard): void {
  const book = this.book(bookId)
  if (guard.bookRevision !== undefined && book.revision !== guard.bookRevision) return sbFail('storyboard_revision_conflict','The document changed before its title was saved.')
  if (guard.structureRevision !== undefined && book.structureRevision !== guard.structureRevision || guard.defaultsRevision !== undefined && book.defaultsRevision !== guard.defaultsRevision) return sbFail('storyboard_revision_conflict','The document structure or defaults changed.')
  for (const expected of guard.cells ?? []) {
   const c = this.cell(expected.cellId, bookId)
   if (expected.expectedValueRevision !== undefined && c.valueRevision !== expected.expectedValueRevision || expected.expectedDraftRevision !== undefined && c.draftRevision !== expected.expectedDraftRevision) return sbFail('storyboard_revision_conflict','The cell changed. Your draft has not been overwritten.')
  }
  for (const expected of guard.rows ?? []) { const r = this.raw('storyboard_rows',expected.rowId); if(r.book_id !== bookId || Number(r.revision) !== expected.expectedRevision) return sbFail('storyboard_revision_conflict','The row changed.') }
 }
 patch(table: Entity, id: string, values: Row, patches: Patch[]): void {
  const current = this.raw(table,id), before: Row = {}, after: Row = {}
  for (const [key,value] of Object.entries(values)) { if (!(key in current) || key === 'id' || key === 'book_id' || key === 'row_id' || key === 'column_id') return sbFail('storyboard_input_invalid','Invalid internal patch.'); before[key] = current[key] ?? null; after[key] = value }
  this.db.prepare(`UPDATE ${table} SET ${Object.keys(values).map(key=>key+'=?').join(',')} WHERE id=?`).run(...Object.values(values) as SQLInputValue[],id)
  patches.push({table,id,before,after})
 }
 version(versionId: string, cellId?: string): StoryboardCellVersion | undefined {
  const r = this.db.prepare('SELECT * FROM storyboard_cell_versions WHERE id=?').get(storyboardIdentity(versionId)) as Row | undefined
  if (!r) return undefined
  if (cellId && r.cell_id !== cellId) return sbFail('storyboard_owner_invalid','The version belongs to another cell.')
  return sbParse(r.version_json)
 }
 putVersion(version: StoryboardCellVersion): StoryboardCellVersion {
  storyboardRecord(version,['versionId','cellId','origin','value','text','mediaSource','createdAt','sourceRunId','sourceArtifactId','frozenInputId','foreignHistory'])
  storyboardIdentity(version.versionId); storyboardIdentity(version.cellId)
  storyboardEnum(version.origin,['manual','import','generation','restore'])
  if(!Number.isFinite(Date.parse(version.createdAt))) return sbFail('storyboard_input_invalid','The content version timestamp is invalid.')
  if([version.value,version.text,version.mediaSource].filter(value=>value!==undefined).length!==1) return sbFail('storyboard_input_invalid','A content version must contain exactly one value, text or media original.')
  if(version.value) parseStoryboardValue(version.value)
  if(version.text!==undefined) storyboardText(version.text)
  for(const id of [version.sourceRunId,version.sourceArtifactId,version.frozenInputId]) if(id!==undefined) storyboardIdentity(id)
  if(version.mediaSource) {
   const source=version.mediaSource
   storyboardRecord(source,['contentId','mediaKind','name','availability','previewUrl','width','height','durationMs','sourceRunId','sourceArtifactId','director'])
   storyboardIdentity(source.contentId);storyboardText(source.name,1024);storyboardEnum(source.mediaKind,['image','video','audio']);storyboardEnum(source.availability,['available','missing','pending'])
   for(const value of [source.width,source.height,source.durationMs]) if(value!==undefined&&(typeof value!=='number'||!Number.isFinite(value)||value<0)) return sbFail('storyboard_input_invalid','Invalid media facts.')
   if(source.previewUrl!==undefined && !/^hoodmagic-[a-z-]+:/u.test(source.previewUrl)) return sbFail('storyboard_input_invalid','Only a controlled preview address is allowed.')
   if(source.director) { storyboardRecord(source.director,['exportId','sceneId','sceneRevision','shotId','cameraId']);for(const id of [source.director.exportId,source.director.sceneId,source.director.shotId,source.director.cameraId])storyboardIdentity(id);if(!Number.isSafeInteger(source.director.sceneRevision)||source.director.sceneRevision<0)return sbFail('storyboard_input_invalid','Invalid director revision.') }
  }
  const previous = this.version(version.versionId)
  if(previous) { if(workbenchFingerprint(previous)!==workbenchFingerprint(version)) return sbFail('storyboard_command_conflict','An immutable version cannot be replaced.'); return previous }
  if(version.mediaSource) {
   const source = version.mediaSource, content = this.db.prepare('SELECT content_kind FROM workbench_managed_content WHERE id=?').get(storyboardIdentity(source.contentId))
   if(!content || content.content_kind !== source.mediaKind) return sbFail('storyboard_original_missing','The managed original is missing or has a different media kind.')
  }
  this.db.prepare('INSERT INTO storyboard_cell_versions(id,cell_id,origin,version_json,source_run_id,source_artifact_id,created_at) VALUES(?,?,?,?,?,?,?)').run(version.versionId,version.cellId,version.origin,sbJson(version),version.sourceRunId??null,version.sourceArtifactId??null,version.createdAt)
  const roots = new Set<string>()
  if(version.mediaSource) roots.add(version.mediaSource.contentId)
  if(version.value?.kind === 'media' || version.value?.kind === 'motion') for(const slot of version.value.slots) { if(slot.selectedVersionId) { const selected = this.version(slot.selectedVersionId,version.cellId); if(!selected?.mediaSource) return sbFail('storyboard_original_missing','A selected media version is unavailable.'); roots.add(selected.mediaSource.contentId) } }
  for(const contentId of roots) this.db.prepare("INSERT OR IGNORE INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('storyboard',?,?,?)").run(version.cellId,version.versionId+':'+contentId,contentId)
  return version
 }
}
