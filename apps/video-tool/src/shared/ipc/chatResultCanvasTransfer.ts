import type { WorkflowDocument } from '@hoodmagic/video-core'

/** Identities only. Main resolves accepted history, files, recipes and ownership. */
export type ChatResultSource =
  | Readonly<{ kind: 'image_artifact'; workspaceItemId: string; taskId: string; artifactId: string }>
  | Readonly<{ kind: 'video_task'; workspaceItemId: string; taskId: string }>
  | Readonly<{
      kind: 'generation_artifact'
      workspaceItemId: string
      messageId?: string
      runId: string
      artifactId: string
    }>

export type ChatResultCanvasTarget =
  | Readonly<{ kind: 'existing'; workspaceItemId: string; expectedGraphRevision: number }>
  | Readonly<{ kind: 'new'; title: string; folderId?: string }>

export type AddChatResultToCanvasRequest = Readonly<{
  operationId: string
  source: ChatResultSource
  target: ChatResultCanvasTarget
}>

export type ChatResultCanvasTargetOption = Readonly<{
  workspaceItemId: string
  workflowId: string
  title: string
  folderTitle?: string
  graphRevision: number
}>

export type ChatResultCanvasReceipt = Readonly<{
  operationId: string
  state: 'published'
  targetWorkspaceItemId: string
  targetTitle: string
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  graphRevision: number
  /** Allows a live Canvas to incorporate one undoable semantic operation. */
  conversion?: boolean
}>

export type ChatResultCanvasTransferredEvent = Readonly<{
  receipt: ChatResultCanvasReceipt
  beforeWorkflow: WorkflowDocument
  workflow: WorkflowDocument
}>

export type ConvertChatResultCanvasNodeRequest = Readonly<{
  operationId: string
  workflowId: string
  nodeId: string
  expectedGraphRevision: number
}>

export type ChatResultCanvasTransferApi = Readonly<{
  listChatResultCanvasTargets(): Promise<readonly ChatResultCanvasTargetOption[]>
  addChatResultToCanvas(request: AddChatResultToCanvasRequest): Promise<ChatResultCanvasReceipt>
  /** Undefined certifies absence or terminal non-publication; pending operations recover under the same ID. */
  getChatResultCanvasTransferReceipt(operationId: string): Promise<ChatResultCanvasReceipt | undefined>
  getChatResultCanvasLegacySource(request: {
    workflowId: string
    nodeId: string
  }): Promise<ChatResultSource | undefined>
  convertChatResultCanvasNode(request: ConvertChatResultCanvasNodeRequest): Promise<ChatResultCanvasReceipt>
  onChatResultCanvasTransferred(callback: (event: ChatResultCanvasTransferredEvent) => void): () => void
}>

export const CHAT_RESULT_CANVAS_TRANSFER_CHANNELS = {
  targets: 'video-tool:chat-result-canvas:targets',
  add: 'video-tool:chat-result-canvas:add',
  receipt: 'video-tool:chat-result-canvas:receipt',
  legacySource: 'video-tool:chat-result-canvas:legacy-source',
  convert: 'video-tool:chat-result-canvas:convert',
  transferred: 'video-tool:chat-result-canvas:transferred',
} as const

export type ChatResultCanvasTransferReply<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; error: { code: string; retryable: boolean } }>

/** The bridge exposes business identity, never an arbitrary Error.message. */
export const CHAT_RESULT_CANVAS_FAILURE_CODES = new Set([
  'transfer_request_invalid',
  'transfer_reply_invalid',
  'transfer_operation_conflict',
  'transfer_operation_unknown',
  'transfer_source_owner_missing',
  'transfer_source_missing',
  'transfer_source_invalid',
  'transfer_source_ambiguous',
  'transfer_original_missing',
  'transfer_original_changed',
  'transfer_target_invalid',
  'transfer_target_missing',
  'transfer_target_changed',
  'transfer_legacy_source_unavailable',
  'transfer_recipe_unavailable',
  'transfer_prepared_invalid',
  'transfer_receipt_invalid',
  'transfer_identity_unconfirmed',
  'transfer_storage_unavailable',
  'canvas_revision_conflict',
  'content_missing',
  'content_integrity_failed',
  'source_changed',
  'runtime_closing',
])

export class ChatResultCanvasTransferError extends Error {
  constructor(
    readonly code: string,
    readonly retryable = true,
  ) {
    super(code)
    this.name = 'ChatResultCanvasTransferError'
  }
}
