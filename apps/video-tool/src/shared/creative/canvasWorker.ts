/** Renderer asserts a parent conversation and its current canvasIntent selection.
 * Main resolves the workflow, model, permitted actions and budget. */
export type CanvasWorkerScope = Readonly<{
  projectId: string; sessionId: string; boardId: string; selectionRevision: number
}>
export type CanvasWorkerRequest = CanvasWorkerScope & { type: 'canvasWorker' } & (
  | { action: 'list'; lookupOperationId?: string; lookupWork?: {action:'stop'|'rollback';workItemId:string;operationId:string} }
  | { action: 'delegate'; operationId: string; objective: string; reviewChanges?: true; includeShotText?: true; expectedWorkflowRevision: number; selectedNodeIds?: readonly string[] }
  | { action: 'stop'; operationId: string; workItemId: string }
  | { action: 'rollback'; operationId: string; workItemId: string; sourceOperationId: string; expectedWorkflowRevision: number }
  | { action: 'takeover' | 'release'; operationId: string }
)
export type CanvasWorkerState = 'answered' | 'queued' | 'ready' | 'running' | 'waiting_dependency' | 'waiting_generation' | 'waiting_user' | 'paused' | 'succeeded' | 'failed' | 'cancelled' | 'reconciliation_required'
/** Only a published native batch. Rollback must echo this operation and revision, never the latest board revision. */
export type CanvasWorkerBatch = Readonly<{
  storyboardGroup?: import('./storyboardPlan').StoryboardShotPlanReceipt
  operationId: string; workflowRevision: number; changedNodeIds: readonly string[]; canRollback: boolean; rolledBack: boolean
}>
export type CanvasWorkerSummary = Readonly<{
  historical?: boolean; shotParentTurnId?: string; workItemId: string; objective: string; state: CanvasWorkerState; answer?: string; batch?: CanvasWorkerBatch
}>
/** Production jobs belong to the parent conversation. Never address them with board controls. */
export type CanvasDelegatedWork = Pick<CanvasWorkerSummary, 'workItemId' | 'objective' | 'state' | 'answer'> & Readonly<{ role: string }>
export type CanvasWorkerResult = CanvasWorkerScope & Readonly<{
  delegated?: readonly CanvasDelegatedWork[]
  workflowRevision: number; takenOver: boolean; approvalIds?: readonly string[]; confirmedOperationId?: string; workers: readonly CanvasWorkerSummary[]; workItemId?: string
}>
export type CanvasWorkerResponse = Readonly<{ result: CanvasWorkerResult }>
