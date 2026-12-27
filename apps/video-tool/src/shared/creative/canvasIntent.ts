/** Only explicit assistant actions. No graph patches, asset paths, runtime
 * bindings, workflow identities, or generation commands cross this boundary. */
type Conversation = Readonly<{ projectId: string; sessionId: string }>
type Target = Readonly<{ boardId: string; taskId: string; taskRevision: number }>
export type CanvasIntentSelection = Conversation & Readonly<{ selectionRevision: number; target?: Target }>
export type CanvasIntentSelectionRequest = Conversation & { type: 'canvasIntent' } & (
  | { action: 'selection' }
  | ({ action: 'select'; selectionRevision: number } & Target)
)
// Revision zero only permits the conversation's own unambiguous initial board.
export type CanvasIntentScope = Conversation & Readonly<{ boardId: string; selectionRevision?: number }>
export type CanvasIntentRequest = CanvasIntentSelectionRequest | CanvasIntentBoardRequest
export type CanvasIntentBoardRequest = CanvasIntentScope & { type: 'canvasIntent' } & (
  | { action: 'list' }
  | { action: 'prepare'; operationId: string; expectedWorkflowRevision: number; kind: 'image' | 'video'; prompt: string;
      sourceNodeIds: readonly string[]; modelConfigId?: string; videoMode?: 'reference' | 'edit' }
  | { action: 'confirm'; operationId: string; fingerprint: string }
  // Without a run ID this can only withdraw an unconfirmed draft. Main resolves
  // the native command from the journal; runId is an assertion, not a selector.
  | { action: 'cancel'; operationId: string; runId?: string }
)
export type CanvasIntentReceipt = CanvasIntentScope & Readonly<{
  scopeId: string; workflowId: string; workflowRevision: number; nodeId: string; operationId: string
  kind: 'image' | 'video'; prompt: string; modelLabel: string; sourceNodeIds: readonly string[]; videoMode?: 'reference' | 'edit'
  state: 'ready' | 'rejected' | 'accepted' | 'running' | 'retrieving' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  runId?: string; fingerprint?: string; progress?: number; canCancel?: boolean
  outputRefs: readonly Readonly<{ runId: string; artifactId: string; outputIndex: number; previewUrl?: string }>[]
  diagnostics: readonly string[]
}>
export type CanvasIntentResult = CanvasIntentScope & Readonly<{
  selectionRevision: number
  workflowId: string; workflowRevision: number; receipts: readonly CanvasIntentReceipt[]
}>
