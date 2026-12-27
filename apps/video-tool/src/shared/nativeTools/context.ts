import type { CreativeInputReference } from '../creative/assistant'
import type { CreativeObjectRef } from '../creative/tools'
import type { NATIVE_TOOL_CONTRACT_VERSION } from './contracts'

export type NativeContextReader = Readonly<{
  tool: 'project_context_read' | 'project_session_messages' | 'read_decision' | 'harness_work' | 'project_context' | 'native_modules' | 'native_schema_read'
  collection?: 'projects' | 'documents' | 'work' | 'sessions' | 'scheduler' | 'inputs'
  objectId?: string; field?: string; messageId?: string; expectedRevision?: number
  offset?: number; limit?: number; targetSessionId?: string; beforeId?: string
  decisionId?: string; workIds?: readonly string[]
  toolName?: string; schemaType?: 'input' | 'output'; expectedSchemaHash?: string
}>
export type NativeContextScope = Readonly<{ projectId: string; sessionId: string; workItemId?: string }>
export type NativeContextRecordRef = Readonly<{ id: string; revision: number }>
export type NativeContextText = Readonly<{
  text: string; hash: string; totalCharacters: number; omittedCharacters: number
  readers: readonly NativeContextReader[]; unavailableReason?: string
}>
export type NativeContextFacts<T> = Readonly<{
  items: readonly T[]; total: number; omittedCount: number; hash: string
  readers: readonly NativeContextReader[]; unavailableReason?: string
}>
export type NativeContextSource = Readonly<{
  kind: 'primary' | 'worker' | 'continuation' | 'goal_followup' | 'goal_repair'; inputOperationId: string
  sourceSessionId: string; sourceTurnId: string; sourceWorkItemId?: string
  continuationId?: string; sourceOperationId?: string; sourceDecisionId?: string
}>
export type NativeContextObjectiveSource = Readonly<{
  kind: 'input' | 'work' | 'continuation'; id: string; revision: number
  field: 'text' | 'objective'
}>
export type NativeContextExecutionObjective = Readonly<{
  text: string; hash: string; source: NativeContextObjectiveSource
  authority: 'task_data_only'; guidance: string
}>
export type NativeContextPermission = NativeContextScope & Readonly<{
  accessPolicy: 'project_native_permissions' | 'worker_explicit_targets'
  writeTargetRefs: readonly CreativeObjectRef[]
  sourceRecords: readonly NativeContextRecordRef[]; guidance: string
}>
export type NativeContextSkill = Readonly<{
  installationId: string; revision: number; version: string; contentHash: string
  source: Readonly<{ kind: 'admission_text'; inputOperationId: string } | { kind: 'tool_receipt'; operationId: string }>
}>
export type NativeContextModule = Readonly<{
  module: 'chat' | 'canvas' | 'storyboard' | 'director' | 'animation' | 'assets' | 'photocraft'
  contractVersion: string; schemaHash: string; guideHash?: string
  toolNames?: readonly string[]; selectedSchemaHash?: string; selectedGuideHash?: string
}>
export type NativeContextModel = Readonly<{
  modelConfigId: string; configurationFingerprint: string; providerId: string; modelId: string
  protocol: 'chat_completions' | 'responses'; toolCallingVerified: boolean; supportsImages: boolean
  contextTokens: number; maxOutputTokens: number
  observationCapabilities: Readonly<{
    imageInput: 'adapted_image_parts' | 'not_supported'
    videoInput: 'bounded_sampled_image_frames' | 'not_supported'
    audioInput: 'not_adapted'
  }>
}>
export type NativeContextFocus = Readonly<{
  kind: 'main_resolved_focus'; operationId: string; revision: number
  reference: CreativeInputReference; sourceAction: 'app_current_work_after_barrier'
  resolvedAt: string; guidance: string
} | {
  kind: 'ordinary_explicit_references'; saveBarrier: 'not_recorded'; guidance: string
}>
export type NativeContextAdmission = Readonly<{
  operationRevision: number; admittedAt: string; source: NativeContextSource
  goal: Readonly<{ text: string; hash: string; operationId: string; messageId?: string }>
  executionObjective: NativeContextExecutionObjective
  project: Readonly<{ id: string; revision: number; title: string; brief: NativeContextText }>
  references: readonly CreativeInputReference[]; permission: NativeContextPermission
  model: NativeContextModel; selectedSkills: readonly NativeContextSkill[]
  referenceContent: NativeContextText; focus: NativeContextFocus
}>
export type NativeContextHistory = Readonly<{
  sourceSessionId: string; sessionRevision: number; sourceHash: string
  sourceMessageIds: readonly string[]; omittedCount: number; truncatedMessageIds: readonly string[]
  content: NativeContextText; earlierMessagesReader: NativeContextReader
} | {
  state: 'not_injected_for_this_input'; guidance: string
}>
export type NativeContextDecision = NativeContextRecordRef & Readonly<{
  status: 'pending' | 'answered'; sessionId: string; workItemId?: string
  question: NativeContextText; choices: readonly Readonly<{ id: string; label: string }>[]
  answerType?: 'text' | 'choice'; answer?: NativeContextText; contextRevision?: number
  affectedWorkIds: readonly string[]; reviewRequired: boolean
}>
export type NativeContextGateEffect = Readonly<{
  operationId: string; tool: string
  reason: 'outcome_unknown' | 'response_lost' | 'cancel_outcome_unknown' | 'runtime_interrupted'
  recordedAt: string
}>
export type NativeContextGate = NativeContextRecordRef & Readonly<{
  level: 'project' | 'session' | 'work'; targetId: string; active: boolean
  effects: NativeContextFacts<NativeContextGateEffect>
}>
export type NativeContextProgress = NativeContextRecordRef & Readonly<{
  kind: 'operation' | 'work' | 'continuation'; state: string; sourceOperationId?: string
  targetRefs: readonly CreativeObjectRef[]; readers: readonly NativeContextReader[]
}>
export type NativeContextObservation = NativeContextRecordRef & Readonly<{
  reference?: CreativeInputReference; sourceRef?: CreativeObjectRef; sourceHash: string; modelId: string
  mediaKind?: 'image' | 'video' | 'audio'
  method: 'bounded_image' | 'frame-analysis' | 'original_image' | 'sampled_video_frame' | 'original' | 'video_frames'
  state: 'prepared' | 'submitted_to_transport' | 'native_tool_result'
  partHashes: readonly string[]; frameTimesSeconds?: readonly number[]
  rangeSeconds?: Readonly<{ start: number; end: number }>; sourceOperationId?: string
  limitations: readonly string[]; rangeEvidence: 'recorded' | 'not_recorded'; guidance: string
}>
export type NativeContextDispatch = Readonly<{
  capturedAt: string; runtimeKey: string; runtimeSessionId: string
  projectRevision: number; sessionRevision: number; revalidatedReferenceIdentitiesHash: string
  revalidatedPermissionHash: string; revalidatedModelFingerprint: string
  history: NativeContextHistory; decisions: NativeContextFacts<NativeContextDecision>
  reconciliation: Readonly<{
    automaticWritesBlocked: boolean; gates: NativeContextFacts<NativeContextGate>
    humanReleasedOperationIds: NativeContextFacts<string>
  }>
  progress: NativeContextFacts<NativeContextProgress>
  modules: Readonly<{
    available: readonly NativeContextModule[]
    loaded: readonly Readonly<{ runtimeSessionId: string; runtimeKey: string; operationId: string; modules: readonly NativeContextModule[] }>[]
    guidance: string
  }>
  loadedSkills: readonly NativeContextSkill[]
  observations: NativeContextFacts<NativeContextObservation>
}>
export type NativeContextEnvelopeV2 = Readonly<{
  version: 2; contractVersion: typeof NATIVE_TOOL_CONTRACT_VERSION
  phase: 'admitted' | 'dispatch'; authority: 'Main'
  identity: NativeContextScope & Readonly<{ turnId: string; inputId: string }>
  admissionHash: string; admission: NativeContextAdmission
  envelopeReader?: NativeContextReader; dispatch?: NativeContextDispatch
}>
