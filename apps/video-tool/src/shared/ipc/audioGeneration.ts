import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

export const AUDIO_GENERATION_V2_IPC_CHANNELS = {
  getAvailability: 'video-tool:generation:get-audio-v2-availability',
  recoverResult: 'video-tool:generation:recover-audio-v2-result',
  retrySameSnapshot: 'video-tool:generation:retry-audio-v2-snapshot',
  cancel: 'video-tool:generation:cancel-audio-v2',
  getNodeView: 'video-tool:generation:get-audio-v2-node-view',
  readEvents: 'video-tool:generation:read-audio-v2-events',
  pinArtifact: 'video-tool:generation:pin-audio-v2-artifact',
  resumeAutoSelection: 'video-tool:generation:resume-audio-v2-auto-selection',
  downloadArtifact: 'video-tool:generation:download-audio-v2-artifact',
  revealArtifact: 'video-tool:generation:reveal-audio-v2-artifact',
  getWaveform: 'video-tool:generation:get-audio-waveform',
} as const

export type AudioGenerationAvailabilityDto = Readonly<{
  available: boolean
  runtimeV2Enabled: boolean
  reason: 'available' | 'configuration_required' | 'feature_disabled'
}>

export type RetryAudioGenerationRequest = Readonly<{
  commandId: string
  sourceRunId: string
}>

export type RecoverAudioGenerationRequest = Readonly<{
  commandId: string
  sourceRunId: string
}>

export type CancelAudioGenerationRequest = Readonly<{
  commandId: string
  runId: string
}>

export type AudioGenerationNodeViewRequest = Readonly<{
  workflowId: string
  nodeId: string
}>

export type AudioGenerationEventsRequest = Readonly<{
  workflowId: string
  afterSequence: number
  limit?: number
}>

export type PinAudioArtifactRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  runId: string
  artifactId: string
  expectedSelectionRevision: number
}>

export type ResumeAudioAutoSelectionRequest = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedSelectionRevision: number
}>

export type AudioGenerationNodeViewDto = Readonly<{
  runtimeV2Enabled: boolean
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeArtifact?: GenerationArtifact
  stale?: boolean
}>

export type AudioGenerationEventsDto = readonly PersistedGenerationRunEvent[]
export type DownloadAudioArtifactResult = Readonly<{ cancelled: boolean }>
/** Original paths and URLs are resolved only by Main. Strings retain artifact compatibility. */
export type AudioWaveformSource = string | Readonly<{ kind: 'asset'; assetId: string }>
export type AudioWaveformDto =
  | Readonly<{ status: 'ready'; peaks: readonly number[]; duration: number }>
  | Readonly<{ status: 'unavailable' }>

export type AudioGenerationIpcApi = Readonly<{
  getAudioGenerationAvailability: () => Promise<AudioGenerationAvailabilityDto>
  retryAudioGeneration: (request: RetryAudioGenerationRequest) => Promise<GenerationRun>
  recoverAudioGenerationResult: (request: RecoverAudioGenerationRequest) => Promise<GenerationRun>
  cancelAudioGeneration: (request: CancelAudioGenerationRequest) => Promise<GenerationRun>
  getAudioGenerationNodeView: (request: AudioGenerationNodeViewRequest) => Promise<AudioGenerationNodeViewDto>
  readAudioGenerationEvents: (request: AudioGenerationEventsRequest) => Promise<AudioGenerationEventsDto>
  pinAudioArtifact: (request: PinAudioArtifactRequest) => Promise<GenerationSelection>
  resumeAudioAutoSelection: (request: ResumeAudioAutoSelectionRequest) => Promise<GenerationSelection>
  downloadAudioArtifact: (artifactId: string) => Promise<DownloadAudioArtifactResult>
  revealAudioArtifact: (artifactId: string) => Promise<void>
  getAudioWaveform: (source: AudioWaveformSource) => Promise<AudioWaveformDto>
}>
