import type {
  LegacyVideoGenerationRequest,
  LegacyVideoProviderProtocol,
  LegacyVideoTaskRoutingSnapshot,
} from '../legacy/retired/videoProviderProtocol'
import type {
  VideoOperationParameters,
  VideoContentItem,
  VideoGenerationMode,
  VideoProviderType,
  VideoRatio,
  VideoResolution,
  VideoTool,
} from './videoGenerationPrimitives'

export type {
  LegacyVideoGenerationRequest,
  LegacyVideoProviderProtocol,
  LegacyVideoTaskRoutingSnapshot,
  LegacyVideoTaskSnapshot,
} from '../legacy/retired/videoProviderProtocol'
export type {
  VideoOperationParameters,
  VideoOperationAttachment,
  VideoPrimarySourceIdentity,
  AudioReferenceContentItem,
  VideoContentItem,
  VideoContentRole,
  VideoGenerationMode,
  VideoImageContentItem,
  VideoProviderType,
  VideoRatio,
  VideoReferenceContentItem,
  VideoResolution,
  VideoTextContentItem,
  VideoTool,
} from './videoGenerationPrimitives'

/** The only active adapters accepted by V5 video configuration. */
export type VideoAdapterId = 'volcengine.seedance' | 'hoodmagic.seedance' | 'minimax.h3' | 'bailian.wan' | 'kling.video' | 'google.video' | 'moyu.video'

export const ACTIVE_VIDEO_ADAPTER_IDS = Object.freeze([
  'volcengine.seedance',
  'hoodmagic.seedance',
  'minimax.h3',
  'bailian.wan',
  'kling.video',
  'google.video',
  'moyu.video',
] as const satisfies readonly VideoAdapterId[])

export type VideoAdapterContractVersion = 1

export type VideoAdapterRuntimeBinding<TAdapterId extends VideoAdapterId = VideoAdapterId> = Readonly<{
  providerConnectionId: string
  adapterId: TAdapterId
  contractVersion: VideoAdapterContractVersion
}>

/** @deprecated V4 compatibility alias for historical parsing only. */
export type VideoProviderProtocol = LegacyVideoProviderProtocol

export type InternalVideoProviderType = VideoProviderType | 'mock'

export type VideoTokenEstimatePolicy = {
  formulaVersion: 'volcengine-video-token-v1'
  denominator: 1024
  supportedOutputSizes: Record<string, { width: number; height: number }>
  defaultFramesPerSecond?: number
  draft?: {
    noAudioFactor: 0.7
    audioFactor: 0.6
  }
  minimumFloorRequiredWhenInputVideo: boolean
  minimumFloors: Array<{
    sizeKey: string
    outputDurationSeconds: number
    tokens: number
  }>
}

export type VideoTokenEstimateSnapshot = {
  policy?: VideoTokenEstimatePolicy
  draftMode: 'off' | 'no_audio' | 'audio'
  inputVideoDurationSeconds?: number
  outputVideoDurationSeconds?: number
  outputWidth?: number
  outputHeight?: number
  framesPerSecond?: number
  minimumFloorRequired: boolean
  minimumTokenFloor?: number
}

export type VideoTokenEstimateSnapshotBuildInput = Readonly<{
  policy?: VideoTokenEstimatePolicy
  resolution: VideoResolution
  ratio: VideoRatio
  outputDurationSeconds?: number
  hasInputVideo: boolean
  inputVideoDurationSeconds?: number
  framesPerSecond?: number
}>

const cloneTokenEstimatePolicy = (policy: VideoTokenEstimatePolicy): VideoTokenEstimatePolicy => ({
  formulaVersion: 'volcengine-video-token-v1',
  denominator: 1024,
  supportedOutputSizes: Object.fromEntries(
    Object.entries(policy.supportedOutputSizes).map(([key, size]) => [key, { width: size.width, height: size.height }]),
  ),
  ...(policy.defaultFramesPerSecond !== undefined ? { defaultFramesPerSecond: policy.defaultFramesPerSecond } : {}),
  ...(policy.draft ? { draft: { noAudioFactor: 0.7, audioFactor: 0.6 } as const } : {}),
  minimumFloorRequiredWhenInputVideo: policy.minimumFloorRequiredWhenInputVideo,
  minimumFloors: policy.minimumFloors.map((floor) => ({ ...floor })),
})

