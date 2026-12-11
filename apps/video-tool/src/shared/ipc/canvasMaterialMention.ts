import type { WorkflowDocument, WorkflowPosition, WorkflowTargetHandle } from '@hoodmagic/video-core'

/**
 * Renderer-only insertion token. Main replaces exactly one token with a
 * canonical material-ref marker while it applies the graph command.
 */
export const CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER = '{{hoodmagic:material-mention-placeholder}}' as const
export const CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER = '{{hoodmagic:audio-material-mention-placeholder}}' as const

export const CANVAS_VIDEO_MATERIAL_MENTION_IPC_CHANNELS = Object.freeze({
  getCandidates: 'video-tool:canvas-video-material-mention-candidates',
  choose: 'video-tool:canvas-video-material-mention-choose',
})
export const CANVAS_AUDIO_MATERIAL_MENTION_IPC_CHANNELS = Object.freeze({
  getCandidates: 'video-tool:canvas-audio-material-mention-candidates',
  choose: 'video-tool:canvas-audio-material-mention-choose',
})

export type VideoPromptMaterialMentionCandidate = Readonly<{
  bindingId?: string
  sourceNodeId?: string
  assetId?: string
  mediaKind: 'image' | 'video' | 'audio'
  targetHandle: Extract<WorkflowTargetHandle, 'referenceImages' | 'referenceVideos' | 'referenceAudios'>
  name: string
  /** Asset previews are intentionally optional and never carry local paths. */
  thumbnailUrl?: string
  connected: boolean
  bindingMode?: 'follow_active' | 'pinned' | 'direct' | 'imported' | 'asset'
  selectionOrigin?: 'uploaded_asset' | 'provider_generation'
  available: boolean
  disabledReason?: CanvasVideoMaterialMentionFailureCode
  ordinal: number
  group: 'connected' | 'canvas'
}>

export type GetVideoPromptMaterialMentionCandidatesRequest = Readonly<{
  workflowId: string
  targetVideoNodeId: string
}>

export type GetVideoPromptMaterialMentionCandidatesResult = Readonly<{
  workflowId: string
  workflowRevision: number
  candidates: readonly VideoPromptMaterialMentionCandidate[]
}>

export type ChooseCanvasVideoPromptMaterialMentionSource =
  | Readonly<{ kind: 'connected_edge'; edgeId: string }>
  | Readonly<{ kind: 'canvas_node'; sourceNodeId: string }>
  | Readonly<{ kind: 'direct_source' }>
  | Readonly<{ kind: 'library_asset'; assetId: string; position: WorkflowPosition }>

export type ChooseCanvasVideoPromptMaterialMentionRequest = Readonly<{
  commandId: string
  workflowId: string
  expectedWorkflowRevision: number
  targetVideoNodeId: string
  source: ChooseCanvasVideoPromptMaterialMentionSource
  serializedPromptWithPlaceholder: string
}>

export type CanvasVideoMaterialMentionFailureCode =
  | 'workflow_revision_conflict'
  | 'material_mention_invalid'
  | 'material_mention_unbound'
  | 'material_mention_selection_missing'
  | 'material_mention_model_unsupported'
  | 'material_mention_reference_limit'
  | 'material_mention_mode_conflict'
  | 'material_mention_cycle'
  | 'material_mention_compensation_failed'

export type ChooseCanvasVideoPromptMaterialMentionResult =
  | Readonly<{
      ok: true
      workflow: WorkflowDocument
      bindingId: string
      serializedPrompt: string
      sourceNodeId?: string
    }>
  | Readonly<{
      ok: false
      code: CanvasVideoMaterialMentionFailureCode
    }>

export type CanvasVideoMaterialMentionIpcApi = Readonly<{
  getVideoPromptMaterialMentionCandidates: (
    request: GetVideoPromptMaterialMentionCandidatesRequest,
  ) => Promise<GetVideoPromptMaterialMentionCandidatesResult>
  chooseCanvasVideoPromptMaterialMention: (
    request: ChooseCanvasVideoPromptMaterialMentionRequest,
  ) => Promise<ChooseCanvasVideoPromptMaterialMentionResult>
}>

export type AudioPromptMaterialMentionCandidate = Readonly<{
  bindingId: string
  sourceNodeId: string
  mediaKind: 'audio'
  targetHandle: 'referenceAudios'
  name: string
  connected: true
  bindingMode: 'follow_active' | 'pinned' | 'direct' | 'imported' | 'asset'
  available: boolean
  disabledReason?: CanvasVideoMaterialMentionFailureCode
  ordinal: number
  group: 'connected'
}>

export type GetAudioPromptMaterialMentionCandidatesRequest = Readonly<{
  workflowId: string
  targetAudioNodeId: string
}>

export type GetAudioPromptMaterialMentionCandidatesResult = Readonly<{
  workflowId: string
  workflowRevision: number
  candidates: readonly AudioPromptMaterialMentionCandidate[]
}>

export type ChooseCanvasAudioPromptMaterialMentionSource =
  | Readonly<{ kind: 'connected_edge'; edgeId: string }>
  | Readonly<{ kind: 'direct_source' }>
  | Readonly<{ kind: 'library_asset'; assetId: string; position: WorkflowPosition }>

export type ChooseCanvasAudioPromptMaterialMentionRequest = Readonly<{
  commandId: string
  workflowId: string
  expectedWorkflowRevision: number
  targetAudioNodeId: string
  source: ChooseCanvasAudioPromptMaterialMentionSource
  serializedPromptWithPlaceholder: string
}>

export type ChooseCanvasAudioPromptMaterialMentionResult =
  | Readonly<{
      ok: true
      workflow: WorkflowDocument
      bindingId: string
      serializedPrompt: string
      sourceNodeId?: string
    }>
  | Readonly<{
      ok: false
      code: CanvasVideoMaterialMentionFailureCode
    }>

export type CanvasAudioMaterialMentionIpcApi = Readonly<{
  getAudioPromptMaterialMentionCandidates: (
    request: GetAudioPromptMaterialMentionCandidatesRequest,
  ) => Promise<GetAudioPromptMaterialMentionCandidatesResult>
  chooseCanvasAudioPromptMaterialMention: (
    request: ChooseCanvasAudioPromptMaterialMentionRequest,
  ) => Promise<ChooseCanvasAudioPromptMaterialMentionResult>
}>
