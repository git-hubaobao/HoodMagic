import { randomUUID } from 'node:crypto'
import { generationOwnerForExecution, type GenerationPreSubmitValidationResult, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ChatAudioOwnerGuard } from '../../features/generation/GenerationRuntimeHost'
import type { ChatTextStorePort } from './ChatTextStoreContracts'
import { chatTextMessageId } from './ChatTextInvocationFactory'

export class ChatTextOwnerBoundary implements ChatAudioOwnerGuard {
  constructor(private readonly d: { store: ChatTextStorePort; chatExists(workspaceItemId: string): Promise<boolean> }) {}
  async state(workspaceItemId: string, create = false) {
    libraryIdentity(workspaceItemId)
    if (!await this.d.chatExists(workspaceItemId)) throw new WorkbenchInputError('chat_text_owner_missing', 'The originating Chat task is unavailable.')
    const state = await this.d.store.workbench({ type: 'chatTextGenerationState', input: { workspaceItemId, ...(create ? { proposedExecutionScopeId: randomUUID() } : {}) } })
    if (!state) throw new WorkbenchInputError('chat_text_owner_missing', 'The native Chat execution partition is unavailable.')
    return state
  }
  async validateCommand(command: StartGenerationCommand): Promise<void> {
    const owner = generationOwnerForExecution(command.owner, command)
    if (owner.kind !== 'chat' || command.mediaKind !== 'text' || command.inputSnapshot.nativeChatText !== true || command.inputSnapshot.version !== 1 || command.graphSnapshot !== undefined || command.submittedBy !== 'user' || command.retrySourceRunId || owner.messageId !== chatTextMessageId(command.commandId)) throw new WorkbenchInputError('chat_text_owner_invalid', 'Only a Main-authored native Chat text command is allowed.')
    const state = await this.state(owner.workspaceItemId)
    if (state.executionScopeId !== command.workflowId || state.draft.revision !== command.expectedNodeRevision || state.draft.text !== command.inputSnapshot.prompt || state.draft.modelConfigId !== command.configurationSnapshot.modelConfigId) throw new WorkbenchInputError('chat_text_draft_conflict', 'The native Chat text draft changed before acceptance.')
  }
  async validateRun(run: GenerationRun): Promise<GenerationPreSubmitValidationResult> {
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat' || run.mediaKind !== 'text' || run.inputSnapshot.nativeChatText !== true || run.graphSnapshot !== undefined || !await this.d.chatExists(owner.workspaceItemId)) return this.unavailable()
    const state = await this.d.store.workbench({ type: 'chatTextGenerationState', input: { workspaceItemId: owner.workspaceItemId } })
    const message = await this.d.store.workbench({ type: 'chatTextGet', input: { workspaceItemId: owner.workspaceItemId, messageId: owner.messageId } })
    const records = await this.d.store.workbench({ type: 'chatTextGenerationRecords', input: { workspaceItemId: owner.workspaceItemId } })
    return state?.executionScopeId === run.workflowId && message && !message.deletedAt && records.some(record => record.runId === run.id && record.messageId === owner.messageId) ? { ok: true } : this.unavailable()
  }
  private unavailable(): GenerationPreSubmitValidationResult { return { ok: false, error: { code: 'chat_text_owner_missing', message: 'The originating native Chat text message is unavailable.', retryable: false } } }
}
