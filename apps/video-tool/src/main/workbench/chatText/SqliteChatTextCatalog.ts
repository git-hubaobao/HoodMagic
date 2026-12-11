import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { ChatTextDraft, ChatTextMessage } from '../../../shared/workbench/chatText'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { canonicalWorkbenchJson, workbenchFingerprint, type WorkbenchRow } from '../SqliteWorkbenchRecords'
import type { ChatTextStoreCalls } from './ChatTextStoreContracts'
import { markAuthoritativeCasRefusal } from '../../persistence/AuthoritativeCasRefusal'

const revision = (value: number) => { if (!Number.isSafeInteger(value) || value < 0) throw new WorkbenchInputError('chat_text_invalid_revision', 'A non-negative revision is required.'); return value }
const textValue = (value: string) => { if (typeof value !== 'string' || value.length > 1_000_000 || value.includes('\0')) throw new WorkbenchInputError('chat_text_invalid_text', 'Text must contain at most one million characters.'); return value }
const message = (row: WorkbenchRow): ChatTextMessage => ({ id: String(row.id), workspaceItemId: String(row.workspace_item_id), revision: Number(row.revision), role: row.role as ChatTextMessage['role'], text: String(row.text), createdAt: String(row.created_at), updatedAt: String(row.updated_at), ...(row.deleted_at ? { deletedAt: String(row.deleted_at) } : {}), ...(row.provenance_json ? { provenance: JSON.parse(String(row.provenance_json)) } : {}) })

