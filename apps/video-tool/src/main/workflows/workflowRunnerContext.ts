import { randomUUID } from 'node:crypto'
import type { AssetItem } from '@hoodmagic/video-core'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkflowRepository } from './workflowRepository'
import type { WorkflowRunnerOptions, WorkflowTaskCoordinator } from './workflowRunnerContracts'
import { WorkflowRunnerInFlightRegistry } from './workflowRunnerInFlightRegistry'
import { type RemoteVideoReferenceProbe, workflowRemoteReferenceProbe } from './workflowRunnerRuntime'

export { WorkflowRunNotFoundError } from './workflowRepository'

export interface WorkflowRunnerContext {
  readonly repository: WorkflowRepository
  readonly dataStore: VideoToolDataStore
  readonly coordinator: WorkflowTaskCoordinator
  readonly getAsset: (assetId: string) => Promise<AssetItem>
  readonly remoteVideoReferenceProbe: RemoteVideoReferenceProbe
  readonly createRunId: () => string
  readonly now: () => string
  readonly imageCoordinator: WorkflowRunnerOptions['imageCoordinator']
  readonly imageStagingService: WorkflowRunnerOptions['imageStagingService']
  readonly getImageArtifact: WorkflowRunnerOptions['getImageArtifact']
  readonly imageDownload: WorkflowRunnerOptions['downloadSafeRemoteImage']
  readonly imageValidate: WorkflowRunnerOptions['validateImageBinary']
  readonly imageArtifactReferenceResolver: WorkflowRunnerOptions['imageArtifactReferenceResolver']
  readonly resolveVideoGenerationConfig: WorkflowRunnerOptions['resolveVideoGenerationConfig']
  readonly resolveDefaultVideoGenerationConfig: WorkflowRunnerOptions['resolveDefaultVideoGenerationConfig']
  readonly resolveVideoRoutingConfig: WorkflowRunnerOptions['resolveVideoRoutingConfig']
  readonly resolveLegacyVideoConfig: WorkflowRunnerOptions['resolveLegacyVideoConfig']
  readonly resolveActiveText: NonNullable<WorkflowRunnerOptions['resolveActiveText']>
  readonly generationImageQueries: WorkflowRunnerOptions['generationImageQueries']
  readonly generationAudioQueries: WorkflowRunnerOptions['generationAudioQueries']
  readonly generationArtifactTransport: WorkflowRunnerOptions['generationArtifactTransport']
  readonly legacyImageWritesEnabled: boolean
  readonly legacyVideoWritesEnabled: boolean
  readonly inFlight: WorkflowRunnerInFlightRegistry
}

export function createWorkflowRunnerContext(options: WorkflowRunnerOptions): WorkflowRunnerContext {
  return {
    repository: options.repository,
    dataStore: options.dataStore,
    coordinator: options.coordinator,
    getAsset: options.getLocalAsset ?? (async assetId => {
      const asset = (await options.dataStore.read()).assetCache.items.find(item => item.id === assetId)
      if (!asset) throw new Error('素材已丢失，请重新上传')
      if (asset.libraryKind === 'virtual_human' || asset.assetUrl.startsWith('asset://')) throw new Error('model_protocol_retired')
      return structuredClone(asset)
    }),
    remoteVideoReferenceProbe: options.remoteVideoReferenceProbe ?? workflowRemoteReferenceProbe,
    createRunId: options.createRunId ?? randomUUID,
    now: options.now ?? (() => new Date().toISOString()),
    imageCoordinator: options.imageCoordinator,
    imageStagingService: options.imageStagingService,
    getImageArtifact: options.getImageArtifact,
    imageDownload: options.downloadSafeRemoteImage,
    imageValidate: options.validateImageBinary,
    imageArtifactReferenceResolver: options.imageArtifactReferenceResolver,
    resolveVideoGenerationConfig: options.resolveVideoGenerationConfig,
    resolveDefaultVideoGenerationConfig: options.resolveDefaultVideoGenerationConfig,
    resolveVideoRoutingConfig: options.resolveVideoRoutingConfig,
    resolveLegacyVideoConfig: options.resolveLegacyVideoConfig,
    resolveActiveText: options.resolveActiveText ?? (async () => undefined),
    generationImageQueries: options.generationImageQueries,
    generationAudioQueries: options.generationAudioQueries,
    generationArtifactTransport: options.generationArtifactTransport,
    legacyImageWritesEnabled: options.legacyImageWritesEnabled ?? false,
    legacyVideoWritesEnabled: options.legacyVideoWritesEnabled ?? false,
    inFlight: new WorkflowRunnerInFlightRegistry(),
  }
}
