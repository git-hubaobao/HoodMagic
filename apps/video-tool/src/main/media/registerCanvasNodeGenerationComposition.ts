import {
  type CanvasAssetIntegrityResolver,
  type CanvasAssetVerifiedFactsStore,
  CanvasGenerationApplicationService,
  CanvasGenerationBindingResolver,
  CanvasGenerationPreflightService,
  CanvasImageInvocationBindingResolver,
  createMainCanvasAssetAdoptionService,
  type GenerationRuntimeHost,
} from '../features/generation/canvas/CanvasGenerationComposition'
import { CanvasRuntimeViewsService } from '../features/generation/canvas/CanvasRuntimeViewsService'
import { CanvasStoryboardCreationService } from '../features/generation/canvas/CanvasStoryboardCreationService'
import { CanvasStoryboardCommandService } from '../features/generation/canvas/CanvasStoryboardCommandService'
import { createCanvasStoryboardPurgeGuard } from '../features/generation/canvas/CanvasStoryboardPurgeGuard'
import { createStoryboardAdditionalReferenceResolver } from '../features/generation/canvas/CanvasStoryboardAdditionalReferences'
import {
  type CanvasStoryboardDependencies,
  CanvasStoryboardInputService,
} from '../features/generation/canvas/CanvasStoryboardInputService'
import { registerCanvasNodeGenerationIpc } from '../features/generation/canvas/registerCanvasNodeGenerationIpc'
import { registerCanvasRuntimeViewsIpc } from '../features/generation/canvas/registerCanvasRuntimeViewsIpc'
import { resolveGenerationCatalogCapability } from '../features/generation/GenerationCatalogCapabilityResolver'
import type { ImageGenerationRuntime } from '../features/generation/image/ImageGenerationRuntime'
import type { TextGenerationRuntime } from '../features/generation/text/TextGenerationRuntime'
import type { VideoGenerationRuntime } from '../features/generation/video/VideoGenerationRuntime'
import { CreateCanvasGenerationNodeFromMaterial } from '../workflows/CreateCanvasGenerationNodeFromMaterial'
import { registerCanvasAudioMaterialMentionComposition } from '../workflows/canvasAudioMaterialMentionComposition'
import {
  CanvasVideoMaterialMentionService,
  registerCanvasVideoMaterialMentionIpc,
} from '../workflows/canvasVideoMaterialMentionComposition'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'

type ImageInvocationBindingDependencies = ConstructorParameters<typeof CanvasImageInvocationBindingResolver>[0]
type ImportedMentionIdentityResolver = ConstructorParameters<
  typeof CanvasVideoMaterialMentionService
>[0]['resolveImportedReferenceIdentity']

