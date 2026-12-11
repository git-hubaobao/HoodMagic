import type { ChatAudioCommandRecord, ChatAudioDraftRecord, ChatAudioDraftSaveRequest, ChatAudioMessage, ChatAudioPageQuery, ChatAudioScopeState } from '../../../shared/workbench/chatAudio'

/** These methods are Main/worker-only. Execution partitions and raw run IDs are not supplied by the renderer. */
export type ChatAudioStoreCalls = {
  chatAudioEnsure: { input: { workspaceItemId: string; proposedExecutionScopeId: string }; result: ChatAudioScopeState }
  chatAudioState: { input: { workspaceItemId: string }; result: ChatAudioScopeState | undefined }
  chatAudioSaveDraft: { input: ChatAudioDraftSaveRequest; result: ChatAudioDraftRecord }
  chatAudioAcceptance: { input: { workspaceItemId: string; commandId: string }; result: ChatAudioCommandRecord | undefined }
  chatAudioMessages: { input: ChatAudioPageQuery; result: { workspaceItemId: string; items: readonly ChatAudioMessage[]; total: number; nextCursor?: string } }
  chatAudioMessage: { input: { workspaceItemId: string; messageId: string }; result: ChatAudioMessage | undefined }
  chatAudioAttempts: { input: { workspaceItemId: string; messageId: string; cursor?: string; limit?: number }; result: { runIds: readonly string[]; nextCursor?: string } }
  chatAudioTrashMessage: { input: { operationId: string; workspaceItemId: string; messageId: string; expectedRevision: number; restore?: boolean }; result: ChatAudioMessage }
  chatAudioDeleteScope: { input: { operationId: string; workspaceItemId: string }; result: { activeRunIds: readonly string[] } }
  chatAudioScopes: { input: { cursor?: string; limit?: number }; result: { items: readonly ChatAudioScopeState[]; nextCursor?: string } }
}
