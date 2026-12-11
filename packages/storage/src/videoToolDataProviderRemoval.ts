import { createHash } from 'node:crypto'

import { reconcileProviderConfigurationV5Defaults } from './mediaCatalogDefaults'
import type { V5ProviderCatalog } from './providerConfigurationV5'
import type { ProviderModelDiscoveryV1 } from './providerModelDiscoveryV1'

const removedVideoAdapters = new Set(['hoodmagic.seedance'])

/**
 * Application policy is applied after historical storage validation, before
 * Main validates the active provider registry. The generic V4/V5 migration
 * remains able to read old contracts without making them active again.
 */
export const removeUnavailableVideoProviders = (
  catalog: V5ProviderCatalog,
  discovery: ProviderModelDiscoveryV1,
): Readonly<{
  providerConfigurationV5: V5ProviderCatalog
  providerModelDiscoveryV1: ProviderModelDiscoveryV1
}> => {
  const removedProfileIds = new Set(
    catalog.providerProfiles.filter((profile) => profile.providerDefinitionId === 'hoodmagic').map(({ id }) => id),
  )
  const removedInstallationIds = new Set(
    [...removedProfileIds].flatMap((profileId) => [
      profileId,
      // Preserve the stable Main public installation identity contract while
      // also accepting the raw profile ids used by historical discovery data.
      `installation_${createHash('sha256').update(`provider-installation-v1:${profileId}`).digest('hex').slice(0, 32)}`,
    ]),
  )
  const removedConnectionIds = new Set(
    catalog.providerConnections
      .filter(
        (connection) =>
          removedProfileIds.has(connection.providerProfileId),
      )
      .map(({ id }) => id),
  )
  const filteredCatalog: V5ProviderCatalog = {
    ...catalog,
    providerProfiles: catalog.providerProfiles.filter((profile) => !removedProfileIds.has(profile.id)),
    providerConnections: catalog.providerConnections.filter((connection) => !removedConnectionIds.has(connection.id)),
    mediaModelConfigs: catalog.mediaModelConfigs.filter(
      (model) => !removedConnectionIds.has(model.providerConnectionId) && !removedVideoAdapters.has(model.adapterId),
    ),
    retiredModelBindings: catalog.retiredModelBindings.filter(
      (binding) =>
        binding.retiredProtocol !== 'hoodmagic-openai-video' && binding.retiredProtocol !== 'hoodmagic-speech',
    ),
  }
  const removedModels = discovery.removedModels?.filter(({ identity }) => {
    // sanitizeProviderModelDiscoveryV1 has validated the three- or five-part
    // identity; both formats start with installation and connection ids.
    const parts = JSON.parse(identity) as readonly unknown[]
    const [profileId, connectionId, adapterId] = parts
    return (
      !removedInstallationIds.has(String(profileId)) &&
      !removedConnectionIds.has(String(connectionId)) &&
      !(parts.length === 5 && removedVideoAdapters.has(String(adapterId)))
    )
  })

  return {
    providerConfigurationV5: {
      ...filteredCatalog,
      defaults: reconcileProviderConfigurationV5Defaults(filteredCatalog),
    },
    providerModelDiscoveryV1: {
      version: 1,
      providers: discovery.providers.filter((provider) => !removedInstallationIds.has(provider.providerInstallationId)),
      models: discovery.models.filter(
        (model) =>
          !removedInstallationIds.has(model.providerInstallationId) &&
          !removedConnectionIds.has(model.providerConnectionId) &&
          !removedVideoAdapters.has(model.adapterId),
      ),
      ...(removedModels?.length ? { removedModels } : {}),
    },
  }
}
