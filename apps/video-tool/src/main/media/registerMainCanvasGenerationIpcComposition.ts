import { join } from 'node:path'

import { CanvasAssetIntegrityResolver } from '../features/generation/canvas/CanvasAssetIntegrityResolver'
import type { CanvasAssetVerifiedFactsStore } from '../features/generation/canvas/CanvasAssetVerifiedFacts'
import { createMainCanvasAssetVerifiedFactsStore } from '../features/generation/canvas/CanvasAssetVerifiedFacts'
import { createMainTrustedRemoteAssetIdentityResolver } from '../features/generation/canvas/TrustedRemoteAssetIdentityResolver'
import type { TextGenerationRuntime } from '../features/generation/text/TextGenerationRuntime'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'

import { registerCanvasGenerationIpc } from './registerCanvasGenerationIpc'
import {
  registerMainCanvasNodeGenerationIpc,
  registerMainCanvasRuntimeViewsIpc,
} from './registerCanvasNodeGenerationComposition'

export { registerImageGenerationIpc, registerTextGenerationIpc } from './registerCanvasGenerationIpc'

export const createMainCanvasAssetIntegrityComposition = (
  dependencies: Readonly<{
    dataStore: import('../videoToolDataStore').VideoToolDataStore
    localAssetDirectory: string
    prepareRegisteredLocalAsset?: (asset: import('@hoodmagic/video-core').AssetItem) => Promise<import('@hoodmagic/video-core').AssetItem>
    objectStorage: import('../services/objectStorage/objectStorageService').ObjectStorageService
    resolveObjectStorageConfig: (
      asset?: import('@hoodmagic/video-core').AssetItem,
    ) => Promise<import('@hoodmagic/video-core').ObjectStorageConfig>
    temporaryRootDirectory: string
    downloadImage?: typeof import('../images/safeRemoteImageDownload').downloadSafeRemoteImage
  }>,
): Readonly<{
  canvasAssetFacts: CanvasAssetVerifiedFactsStore
  canvasAssetIntegrityResolver: CanvasAssetIntegrityResolver
}> => {
  const canvasAssetFacts = createMainCanvasAssetVerifiedFactsStore(dependencies.dataStore)
  return Object.freeze({
    canvasAssetFacts,
    canvasAssetIntegrityResolver: new CanvasAssetIntegrityResolver({
      assets: canvasAssetFacts,
      localAssetDirectory: dependencies.localAssetDirectory,
      ...(dependencies.prepareRegisteredLocalAsset ? { prepareRegisteredLocalAsset: dependencies.prepareRegisteredLocalAsset } : {}),
      remoteAssetIdentityResolver: createMainTrustedRemoteAssetIdentityResolver({
        assets: canvasAssetFacts,
        objectStorage: dependencies.objectStorage,
        resolveObjectStorageConfig: dependencies.resolveObjectStorageConfig,
        temporaryDirectory: join(dependencies.temporaryRootDirectory, 'canvas-asset-identity'),
        ...(dependencies.downloadImage ? { downloadImage: dependencies.downloadImage } : {}),
      }),
    }),
  })
}

export const registerMainCanvasGenerationIpc = (
  dependencies: Readonly<{
    storyboard?: import('../features/generation/canvas/CanvasStoryboardInputService').CanvasStoryboardDependencies
    hasUnsavedAnnotations?(workflowId: string, nodeId: string): boolean
    textRuntime: TextGenerationRuntime
    audioRuntime: import('../features/generation/audio/AudioGenerationRuntime').AudioGenerationRuntime
    imageRuntime: import('../features/generation/image/ImageGenerationRuntime').ImageGenerationRuntime
    videoRuntime: import('../features/generation/video/VideoGenerationRuntime').VideoGenerationRuntime
    onDeprecatedInvocation: () => void
    getGenerationRuntimeHost: () => import('../features/generation/GenerationRuntimeHost').GenerationRuntimeHost
    getWorkflow: (workflowId: string, targetNodeId?: string) => Promise<import('@hoodmagic/video-core').WorkflowDocument>
    resolveImportedReferenceIdentity?: ConstructorParameters<
      typeof import('../workflows/CanvasVideoMaterialMentionService').CanvasVideoMaterialMentionService
    >[0]['resolveImportedReferenceIdentity']
    getAsset: (assetId: string) => Promise<import('@hoodmagic/video-core').AssetItem>
    resolveImageAsset: (
      assetId: string,
    ) => Promise<
      import('../features/generation/image/ImageGenerationRequestPreparer').AuthoritativeImageAssetInput | undefined
    >
    resolveManagedImageInput: (
      contentHash: string,
    ) => Promise<import('../features/generation/image/ManagedImageInputStore').ManagedImageInputContent>
    getLegacyImageArtifact: (artifactId: string) => Promise<import('@hoodmagic/image-core').ImageArtifact | undefined>
    getLegacyImageRun: (workflowId: string, runId: string) => Promise<import('@hoodmagic/video-core').WorkflowNodeRun>
    workflows: import('../workflows/workflowRepository').WorkflowRepository
    canvasAssetFacts: CanvasAssetVerifiedFactsStore
    canvasAssetIntegrityResolver: CanvasAssetIntegrityResolver
    audioAssetAdoptionMaterializer: import('../features/generation/audio/AudioAssetAdoptionMaterializer').AudioAssetAdoptionMaterializer
    getRuntimeCatalog: () => Promise<
      import('./mediaConfigurationV5Service').ProviderConfigurationV5RuntimeCatalogPublicDto
    >
    isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
  }>,
 ) => {
  registerCanvasGenerationIpc({
    textRuntime: dependencies.textRuntime,
    onDeprecatedInvocation: dependencies.onDeprecatedInvocation,
  })
  const services = registerMainCanvasNodeGenerationIpc({
    ...(dependencies.storyboard ? { storyboard: dependencies.storyboard } : {}),
    ...(dependencies.hasUnsavedAnnotations ? { hasUnsavedAnnotations: dependencies.hasUnsavedAnnotations } : {}),
    audioRuntime: dependencies.audioRuntime,
    textRuntime: dependencies.textRuntime,
    getGenerationRuntimeHost: dependencies.getGenerationRuntimeHost,
    getWorkflow: dependencies.getWorkflow,
    ...(dependencies.resolveImportedReferenceIdentity
      ? { resolveImportedReferenceIdentity: dependencies.resolveImportedReferenceIdentity } : {}),
    getAsset: dependencies.getAsset,
    resolveImageAsset: dependencies.resolveImageAsset,
    resolveManagedImageInput: dependencies.resolveManagedImageInput,
    getLegacyImageArtifact: dependencies.getLegacyImageArtifact,
    getLegacyImageRun: dependencies.getLegacyImageRun,
    workflows: dependencies.workflows,
    canvasAssetFacts: dependencies.canvasAssetFacts,
    canvasAssetIntegrityResolver: dependencies.canvasAssetIntegrityResolver,
    audioAssetAdoptionMaterializer: dependencies.audioAssetAdoptionMaterializer,
    getRuntimeCatalog: dependencies.getRuntimeCatalog,
    isTrustedRenderer: dependencies.isTrustedRenderer,
  })
  registerMainCanvasRuntimeViewsIpc({
    textRuntime: dependencies.textRuntime,
    imageRuntime: dependencies.imageRuntime,
    videoRuntime: dependencies.videoRuntime,
    isTrustedRenderer: dependencies.isTrustedRenderer,
  })
  return services
}
