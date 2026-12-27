import { isProviderModelDiscoveryRemoved, type ProviderModelDiscoveryV1 } from '@hoodmagic/storage'

import type {
  ProviderCapabilityManifestPublicDto,
  ProviderConfigurationV5ProviderConnectionPublicDto,
  ProviderConfigurationV5ProviderProfilePublicDto,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../mediaConfigurationV5Contracts'
import { COMPATIBLE_TEXT_TEMPLATE_ID, resolveManualModelSupport } from '../discovery/CompatibleTextModelSupport'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import { reviewedVideoProduct } from '../registry/VideoProductPolicy'
import { toProviderInstallationPublicId } from './ProviderInstallationProjection'
import { failProviderInstallation } from './ProviderInstallationValidation'

type ManualModelAddition = Readonly<{
  profile: ProviderConfigurationV5ProviderProfilePublicDto
  connection: ProviderConfigurationV5ProviderConnectionPublicDto
  adapterId: string
  contractVersion: 1
}> & (
  | Readonly<{ presetId: string; templateId?: never }>
  | Readonly<{ templateId: string; presetId?: never }>
)

const hasReviewedPresetBinding = (
  manifest: ProviderCapabilityManifestPublicDto,
  providerDefinitionId: string,
  upstreamModel: string,
) => {
  const presets = manifest.modelPresets.filter(
    (preset) => preset.providerDefinitionId === providerDefinitionId && preset.upstreamModel === upstreamModel,
  )
  if (presets.length === 0) return failProviderInstallation('provider_installation_model_not_supported')
  if (presets.length !== 1) return failProviderInstallation('provider_installation_model_ambiguous')
  const [preset] = presets
  if (!preset) return failProviderInstallation('provider_installation_model_not_supported')
  const adapters = manifest.adapters.filter(
    (candidate) => candidate.adapterId === preset.adapterId && candidate.contractVersion === preset.contractVersion,
  )
  if (adapters.length === 0) return failProviderInstallation('provider_installation_model_not_supported')
  if (adapters.length !== 1) return failProviderInstallation('provider_installation_model_ambiguous')
  const [adapter] = adapters
  if (
    !adapter ||
    adapter.buildStatus.state !== 'supported' ||
    adapter.mediaKind !== preset.mediaKind ||
    adapter.capabilitySchemaId !== preset.capabilitySchemaId ||
    !adapter.supportedProviderDefinitionIds.includes(providerDefinitionId) ||
    adapter.modelPolicy.mode === 'compatible_custom_model' ||
    !adapter.modelPolicy.presetIds.includes(preset.id)
  ) {
    return failProviderInstallation('provider_installation_model_not_supported')
  }
  return { preset, adapter }
}

/**
 * Resolves only an exact audited preset. No model-name family or prefix is
 * accepted here, and the caller never selects Main topology.
 */
export const resolveManualProviderModelAddition = (
  manifest: ProviderCapabilityManifestPublicDto,
  catalog: ProviderConfigurationV5RuntimeCatalogPublicDto,
  discovery: ProviderModelDiscoveryV1,
  providerInstallationId: string,
  upstreamModel: string,
  templateId?: string,
): ManualModelAddition => {
  const profile = catalog.providerProfiles.find(
    (candidate) => toProviderInstallationPublicId(candidate.id) === providerInstallationId,
  )
  if (!profile) return failProviderInstallation('provider_installation_not_found')
  if (!profile.enabled) return failProviderInstallation('provider_installation_model_runtime_unavailable')

  const template = templateId === undefined ? undefined : resolveManualModelSupport(
    profile.providerDefinitionId,
    upstreamModel,
    templateId,
    new ModelSupportRegistry(createBuiltInModelSupportDescriptors(manifest.modelPresets)),
  )
  if (templateId !== undefined && (!template || templateId !== COMPATIBLE_TEXT_TEMPLATE_ID))
    return failProviderInstallation('provider_installation_model_not_supported')
  const reviewed = template ? undefined : hasReviewedPresetBinding(manifest, profile.providerDefinitionId, upstreamModel)
  const adapter = reviewed?.adapter ?? manifest.adapters.find((item) =>
    item.adapterId === template?.adapterId && item.contractVersion === template.contractVersion &&
    item.buildStatus.state === 'supported' && item.mediaKind === 'text' &&
    item.supportedProviderDefinitionIds.includes(profile.providerDefinitionId),
  )
  if (!adapter) return failProviderInstallation('provider_installation_model_not_supported')
  if (adapter.mediaKind === 'video' && profile.connectionKind === 'custom' && profile.providerDefinitionId !== 'third-party-compatible') return failProviderInstallation('provider_installation_model_not_supported')
  const definition = manifest.providerDefinitions.find((candidate) => candidate.id === profile.providerDefinitionId)
  if (!definition) return failProviderInstallation('provider_installation_definition_not_found')
  const candidates = catalog.providerConnections.filter((connection) => {
    if (
      connection.providerProfileId !== profile.id ||
      !connection.enabled ||
      connection.configurationStatus.state !== 'complete' ||
      !adapter.supportedConnectionSlotIds.includes(connection.slotId)
    ) {
      return false
    }
    const slot = definition.connectionSlots.find((entry) => entry.slotId === connection.slotId)
    return slot?.allowedAdapterIds.includes(adapter.adapterId) ?? false
  })
  if (candidates.length === 0) return failProviderInstallation('provider_installation_model_runtime_unavailable')
  if (candidates.length !== 1) return failProviderInstallation('provider_installation_model_ambiguous')
  const [connection] = candidates
  if (!connection) return failProviderInstallation('provider_installation_model_ambiguous')

  if (reviewed?.preset.mediaKind === 'video' && !reviewedVideoProduct(reviewed.preset))
    return failProviderInstallation('provider_installation_model_not_supported')

  const identity = {
    providerInstallationId,
    providerConnectionId: connection.id,
    adapterId: adapter.adapterId,
    contractVersion: adapter.contractVersion,
    upstreamModel,
  } as const
  if (isProviderModelDiscoveryRemoved(discovery, identity)) {
    return failProviderInstallation('provider_installation_model_removed')
  }
  if (
    catalog.mediaModelConfigs.some(
      (model) =>
        model.providerConnectionId === connection.id &&
        model.adapterId === adapter.adapterId &&
        model.contractVersion === adapter.contractVersion &&
        model.upstreamModel === upstreamModel,
    )
  ) {
    return failProviderInstallation('provider_installation_model_duplicate')
  }
  return {
    profile,
    connection,
    ...(reviewed ? { presetId: reviewed.preset.id } : { templateId: COMPATIBLE_TEXT_TEMPLATE_ID }),
    adapterId: adapter.adapterId,
    contractVersion: adapter.contractVersion,
  }
}