export const createVideoTokenEstimateSnapshot = (
  input: VideoTokenEstimateSnapshotBuildInput,
): VideoTokenEstimateSnapshot => {
  if (!input.policy) {
    return { draftMode: 'off', minimumFloorRequired: false }
  }

  const policy = cloneTokenEstimatePolicy(input.policy)
  const sizeKey = `${input.resolution}:${input.ratio}`
  const size = policy.supportedOutputSizes[sizeKey]
  const outputVideoDurationSeconds =
    typeof input.outputDurationSeconds === 'number' &&
    Number.isFinite(input.outputDurationSeconds) &&
    input.outputDurationSeconds > 0
      ? input.outputDurationSeconds
      : undefined
  const framesPerSecond =
    typeof input.framesPerSecond === 'number' && Number.isFinite(input.framesPerSecond) && input.framesPerSecond > 0
      ? input.framesPerSecond
      : typeof policy.defaultFramesPerSecond === 'number' &&
          Number.isFinite(policy.defaultFramesPerSecond) &&
          policy.defaultFramesPerSecond > 0
        ? policy.defaultFramesPerSecond
        : undefined
  const inputVideoDurationSeconds =
    input.hasInputVideo &&
    typeof input.inputVideoDurationSeconds === 'number' &&
    Number.isFinite(input.inputVideoDurationSeconds) &&
    input.inputVideoDurationSeconds >= 0
      ? input.inputVideoDurationSeconds
      : undefined
  const minimumFloorRequired = input.hasInputVideo && policy.minimumFloorRequiredWhenInputVideo
  const minimumTokenFloor =
    minimumFloorRequired && outputVideoDurationSeconds !== undefined
      ? policy.minimumFloors.find(
          (floor) => floor.sizeKey === sizeKey && floor.outputDurationSeconds === outputVideoDurationSeconds,
        )?.tokens
      : undefined

  return {
    policy,
    draftMode: 'off',
    ...(inputVideoDurationSeconds !== undefined ? { inputVideoDurationSeconds } : {}),
    ...(outputVideoDurationSeconds !== undefined ? { outputVideoDurationSeconds } : {}),
    ...(size ? { outputWidth: size.width, outputHeight: size.height } : {}),
    ...(framesPerSecond !== undefined ? { framesPerSecond } : {}),
    minimumFloorRequired,
    ...(minimumTokenFloor !== undefined ? { minimumTokenFloor } : {}),
  }
}

export type VideoTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired' | 'unknown'

export type VideoLocalSaveStatus = 'pending' | 'saved' | 'failed'

export type VideoTaskUsage = {
  totalTokens?: number
  completionTokens?: number
  toolUsage?: {
    webSearch?: number
  }
}

export type VideoTaskError = {
  code?: string
  message: string
  type?: string
}

export type VideoTaskOrigin =
  | { kind: 'quick_generate'; conversationId?: string }
  | { kind: 'workflow'; projectId: string; workflowId: string; nodeId: string; runId: string }

export type ActiveVideoTaskRoutingSnapshot = VideoAdapterRuntimeBinding & {
  providerProfileId: string
  upstreamModel: string
}

/** @deprecated V4 routing snapshots are retained solely for historical task parsing. */
export type VideoTaskRoutingSnapshot = LegacyVideoTaskRoutingSnapshot

export type ProviderResponseMapping = {
  providerTaskIdField: 'task_id' | 'id'
  requestContentLocation: 'metadata.content' | 'content'
  resultVideoUrlPath: 'data.data.content.video_url' | 'content.video_url'
  statusFamily: 'hoodmagic' | 'volcengine'
}

export type VideoModelProviderScope = VideoProviderType | 'both'

