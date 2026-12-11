import type { AudioAssetAdoptionMaterializer } from '../features/generation/audio/AudioAssetAdoptionMaterializer'
import {
  type CanvasAssetIntegrityResolver,
  type CanvasAssetVerifiedFactsStore,
  createMainCanvasAssetAdoptionService,
} from '../features/generation/canvas/CanvasGenerationComposition'
import { resolveGenerationCatalogCapability } from '../features/generation/GenerationCatalogCapabilityResolver'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'

import { CanvasAudioMaterialMentionService } from './CanvasAudioMaterialMentionService'
import { CreateCanvasGenerationNodeFromMaterial } from './CreateCanvasGenerationNodeFromMaterial'
import { registerCanvasAudioMaterialMentionIpc } from './registerCanvasAudioMaterialMentionIpc'
import type { WorkflowRuntimeSenderTrustPolicy } from './WorkflowRuntimeSenderTrust'
import type { WorkflowRepository } from './workflowRepository'

export const registerCanvasAudioMaterialMentionComposition = (
  dependencies: Readonly<{
    generationHost: GenerationRuntimeHost
    getAsset: (assetId: string) => Promise<import('@hoodmagic/video-core').AssetItem>
    getRuntimeCatalog: () => Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
    getWorkflow: (workflowId: string) => Promise<import('@hoodmagic/video-core').WorkflowDocument>
    isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
    workflows: WorkflowRepository
    canvasAssetFacts: CanvasAssetVerifiedFactsStore
    canvasAssetIntegrityResolver: CanvasAssetIntegrityResolver
    audioAssetAdoptionMaterializer: AudioAssetAdoptionMaterializer
  }>,
): void => {
  registerCanvasAudioMaterialMentionIpc({
    service: new CanvasAudioMaterialMentionService({
      getWorkflow: dependencies.getWorkflow,
      applyCanvasCommand: (command) => dependencies.workflows.applyCanvasCommand(command),
      getSelection: (workflowId, nodeId) => dependencies.generationHost.queries.getSelection(workflowId, nodeId),
      resolveCatalogCapability: async (node) =>
        resolveGenerationCatalogCapability(node, await dependencies.getRuntimeCatalog()),
      resolveAssetMediaKind: async ({ assetId }) => {
        const asset = await dependencies.getAsset(assetId).catch(() => undefined)
        if (asset?.status !== 'Active') return undefined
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
          generationHost: dependencies.generationHost,
          workflows: dependencies.workflows,
        }),
      }),
    }),
    isTrustedRenderer: dependencies.isTrustedRenderer,
  })
}
