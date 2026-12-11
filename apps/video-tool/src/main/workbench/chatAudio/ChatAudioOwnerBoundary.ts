import { randomUUID } from 'node:crypto'
import { generationOwnerForExecution, type GenerationPreSubmitValidationResult, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { ChatAudioScopeState } from '../../../shared/workbench/chatAudio'
import { chatAudioIdentity } from '../../../shared/workbench/chatAudioValidation'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ChatAudioOwnerGuard } from '../../features/generation/GenerationRuntimeHost'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'

export type ChatAudioOwnerDependencies = Readonly<{
  store: WorkbenchStorePort
  /** This is the authoritative workspace index, never the currently displayed Chat. */
  chatExists(workspaceItemId: string): Promise<boolean>
}>

/** The real Chat owns the execution partition. No workflow document is manufactured or read. */
export class ChatAudioOwnerBoundary implements ChatAudioOwnerGuard {
  private readonly regenerationCommands = new WeakSet<StartGenerationCommand>()
  /** Only Main's validated history service can authorize this exact frozen command. */
  authorizeRegeneration(command: StartGenerationCommand): () => void {
    this.regenerationCommands.add(command)
    return () => { this.regenerationCommands.delete(command) }
  }
  constructor(private readonly dependencies: ChatAudioOwnerDependencies) {}

  async assertChat(workspaceItemId: string): Promise<void> {
    chatAudioIdentity(workspaceItemId)
    if (!await this.dependencies.chatExists(workspaceItemId)) throw new WorkbenchInputError('chat_audio_owner_deleted', 'The originating Chat is unavailable. Its accepted history has been preserved.')
  }

  async state(workspaceItemId: string, create = false): Promise<ChatAudioScopeState> {
    await this.assertChat(workspaceItemId)
    const state = create
      ? await this.dependencies.store.workbench({ type: 'chatAudioEnsure', input: { workspaceItemId, proposedExecutionScopeId: randomUUID() } })
      : await this.dependencies.store.workbench({ type: 'chatAudioState', input: { workspaceItemId } })
    if (!state || state.scope.kind !== 'chat' || state.scope.workspaceItemId !== workspaceItemId || state.scope.deletedAt) throw new WorkbenchInputError('chat_audio_owner_deleted', 'The original Chat audio partition is unavailable.')
    return state
  }

  async validateCommand(command: StartGenerationCommand): Promise<void> {
    const owner = generationOwnerForExecution(command.owner, command)
    if (owner.kind !== 'chat' || command.mediaKind !== 'audio' || command.graphSnapshot !== undefined || command.inputSnapshot.version !== 4) throw new WorkbenchInputError('generation_owner_invalid', 'This invocation is not a standalone Chat audio command.')
    const state = await this.state(owner.workspaceItemId)
    if (state.scope.id !== command.workflowId) throw new WorkbenchInputError('generation_owner_invalid', 'The invocation belongs to a different Chat partition.')
    if (command.submittedBy !== 'user' || command.retrySourceRunId) throw new WorkbenchInputError('generation_owner_invalid', 'Explicit retries must use their accepted source attempt.')
    if (state.draft.revision !== command.expectedNodeRevision) throw new WorkbenchInputError('chat_audio_draft_conflict', 'The Chat draft changed before acceptance. No generation was accepted.')
    if (this.regenerationCommands.has(command)) return
    const mode = state.draft.draft.mode, active = state.draft.draft[mode]
    const creation = command.inputSnapshot.creation
    if (!libraryRecord(creation) || creation.intent !== mode || command.inputSnapshot.prompt !== active.prompt || command.configurationSnapshot.modelConfigId !== active.modelConfigId) throw new WorkbenchInputError('chat_audio_snapshot_mismatch', 'The invocation does not match the acknowledged Chat draft.')
  }

  async validateRun(run: GenerationRun): Promise<GenerationPreSubmitValidationResult> {
    const owner = generationOwnerForExecution(run.owner, run)
    if (owner.kind !== 'chat' || run.mediaKind !== 'audio' || run.graphSnapshot !== undefined) return this.unavailable('generation_owner_invalid')
    // A failed read is not evidence that a Chat was deleted: let the caller preserve
    // the failure, rather than persist an invented tombstone or reset its draft.
    if (!await this.dependencies.chatExists(owner.workspaceItemId)) return this.unavailable('chat_audio_owner_deleted')
    const state = await this.dependencies.store.workbench({ type: 'chatAudioState', input: { workspaceItemId: owner.workspaceItemId } })
    const message = await this.dependencies.store.workbench({ type: 'chatAudioMessage', input: { workspaceItemId: owner.workspaceItemId, messageId: owner.messageId } })
    if (!state || state.scope.deletedAt || state.scope.id !== run.workflowId || !message || message.deletedAt || message.executionScopeId !== run.workflowId) return this.unavailable('chat_audio_owner_deleted')
    // Accepted input is immutable. Later edits to the next message do not invalidate it.
    return { ok: true }
  }

  async assertRunAvailable(run: GenerationRun): Promise<void> {
    const result = await this.validateRun(run)
    if (!result.ok) throw Object.assign(new WorkbenchInputError(result.error.code, result.error.message), { audioRunError: result.error })
  }

  private unavailable(code: string): GenerationPreSubmitValidationResult {
    return { ok: false, error: { code, message: 'The originating Chat audio message is no longer available.', retryable: false } }
  }
}