export type VideoModelConfig = {
  id: string
  label?: string
  provider: VideoModelProviderScope
  /** Catalog capabilities preserved when adapting a dynamic model to the legacy provider shape. */
  supportedResolutions?: VideoResolution[]
  supportedRatios?: VideoRatio[]
  supports1080p: boolean
  supportsSeed?: boolean
  supportsWatermark?: boolean
  supportsCameraFixed?: boolean
  supportsAudio?: boolean
  supportsWebSearch: boolean
  supportsReturnLastFrame: boolean
  /** Optional for persisted legacy configurations; explicit false blocks the mode. */
  supportsOmniReference?: boolean
  /** Optional for persisted legacy configurations; explicit false blocks the mode. */
  supportsFirstFrame?: boolean
  /** Optional for persisted legacy configurations; explicit false blocks the mode. */
  supportsFirstLastFrame?: boolean
  durationMin: number
  durationMax: number
  allowSmartDuration: boolean
  tokenEstimatePolicy?: VideoTokenEstimatePolicy
}

export type VideoProviderConfig = {
  /** Main-only declared transport and stable connection scope. */
  transportContract?: 'third-party-video-v1' | 'moyu-video-v1' | undefined
  routingScope?: string
  provider: VideoProviderType
  baseUrl: string
  apiKey: string
  defaultModel: string
  defaultResolution: VideoResolution
  defaultRatio: VideoRatio
  defaultDuration: number
  generateAudio: boolean
  enableWebSearch: boolean
  downloadDirectory?: string
  models: VideoModelConfig[]
}

export type ActiveVideoGenerationRequest = VideoOperationParameters & {
  modelConfigId: string
  conversationId?: string
  model: string
  prompt: string
  mode: VideoGenerationMode
  content: VideoContentItem[]
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  seed?: number
  watermark?: boolean
  returnLastFrame?: boolean
  tools?: VideoTool[]
  callbackUrl?: string
}

/**
 * Public V5 intent contains only model identity and generation intent. Main
 * resolves provider connection, adapter, contract, endpoint, and credentials.
 * The optional provider field exists only so historical Run/task documents can
 * remain readable; new Renderer submission must omit it.
 */
export type VideoGenerationRequest = VideoOperationParameters & Omit<LegacyVideoGenerationRequest, 'provider'> & {
  officialAssetReferences?: readonly import('./videoGenerationPrimitives').OfficialAssetReference[]
  /** Main-resolved transport only; caller supplied values are rejected by both Main entrypoints. */
  providerAttachments?: readonly Readonly<{ type: 'file' | 'link'; url: string }>[]
  provider?: VideoProviderType
}

export type VideoTask = {
  id: string
  hidden?: boolean
  conversationId?: string
  origin?: VideoTaskOrigin
  provider: VideoProviderType
  /** Identity-only V5 routing fields for catalog-backed video tasks. */
  providerProfileId?: string
  providerConnectionId?: string
  adapterId?: VideoAdapterId
  contractVersion?: VideoAdapterContractVersion
  /** @deprecated V4 task fields remain readable for existing local history. */
  providerBaseUrl?: string
  /** @deprecated V4 task fields remain readable for existing local history. */
  protocol?: LegacyVideoProviderProtocol
  upstreamModel?: string
  modelConfigId?: string
  providerTaskId?: string
  status: VideoTaskStatus
  rawStatus?: string
  model: string
  prompt?: string
  mode?: VideoGenerationMode
  request?: VideoGenerationRequest
  /** Main-only accepted recipe, frozen before provider transport; removed from all Renderer projections. */
  acceptedRecipe?: import('../../videoTaskAcceptedRecipe').VideoTaskAcceptedRecipe
  progress?: string
  videoUrl?: string
  /** Ephemeral, Main-only Google output. Never persisted or projected to Renderer. */
  videoBase64?: string
  videoMimeType?: 'video/mp4'
  lastFrameUrl?: string
  usage?: VideoTaskUsage
  tokenEstimateSnapshot?: VideoTokenEstimateSnapshot
  error?: VideoTaskError
  createdAt: string
  updatedAt: string
  completedAt?: string
  localFilePath?: string
  localFileUrl?: string
  /** Main-inspected duration of the saved output video track, never the requested duration. */
  outputDurationSeconds?: number
  localSaveStatus?: VideoLocalSaveStatus
  localSaveError?: VideoTaskError
  raw?: unknown
}

export type VideoTaskEvent = {
  type: 'created' | 'updated' | 'deleted'
  task: VideoTask
}

export type VideoTaskEventCallback = (event: VideoTaskEvent) => void

export type VideoTaskListFilter = {
  status?: VideoTaskStatus
  model?: string
  taskIds?: string[]
  pageNumber?: number
  pageSize?: number
}
