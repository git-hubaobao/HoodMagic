import { SqliteStoryboardGeneration } from '../storyboard/SqliteStoryboardGeneration'
import { SqliteChatTextGenerationCatalog } from '../chatText/SqliteChatTextGenerationCatalog'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { canonicalJson, generationOwnerForExecution, generationOwnerKey, type GenerationOwner, type GenerationRun } from '@hoodmagic/generation-core'
import type { ChatAudioCommandRecord, ChatAudioDraftRecord, ChatAudioMessage, ChatAudioScopeState } from '../../../shared/workbench/chatAudio'
import { chatAudioIdentity, chatAudioRevision, createChatAudioDraft, parseChatAudioDraft } from '../../../shared/workbench/chatAudioValidation'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { canonicalWorkbenchJson, workbenchFingerprint, type WorkbenchRow } from '../SqliteWorkbenchRecords'
import { chatAudioMessageId, chatAudioSubmissionId } from './ChatAudioCommandIdentity'
import type { ChatAudioStoreCalls } from './ChatAudioStoreContracts'

const terminal = "'succeeded','failed','cancelled','interrupted'"
const fail = (code: string, message: string): never => { throw new WorkbenchInputError(code, message) }
const boundedLimit = (value: number | undefined): number => { const count = chatAudioRevision(value ?? 40); if (count < 1 || count > 100) return fail('invalid_chat_audio_page', 'Use a page size between 1 and 100.'); return count }
const encodeCursor = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const decodeCursor = (value: string): Record<string, unknown> => {
  if (typeof value !== 'string' || value.length > 2048) return fail('invalid_chat_audio_cursor', 'The Chat history cursor is invalid.')
  try { const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); if (!libraryRecord(parsed)) throw new Error(); return parsed } catch { return fail('invalid_chat_audio_cursor', 'The Chat history cursor is invalid.') }
}