/** Invoked only inside the existing worker transaction. No hidden workflow is created. */
export class SqliteChatTextCatalog {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  draft(workspaceItemId: string): ChatTextDraft {
    const id = libraryIdentity(workspaceItemId)
    this.db.prepare('INSERT INTO chat_text_drafts(workspace_item_id,updated_at) VALUES(?,?) ON CONFLICT DO NOTHING').run(id, this.now())
    const row = this.db.prepare('SELECT * FROM chat_text_drafts WHERE workspace_item_id=?').get(id)!
    if (row.deleted_at) throw new WorkbenchInputError('chat_text_owner_deleted', 'This Chat is deleted.')
    return { workspaceItemId: id, revision: Number(row.revision), text: String(row.text), modelConfigId: row.model_config_id === null ? null : String(row.model_config_id), updatedAt: String(row.updated_at) }
  }
  saveDraft(input: ChatTextStoreCalls['chatTextSaveDraft']['input']): ChatTextDraft {
    const request = { ...input, operationId: libraryIdentity(input.operationId), workspaceItemId: libraryIdentity(input.workspaceItemId), expectedRevision: revision(input.expectedRevision), text: textValue(input.text), modelConfigId: input.modelConfigId === null ? null : libraryIdentity(input.modelConfigId) }
    return this.receipt(request.operationId, { kind: 'draft', ...request }, () => {
      const current = this.draft(request.workspaceItemId)
      if (current.revision !== request.expectedRevision) throw markAuthoritativeCasRefusal(new WorkbenchInputError('chat_text_revision_conflict', 'The Chat draft changed; current text was preserved.'), 'chat_text')
      this.db.prepare('UPDATE chat_text_drafts SET text=?,model_config_id=?,revision=revision+1,updated_at=? WHERE workspace_item_id=? AND revision=?').run(request.text, request.modelConfigId, this.now(), request.workspaceItemId, request.expectedRevision)
      return this.draft(request.workspaceItemId)
    })
  }
  get(input: ChatTextStoreCalls['chatTextGet']['input']): ChatTextMessage | undefined {
    const row = this.db.prepare('SELECT * FROM chat_text_messages WHERE id=? AND workspace_item_id=?').get(libraryIdentity(input.messageId), libraryIdentity(input.workspaceItemId)) as WorkbenchRow | undefined
    return row ? message(row) : undefined
  }
  getVersion(input: ChatTextStoreCalls['chatTextGetVersion']['input']): ChatTextStoreCalls['chatTextGetVersion']['result'] {
    const current = this.get(input)
    if (!current || current.deletedAt) throw new WorkbenchInputError('chat_text_message_missing', 'The Chat message is unavailable.')
    if (input.expectedMessageRevision !== undefined && current.revision !== revision(input.expectedMessageRevision)) throw new WorkbenchInputError('chat_text_source_changed', 'The Chat message changed. Read its current revision and compare both versions before adopting.')
    const selected = input.sourceRevision === undefined ? current.revision : revision(input.sourceRevision)
    const row = this.db.prepare('SELECT text,saved_at FROM chat_text_versions WHERE message_id=? AND revision=?').get(current.id, selected)
    if (!row) throw new WorkbenchInputError('chat_text_version_missing', 'The selected Chat message version is unavailable.')
    return { messageId: current.id, revision: selected, text: String(row.text), savedAt: String(row.saved_at) }
  }
  messages(input: ChatTextStoreCalls['chatTextMessages']['input']): ChatTextStoreCalls['chatTextMessages']['result'] {
    const workspaceItemId = libraryIdentity(input.workspaceItemId), limit = input.limit ?? 40
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new WorkbenchInputError('chat_text_invalid_page', 'Page size must be between 1 and 100.')
    const params: SQLInputValue[] = [workspaceItemId]
    let after = ''
    if (input.cursor) {
      try {
        if (input.cursor.length > 4096) throw new Error()
        const cursor = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'))
        if (cursor.workspace !== workspaceItemId || cursor.deleted !== !!input.includeDeleted || typeof cursor.created !== 'string' || typeof cursor.id !== 'string') throw new Error()
        after = ' AND (created_at>? OR (created_at=? AND id>?))'; params.push(cursor.created, cursor.created, cursor.id)
      } catch { throw new WorkbenchInputError('chat_text_invalid_cursor', 'This history cursor does not belong to this Chat.') }
    }
    const where = `workspace_item_id=?${input.includeDeleted ? '' : ' AND deleted_at IS NULL'}`
    const rows = this.db.prepare(`SELECT * FROM chat_text_messages WHERE ${where}${after} ORDER BY created_at,id LIMIT ?`).all(...params, limit + 1) as WorkbenchRow[]
    const selected = rows.slice(0, limit), last = selected.at(-1)
    return { workspaceItemId, total: Number(this.db.prepare(`SELECT COUNT(*) AS n FROM chat_text_messages WHERE ${where}`).get(workspaceItemId)!.n), items: selected.map(message), ...(rows.length > limit && last ? { nextCursor: Buffer.from(JSON.stringify({ workspace: workspaceItemId, deleted: !!input.includeDeleted, created: last.created_at, id: last.id })).toString('base64url') } : {}) }
  }
  write(input: ChatTextStoreCalls['chatTextWrite']['input']): ChatTextMessage {
    if (input.role !== 'user' && input.role !== 'assistant') throw new WorkbenchInputError('chat_text_invalid_role', 'Unknown Chat message role.')
    const request = { ...input, operationId: libraryIdentity(input.operationId), workspaceItemId: libraryIdentity(input.workspaceItemId), messageId: input.messageId ? libraryIdentity(input.messageId) : `text-${workbenchFingerprint(['chat-text', input.operationId]).slice(0, 32)}`, expectedRevision: revision(input.expectedRevision), text: textValue(input.text) }
    if (request.provenance) {
      libraryIdentity(request.provenance.sessionId); libraryIdentity(request.provenance.operationId)
      if (request.provenance.workItemId) libraryIdentity(request.provenance.workItemId)
    }
    return this.receipt(request.operationId, { kind: 'write', ...request }, () => {
      this.draft(request.workspaceItemId)
      const current = this.get(request), now = this.now()
      if (current && (current.revision !== request.expectedRevision || current.deletedAt || current.role !== request.role)) throw markAuthoritativeCasRefusal(new WorkbenchInputError('chat_text_revision_conflict', 'The Chat message changed; reread before merging your edits.'), 'chat_text')
      if (!current && request.expectedRevision !== 0) throw markAuthoritativeCasRefusal(new WorkbenchInputError('chat_text_revision_conflict', 'A new Chat message requires revision zero.'), 'chat_text')
      if (this.db.prepare('SELECT id FROM chat_text_messages WHERE id=? AND workspace_item_id<>?').get(request.messageId, request.workspaceItemId)) throw new WorkbenchInputError('chat_text_owner_conflict', 'This message belongs to another Chat.')
      const next = request.expectedRevision + 1
      if (current) this.db.prepare('UPDATE chat_text_messages SET text=?,revision=?,updated_at=? WHERE id=? AND revision=?').run(request.text, next, now, current.id, request.expectedRevision)
      else this.db.prepare('INSERT INTO chat_text_messages(id,workspace_item_id,revision,role,text,provenance_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(request.messageId, request.workspaceItemId, next, request.role, request.text, request.provenance ? canonicalWorkbenchJson(request.provenance) : null, now, now)
      this.db.prepare('INSERT INTO chat_text_versions(message_id,revision,text,saved_at) VALUES(?,?,?,?)').run(request.messageId, next, request.text, now)
      return this.get(request)!
    })
  }
  versions(input: ChatTextStoreCalls['chatTextVersions']['input']): ChatTextStoreCalls['chatTextVersions']['result'] {
    if (!this.get(input)) throw new WorkbenchInputError('chat_text_message_missing', 'The Chat message is unavailable.')
    return this.db.prepare('SELECT * FROM chat_text_versions WHERE message_id=? ORDER BY revision DESC LIMIT 1000').all(input.messageId).map(row => ({ messageId: input.messageId, revision: Number(row.revision), text: String(row.text), savedAt: String(row.saved_at) }))
  }
  restore(input: ChatTextStoreCalls['chatTextRestore']['input']): ChatTextMessage {
    const current = this.get(input)
    if (!current) throw new WorkbenchInputError('chat_text_message_missing', 'The Chat message is unavailable.')
    const source = this.db.prepare('SELECT text FROM chat_text_versions WHERE message_id=? AND revision=?').get(input.messageId, revision(input.sourceRevision))
    if (!source) throw new WorkbenchInputError('chat_text_version_missing', 'The source version is unavailable.')
    return this.write({ operationId: input.operationId, workspaceItemId: input.workspaceItemId, messageId: input.messageId, expectedRevision: input.expectedRevision, role: current.role, text: String(source.text) })
  }
  deleteScope(input: ChatTextStoreCalls['chatTextDeleteScope']['input']): void {
    const workspaceItemId = libraryIdentity(input.workspaceItemId)
    this.receipt(libraryIdentity(input.operationId), { kind: 'delete-scope', workspaceItemId }, () => {
      const now = this.now()
      this.db.prepare('UPDATE chat_text_drafts SET deleted_at=COALESCE(deleted_at,?) WHERE workspace_item_id=?').run(now, workspaceItemId)
      this.db.prepare('UPDATE chat_text_messages SET deleted_at=?,updated_at=?,revision=revision+1 WHERE workspace_item_id=? AND deleted_at IS NULL').run(now, now, workspaceItemId)
      return null
    })
  }
  private receipt<T>(operationId: string, request: unknown, execute: () => T): T {
    const fingerprint = workbenchFingerprint(request), old = this.db.prepare('SELECT fingerprint,result_json FROM chat_text_receipts WHERE operation_id=?').get(operationId)
    if (old) {
      if (old.fingerprint !== fingerprint) throw new WorkbenchInputError('operation_conflict', 'This operation identity was already used with different input.')
      return JSON.parse(String(old.result_json)) as T
    }
    const result = execute()
    this.db.prepare('INSERT INTO chat_text_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(operationId, fingerprint, canonicalWorkbenchJson(result), this.now())
    return result
  }
}
