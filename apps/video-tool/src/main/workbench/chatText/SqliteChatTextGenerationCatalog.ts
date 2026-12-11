import type { DatabaseSync } from 'node:sqlite'
import { generationOwnerForExecution, type GenerationRun } from '@hoodmagic/generation-core'
import type { ChatTextGenerationOutput } from '../../../shared/workbench/chatText'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { SqliteChatAudioCatalog } from '../chatAudio/SqliteChatAudioCatalog'
import type { WorkbenchRow } from '../SqliteWorkbenchRecords'
import { SqliteChatTextCatalog } from './SqliteChatTextCatalog'
import type { ChatTextStoreCalls } from './ChatTextStoreContracts'
import { chatTextMessageId } from './ChatTextInvocationFactory'

const fail = (code: string, message: string): never => { throw new WorkbenchInputError(code, message) }
const output = (row: WorkbenchRow): ChatTextGenerationOutput => ({ runId: String(row.run_id), artifactId: String(row.artifact_id), messageId: String(row.message_id), text: String(row.text), outcome: row.outcome as ChatTextGenerationOutput['outcome'], ...(row.adopted_revision === null ? {} : { adoptedRevision: Number(row.adopted_revision) }) })

/** Runs in the generation SQLite transaction. Chat execution partitions contain no Canvas document. */
export class SqliteChatTextGenerationCatalog {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  state(input: ChatTextStoreCalls['chatTextGenerationState']['input']): ChatTextStoreCalls['chatTextGenerationState']['result'] {
    const workspaceItemId = libraryIdentity(input.workspaceItemId), audio = new SqliteChatAudioCatalog(this.db, this.now)
    const state = input.proposedExecutionScopeId ? audio.ensure({ workspaceItemId, proposedExecutionScopeId: libraryIdentity(input.proposedExecutionScopeId) }) : audio.state(workspaceItemId)
    if (!state || state.scope.deletedAt) return undefined
    return { executionScopeId: state.scope.id, draft: new SqliteChatTextCatalog(this.db, this.now).draft(workspaceItemId) }
  }
  attachAcceptedRun(run: GenerationRun): void {
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat' || run.mediaKind !== 'text' || run.inputSnapshot.nativeChatText !== true || run.inputSnapshot.version !== 1 || run.graphSnapshot !== undefined || owner.messageId !== chatTextMessageId(run.commandId) || run.retrySourceRunId || run.submittedBy !== 'user') return fail('chat_text_owner_invalid', 'This is not a Main-authored native Chat text invocation.')
    const state = this.state({ workspaceItemId: owner.workspaceItemId })
    if (!state || state.executionScopeId !== run.workflowId || state.draft.revision !== run.expectedNodeRevision || state.draft.text !== run.inputSnapshot.prompt || state.draft.modelConfigId !== run.configurationSnapshot.modelConfigId) return fail('chat_text_draft_conflict', 'The native Chat text draft changed before acceptance.')
    const catalog = new SqliteChatTextCatalog(this.db, this.now)
    catalog.write({ operationId: `chat-text-prompt:${run.commandId}`, workspaceItemId: owner.workspaceItemId, expectedRevision: 0, role: 'user', text: state.draft.text })
    const message = catalog.write({ operationId: `chat-text-reply:${run.commandId}`, workspaceItemId: owner.workspaceItemId, messageId: owner.messageId, expectedRevision: 0, role: 'assistant', text: '' })
    this.db.prepare('INSERT INTO chat_text_generation_owners(message_id,workspace_item_id,execution_scope_id,first_run_id,accepted_message_revision) VALUES(?,?,?,?,?)').run(owner.messageId, owner.workspaceItemId, run.workflowId, run.id, message.revision)
  }
  records(input: ChatTextStoreCalls['chatTextGenerationRecords']['input']): ChatTextStoreCalls['chatTextGenerationRecords']['result'] {
    return this.db.prepare("SELECT r.id,o.message_id FROM chat_text_generation_owners o JOIN generation_runs r ON r.workflow_id=o.execution_scope_id AND r.node_id=o.message_id AND r.media_kind='text' WHERE o.workspace_item_id=? ORDER BY r.submission_sequence DESC,r.id DESC LIMIT 1000").all(libraryIdentity(input.workspaceItemId)).map(row => ({ runId: String(row.id), messageId: String(row.message_id), outputs: this.db.prepare('SELECT * FROM chat_text_generation_outputs WHERE run_id=? ORDER BY artifact_id').all(String(row.id)).map(output) }))
  }
  adopt(input: ChatTextStoreCalls['chatTextGenerationOutput']['input']): ChatTextGenerationOutput {
    for (const value of [input.workspaceItemId, input.messageId, input.runId, input.artifactId]) libraryIdentity(value)
    if (typeof input.text !== 'string' || input.text.length > 1_000_000 || input.text.includes('\0') || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1) return fail('chat_text_output_invalid', 'The generated text output is invalid.')
    const row = this.db.prepare("SELECT o.*,r.status FROM chat_text_generation_owners o JOIN generation_runs r ON r.workflow_id=o.execution_scope_id AND r.node_id=o.message_id JOIN run_artifact_refs a ON a.run_id=r.id AND a.artifact_id=? WHERE r.id=? AND o.message_id=? AND o.workspace_item_id=? AND r.media_kind='text'").get(input.artifactId, input.runId, input.messageId, input.workspaceItemId)
    if (!row || row.status !== 'succeeded' || Number(row.accepted_message_revision) !== input.expectedRevision) return fail('chat_text_output_owner_invalid', 'The artifact is not a successful output of this native Chat message.')
    const old = this.db.prepare('SELECT * FROM chat_text_generation_outputs WHERE run_id=? AND artifact_id=?').get(input.runId, input.artifactId)
    if (old) { if (old.text !== input.text || old.message_id !== input.messageId) return fail('chat_text_output_conflict', 'The accepted artifact content is immutable.'); return output(old) }
    const catalog = new SqliteChatTextCatalog(this.db, this.now), message = catalog.get(input)
    const outcome = !message || message.deletedAt ? 'target_deleted' : message.revision !== input.expectedRevision ? 'user_edited' : 'applied'
    let adoptedRevision: number | undefined
    if (outcome === 'applied') adoptedRevision = catalog.write({ operationId: `chat-text-output:${input.runId}:${input.artifactId}`, workspaceItemId: input.workspaceItemId, messageId: input.messageId, expectedRevision: input.expectedRevision, role: 'assistant', text: input.text }).revision
    this.db.prepare('INSERT INTO chat_text_generation_outputs(run_id,artifact_id,message_id,text,outcome,adopted_revision) VALUES(?,?,?,?,?,?)').run(input.runId, input.artifactId, input.messageId, input.text, outcome, adoptedRevision ?? null)
    return { runId: input.runId, artifactId: input.artifactId, messageId: input.messageId, text: input.text, outcome, ...(adoptedRevision === undefined ? {} : { adoptedRevision }) }
  }
}