/** Called inside the existing SQLite worker transaction; no provider calls or filesystem I/O. */
export class SqliteChatAudioCatalog {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  ensure(input: ChatAudioStoreCalls['chatAudioEnsure']['input']): ChatAudioScopeState {
    const workspace = chatAudioIdentity(input.workspaceItemId), proposed = chatAudioIdentity(input.proposedExecutionScopeId)
    const previous = this.state(workspace)
    if (previous) { if (previous.scope.deletedAt) return fail('chat_audio_owner_deleted', 'This Chat was deleted.'); return previous }
    if (this.db.prepare('SELECT id FROM workflows WHERE id=?').get(proposed)) return fail('execution_scope_conflict', 'The proposed execution partition already exists.')
    const now = this.now()
    this.db.prepare('INSERT INTO workflows(id,created_at,updated_at) VALUES(?,?,?)').run(proposed, now, now)
    this.db.prepare('INSERT INTO workflow_event_retention(workflow_id,replay_floor,compacted_at) VALUES(?,0,NULL)').run(proposed)
    this.db.prepare("INSERT INTO generation_execution_scopes(id,kind,workspace_item_id,created_at) VALUES(?,'chat',?,?)").run(proposed, workspace, now)
    this.db.prepare('INSERT INTO chat_audio_drafts(workspace_item_id,execution_scope_id,revision,draft_json,updated_at) VALUES(?,?,0,?,?)').run(workspace, proposed, canonicalWorkbenchJson(createChatAudioDraft()), now)
    return this.state(workspace)!
  }
  state(workspaceItemId: string): ChatAudioScopeState | undefined {
    const row = this.db.prepare("SELECT s.*,d.revision AS draft_revision,d.draft_json,d.updated_at AS draft_updated_at FROM generation_execution_scopes s JOIN chat_audio_drafts d ON d.execution_scope_id=s.id AND d.workspace_item_id=s.workspace_item_id WHERE s.workspace_item_id=? AND s.kind='chat'").get(chatAudioIdentity(workspaceItemId)) as WorkbenchRow | undefined
    if (!row) return undefined
    return { scope: { id: String(row.id), kind: 'chat', workspaceItemId, createdAt: String(row.created_at), ...(row.deleted_at ? { deletedAt: String(row.deleted_at) } : {}) }, draft: { workspaceItemId, revision: Number(row.draft_revision), updatedAt: String(row.draft_updated_at), draft: parseChatAudioDraft(JSON.parse(String(row.draft_json))) } }
  }
  save(input: ChatAudioStoreCalls['chatAudioSaveDraft']['input']): ChatAudioDraftRecord {
    const request = { operationId: chatAudioIdentity(input.operationId), workspaceItemId: chatAudioIdentity(input.workspaceItemId), expectedRevision: chatAudioRevision(input.expectedRevision), draft: parseChatAudioDraft(input.draft) }
    return this.receipt(request.operationId, { type: 'chat_audio_draft', ...request }, () => {
      const current = this.requireState(request.workspaceItemId)
      if (current.draft.revision !== request.expectedRevision) return fail('chat_audio_draft_conflict', 'This Chat audio draft changed. Your current edits were not overwritten.')
      const changed = this.db.prepare('UPDATE chat_audio_drafts SET draft_json=?,revision=revision+1,updated_at=? WHERE workspace_item_id=? AND revision=?').run(canonicalWorkbenchJson(request.draft), this.now(), request.workspaceItemId, request.expectedRevision)
      if (Number(changed.changes) !== 1) return fail('chat_audio_draft_conflict', 'The Chat audio draft changed.')
      return this.state(request.workspaceItemId)!.draft
    })
  }
  acceptance(input: ChatAudioStoreCalls['chatAudioAcceptance']['input']): ChatAudioCommandRecord | undefined {
    const row = this.db.prepare("SELECT r.* FROM command_claims c JOIN generation_runs r ON r.id=c.run_id WHERE c.command_id=? AND json_extract(r.owner_json,'$.kind')='chat' AND json_extract(r.owner_json,'$.workspaceItemId')=?").get(chatAudioIdentity(input.commandId), chatAudioIdentity(input.workspaceItemId)) as WorkbenchRow | undefined
    if (!row) return undefined
    const owner = generationOwnerForExecution(JSON.parse(String(row.owner_json)), { workflowId: String(row.workflow_id), nodeId: String(row.node_id) })
    if (owner.kind !== 'chat') return undefined
    return { runId: String(row.id), messageId: owner.messageId, executionScopeId: String(row.workflow_id), ownerWorkspaceItemId: owner.workspaceItemId, acceptedDraftRevision: Number(row.expected_node_revision) }
  }
  message(workspaceItemId: string, messageId: string): ChatAudioMessage | undefined {
    const row = this.db.prepare(`SELECT m.*,(SELECT COUNT(*) FROM generation_runs r WHERE r.workflow_id=m.execution_scope_id AND r.node_id=m.id) AS attempt_count,(SELECT r.id FROM generation_runs r WHERE r.workflow_id=m.execution_scope_id AND r.node_id=m.id ORDER BY r.submission_sequence DESC,r.id DESC LIMIT 1) AS latest_run_id FROM chat_audio_messages m WHERE m.id=? AND m.workspace_item_id=?`).get(chatAudioIdentity(messageId), chatAudioIdentity(workspaceItemId)) as WorkbenchRow | undefined
    return row ? { id: String(row.id), workspaceItemId: String(row.workspace_item_id), executionScopeId: String(row.execution_scope_id), firstRunId: String(row.first_run_id), revision: Number(row.revision), mode: ['video_to_sound', 'text_to_sound', 'music'].includes(String(row.mode)) ? String(row.mode) as ChatAudioMessage['mode'] : 'speech', prompt: String(row.prompt), lyrics: String(row.lyrics), createdAt: String(row.created_at), updatedAt: String(row.updated_at), ...(row.deleted_at ? { deletedAt: String(row.deleted_at) } : {}), attemptCount: Number(row.attempt_count), latestRunId: String(row.latest_run_id) } : undefined
  }
  messages(input: ChatAudioStoreCalls['chatAudioMessages']['input']): ChatAudioStoreCalls['chatAudioMessages']['result'] {
    const workspaceItemId = chatAudioIdentity(input.workspaceItemId), limit = boundedLimit(input.limit), trash = input.trash === true
    const args: SQLInputValue[] = [workspaceItemId]
    let after = ''
    if (input.cursor) {
      const cursor = decodeCursor(input.cursor)
      if (cursor.workspace !== workspaceItemId || cursor.trash !== trash || typeof cursor.created !== 'string' || typeof cursor.id !== 'string') return fail('invalid_chat_audio_cursor', 'The history cursor belongs to another Chat or filter.')
      after = ' AND (created_at<? OR (created_at=? AND id<?))'; args.push(cursor.created, cursor.created, cursor.id)
    }
    const condition = `workspace_item_id=? AND deleted_at IS ${trash ? 'NOT ' : ''}NULL`
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS count FROM chat_audio_messages WHERE ${condition}`).get(workspaceItemId)?.count)
    const rows = this.db.prepare(`SELECT id,created_at FROM chat_audio_messages WHERE ${condition}${after} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...args, limit + 1) as WorkbenchRow[]
    const selected = rows.slice(0, limit), last = selected.at(-1)
    return { workspaceItemId, total, items: selected.map((row) => this.message(workspaceItemId, String(row.id))!), ...(rows.length > limit && last ? { nextCursor: encodeCursor({ workspace: workspaceItemId, trash, created: String(last.created_at), id: String(last.id) }) } : {}) }
  }
  attempts(input: ChatAudioStoreCalls['chatAudioAttempts']['input']): ChatAudioStoreCalls['chatAudioAttempts']['result'] {
    const message = this.message(input.workspaceItemId, input.messageId)
    if (!message) return fail('chat_audio_message_missing', 'The Chat audio message is unavailable.')
    const limit = boundedLimit(input.limit), args: SQLInputValue[] = [message.executionScopeId, message.id]
    let after = ''
    if (input.cursor) {
      const cursor = decodeCursor(input.cursor)
      if (cursor.message !== message.id || cursor.workspace !== message.workspaceItemId || typeof cursor.sequence !== 'number' || !Number.isSafeInteger(cursor.sequence) || typeof cursor.id !== 'string') return fail('invalid_chat_audio_cursor', 'The attempt cursor is invalid.')
      after = ' AND (submission_sequence<? OR (submission_sequence=? AND id<?))'; args.push(cursor.sequence, cursor.sequence, cursor.id)
    }
    const rows = this.db.prepare(`SELECT id,submission_sequence FROM generation_runs WHERE workflow_id=? AND node_id=?${after} ORDER BY submission_sequence DESC,id DESC LIMIT ?`).all(...args, limit + 1) as WorkbenchRow[]
    const selected = rows.slice(0, limit), last = selected.at(-1)
    return { runIds: selected.map((row) => String(row.id)), ...(rows.length > limit && last ? { nextCursor: encodeCursor({ workspace: message.workspaceItemId, message: message.id, sequence: Number(last.submission_sequence), id: String(last.id) }) } : {}) }
  }
  trash(input: ChatAudioStoreCalls['chatAudioTrashMessage']['input']): ChatAudioMessage {
    const request = { operationId: chatAudioIdentity(input.operationId), workspaceItemId: chatAudioIdentity(input.workspaceItemId), messageId: chatAudioIdentity(input.messageId), expectedRevision: chatAudioRevision(input.expectedRevision), restore: input.restore === true }
    return this.receipt(request.operationId, { type: 'chat_audio_message_trash', ...request }, () => {
      this.requireState(request.workspaceItemId)
      const current = this.message(request.workspaceItemId, request.messageId)
      if (!current) return fail('chat_audio_message_missing', 'The Chat audio message is unavailable.')
      if (current.revision !== request.expectedRevision) return fail('chat_audio_message_conflict', 'The Chat audio message changed. Refresh before continuing.')
      this.db.prepare('UPDATE chat_audio_messages SET deleted_at=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(request.restore ? null : this.now(), this.now(), current.id, request.expectedRevision)
      return this.message(current.workspaceItemId, current.id)!
    })
  }
  deleteScope(input: ChatAudioStoreCalls['chatAudioDeleteScope']['input']): { activeRunIds: readonly string[] } {
    const workspace = chatAudioIdentity(input.workspaceItemId)
    this.receipt(chatAudioIdentity(input.operationId), { type: 'chat_audio_scope_deleted', workspace }, () => {
      const state = this.state(workspace)
      if (!state) return { deleted: false }
      const now = this.now()
      this.db.prepare("UPDATE generation_execution_scopes SET deleted_at=COALESCE(deleted_at,?) WHERE kind='chat' AND workspace_item_id=?").run(now, workspace)
      this.db.prepare('UPDATE chat_audio_messages SET deleted_at=COALESCE(deleted_at,?),updated_at=?,revision=revision+1 WHERE workspace_item_id=? AND deleted_at IS NULL').run(now, now, workspace)
      return { deleted: true }
    })
    // Repeating a deletion re-queries active work; it must not replay a stale active list.
    return { activeRunIds: (this.db.prepare(`SELECT r.id FROM generation_runs r JOIN generation_execution_scopes s ON s.id=r.workflow_id WHERE s.kind='chat' AND s.workspace_item_id=? AND r.status NOT IN (${terminal})`).all(workspace) as WorkbenchRow[]).map((row) => String(row.id)) }
  }
  scopes(input: ChatAudioStoreCalls['chatAudioScopes']['input']): ChatAudioStoreCalls['chatAudioScopes']['result'] {
    const limit = boundedLimit(input.limit), after = input.cursor === undefined ? '' : chatAudioIdentity(input.cursor)
    const rows = this.db.prepare("SELECT workspace_item_id FROM generation_execution_scopes WHERE kind='chat' AND workspace_item_id>? ORDER BY workspace_item_id LIMIT ?").all(after, limit + 1) as WorkbenchRow[]
    const selected = rows.slice(0, limit)
    return { items: selected.map((row) => this.state(String(row.workspace_item_id))!), ...(rows.length > limit ? { nextCursor: String(selected.at(-1)!.workspace_item_id) } : {}) }
  }

  /** Called after run INSERT but before command acceptance commits, in that same transaction. */
  attachAcceptedRun(run: GenerationRun): void {
    if (!run.owner) {
      if (this.db.prepare("SELECT id FROM generation_execution_scopes WHERE id=? AND kind='storyboard'").get(run.workflowId)) return fail('generation_owner_invalid', 'A storyboard execution cannot use legacy Canvas ownership fallback.')
      return
    }
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind === 'canvas') {
      this.attachCanvasScope(run, owner)
      // A cell intent can bind only to a verified board. Commit its receipt
      // with the run, or roll both back if the source changed after preflight.
      new SqliteStoryboardGeneration(this.db, this.now).attachCanvasRun(run)
      return
    }
    if (owner.kind === 'storyboard') { new SqliteStoryboardGeneration(this.db,this.now).attachAcceptedRun(run); return }
    if (run.mediaKind === 'text') { new SqliteChatTextGenerationCatalog(this.db, this.now).attachAcceptedRun(run); return }
    if (run.mediaKind !== 'audio') return fail('chat_audio_media_invalid', 'The Chat audio execution scope accepts only audio generation.')
    const state = this.requireState(owner.workspaceItemId)
    if (state.scope.id !== run.workflowId) return fail('generation_owner_invalid', 'The run is not in its Chat execution partition.')
    const existing = this.message(owner.workspaceItemId, owner.messageId)
    if (existing) {
      if (existing.deletedAt) return fail('chat_audio_message_deleted', 'A deleted audio message cannot accept another attempt.')
      const source = run.retrySourceRunId ? this.db.prepare('SELECT owner_json FROM generation_runs WHERE id=? AND workflow_id=? AND node_id=?').get(run.retrySourceRunId, run.workflowId, run.nodeId) : undefined
      if (!source?.owner_json || generationOwnerKey(JSON.parse(String(source.owner_json))) !== generationOwnerKey(owner)) return fail('generation_owner_invalid', 'The retry source is not owned by the same Chat message.')
    } else {
      if (run.retrySourceRunId || run.submittedBy !== 'user') return fail('chat_audio_message_missing', 'A retry cannot create an unrelated Chat message.')
      if (state.draft.revision !== run.expectedNodeRevision) return fail('chat_audio_draft_conflict', 'The Chat draft changed before acceptance. No message or run was accepted.')
      const active = state.draft.draft[state.draft.draft.mode], creation = run.inputSnapshot.creation
      const historical = this.regenerationContent(run, owner)
      // Ordinary submit still acknowledges the current draft. Only a verified
      // Main history intent may publish another recipe, without editing that draft.
      if (!historical && (!libraryRecord(creation) || creation.intent !== state.draft.draft.mode || run.inputSnapshot.prompt !== active.prompt || run.configurationSnapshot.modelConfigId !== active.modelConfigId)) return fail('chat_audio_snapshot_mismatch', 'The invocation does not match the acknowledged Chat draft.')
      const content = historical ?? { mode: state.draft.draft.mode, prompt: active.prompt, lyrics: active.lyrics }
      this.db.prepare('INSERT INTO chat_audio_messages(id,workspace_item_id,execution_scope_id,first_run_id,mode,prompt,lyrics,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(owner.messageId, owner.workspaceItemId, run.workflowId, run.id, content.mode, content.prompt, content.lyrics, run.acceptedAt, run.updatedAt)
    }
    const references = run.inputSnapshot.references
    if (!Array.isArray(references) || references.length > 4) return fail('chat_audio_reference_invalid', 'The frozen Chat audio references are invalid.')
    for (let index = 0; index < references.length; index++) {
      const reference = references[index]
      if (!libraryRecord(reference) || !libraryRecord(reference.source) || reference.source.kind !== 'workbench_content' || typeof reference.source.contentId !== 'string') return fail('chat_audio_reference_invalid', 'The accepted reference must be a frozen Main-owned original.')
      const content = this.db.prepare('SELECT content_hash,content_kind FROM workbench_managed_content WHERE id=?').get(reference.source.contentId)
      if (!content || reference.contentHash !== content.content_hash || reference.mediaKind !== content.content_kind || reference.contentIdentity !== `sha256:${content.content_hash}`) return fail('chat_audio_reference_invalid', 'The frozen reference identity is missing or mismatched.')
      this.db.prepare("INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('operation',?,?,?)").run(`chat-audio-run:${run.id}`, `reference:${index}`, reference.source.contentId)
    }
  }
  private regenerationContent(run: GenerationRun, owner: Extract<GenerationOwner, { kind: 'chat' }>): Pick<ChatAudioMessage, 'mode' | 'prompt' | 'lyrics'> | undefined {
    const operation = this.db.prepare('SELECT kind,fingerprint,private_json FROM workbench_operations WHERE id=?').get(chatAudioSubmissionId(run.commandId))
    if (!operation) return undefined
    const intent: unknown = JSON.parse(String(operation.private_json))
    if (!libraryRecord(intent) || intent.kind !== 'chat_audio_regenerate') return undefined
    if (operation.kind !== 'create_generation' ||
        Object.keys(intent).some((key) => !['kind', 'workspaceItemId', 'messageId', 'runId', 'commandId'].includes(key)) ||
        intent.commandId !== run.commandId || operation.fingerprint !== workbenchFingerprint(intent) ||
        typeof intent.workspaceItemId !== 'string' || typeof intent.messageId !== 'string' || typeof intent.runId !== 'string') return fail('chat_audio_submission_record_invalid', 'The Main history authorization is inconsistent.')
    if (intent.workspaceItemId !== owner.workspaceItemId || owner.messageId !== chatAudioMessageId(run.commandId)) return fail('generation_owner_invalid', 'The history invocation belongs to another Chat or command.')
    const sourceMessage = this.message(intent.workspaceItemId, intent.messageId)
    if (!sourceMessage || sourceMessage.deletedAt || sourceMessage.executionScopeId !== run.workflowId) return fail('chat_audio_message_missing', 'The originating history message is unavailable.')
    const source = this.db.prepare('SELECT owner_json,media_kind,status,input_snapshot_json,configuration_snapshot_json FROM generation_runs WHERE id=? AND workflow_id=? AND node_id=?').get(intent.runId, run.workflowId, intent.messageId)
    if (!source || source.media_kind !== 'audio' || !source.owner_json ||
        generationOwnerKey(generationOwnerForExecution(JSON.parse(String(source.owner_json)), { workflowId: run.workflowId, nodeId: intent.messageId })) !==
          generationOwnerKey({ kind: 'chat', workspaceItemId: owner.workspaceItemId, messageId: intent.messageId })) return fail('generation_owner_invalid', 'The history source is not owned by the originating Chat message.')
    if (!['succeeded', 'failed', 'cancelled', 'abandoned'].includes(String(source.status))) return fail('chat_audio_attempt_active', 'The historical outcome must be known before starting a new message.')
    // Compare the entire immutable recipe, including provider capabilities and
    // retained reference identities. A marker or a matching prompt is not authority.
    if (workbenchFingerprint(run.inputSnapshot) !== workbenchFingerprint(JSON.parse(String(source.input_snapshot_json))) ||
        workbenchFingerprint(run.configurationSnapshot) !== workbenchFingerprint(JSON.parse(String(source.configuration_snapshot_json)))) return fail('chat_audio_snapshot_mismatch', 'The invocation does not match its authorized historical recipe.')
    const creation = run.inputSnapshot.creation
    if (run.inputSnapshot.version !== 4 || run.graphSnapshot !== undefined ||
        !libraryRecord(creation) || creation.intent !== 'speech' && creation.intent !== 'music' && creation.intent !== 'video_to_sound' && creation.intent !== 'text_to_sound' ||
        typeof run.inputSnapshot.prompt !== 'string' || creation.lyrics !== undefined && typeof creation.lyrics !== 'string') return fail('chat_audio_snapshot_mismatch', 'The historical audio recipe is invalid.')
    return { mode: creation.intent, prompt: run.inputSnapshot.prompt, lyrics: creation.lyrics ?? '' }
  }
  private attachCanvasScope(run: GenerationRun, owner: Extract<GenerationOwner, { kind: 'canvas' }>): void {
    const existing = this.db.prepare('SELECT * FROM generation_execution_scopes WHERE id=?').get(run.workflowId)
    if (existing && (existing.kind !== 'canvas' || existing.workspace_item_id !== owner.workspaceItemId || existing.deleted_at)) return fail('generation_owner_invalid', 'The execution partition belongs to another source.')
    if (!existing) this.db.prepare("INSERT INTO generation_execution_scopes(id,kind,workspace_item_id,created_at) VALUES(?,'canvas',?,?)").run(run.workflowId, owner.workspaceItemId, run.acceptedAt)
  }
  private requireState(workspace: string): ChatAudioScopeState {
    const state = this.state(workspace)
    if (!state) return fail('chat_audio_scope_missing', 'The Chat audio execution scope is unavailable.')
    if (state.scope.deletedAt) return fail('chat_audio_owner_deleted', 'This Chat was deleted; its history remains available.')
    return state
  }
  private receipt<T>(operationId: string, input: unknown, change: () => T): T {
    const fingerprint = workbenchFingerprint(input), previous = this.db.prepare('SELECT fingerprint,result_json FROM workbench_mutation_receipts WHERE operation_id=?').get(operationId)
    if (previous) { if (previous.fingerprint !== fingerprint) return fail('operation_conflict', 'This operation identity was used with different input.'); return JSON.parse(String(previous.result_json)) as T }
    const result = change()
    this.db.prepare('INSERT INTO workbench_mutation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(operationId, fingerprint, canonicalJson(result as never), this.now())
    return result
  }
}
