import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { ImageGenerationMode } from '@hoodmagic/image-core'

export const IMAGE_GENERATION_V2_IPC_CHANNELS = {
  start: 'video-tool:generation:start-image-v2',
  retrySameSnapshot: 'video-tool:generation:retry-image-v2-snapshot',
  cancel: 'video-tool:generation:cancel-image-v2',
  getNodeView: 'video-tool:generation:get-image-v2-node-view',
  pinArtifact: 'video-tool:generation:pin-image-v2-artifact',
  resumeAutoSelection: 'video-tool:generation:resume-image-v2-auto-selection',
  persistInput: 'video-tool:generation:persist-image-v2-input',
} as const

export type ImageGenerationArtifactBindingDto =
  | Readonly<{
      kind?: 'generation_artifact'
      artifactId: string
      runId: string
      contentIdentity: string
      contentHash: string
    }>
  | Readonly<{
      kind: 'legacy_artifact'
      legacyArtifactId: string
      contentIdentity: string
      contentHash: string
    }>
  | Readonly<{
      kind: 'asset'
      assetId: string
      contentIdentity: string
    }>
  | ManagedImageGenerationInputBindingDto

export type ManagedImageGenerationInputBindingDto = Readonly<{
  kind: 'managed_input'
  inputId: string
  contentHash: string
  contentIdentity: string
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  width: number
  height: number
  sizeBytes: number
}>

export type PersistImageGenerationInputRequest =
  | Readonly<{
      kind: 'bytes'
      bytes: ArrayBuffer
      expectedMimeType: 'image/png' | 'image/jpeg' | 'image/webp'
    }>
  | Readonly<{
      kind: 'asset'
      assetId: string
    }>

export type StartImageGenerationRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
  prompt: string
  mode: ImageGenerationMode<ImageGenerationArtifactBindingDto>
  providerProfileId: string
  modelConfigId: string
  size: string
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  outputFormat: 'png' | 'jpeg' | 'webp'
  count: number
  editSizeOverride?: string
}>

export type RetryImageGenerationRequest = Readonly<{ commandId: string; sourceRunId: string }>
export type CancelImageGenerationRequest = Readonly<{ commandId: string; runId: string }>
export type ImageGenerationNodeViewRequest = Readonly<{ workflowId: string; nodeId: string }>

export type PinImageArtifactRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  expectedSelectionRevision: number
}>

export type ResumeImageAutoSelectionRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedSelectionRevision: number
}>

export type ImageGenerationNodeViewDto = Readonly<{
  runtimeV2Enabled: boolean
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeArtifact?: GenerationArtifact
  stale?: boolean
}>

export type ImageGenerationIpcApi = Readonly<{
  startImageGeneration: (request: StartImageGenerationRequest) => Promise<GenerationRun>
  retryImageGeneration: (request: RetryImageGenerationRequest) => Promise<GenerationRun>
  cancelImageGeneration: (request: CancelImageGenerationRequest) => Promise<GenerationRun>
  getImageGenerationNodeView: (request: ImageGenerationNodeViewRequest) => Promise<ImageGenerationNodeViewDto>
  pinImageArtifact: (request: PinImageArtifactRequest) => Promise<GenerationSelection>
  resumeImageAutoSelection: (request: ResumeImageAutoSelectionRequest) => Promise<GenerationSelection>
  persistImageGenerationInput: (
    request: PersistImageGenerationInputRequest,
  ) => Promise<ManagedImageGenerationInputBindingDto>
}>
