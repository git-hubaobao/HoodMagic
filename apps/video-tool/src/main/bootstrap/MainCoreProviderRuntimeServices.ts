import type { ProviderFetch } from '@hoodmagic/provider-adapters'
import {
  createB14PackageTestModelSupportDescriptors,
  createBuiltInModelSupportDescriptors,
  createBuiltInProviderCapabilityRegistryInput,
  createBuiltInProviderTransportBindingResolver,
  createMainProviderGenerationAdapterRegistry,
  createPackageTestModelSupportDescriptors,
  createProviderCapabilityRegistry,
  ModelSupportRegistry,
} from './MainCoreProviderRuntimeRegistryDependencies'
import type {
  MediaConfigurationV5Service,
  ProviderConfigurationV5Catalog,
  VideoToolDataStore,
  WorkflowRepository,
} from './MainCoreProviderRuntimeServiceDependencies'
import {
  CanvasGenerationModelConfigMigrationService,
  createMainProviderModelDiscoveryService,
} from './MainCoreProviderRuntimeServiceDependencies'

type MainCoreProviderRuntimeServicesInput = Readonly<{
  createDefaultCatalog: () => ProviderConfigurationV5Catalog
  getDataStore: () => VideoToolDataStore
  getMediaConfigurationV5Service: () => MediaConfigurationV5Service
  getWorkflowRepository: () => WorkflowRepository
  providerFetch: ProviderFetch
}>

/**
 * Owns Main-only provider runtime composition and lazy catalog-bound services.
 * The registry is constructed before any catalog is opened, while discovery
 * and legacy workflow backfill remain lazy to preserve startup ordering.
 */
export const createMainCoreProviderRuntimeServices = ({
  createDefaultCatalog,
  getDataStore,
  getMediaConfigurationV5Service,
  getWorkflowRepository,
  providerFetch,
}: MainCoreProviderRuntimeServicesInput) => {
  const forceBuiltinModelListAdapterIds =
    process.env.B14_PACKAGED_E2E === '1' ? ['openai.chat-completions', 'openai.images'] : []
  const providerGenerationAdapterRegistry = createMainProviderGenerationAdapterRegistry()
  const providerCapabilityRegistry = createProviderCapabilityRegistry({
    ...createBuiltInProviderCapabilityRegistryInput(providerGenerationAdapterRegistry.list()),
    runtimeAdapterRegistry: providerGenerationAdapterRegistry,
  })
  const providerTransportBindingResolver = createBuiltInProviderTransportBindingResolver(providerCapabilityRegistry)
  const modelSupportRegistry = new ModelSupportRegistry([
    ...createBuiltInModelSupportDescriptors(providerCapabilityRegistry.modelPresets.list()),
    ...createB14PackageTestModelSupportDescriptors(process.env.B14_PACKAGED_E2E === '1'),
    ...createPackageTestModelSupportDescriptors({
      b12: process.env.B12_PACKAGED_E2E === '1',
      b15: process.env.B15_PACKAGED_E2E === '1',
    }),
  ])
  let providerModelDiscoveryService: ReturnType<typeof createMainProviderModelDiscoveryService> | undefined
  let canvasGenerationModelConfigMigrationService: CanvasGenerationModelConfigMigrationService | undefined

  const getWorkflowWithModelConfigMigration = async (workflowId: string) => {
    canvasGenerationModelConfigMigrationService ??= new CanvasGenerationModelConfigMigrationService({
      repository: getWorkflowRepository(),
      listRuntimeCatalog: () => getMediaConfigurationV5Service().listRuntimeCatalog(),
    })
    return canvasGenerationModelConfigMigrationService.migrateWorkflow(workflowId)
  }

  const getProviderModelDiscoveryService = (): ReturnType<typeof createMainProviderModelDiscoveryService> => {
    providerModelDiscoveryService ??= createMainProviderModelDiscoveryService({
      getDataStore,
      getMediaConfigurationV5Service,
      registry: providerCapabilityRegistry,
      modelSupportRegistry,
      createDefaultCatalog,
      providerFetch,
      forceBuiltinModelListAdapterIds,
    })
    return providerModelDiscoveryService
  }

  const synchronizeExistingProviderModels = async (): Promise<void> => {
    // Startup may reconcile local retired contracts, but must never discover
    // or import models. Adding models requires an explicit settings selection.
    await getProviderModelDiscoveryService().reconcileKnownLegacyCapabilities()
  }

  return {
    providerCapabilityRegistry,
    providerGenerationAdapterRegistry,
    providerTransportBindingResolver,
    modelSupportRegistry,
    getProviderModelDiscoveryService,
    getWorkflowWithModelConfigMigration,
    synchronizeExistingProviderModels,
  }
}
