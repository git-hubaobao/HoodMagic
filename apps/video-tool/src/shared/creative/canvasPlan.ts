/** Explicit human approval only. Main resolves the board, models, effective edges,
 * transfer grants, native commands and costs. No command or run ID is input. */
export type CanvasPlanScope = Readonly<{ projectId: string; sessionId: string; boardId: string; selectionRevision: number }>
export type CanvasPlanRequest = CanvasPlanScope & { type: 'canvasPlan' } & (
  | { action: 'list' }
  | { action: 'prepare'; operationId: string; expectedWorkflowRevision: number; targetNodeIds: readonly string[] }
  | { action: 'confirm'; operationId: string; fingerprint: string }
  | { action: 'resume'; operationId: string }
  | { action: 'cancel'; operationId: string }
)
export type CanvasPlanStepState = 'ready' | 'blocked' | 'rejected' | 'accepted' | 'running' | 'retrieving' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
export type CanvasPlanOutput = Readonly<{ runId: string; artifactId: string; outputIndex: number }>
export type CanvasPlanStep = Readonly<{
  nodeId: string; label: string; kind: 'image' | 'video' | 'audio' | 'text'; modelLabel: string
  /** Direct input nodes include pinned sources. Only dependsOn are execution prerequisites. */
  sourceNodeIds: readonly string[]; dependsOn: readonly string[]; inputFingerprint?: string
  state: CanvasPlanStepState; attempt: number; runId?: string; outputRefs: readonly CanvasPlanOutput[]; diagnostics: readonly string[]
}>
export type CanvasPlanBudget = Readonly<{
  /** Upper bound for THIS approval, not a quote or a cumulative retry allowance. */
  maxCalls: number; uploadNodeIds: readonly string[]
}>
export type CanvasPlanReceipt = CanvasPlanScope & Readonly<{
  operationId: string; workflowId: string; workflowRevision: number; targetNodeIds: readonly string[]
  state: 'ready' | 'rejected' | 'running' | 'partial' | 'unknown' | 'succeeded' | 'failed' | 'cancelled' | 'stale'
  steps: readonly CanvasPlanStep[]; budget: CanvasPlanBudget; diagnostics: readonly string[]
  /** Only present for a freshly preflighted wave. Resume never dispatches. */
  fingerprint?: string; canResume: boolean; historical?: boolean
  /** Live availability only. Withdrawal does not prove a remote task stopped; inspect each step. */
  canCancel?: boolean; cancelRequested?: boolean
}>
export type CanvasDelivery = Readonly<{ editProjectId:string; revision:number; nodeId:string; contentId:string; name:string; current:boolean }>
export type CanvasPlanResult = CanvasPlanScope & Readonly<{
  workflowId: string; workflowRevision: number; plans: readonly CanvasPlanReceipt[]; deliveries?: readonly CanvasDelivery[]
}>
export type CanvasPlanResponse = Readonly<{ result: CanvasPlanResult }>
