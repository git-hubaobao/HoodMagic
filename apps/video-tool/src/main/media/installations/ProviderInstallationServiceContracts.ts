import type { ProviderModelDiscoveryService } from '../discovery/ProviderModelDiscoveryService'
import type { MediaConfigurationV5Service } from '../mediaConfigurationV5Service'

type ProviderInstallationMediaConfiguration = Pick<
  MediaConfigurationV5Service,
  | 'listProviderCapabilityManifest'
  | 'listRuntimeCatalog'
  | 'getProviderEditorValues'
  | 'applyProviderInstallationPlan'
  | 'addMiniMaxInstallationService'
  | 'createProviderProfile'
  | 'setProviderProfileEnabled'
  | 'renameProviderProfile'
  | 'createProviderConnection'
  | 'updateProviderConnectionEndpoint'
  | 'replaceProviderConnectionCredentials'
  | 'removeProviderProfileForFailedInstallation'
  | 'createMediaModelFromPreset'
  | 'createMediaModel'
  | 'setMediaModelEnabled'
  | 'setDefaultMediaModel'
  | 'executeProviderConnectionTest'
>

export type ProviderInstallationServiceDependencies = Readonly<{
  mediaConfigurationV5Service: ProviderInstallationMediaConfiguration
  providerModelDiscoveryService?: Pick<ProviderModelDiscoveryService, 'listDiscoveryState' | 'syncProviderModels'> &
    Partial<
      Pick<
        ProviderModelDiscoveryService,
        | 'previewProviderModels'
        | 'markPreviewAdded'
        | 'addSelectedProviderModels'
        | 'addManualModel'
        | 'cancelProviderModelPreview'
        | 'renameManagedModel'
      >
    >
}>
