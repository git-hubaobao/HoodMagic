import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'

/** Native Chat text is owned by a workspace item, never by a Canvas node. */
export type ChatTextDraft = Readonly<{ workspaceItemId: string; revision: number; text: string; modelConfigId: string | null; updatedAt: string }>
export type ChatTextMessage = Readonly<{
  id: string; workspaceItemId: string; revision: number; role: 'user' | 'assistant'; text: string
  createdAt: string; updatedAt: string; deletedAt?: string
  provenance?: Readonly<{ sessionId: string; workItemId?: string; operationId: string }>
}>
export type ChatTextVersion = Readonly<{ messageId: string; revision: number; text: string; savedAt: string }>
export type ChatTextWrite = Readonly<{
  operationId: string; workspaceItemId: string; messageId?: string; expectedRevision: number
  role: 'user' | 'assistant'; text: string; provenance?: ChatTextMessage['provenance']
}>
export type ChatTextPage = Readonly<{ workspaceItemId: string; items: readonly ChatTextMessage[]; total: number; nextCursor?: string }>
export type ChatTextQuery = Readonly<{ workspaceItemId: string; cursor?: string; limit?: number; includeDeleted?: boolean }>
export type ChatTextGenerationOutput = Readonly<{ runId: string; artifactId: string; messageId: string; text: string; outcome: 'applied' | 'user_edited' | 'target_deleted'; adoptedRevision?: number }>
export type ChatTextGenerationView = Readonly<{ workspaceItemId: string; messageId: string; run: GenerationRun; artifacts: readonly GenerationArtifact[]; outputs: readonly ChatTextGenerationOutput[] }>
export type ChatTextGenerationTarget = Readonly<{ workspaceItemId: string; runId: string }>
export type ChatTextApi = Readonly<{
  getChatTextDraft(workspaceItemId: string): Promise<ChatTextDraft>
  saveChatTextDraft(request: { operationId: string; workspaceItemId: string; expectedRevision: number; text: string; modelConfigId: string | null }): Promise<ChatTextDraft>
  listChatTextMessages(request: ChatTextQuery): Promise<ChatTextPage>
  getChatTextMessage(request: { workspaceItemId: string; messageId: string }): Promise<ChatTextMessage | undefined>
  writeChatText(request: ChatTextWrite): Promise<ChatTextMessage>
  listChatTextVersions(request: { workspaceItemId: string; messageId: string }): Promise<readonly ChatTextVersion[]>
  restoreChatTextVersion(request: { operationId: string; workspaceItemId: string; messageId: string; expectedRevision: number; sourceRevision: number }): Promise<ChatTextMessage>
  getChatTextConfiguration(): Promise<Readonly<{ models: readonly { id: string; name: string }[] }>>
  submitChatText(request: { commandId: string; workspaceItemId: string; expectedDraftRevision: number }): Promise<ChatTextGenerationView>
  listChatTextGenerations(request: { workspaceItemId: string }): Promise<readonly ChatTextGenerationView[]>
  getChatTextGeneration(request: ChatTextGenerationTarget): Promise<ChatTextGenerationView>
  cancelChatText(request: ChatTextGenerationTarget & { commandId: string }): Promise<ChatTextGenerationView>
  recoverChatText(request: ChatTextGenerationTarget): Promise<ChatTextGenerationView>
}>
/** Renderer access is limited to records; only internal Main tools can submit text runs. */
export type ChatTextRecordsApi = Omit<ChatTextApi, 'submitChatText' | 'getChatTextConfiguration'>

export const CHAT_TEXT_IPC = Object.freeze({
  getChatTextDraft: 'hoodmagic:chat-text:draft', saveChatTextDraft: 'hoodmagic:chat-text:save-draft',
  listChatTextMessages: 'hoodmagic:chat-text:list', getChatTextMessage: 'hoodmagic:chat-text:get',
  writeChatText: 'hoodmagic:chat-text:write', listChatTextVersions: 'hoodmagic:chat-text:versions',
  restoreChatTextVersion: 'hoodmagic:chat-text:restore',
  listChatTextGenerations: 'hoodmagic:chat-text:generations', getChatTextGeneration: 'hoodmagic:chat-text:generation',
  cancelChatText: 'hoodmagic:chat-text:cancel', recoverChatText: 'hoodmagic:chat-text:recover',
} satisfies Record<keyof ChatTextRecordsApi, string>)