export const registerMainCanvasNodeGenerationIpc = (
  dependencies: Readonly<{
    storyboard?: CanvasStoryboardDependencies
    hasUnsavedAnnotations?(workflowId: string, nodeId: string): boolean
    textRuntime: TextGenerationRuntime
    audioRuntime: import('../features/generation/audio/AudioGenerationRuntime').AudioGenerationRuntime
    getGenerationRuntimeHost: () => GenerationRuntimeHost
    getWorkflow: (workflowId: string) => Promise<import('@hoodmagic/video-core').WorkflowDocument>
    resolveImportedReferenceIdentity?: ImportedMentionIdentityResolver
    getAsset: (assetId: string) => Promise<import('@hoodmagic/video-core').AssetItem>
    resolveImageAsset: ImageInvocationBindingDependencies['resolveAsset']
    resolveManagedImageInput: ImageInvocationBindingDependencies['resolveManagedInput']
    getLegacyImageArtifact: ImageInvocationBindingDependencies['getLegacyArtifact']
    getLegacyImageRun: ImageInvocationBindingDependencies['getLegacyRun']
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
  const generationHost = dependencies.getGenerationRuntimeHost()
  const bindings = new CanvasGenerationBindingResolver({
    queries: generationHost.queries,
    resolveTextArtifact: generationHost.resolveTextArtifact,
    getAsset: dependencies.getAsset,
    normalizeUploadedArtifact: (artifact, asset) => generationHost.normalizeUploadedAssetArtifact(artifact, asset),
  })
  const storyboard = dependencies.storyboard
    ? dependencies.storyboard.inputService ?? new CanvasStoryboardInputService(dependencies.storyboard, async (node) =>
        resolveGenerationCatalogCapability(node, await dependencies.getRuntimeCatalog()),
      )
    : undefined
  if (storyboard && dependencies.storyboard) {
    storyboard.registerAdditionalReferences(createStoryboardAdditionalReferenceResolver(bindings,dependencies.getAsset,(ref,asset)=>dependencies.storyboard!.runtime.freezeCanvasReference(ref,asset)))
    const runtime = dependencies.storyboard.runtime
    runtime.registerCanvasBookPurgeGuard(createCanvasStoryboardPurgeGuard({readData:()=>runtime.readStoryboardWorkspaceData(),workflows:dependencies.workflows}))
    runtime.registerCleanup(
      dependencies.workflows.observeDocuments((workflow, workflowId) => {
        if (workflow) runtime.dependencies.updateWorkflow(workflow)
        else runtime.dependencies.removeWorkflow(workflowId)
      }),
    )
    if (!dependencies.storyboard.inputService) generationHost.registerStoryboardSnapshotValidator(storyboard.validateRun)
    const commands = new CanvasStoryboardCommandService({
      queries: generationHost.queries,
      inputs: storyboard,
      workflows: dependencies.workflows,
      resolveCanvasWorkspace: dependencies.storyboard.resolveCanvasWorkspace,
      defaultVideoModelConfigId: async () => (await dependencies.getRuntimeCatalog()).defaults.defaultVideoModelId,
    })
    const creation = new CanvasStoryboardCreationService({
      store: dependencies.storyboard.store,
      documents: runtime.documents,
      workflows: dependencies.workflows,
      resolveCanvasWorkspace: dependencies.storyboard.resolveCanvasWorkspace,
    })
    runtime.registerCleanup(dependencies.workflows.registerCanvasPublicationRecovery(creation.recoverBeforeMutation))
    runtime.registerCanvasRecovery(creation.initialize)
    dependencies.storyboard.runtime.registerCanvasApi({
      createStoryboardOnCanvas: creation.create,
      addStoryboardToCanvas: commands.addStoryboardToCanvas,
      detachStoryboardInput: commands.detachStoryboardInput,
      previewCanvasStoryboardInput: commands.previewCanvasStoryboardInput,
      listCanvasStoryboardSnapshots: commands.listCanvasStoryboardSnapshots,
    })
  }
  const preflight = new CanvasGenerationPreflightService({
    ...(storyboard ? { storyboard } : {}),
    getWorkflow: dependencies.getWorkflow,
    resolveCatalogCapability: async (node) =>
      resolveGenerationCatalogCapability(node, await dependencies.getRuntimeCatalog()),
    bindings,
    imageInvocationBindings: new CanvasImageInvocationBindingResolver({
      queries: generationHost.queries,
      resolveAsset: dependencies.resolveImageAsset,
      resolveManagedInput: dependencies.resolveManagedImageInput,
      getLegacyArtifact: dependencies.getLegacyImageArtifact,
      getLegacyRun: dependencies.getLegacyImageRun,
    }),
    resolveStaticAssetContentIdentity: async ({ assetId }) => {
      const asset = await dependencies.getAsset(assetId).catch(() => undefined)
      return asset?.status === 'Active' &&
        typeof asset.contentHash === 'string' &&
        /^[a-f0-9]{64}$/u.test(asset.contentHash)
        ? `sha256:${asset.contentHash}`
        : undefined
    },
    resolveAssetMediaKind: async ({ assetId }) => {
      const asset = await dependencies.getAsset(assetId).catch(() => undefined)
      if (
        asset?.status !== 'Active' ||
        typeof asset.contentHash !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(asset.contentHash)
      ) {
        return undefined
      }
      return asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : 'audio'
    },
  })
  const application = new CanvasGenerationApplicationService({
    ...(dependencies.hasUnsavedAnnotations ? { hasUnsavedAnnotations: dependencies.hasUnsavedAnnotations } : {}),
    preflight,
    generationHost,
    textRuntime: dependencies.textRuntime,
  })
  dependencies.audioRuntime.registerCoverPreflight((identity, purpose) => preflight.preflight(identity, purpose))
  dependencies.audioRuntime.registerCanvasStart((identity) => application.start(identity))
  dependencies.textRuntime.registerCanvasStart((identity) =>
    application.start({
      commandId: identity.commandId,
      workflowId: identity.workflowId,
      nodeId: identity.nodeId,
      expectedWorkflowRevision: identity.expectedNodeRevision,
    }),
  )
  const assetAdoption = createMainCanvasAssetAdoptionService({
      assets: {
        getAsset: dependencies.getAsset,
        persistVerifiedFacts: dependencies.canvasAssetFacts.persistVerifiedFacts,
      },
      assetIntegrityResolver: dependencies.canvasAssetIntegrityResolver,
      audioAssetAdoptionMaterializer: dependencies.audioAssetAdoptionMaterializer,
      generationHost,
      workflows: dependencies.workflows,
    })
  registerCanvasNodeGenerationIpc({
    application,
    assetAdoption,
    isTrustedRenderer: dependencies.isTrustedRenderer,
  })
  registerCanvasVideoMaterialMentionIpc({
    service: new CanvasVideoMaterialMentionService({
      getWorkflow: dependencies.getWorkflow,
      applyCanvasCommand: (command) => dependencies.workflows.applyCanvasCommand(command),
      getSelection: (workflowId, nodeId) => generationHost.queries.getSelection(workflowId, nodeId),
      ...(dependencies.resolveImportedReferenceIdentity
        ? { resolveImportedReferenceIdentity: dependencies.resolveImportedReferenceIdentity }
        : {}),
      resolveCatalogCapability: async (node) =>
        resolveGenerationCatalogCapability(node, await dependencies.getRuntimeCatalog()),
      resolveAssetMediaKind: async ({ assetId }) => {
        const asset = await dependencies.getAsset(assetId).catch(() => undefined)
        if (
          asset?.status !== 'Active' ||
          typeof asset.contentHash !== 'string' ||
          !/^[a-f0-9]{64}$/u.test(asset.contentHash)
        ) {
          return undefined
        }
        return asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : 'audio'
      },
      createCanvasGenerationNodeFromMaterial: new CreateCanvasGenerationNodeFromMaterial({
        getAsset: dependencies.getAsset,
        getTextLibraryItem: async () => undefined,
        getWorkflow: (workflowId) => dependencies.workflows.getWorkflow(workflowId),
        applyCanvasCommand: (command) => dependencies.workflows.applyCanvasCommand(command),
        assetAdoption: createMainCanvasAssetAdoptionService({
          assets: {
            getAsset: dependencies.getAsset,
            persistVerifiedFacts: dependencies.canvasAssetFacts.persistVerifiedFacts,
          },
          assetIntegrityResolver: dependencies.canvasAssetIntegrityResolver,
          audioAssetAdoptionMaterializer: dependencies.audioAssetAdoptionMaterializer,
          generationHost,
          workflows: dependencies.workflows,
        }),
      }),
    }),
    isTrustedRenderer: dependencies.isTrustedRenderer,
  })
  registerCanvasAudioMaterialMentionComposition({
    audioAssetAdoptionMaterializer: dependencies.audioAssetAdoptionMaterializer,
    canvasAssetFacts: dependencies.canvasAssetFacts,
    canvasAssetIntegrityResolver: dependencies.canvasAssetIntegrityResolver,
    generationHost,
    getAsset: dependencies.getAsset,
    getRuntimeCatalog: dependencies.getRuntimeCatalog,
    getWorkflow: dependencies.getWorkflow,
    isTrustedRenderer: dependencies.isTrustedRenderer,
    workflows: dependencies.workflows,
  })
  return { application, assetAdoption }
}

/** Registers the identity-only Canvas runtime projections beside Canvas generation IPC. */
export const registerMainCanvasRuntimeViewsIpc = (
  dependencies: Readonly<{
    textRuntime: TextGenerationRuntime
    imageRuntime: ImageGenerationRuntime
    videoRuntime: VideoGenerationRuntime
    isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
  }>,
): void => {
  registerCanvasRuntimeViewsIpc({
    service: new CanvasRuntimeViewsService({
      textRuntime: dependencies.textRuntime,
      imageRuntime: dependencies.imageRuntime,
      videoRuntime: dependencies.videoRuntime,
    }),
    isTrustedRenderer: dependencies.isTrustedRenderer,
  })
}
