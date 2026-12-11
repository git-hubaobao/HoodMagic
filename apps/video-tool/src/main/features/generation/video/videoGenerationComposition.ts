import type { VideoAttachmentResolver } from './VideoOperationAttachments'
import type { JsonObject } from '@hoodmagic/generation-core'
import type { ProviderRuntimePolicy, WorkflowDocument } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import {
  type MaterializedVideoArtifactFile,
  VideoArtifactMaterializer,
  type VideoArtifactMaterializerOptions,
} from './VideoArtifactMaterializer'
import { VideoBoundTaskPreparer } from './VideoBoundTaskPreparer'
import { VideoGenerationExecutor } from './VideoGenerationExecutor'
import type { VideoGenerationReferenceResolver } from './VideoGenerationReferences'
import { VideoGenerationRequestPreparer } from './VideoGenerationRequestPreparer'
import { VideoGenerationRuntime } from './VideoGenerationRuntime'
import { DEFAULT_VIDEO_PROVIDER_RUNTIME_POLICY, VideoProviderRuntimeController } from './VideoProviderRuntimeController'
import {
  createVideoProviderRuntimeGateway,
  type VideoProviderGatewayServiceRoute,
  type VideoTaskServicePort,
} from './VideoProviderRuntimeGatewayFactory'

export type VideoGenerationCompositionOptions = Readonly<{
  resolveOfficialPortrait?: import('./OfficialPortraitReferences').OfficialPortraitResolver
  detectFaces?: import('./VideoGenerationRuntime').VideoGenerationRuntimeOptions['detectFaces']
  invalidateFaces?: import('./VideoGenerationRuntime').VideoGenerationRuntimeOptions['invalidateFaces']
  resolveAssetMediaFacts?(assetId: string): Promise<import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts | undefined>
  resolveGenerationArtifactMediaFacts?(artifact: import('@hoodmagic/generation-core').GenerationArtifact): Promise<import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts | undefined>
  resolveAnnotation?: import('./VideoAnnotationPreparation').VideoAnnotationResolver
  resolveAttachments?: VideoAttachmentResolver
  getHost(): GenerationRuntimeHost
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  resolveRuntimeBinding?(modelConfigId: string, mediaKind: 'video'): Promise<MainOnlyResolvedProviderRuntimeBinding>
  /** @deprecated Compatibility surface only; active composition never forwards this V4 resolver. */
  resolveMediaModel?(modelConfigId: string, mediaKind: 'video'): Promise<unknown>
  /** @deprecated Compatibility surface only; active composition never forwards this V4 credential accessor. */
  getMediaProviderCredential?(providerId: string): Promise<unknown>
  getProviderTaskRoutingSnapshot(runId: string): Promise<JsonObject | undefined>
  createTaskService(route: VideoProviderGatewayServiceRoute): VideoTaskServicePort
  references: VideoGenerationReferenceResolver
  artifactDirectory: string
  resultStore?: VideoArtifactMaterializerOptions['resultStore']
  /** Main-only policy shared by every V2 call for a provider profile. */
  providerRuntimePolicy?: ProviderRuntimePolicy
  providerTaskLifetimeMs?: number
  runtimeV2Enabled: boolean
}>

export type VideoGenerationComposition = Readonly<{
  getRuntime(): VideoGenerationRuntime
  registerRuntime(): void
  /** Called after the generation host has drained during Main-process shutdown. */
  dispose(): void
  resolveArtifact(artifactId: string, contentIdentity?: string): Promise<MaterializedVideoArtifactFile | undefined>
}>

/**
 * Main-process composition root for the V2 video executor. Renderer code can
 * obtain only the narrow runtime facade; credentials, routes, task sidecars,
 * temporary provider URLs, and result paths stay below this boundary.
 */
