import type { ChatTextApi, ChatTextDraft, ChatTextGenerationOutput, ChatTextVersion } from '../../../shared/workbench/chatText'
type Call<F> = F extends (...args: infer A) => Promise<infer R> ? { input: A[0]; result: R } : never
export type ChatTextStoreCalls = {
  chatTextDraft: { input: { workspaceItemId: string }; result: Awaited<ReturnType<ChatTextApi['getChatTextDraft']>> }
  chatTextSaveDraft: Call<ChatTextApi['saveChatTextDraft']>
  chatTextMessages: Call<ChatTextApi['listChatTextMessages']>
  chatTextGet: Call<ChatTextApi['getChatTextMessage']>
  chatTextGetVersion: { input: { workspaceItemId: string; messageId: string; sourceRevision?: number; expectedMessageRevision?: number }; result: ChatTextVersion }
  chatTextWrite: Call<ChatTextApi['writeChatText']>
  chatTextVersions: Call<ChatTextApi['listChatTextVersions']>
  chatTextRestore: Call<ChatTextApi['restoreChatTextVersion']>
  chatTextDeleteScope: { input: { operationId: string; workspaceItemId: string }; result: void }
  chatTextGenerationState: { input: { workspaceItemId: string; proposedExecutionScopeId?: string }; result: { executionScopeId: string; draft: ChatTextDraft } | undefined }
  chatTextGenerationRecords: { input: { workspaceItemId: string }; result: readonly { runId: string; messageId: string; outputs: readonly ChatTextGenerationOutput[] }[] }
  chatTextGenerationOutput: { input: { workspaceItemId: string; messageId: string; runId: string; artifactId: string; text: string; expectedRevision: number }; result: ChatTextGenerationOutput }
}
export interface ChatTextStorePort {
  workbench<K extends keyof ChatTextStoreCalls>(request: { type: K; input: ChatTextStoreCalls[K]['input'] }): Promise<ChatTextStoreCalls[K]['result']>
}
