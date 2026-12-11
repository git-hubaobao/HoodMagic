import type { WorkflowSourceHandle, WorkflowTargetHandle } from '@hoodmagic/video-core'
import type { CreativeArtifactRef } from './artifacts'

/** Safe product projections. Runtime payloads, credentials and local locators stay in Main. */
export type CreativeAssistantError = Readonly<{
  code: string; messageZh: string; messageEn: string; retryable: boolean
  scope: 'runtime' | 'model' | 'session' | 'input' | 'permission'
  action?: 'install_runtime' | 'choose_model' | 'test_model' | 'open_settings' | 'review_operation'
}>
export type CreativeModelState = 'missing' | 'unavailable' | 'unsupported' | 'untested' | 'retest_required' | 'ready'
export type CreativeModelChoice = Readonly<{ modelConfigId: string; label: string; providerLabel: string; state: CreativeModelState }>
type CreativeInputReferenceFields = Readonly<{
  id: string; label?: string
  revision?: number; objectKind?: string; version?: string; contentHash?: string
  placementId?: string; placementRevision?: number; contentKind?: string
  inputSupport?: 'text' | 'tool_reference' | 'unsupported'; reasonZh?: string; reasonEn?: string
  /** Main's exact reread reached from the existing human current-work action.
   * It records no inferred editor selection and grants no additional access. */
  focusId?: string; focusRevision?: number
}>
export type CanvasSelectionTarget =
  | { type: 'node' }
  | { type: 'port'; direction: 'source'; handle: WorkflowSourceHandle }
  | { type: 'port'; direction: 'target'; handle: WorkflowTargetHandle }
  | { type: 'text_range'; field: 'documentText'; start: number; end: number; fieldHash: string }
  | { type: 'media_range'; mediaKind: 'video' | 'audio'; startMs: number; endMs: number; sourceHash: string }
export type CreativeCanvasSelectionReference = CreativeInputReferenceFields & Readonly<{
  kind: 'canvas_selection'; schemaVersion: 1
  projectId: string; sessionId: string; workItemId: string; workflowId: string
  nodeId: string; sourceGraphRevision: number; target: CanvasSelectionTarget
}>
export type CreativeInputReference = (CreativeInputReferenceFields & Readonly<{
  kind: 'library_entry' | 'object' | 'extension'
}>) | CreativeCanvasSelectionReference
/** Read-only, Main-resolved input preview. Previewability does not imply model input support. */
export type CreativeInputReferencePreview = Readonly<{
  reference: CreativeInputReference; title: string
  kind: 'text' | 'image' | 'video' | 'audio' | 'file' | 'object' | 'extension'
  state: 'available' | 'unavailable'; text?: string; mediaUrl?: string; truncated?: boolean
  target?: CreativeArtifactRef; reason?: CreativeAssistantError
}>
export type CreativeRunState = 'idle' | 'submitting' | 'queued' | 'running' | 'waiting_tool' | 'waiting_media' | 'waiting_user' | 'paused' | 'stopping' | 'interrupted' | 'reconciliation_required' | 'completed' | 'failed' | 'failed_before_submit'
export type CreativeQueuedInput = Readonly<{ id: string; operationId: string; revision: number; sessionId: string; text: string; state: 'queued' | 'withdrawn'; context: readonly CreativeInputReference[]; createdAt: string; origin?: 'goal_repair' | 'answer_only' | 'decision_followup'; withdrawalReason?: 'user' | 'session_stop'; withdrawnAt?: string; recoveredAt?: string }>
export type CreativeReadiness = Readonly<{
  runtime: { state: 'checking' | 'missing' | 'installing' | 'ready' | 'corrupt' | 'unsupported' | 'failed'; version: string; compatibleVersion?: string; installedVersion?: string; source?: 'bundled' | 'download'; updateAvailable?: boolean; phase?: string; error?: CreativeAssistantError }
  effectiveModel?: { modelConfigId: string; label: string; source: 'session' | 'project' | 'settings' }
  model: { state: CreativeModelState }; models: readonly CreativeModelChoice[]
  canSubmit: boolean; blockers: readonly CreativeAssistantError[]
  /** Main combines admission, durable ownership, waiting and lifecycle facts. */
  controls?: Readonly<{ canStart: boolean; canQueue: boolean; canStop: boolean; canResume: boolean; reason?: CreativeAssistantError }>
  admission?: Readonly<{ operationId: string; inputId: string; state: 'claimed' | 'submitted'; claimId: string }>
  run: { state: CreativeRunState; turnId?: string; outcome?: 'stopped' | 'failed'; waitingReason?: 'approval' | 'decision'; error?: CreativeAssistantError; synchronizing?: boolean; unresolvedOperationIds?: readonly string[]; answerEffectOperationIds?: readonly string[] }; queue: readonly CreativeQueuedInput[]; withdrawnInputs?: readonly CreativeQueuedInput[]
}>
export type CreativeConversationEvent = Readonly<{
  projectId: string; sessionId: string; turnId: string; sequence: number
  type: 'assistant_text' | 'status' | 'tool_summary' | 'tool_position'; messageId?: string; partId?: string
  /** Main observed this text slot in the stream, not just in a GET snapshot. */
  ordered?: true
  /** A confirmed stop, distinct from a pause. */
  outcome?: 'stopped'
  text?: string; state?: CreativeRunState; tool?: string; final?: boolean
  /** Read-only classification against Main's current persisted recent page. */
  messageWindow?: 'history'
  messageZh?: string; messageEn?: string
  /** Main's bounded, allowlisted action projection. No raw runtime arguments. */
  activity?: Readonly<{ action: { zh: string; en: string }; object?: { zh: string; en: string }; detail?: { zh: string; en: string }; result?: { zh: string; en: string }; category?: 'read' | 'write' | 'generate' | 'observe' | 'decision' }>
  /** Exact native identities from Main tool receipts, never runtime arguments. */
  targetRefs?: readonly CreativeArtifactRef[]
}>
