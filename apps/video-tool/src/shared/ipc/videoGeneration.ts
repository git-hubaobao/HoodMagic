import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

/**
 * V2 video IPC intentionally accepts only command and graph identities. The
 * Main process derives the model, prompt, references, content identities and
 * provider transport from the persisted workflow.
 */
export const VIDEO_GENERATION_V2_IPC_CHANNELS = {
  detectFaces: 'video-tool:generation:detect-video-faces',
  invalidateFaces: 'video-tool:generation:invalidate-video-faces',
  start: 'video-tool:generation:start-video-v2',
  retrySameSnapshot: 'video-tool:generation:retry-video-v2-snapshot',
  reconcileResult: 'video-tool:generation:reconcile-video-v2-result',
  cancel: 'video-tool:generation:cancel-video-v2',
  getNodeView: 'video-tool:generation:get-video-v2-node-view',
  readEvents: 'video-tool:generation:read-video-v2-events',
  pinArtifact: 'video-tool:generation:pin-video-v2-artifact',
  resumeAutoSelection: 'video-tool:generation:resume-video-v2-auto-selection',
} as const

export type DetectVideoFacesRequest = Readonly<{
  draftId: string
  modelConfigId: string
  workflowId: string
  source: Readonly<{kind: 'asset'; assetId: string}> | Readonly<{kind: 'generation_artifact'; runId: string; artifactId: string}>
}>
export type VideoFaceDetectionDto = Readonly<{ detectionId: string; sourceIdentity: string; faces: readonly Readonly<{faceId: string; startMs: number; endMs: number}>[] }>

export type StartVideoGenerationRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
}>

export type RetryVideoGenerationRequest = Readonly<{
  commandId: string
  sourceRunId: string
}>

export type ReconcileVideoGenerationResultRequest = Readonly<{
  commandId: string
  sourceRunId: string
}>

export type CancelVideoGenerationRequest = Readonly<{
  commandId: string
  runId: string
}>

export type VideoGenerationNodeViewRequest = Readonly<{
  workflowId: string
  nodeId: string
}>

export type VideoGenerationEventsRequest = Readonly<{
  workflowId: string
  afterSequence: number
  limit?: number
}>

export type PinVideoArtifactRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  expectedSelectionRevision: number
}>

export type ResumeVideoAutoSelectionRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedSelectionRevision: number
}>

export type CanvasVideoInputMediaFact = Readonly<{ state: 'ready' | 'missing' | 'failed'; durationSeconds?: number }>

export type VideoGenerationNodeViewDto = Readonly<{
  runtimeV2Enabled: boolean
  inputMediaFacts?: Readonly<Record<string, CanvasVideoInputMediaFact>>
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeArtifact?: GenerationArtifact
  stale?: boolean
}>

export type VideoGenerationEventsDto = readonly PersistedGenerationRunEvent[]

export type VideoGenerationIpcApi = Readonly<{
  detectVideoFaces: (request: DetectVideoFacesRequest) => Promise<VideoFaceDetectionDto>
  invalidateVideoFaces: (request: Readonly<{draftId: string}>) => Promise<void>
  startVideoGeneration: (request: StartVideoGenerationRequest) => Promise<GenerationRun>
  retryVideoGeneration: (request: RetryVideoGenerationRequest) => Promise<GenerationRun>
  reconcileVideoGenerationResult: (request: ReconcileVideoGenerationResultRequest) => Promise<GenerationRun>
  cancelVideoGeneration: (request: CancelVideoGenerationRequest) => Promise<GenerationRun>
  getVideoGenerationNodeView: (request: VideoGenerationNodeViewRequest) => Promise<VideoGenerationNodeViewDto>
  readVideoGenerationEvents: (request: VideoGenerationEventsRequest) => Promise<VideoGenerationEventsDto>
  pinVideoArtifact: (request: PinVideoArtifactRequest) => Promise<GenerationSelection>
  resumeVideoAutoSelection: (request: ResumeVideoAutoSelectionRequest) => Promise<GenerationSelection>
}>
