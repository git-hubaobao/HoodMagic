import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { TemplateMetadataInput, WorkbenchTemplateFolderImpact, WorkbenchTemplateMutation, WorkbenchTemplatePage, WorkbenchTemplateQuery, WorkbenchTemplateReceipt } from '../../../shared/workbench/templates'
import { libraryIdentity, libraryName, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseTemplateMetadata, parseTemplateMutation, parseTemplateQuery, templateText } from '../../../shared/workbench/templateValidation'
import { workbenchFingerprint, workbenchJson } from '../SqliteWorkbenchRecords'
import type { StoredTemplate, PromptTemplateTransferDocument } from './TemplateStoreContracts'
import { parsePurePromptTemplatePack } from '../../../shared/workbench/promptTemplatePack'
import { bumpTemplateRevision, safeTemplateJson, templateFolder, templateSearchText, templateStateRevision, templateSummary, type TemplateRow } from './SqliteTemplateRecords'

export const TEMPLATE_ROW_SELECT = 'SELECT t.*,v.summary_json FROM workbench_templates t LEFT JOIN workbench_template_versions v ON v.template_id=t.id AND v.version=t.current_version'
const TERMINAL_TEMPLATE_STATES = "'completed','indexed','published','cancelled','failed','purged'"
// Reused for both the admission check and cleanup, including pack/batch references.
const TEMPLATE_OPERATION_REFERENCE = `(json_extract(private_json,'$.templateSource.templateId')=?
  OR json_extract(private_json,'$.templateId')=? OR json_extract(private_json,'$.request.templateId')=?
  OR json_extract(result_json,'$.id')=?
  OR EXISTS(SELECT 1 FROM json_each(json_extract(private_json,'$.request.templateIds')) WHERE value=?)
  OR EXISTS(SELECT 1 FROM json_each(json_extract(result_json,'$.templateIds')) WHERE value=?))`
