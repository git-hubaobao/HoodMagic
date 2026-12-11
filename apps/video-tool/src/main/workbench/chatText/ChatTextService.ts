import type { ChatTextApi } from '../../../shared/workbench/chatText'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ChatTextStoreCalls, ChatTextStorePort } from './ChatTextStoreContracts'
import { ChatTextGenerationService, type ChatTextGenerationDependencies } from './ChatTextGenerationService'
import { atLocalCasBoundary, notifyAfterLocalPublication } from '../../creative/CreativeLocalCasRejection'

export class ChatTextService {
  private readonly generation: ChatTextGenerationService | undefined
  constructor(private readonly d: { store: ChatTextStorePort; chatExists(workspaceItemId: string): Promise<boolean>; changed?(workspaceItemId: string): void; generation?: ChatTextGenerationDependencies }) { this.generation = d.generation ? new ChatTextGenerationService({ ...d, ...d.generation }) : undefined }
  private async check(workspaceItemId: string) { libraryIdentity(workspaceItemId); if (!await this.d.chatExists(workspaceItemId)) throw new WorkbenchInputError('chat_text_owner_missing', 'The target is not an existing Chat task.') }
  readonly draft: ChatTextApi['getChatTextDraft'] = async workspaceItemId => { await this.check(workspaceItemId); return this.d.store.workbench({ type: 'chatTextDraft', input: { workspaceItemId } }) }
  readonly saveDraft: ChatTextApi['saveChatTextDraft'] = async input => { await this.check(input.workspaceItemId); const result = await atLocalCasBoundary('chat_text', () => this.d.store.workbench({ type: 'chatTextSaveDraft', input })); notifyAfterLocalPublication(() => this.d.changed?.(input.workspaceItemId)); return result }
  readonly messages: ChatTextApi['listChatTextMessages'] = async input => { await this.check(input.workspaceItemId); return this.d.store.workbench({ type: 'chatTextMessages', input }) }
  readonly get: ChatTextApi['getChatTextMessage'] = async input => { await this.check(input.workspaceItemId); return this.d.store.workbench({ type: 'chatTextGet', input }) }
  readonly getVersion = async (input: ChatTextStoreCalls['chatTextGetVersion']['input']) => { await this.check(input.workspaceItemId); return this.d.store.workbench({ type: 'chatTextGetVersion', input }) }
  readonly write: ChatTextApi['writeChatText'] = async input => { await this.check(input.workspaceItemId); const result = await atLocalCasBoundary('chat_text', () => this.d.store.workbench({ type: 'chatTextWrite', input })); notifyAfterLocalPublication(() => this.d.changed?.(input.workspaceItemId)); return result }
  readonly versions: ChatTextApi['listChatTextVersions'] = async input => { await this.check(input.workspaceItemId); return this.d.store.workbench({ type: 'chatTextVersions', input }) }
  readonly restore: ChatTextApi['restoreChatTextVersion'] = async input => { await this.check(input.workspaceItemId); const result = await atLocalCasBoundary('chat_text', () => this.d.store.workbench({ type: 'chatTextRestore', input })); notifyAfterLocalPublication(() => this.d.changed?.(input.workspaceItemId)); return result }
  private requireGeneration() { if (!this.generation) throw new WorkbenchInputError('chat_text_runtime_unavailable', 'Native Chat text generation is not initialized.'); return this.generation }
  readonly configuration: ChatTextApi['getChatTextConfiguration'] = () => this.requireGeneration().configuration()
  readonly submit: ChatTextApi['submitChatText'] = input => this.requireGeneration().submit(input)
  readonly generations: ChatTextApi['listChatTextGenerations'] = input => this.requireGeneration().list(input)
  readonly generationView: ChatTextApi['getChatTextGeneration'] = input => this.requireGeneration().get(input)
  readonly cancel: ChatTextApi['cancelChatText'] = input => this.requireGeneration().cancel(input)
  readonly recover: ChatTextApi['recoverChatText'] = input => this.requireGeneration().recover(input)
}
