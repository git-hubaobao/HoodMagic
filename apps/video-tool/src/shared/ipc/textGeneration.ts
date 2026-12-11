import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'
import type { WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'

export const TEXT_GENERATION_IPC_CHANNELS = {
  start: 'video-tool:generation:start-text',
  retrySameSnapshot: 'video-tool:generation:retry-text-snapshot',
  cancel: 'video-tool:generation:cancel-text',
  recoverLocalOutput: 'video-tool:generation:recover-text-output',
  getNodeView: 'video-tool:generation:get-text-node-view',
  readEvents: 'video-tool:generation:read-text-events',
  pinArtifact: 'video-tool:generation:pin-text-artifact',
  resumeAutoSelection: 'video-tool:generation:resume-text-auto-selection',
  importInput: 'video-tool:generation:import-text-input',
} as const

export type ImportTextGenerationInputRequest = Readonly<{
  kind: 'image' | 'markdown' | 'document' | 'video' | 'audio'
  bytes: Uint8Array
  name: string
  mimeType?: string
}>

export type StartTextGenerationRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
}>

export type RetryTextGenerationRequest = Readonly<{
  commandId: string
  sourceRunId: string
}>

export type CancelTextGenerationRequest = Readonly<{
  commandId: string
  runId: string
}>

export type TextGenerationNodeViewRequest = Readonly<{
  workflowId: string
  nodeId: string
}>

export type TextGenerationEventsRequest = Readonly<{
  workflowId: string
  afterSequence: number
  limit?: number
}>

export type PinTextArtifactRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  expectedSelectionRevision: number
}>

export type ResumeTextAutoSelectionRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedSelectionRevision: number
}>

export type TextGenerationNodeViewDto = Readonly<{
  runtimeV2Enabled: boolean
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeText?: string
  partialOutputs?: readonly Readonly<{ runId: string; text: string }>[]
  legacyProjection?: true
  stale?: boolean
}>

export type TextGenerationEventsDto = readonly PersistedGenerationRunEvent[]

export type TextGenerationIpcApi = Readonly<{
  startTextGeneration: (request: StartTextGenerationRequest) => Promise<GenerationRun>
  retryTextGeneration: (request: RetryTextGenerationRequest) => Promise<GenerationRun>
  cancelTextGeneration: (request: CancelTextGenerationRequest) => Promise<GenerationRun>
  recoverTextGenerationOutput: (request: CancelTextGenerationRequest) => Promise<GenerationRun>
  getTextGenerationNodeView: (request: TextGenerationNodeViewRequest) => Promise<TextGenerationNodeViewDto>
  readTextGenerationEvents: (request: TextGenerationEventsRequest) => Promise<TextGenerationEventsDto>
  pinTextArtifact: (request: PinTextArtifactRequest) => Promise<GenerationSelection>
  resumeTextAutoSelection: (request: ResumeTextAutoSelectionRequest) => Promise<GenerationSelection>
  importTextGenerationInput: (request: ImportTextGenerationInputRequest) => Promise<WorkflowTextGenerationAttachment>
}>