/** Runs only inside the existing serialized generation worker transaction. */
export class SqliteTemplateCatalog {
  constructor(readonly db: DatabaseSync, readonly now: () => string) {}
  releaseTerminalRoots(): undefined {
    // Reproduced completion-ack/cancellation cleanup window of Canvas captures only.
    // No forced completion, no snapshot rewriting, no general project/export sweep.
    this.db.prepare(`DELETE FROM workbench_content_roots WHERE owner_kind='operation' AND owner_id IN (
      SELECT id FROM workbench_operations WHERE kind IN ('template_save','template_import')
      AND json_extract(private_json,'$.action') IN ('canvas_save','canvas_import','blank')
      AND state IN ('completed','cancelled'))`).run()
    return undefined
  }
  row(id: string): TemplateRow {
    const row = this.db.prepare(`${TEMPLATE_ROW_SELECT} WHERE t.id=?`).get(libraryIdentity(id)) as TemplateRow | undefined
    if (!row) throw new WorkbenchInputError('template_missing', 'This template no longer exists.')
    return row
  }
  get(id: string): StoredTemplate | undefined {
    const row = this.db.prepare(`${TEMPLATE_ROW_SELECT} WHERE t.id=?`).get(libraryIdentity(id)) as TemplateRow | undefined
    if (!row) return undefined
    return { template: templateSummary(row), ...(row.kind === 'prompt' ? { prompt: templateText(row.prompt_text) } : {}), ...(row.legacy_json === null ? {} : { privateLegacyCompatibility: workbenchJson(row.legacy_json) }) }
  }
  folder(id: string): TemplateRow {
    const row = this.db.prepare('SELECT * FROM workbench_template_folders WHERE id=?').get(libraryIdentity(id)) as TemplateRow | undefined
    if (!row) throw new WorkbenchInputError('template_folder_missing', 'This template folder no longer exists.')
    return row
  }
  folderIds(id: string): readonly string[] {
    this.folder(id)
    const rows = this.db.prepare('WITH RECURSIVE tree(id,depth) AS (SELECT id,0 FROM workbench_template_folders WHERE id=? UNION ALL SELECT f.id,t.depth+1 FROM workbench_template_folders f JOIN tree t ON f.parent_id=t.id WHERE t.depth<64) SELECT id,depth FROM tree ORDER BY depth DESC,id LIMIT 10001').all(id) as TemplateRow[]
    if (rows.length > 10000 || rows.some((row) => Number(row.depth) >= 64)) throw new WorkbenchInputError('template_folder_tree_limit', 'The template folder tree exceeds its supported size or depth.')
    return rows.map((row) => String(row.id))
  }
  impact(id: string): WorkbenchTemplateFolderImpact {
    const folder = this.folder(id), ids = this.folderIds(id)
    const count = this.db.prepare(`SELECT COUNT(*) total,SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) active FROM workbench_templates WHERE folder_id IN (${ids.map(() => '?').join(',')})`).get(...ids)!
    return { folderId: id, revision: Number(folder.revision), folderCount: ids.length - 1, templateCount: Number(count.total), activeTemplateCount: Number(count.active ?? 0) }
  }
  assertMetadata(value: TemplateMetadataInput): TemplateMetadataInput {
    const metadata = parseTemplateMetadata(value)
    if (metadata.folderId) this.folder(metadata.folderId)
    return metadata
  }
  assertRevision(row: TemplateRow, revision: number): void {
    if (Number(row.revision) !== libraryRevision(revision)) throw new WorkbenchInputError('template_revision_conflict', 'This template or folder changed. Review its current revision before saving.')
  }
  assertWritable(row: TemplateRow): void { if (row.deleted_at !== null) throw new WorkbenchInputError('template_in_trash', 'Restore this template before editing or using it.') }
  list(value: WorkbenchTemplateQuery): WorkbenchTemplatePage {
    const query = parseTemplateQuery(value), revision = templateStateRevision(this.db), { cursor: _cursor, ...filtersForCursor } = query
    const fingerprint = workbenchFingerprint(filtersForCursor)
    let offset = 0
    if (query.cursor) {
      let cursor: { revision?: number; fingerprint?: string; offset?: number }
      try { cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) } catch { throw new WorkbenchInputError('invalid_template_cursor', 'The template page cursor is invalid.') }
      if (!cursor || cursor.revision !== revision || cursor.fingerprint !== fingerprint) throw new WorkbenchInputError('template_page_changed', 'The template library changed. Refresh before loading another page.')
      if (!Number.isSafeInteger(cursor.offset) || Number(cursor.offset) < 0) throw new WorkbenchInputError('invalid_template_cursor', 'The template page offset is invalid.')
      offset = Number(cursor.offset)
    }
    const clauses = [query.trash ? 't.deleted_at IS NOT NULL' : 't.deleted_at IS NULL'], params: SQLInputValue[] = []
    if (query.kind) { clauses.push('t.kind=?'); params.push(query.kind) }
    if (query.favorite !== undefined) { clauses.push('t.favorite=?'); params.push(query.favorite ? 1 : 0) }
    if (Object.hasOwn(query, 'folderId')) {
      if (query.folderId === null) clauses.push('t.folder_id IS NULL')
      else { const ids = query.recursive ? this.folderIds(query.folderId!) : [String(this.folder(query.folderId!).id)]; clauses.push(`t.folder_id IN (${ids.map(() => '?').join(',')})`); params.push(...ids) }
    }
    if (query.search?.trim()) { clauses.push("t.search_text LIKE ? ESCAPE '\\'"); params.push(`%${templateSearchText(query.search.trim()).replace(/[\\%_]/gu, '\\$&')}%`) }
    if (query.tag) { clauses.push('EXISTS(SELECT 1 FROM json_each(t.tags_json) tag WHERE tag.value=?)'); params.push(query.tag) }
    const where = clauses.join(' AND ')
    const total = Number(this.db.prepare(`SELECT COUNT(*) total FROM workbench_templates t WHERE ${where}`).get(...params)?.total)
    const rows = this.db.prepare(`${TEMPLATE_ROW_SELECT} WHERE ${where} ORDER BY t.updated_at DESC,t.id LIMIT ? OFFSET ?`).all(...params, query.limit!, offset) as TemplateRow[]
    const folderRows = this.db.prepare('SELECT * FROM workbench_template_folders ORDER BY position,name_key,id LIMIT 10001').all() as TemplateRow[]
    if (folderRows.length > 10000) throw new WorkbenchInputError('template_folder_tree_limit', 'There are too many template folders.')
    const items = rows.map(templateSummary), next = offset + items.length
    return { items, folders: folderRows.map(templateFolder), total, revision, ...(next < total ? { nextCursor: Buffer.from(JSON.stringify({ revision, fingerprint, offset: next })).toString('base64url') } : {}) }
  }
  capturePrompts(input: { ids: readonly string[]; title: string }): PromptTemplateTransferDocument {
    if (!Array.isArray(input.ids) || input.ids.length < 1 || input.ids.length > 500) throw new WorkbenchInputError('template_pack_size_limit', 'Export between 1 and 500 prompt templates at a time.')
    const ids = input.ids.map(libraryIdentity)
    if (new Set(ids).size !== ids.length) throw new WorkbenchInputError('invalid_template_selection', 'A template was selected more than once.')
    const folders = new Map<string, PromptTemplateTransferDocument['folders'][number]>()
    let totalBytes = 0
    const templates = ids.map((id): PromptTemplateTransferDocument['templates'][number] => {
      const row = this.row(id); this.assertWritable(row)
      if (row.kind !== 'prompt') throw new WorkbenchInputError('template_kind_mismatch', 'Export only prompt templates in a text-template pack.')
      const summary = templateSummary(row), prompt = templateText(row.prompt_text)
      totalBytes += Buffer.byteLength(prompt, 'utf8') + Buffer.byteLength(summary.description, 'utf8')
      if (totalBytes > 16 * 1024 * 1024) throw new WorkbenchInputError('template_pack_size_limit', 'The selected prompt pack exceeds 16 MiB. Export a smaller selection.')
      let current = summary.folderId
      const seen = new Set<string>()
      while (current && !folders.has(current)) {
        if (seen.has(current) || seen.size >= 64) throw new WorkbenchInputError('template_folder_tree_limit', 'The template folder tree is invalid.')
        seen.add(current)
        const folder = templateFolder(this.folder(current))
        folders.set(folder.id, { id: folder.id, name: folder.name, parentId: folder.parentId, position: folder.position })
        current = folder.parentId
      }
      return { id, title: summary.title, description: summary.description, prompt, tags: summary.tags, favorite: summary.favorite, folderId: summary.folderId }
    })
    const document = parsePurePromptTemplatePack({ format: 'hoodmagic-text-templates', formatVersion: 1, title: libraryName(input.title), folders: [...folders.values()], templates })
    safeTemplateJson(document)
    return document
  }
  lookupReceipt(operationId: string): { fingerprint: string; result: unknown } | undefined {
    const existing = this.db.prepare('SELECT fingerprint,result_json FROM workbench_mutation_receipts WHERE operation_id=?').get(libraryIdentity(operationId))
    return existing ? { fingerprint: String(existing.fingerprint), result: workbenchJson(existing.result_json) } : undefined
  }
  receipt<T>(operationId: string, value: unknown): T | undefined {
    const existing = this.db.prepare('SELECT fingerprint,result_json FROM workbench_mutation_receipts WHERE operation_id=?').get(libraryIdentity(operationId))
    if (!existing) return undefined
    if (existing.fingerprint !== workbenchFingerprint(value)) throw new WorkbenchInputError('operation_conflict', 'This operation identity was already accepted with different template data.')
    return workbenchJson<T>(existing.result_json)
  }
  commitReceipt<T>(operationId: string, value: unknown, result: T): T {
    this.db.prepare('INSERT INTO workbench_mutation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(operationId, workbenchFingerprint(value), safeTemplateJson(result), this.now())
    return result
  }
  createPrompt(id: string, prompt: string, metadata: TemplateMetadataInput, options: { legacy?: unknown; createdAt?: string } = {}): void {
    const fields = this.assertMetadata(metadata), body = templateText(prompt), now = this.now()
    this.db.prepare("INSERT INTO workbench_templates(id,kind,title,description,tags_json,favorite,folder_id,prompt_text,search_text,created_at,updated_at,legacy_json) VALUES(?,'prompt',?,?,?,?,?,?,?,?,?,?)").run(libraryIdentity(id), fields.title, fields.description, safeTemplateJson(fields.tags), fields.favorite ? 1 : 0, fields.folderId, body, this.search(fields, body), options.createdAt ?? now, now, options.legacy === undefined ? null : safeTemplateJson(options.legacy, 1024 * 1024))
  }
  setMetadata(id: string, metadata: TemplateMetadataInput, prompt: string | null): void {
    const fields = this.assertMetadata(metadata)
    this.db.prepare('UPDATE workbench_templates SET title=?,description=?,tags_json=?,favorite=?,folder_id=?,search_text=?,revision=revision+1,updated_at=? WHERE id=?').run(fields.title, fields.description, safeTemplateJson(fields.tags), fields.favorite ? 1 : 0, fields.folderId, this.search(fields, prompt ?? ''), this.now(), id)
  }
  createFolder(id: string, name: string, parentId: string | null, position = 0, allowDuplicate = false): void {
    if (Number(this.db.prepare('SELECT COUNT(*) n FROM workbench_template_folders').get()?.n) >= 10000) throw new WorkbenchInputError('template_folder_tree_limit', 'The template library already contains the maximum number of folders.')
    this.assertDepth(parentId, 0)
    const normalized = libraryName(name)
    if (!allowDuplicate) this.uniqueFolderName(normalized, parentId)
    this.db.prepare('INSERT INTO workbench_template_folders(id,parent_id,name,name_key,position) VALUES(?,?,?,?,?)').run(libraryIdentity(id), parentId, normalized, templateSearchText(normalized), libraryRevision(position))
  }
  mutate(value: WorkbenchTemplateMutation): WorkbenchTemplateReceipt {
    const request = parseTemplateMutation(value), scope = { action: 'template_mutation', request }
    const previous = this.receipt<WorkbenchTemplateReceipt>(request.operationId, scope)
    if (previous) return previous
    const changed: string[] = []
    let folderId: string | undefined
    if (request.type === 'save_prompt') {
      const id = request.id ?? randomUUID()
      if (request.id) {
        const row = this.row(id); this.assertRevision(row, request.expectedRevision!); this.assertWritable(row)
        if (row.kind !== 'prompt') throw new WorkbenchInputError('template_kind_mismatch', 'Only a prompt template can be edited as text.')
        this.setMetadata(id, request.metadata, request.prompt)
        this.db.prepare('UPDATE workbench_templates SET prompt_text=?,current_version=current_version+1 WHERE id=?').run(request.prompt, id)
      } else this.createPrompt(id, request.prompt, request.metadata)
      changed.push(id)
    } else if (request.type === 'metadata') {
      const row = this.row(request.id); this.assertRevision(row, request.expectedRevision); this.assertWritable(row)
      this.setMetadata(request.id, request.metadata, row.prompt_text === null ? null : String(row.prompt_text)); changed.push(request.id)
    } else if (request.type === 'purge') {
      // Validate every target before making any change. The worker owns the transaction.
      const rows = request.ids.map((id, index) => {
        const row = this.row(id); this.assertRevision(row, request.expectedRevisions[index]!)
        if (row.deleted_at === null) throw new WorkbenchInputError('template_not_in_trash', 'Only templates in the recycle bin can be permanently deleted.')
        const busy = this.db.prepare(`SELECT 1 FROM workbench_operations WHERE state NOT IN (${TERMINAL_TEMPLATE_STATES})
          AND ${TEMPLATE_OPERATION_REFERENCE} LIMIT 1`).get(id, id, id, id, id, id)
        if (busy) throw new WorkbenchInputError('template_operation_in_progress', 'Finish or cancel the saved template operation before permanently deleting it.')
        return row
      })
      for (const row of rows) {
        const id = String(row.id)
        this.db.prepare('INSERT INTO workbench_template_tombstones(template_id,kind,revision,version,purged_at) VALUES(?,?,?,?,?)').run(id, row.kind!, row.revision!, row.current_version!, this.now())
        // Only this template owns these roots. Independent projects and other templates retain theirs.
        const versions = this.db.prepare('SELECT version FROM workbench_template_versions WHERE template_id=?').all(id)
        for (const version of versions) this.db.prepare("DELETE FROM workbench_content_roots WHERE owner_kind='template' AND owner_id=?").run(`${id}@${version.version}`)
        this.db.prepare("DELETE FROM workbench_content_roots WHERE owner_kind='template' AND owner_id=?").run(`legacy-template:${createHash('sha256').update(id).digest('hex')}`)
        this.db.prepare('DELETE FROM workbench_template_versions WHERE template_id=?').run(id)
        this.db.prepare('DELETE FROM workbench_templates WHERE id=?').run(id)
        this.db.prepare("UPDATE workbench_template_legacy_mappings SET private_json='{}' WHERE entity_kind='prompt' AND entity_id=?").run(id)
        // Finished save captures can contain a complete duplicate bundle. Retain only
        // the deletion marker, not a second recoverable copy of the deleted template.
        const terminalOwners = this.db.prepare(`SELECT id,kind FROM workbench_operations
          WHERE kind IN ('template_save','template_import','template_export','project_export','canvas_template')
          AND state IN (${TERMINAL_TEMPLATE_STATES}) AND ${TEMPLATE_OPERATION_REFERENCE}`).all(id, id, id, id, id, id)
        for (const owner of terminalOwners) {
          const ownerId = libraryIdentity(owner.id)
          this.db.prepare("DELETE FROM workbench_content_roots WHERE owner_kind='operation' AND owner_id=?").run(ownerId)
          // Indexed instances already own independent project/workflow snapshots.
          // Do not erase their publication receipts or their independent Canvas.
          if (owner.kind === 'canvas_template') continue
          this.db.prepare(`UPDATE workbench_operations SET state='purged',private_json='{"purged":true}',result_json='{}',revision=revision+1,updated_at=? WHERE id=?`).run(this.now(), ownerId)
        }
        // Preserve the working Canvas but detach the now-unavailable update target.
        this.db.prepare('UPDATE workbench_template_edit_contexts SET template_id=NULL,base_template_version=NULL,template_revision=NULL,saved_graph_revision=NULL WHERE template_id=?').run(id)
        changed.push(id)
      }
      // Physical collection is deliberately deferred to managed-content GC. A failed disk
      // deletion can never roll back into a visible template or remove a shared original.
    } else if (request.type === 'trash' || request.type === 'restore') {
      const rows = request.ids.map((id, index) => { const row = this.row(id); this.assertRevision(row, request.expectedRevisions[index]!); return row })
      for (const row of rows) {
        const shouldTrash = request.type === 'trash'
        if ((row.deleted_at !== null) === shouldTrash) continue
        this.db.prepare('UPDATE workbench_templates SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=?').run(shouldTrash ? this.now() : null, this.now(), row.id!)
        changed.push(String(row.id))
      }
    } else if (request.type === 'create_folder') {
      folderId = randomUUID(); this.createFolder(folderId, request.name, request.parentId)
    } else {
      const row = this.folder(request.id); this.assertRevision(row, request.expectedRevision); folderId = request.id
      if (request.type === 'rename_folder') {
        this.uniqueFolderName(request.name, row.parent_id === null ? null : String(row.parent_id), request.id)
        this.db.prepare('UPDATE workbench_template_folders SET name=?,name_key=?,revision=revision+1 WHERE id=?').run(request.name, templateSearchText(request.name), request.id)
      } else if (request.type === 'move_folder') {
        const subtree = this.folderIds(request.id)
        if (request.parentId && subtree.includes(request.parentId)) throw new WorkbenchInputError('template_folder_cycle', 'A folder cannot be moved into itself or its descendants.')
        const height = Number(this.db.prepare('WITH RECURSIVE tree(id,depth) AS (SELECT id,0 FROM workbench_template_folders WHERE id=? UNION ALL SELECT f.id,t.depth+1 FROM workbench_template_folders f JOIN tree t ON f.parent_id=t.id WHERE t.depth<64) SELECT MAX(depth) height FROM tree').get(request.id)?.height ?? 0)
        this.assertDepth(request.parentId, height)
        this.uniqueFolderName(String(row.name), request.parentId, request.id)
        this.db.prepare('UPDATE workbench_template_folders SET parent_id=?,position=?,revision=revision+1 WHERE id=?').run(request.parentId, request.position, request.id)
        this.folderIds(request.id)
      } else {
        const impact = this.impact(request.id), ids = this.folderIds(request.id)
        if (impact.templateCount !== request.confirmedTemplateCount) throw new WorkbenchInputError('template_folder_contents_changed', 'This folder changed after confirmation. Review its contents again.')
        if (request.mode === 'empty_only' && (impact.templateCount || impact.folderCount)) throw new WorkbenchInputError('template_folder_not_empty', 'Choose how to preserve the templates in this folder.')
        const affected = this.db.prepare(`SELECT id FROM workbench_templates WHERE folder_id IN (${ids.map(() => '?').join(',')})`).all(...ids)
        for (const item of affected) {
          this.db.prepare(`UPDATE workbench_templates SET folder_id=NULL,${request.mode === 'trash_contents' ? 'deleted_at=COALESCE(deleted_at,?),' : ''}revision=revision+1,updated_at=? WHERE id=?`).run(...(request.mode === 'trash_contents' ? [this.now()] : []), this.now(), item.id!)
          changed.push(String(item.id))
        }
        for (const id of ids) this.db.prepare('DELETE FROM workbench_template_folders WHERE id=?').run(id)
      }
    }
    const result: WorkbenchTemplateReceipt = { operationId: request.operationId, revision: bumpTemplateRevision(this.db), templateIds: changed, ...(folderId ? { folderId } : {}) }
    return this.commitReceipt(request.operationId, scope, result)
  }
  private assertDepth(parentId: string | null, subtreeHeight: number): void {
    let current = parentId, ancestors = 0
    const seen = new Set<string>()
    while (current) {
      if (seen.has(current) || ++ancestors + subtreeHeight >= 64) throw new WorkbenchInputError('template_folder_tree_limit', 'This move would exceed the supported folder depth.')
      seen.add(current)
      const folder = this.folder(current)
      current = folder.parent_id === null ? null : String(folder.parent_id)
    }
  }
  private uniqueFolderName(name: string, parentId: string | null, exceptId = ''): void {
    if (this.db.prepare('SELECT 1 FROM workbench_template_folders WHERE parent_id IS ? AND name_key=? AND id<>? LIMIT 1').get(parentId, templateSearchText(libraryName(name)), exceptId)) throw new WorkbenchInputError('template_folder_name_exists', 'A folder with this name already exists here.')
  }
  private search(fields: TemplateMetadataInput, prompt: string): string { return templateSearchText([fields.title, fields.description, fields.tags.join(' '), prompt].join('\n')) }
}
