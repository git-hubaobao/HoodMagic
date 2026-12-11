import type {
  CreateImageTaskRequest,
  ImageArtifact,
  ImageTask,
  ImageTaskEvent,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'
import type {
  AssetItem,
  AssetProviderConfig,
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoTask,
  VideoTaskOrigin,
  VideoTaskRoutingSnapshot,
  VideoTokenEstimateSnapshot,
} from '@hoodmagic/video-core'
import type { downloadSafeRemoteImage } from '../images/safeRemoteImageDownload'
import type { validateImageBinary } from '../images/validateImageBinary'
import type { TaskEventBus } from '../taskEventBus'
import type { ResolvedVideoGenerationConfig } from '../videoTaskCoordinator'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkflowRepository } from './workflowRepository'
import type {
  GenerationArtifactTransportPort,
  GenerationAudioQueries,
  RemoteVideoReferenceProbe,
} from './workflowRunnerRuntime'
import type { GenerationImageQueries, ImageArtifactReferenceResolverPort } from './workflowV2ImageReferences'

export type RunWorkflowNodeRequest = {
  workflowId: string
  nodeId: string
  expectedRevision: number
  commandId: string
}

export type RetryWorkflowRunRequest = {
  workflowId: string
  runId: string
  expectedRevision: number
  commandId: string
}

export type CancelWorkflowRunRequest = {
  workflowId: string
  runId: string
}

export type WorkflowTaskCoordinator = {
  createTask: (
    request: VideoGenerationRequest,
    origin: VideoTaskOrigin,
    options?: Readonly<{
      tokenEstimateSnapshot?: VideoTokenEstimateSnapshot
      routingSnapshot?: VideoTaskRoutingSnapshot
    }>,
  ) => Promise<VideoTask>
  cancelTask: (taskId: string) => Promise<VideoTask | undefined>
}

export type WorkflowRunnerOptions = {
  repository: WorkflowRepository
  dataStore: VideoToolDataStore
  coordinator: WorkflowTaskCoordinator
  taskEventBus: TaskEventBus
  /** Main local cache lookup; contains no provider configuration or credentials. */
  getLocalAsset?: (assetId: string) => Promise<AssetItem>
  remoteVideoReferenceProbe?: RemoteVideoReferenceProbe
  createRunId?: () => string
  now?: () => string
  imageCoordinator?: {
    create(request: CreateImageTaskRequest): Promise<ImageTask>
    cancel(taskId: string): Promise<ImageTask | undefined>
    list(): Promise<ImageTask[]>
  }
  imageTaskEventBus?: {
    subscribe(callback: (event: ImageTaskEvent) => void): () => void
  }
  imageStagingService?: {
    stageBytes(input: { name: string; mimeType: string; bytes: Uint8Array }): Promise<StagedImageReferencePublicDto>
    stageArtifact(artifact: ImageArtifact): Promise<StagedImageReferencePublicDto>
    release(referenceIds: readonly string[]): Promise<void>
  }
  getImageArtifact?: (artifactId: string) => Promise<ImageArtifact | undefined>
  downloadSafeRemoteImage?: typeof downloadSafeRemoteImage
  validateImageBinary?: typeof validateImageBinary
  imageArtifactReferenceResolver?: ImageArtifactReferenceResolverPort
  resolveVideoGenerationConfig?: (modelConfigId: string) => Promise<ResolvedVideoGenerationConfig>
  resolveDefaultVideoGenerationConfig?: (capability: 'text-to-video') => Promise<
    | Readonly<{
        modelConfigId: string
        config: ResolvedVideoGenerationConfig
      }>
    | undefined
  >
  resolveVideoRoutingConfig?: (snapshot: VideoTaskRoutingSnapshot) => Promise<VideoProviderConfig>
  resolveLegacyVideoConfig?: (
    provider: VideoGenerationRequest['provider'],
    upstreamModel: string,
  ) => Promise<VideoProviderConfig>
  resolveActiveText?: (workflowId: string, nodeId: string) => Promise<string | undefined>
  generationImageQueries?: GenerationImageQueries
  generationAudioQueries?: GenerationAudioQueries
  generationArtifactTransport?: GenerationArtifactTransportPort
  /**
   * Isolated migration/test harness only. Production composition keeps legacy
   * image projections read-only even when the image V2 availability flag is off.
   */
  legacyImageWritesEnabled?: boolean
  /**
   * Isolated migration/test harness only. Production composition keeps legacy
   * video projections read-only even when the video V2 availability flag is off.
   */
  legacyVideoWritesEnabled?: boolean
}

export type RequiredImageDependencies = {
  coordinator: NonNullable<WorkflowRunnerOptions['imageCoordinator']>
  stagingService: NonNullable<WorkflowRunnerOptions['imageStagingService']>
  getArtifact: NonNullable<WorkflowRunnerOptions['getImageArtifact']>
  download: NonNullable<WorkflowRunnerOptions['downloadSafeRemoteImage']>
  validate: NonNullable<WorkflowRunnerOptions['validateImageBinary']>
}