export const createVideoGenerationComposition = (
  options: VideoGenerationCompositionOptions,
): VideoGenerationComposition => {
  let runtime: VideoGenerationRuntime | undefined
  let materializer: VideoArtifactMaterializer | undefined
  let providerRuntimeController: VideoProviderRuntimeController | undefined
  let registered = false

  const getMaterializer = (): VideoArtifactMaterializer => {
    if (!materializer) {
      const materializerOptions = {
        directory: options.artifactDirectory,
        ...(options.resultStore ? { resultStore: options.resultStore } : {}),
      } satisfies VideoArtifactMaterializerOptions
      materializer = new VideoArtifactMaterializer(materializerOptions)
    }
    return materializer
  }

  const getRuntime = (): VideoGenerationRuntime => {
    runtime ??= new VideoGenerationRuntime({
      ...(options.detectFaces ? { detectFaces: options.detectFaces } : {}),
      ...(options.invalidateFaces ? { invalidateFaces: options.invalidateFaces } : {}),
      host: options.getHost(),
      getWorkflow: options.getWorkflow,
      ...(options.resolveAssetMediaFacts ? { resolveAssetMediaFacts: options.resolveAssetMediaFacts } : {}),
      runtimeV2Enabled: options.runtimeV2Enabled,
      ...(options.resolveGenerationArtifactMediaFacts ? { resolveManagedMediaFacts: options.resolveGenerationArtifactMediaFacts } : {}),
      projectDisplayFacts: (artifact) => getMaterializer().projectDisplayFacts(artifact),
    })
    return runtime
  }

  const getProviderRuntimeController = (): VideoProviderRuntimeController => {
    providerRuntimeController ??= new VideoProviderRuntimeController({
      policy: options.providerRuntimePolicy ?? DEFAULT_VIDEO_PROVIDER_RUNTIME_POLICY,
    })
    return providerRuntimeController
  }

  return Object.freeze({
    getRuntime,
    dispose: () => {
      providerRuntimeController?.dispose()
      providerRuntimeController = undefined
    },
    registerRuntime: () => {
      if (registered || !options.runtimeV2Enabled) return
      const host = options.getHost()
      const executor = new VideoGenerationExecutor({
        requestPreparer: new VideoGenerationRequestPreparer({
          ...(options.resolveOfficialPortrait ? { resolveOfficialPortrait: options.resolveOfficialPortrait } : {}),
          ...(options.resolveAnnotation ? { resolveAnnotation: options.resolveAnnotation } : {}),
          ...(options.resolveAttachments ? { resolveAttachments: options.resolveAttachments } : {}),
          ...(options.resolveRuntimeBinding ? { resolveRuntimeBinding: options.resolveRuntimeBinding } : {}),
          resolveMediaModel: options.resolveMediaModel ?? (async () => undefined),
          getMediaProviderCredential: options.getMediaProviderCredential ?? (async () => undefined),
          references: options.references,
        }),
        boundTaskPreparer: new VideoBoundTaskPreparer({
          routingSnapshots: {
            getProviderTaskRoutingSnapshot: options.getProviderTaskRoutingSnapshot,
          },
          resolveRuntimeBinding: async (modelConfigId, mediaKind) => {
            if (!options.resolveRuntimeBinding) {
              throw new Error('V5 video runtime binding is not available to the active runtime.')
            }
            return options.resolveRuntimeBinding(modelConfigId, mediaKind)
          },
        }),
        gateway: createVideoProviderRuntimeGateway({
          controller: getProviderRuntimeController(),
          createTaskService: options.createTaskService,
        }),
        materializer: getMaterializer(),
        getRun: (runId) => host.queries.getRun(runId),
        ...(options.providerTaskLifetimeMs === undefined
          ? {}
          : { providerTaskLifetimeMs: options.providerTaskLifetimeMs }),
      })
      host.registerExecutor(executor)
      host.registerPreRecoveryHook(async () => {
        await getMaterializer().recoverIncompleteTemporaryFiles()
      })
      registered = true
    },
    resolveArtifact: (artifactId, contentIdentity) => getMaterializer().resolveArtifact(artifactId, contentIdentity),
  })
}
