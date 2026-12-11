import { thirdPartyOperationUrl } from '@hoodmagic/provider-adapters'
import type { NetworkTestDirectoryProtocol } from '../../shared/ipc/networkConfiguration'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import type { MediaConfigurationV5Service } from '../media/mediaConfigurationV5Service'
import type { ProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import type { NetworkTestTarget } from '../network/registerNetworkConfigurationIpc'
import type { VideoToolDataStore } from '../videoToolDataStore'

/**
 * Match the reviewed discovery contracts, not the model generation URL shape.
 * Ark/Seed and other builtin-only catalogs must not be probed at a guessed
 * OpenAI /models path just because their generation protocol is compatible.
 */
export const networkDirectoryProtocol = (
  providerDefinitionId: string,
  adapterId: string,
): NetworkTestDirectoryProtocol => {
  if (providerDefinitionId === 'third-party-compatible') return 'openai'
  if (providerDefinitionId === 'google' && ['google.gemini-images', 'google.gemini-interactions'].includes(adapterId))
    return 'google'
  if (providerDefinitionId === 'bailian' && adapterId.startsWith('bailian.')) return 'bailian'
  if (
    (providerDefinitionId === 'openai-compatible' &&
      ['openai.chat-completions', 'openai.images'].includes(adapterId)) ||
    (providerDefinitionId === 'minimax' && ['minimax.chat-completions', 'minimax.images'].includes(adapterId)) ||
    (providerDefinitionId === 'deepseek' && adapterId === 'deepseek.chat-completions')
  )
    return 'openai'
  return 'unavailable'
}

export const createMainNetworkTestTargetResolver =
  (
    dependencies: Readonly<{
      getDataStore(): Pick<VideoToolDataStore, 'read'>
      getMediaConfigurationService(): Pick<
        MediaConfigurationV5Service,
        'listRuntimeCatalog' | 'resolveProviderConnectionTransport'
      >
      registry: Pick<ProviderCapabilityRegistry, 'providerDefinitions'>
    }>,
  ) =>
  async (providerInstallationId?: string): Promise<NetworkTestTarget | undefined> => {
    // Apply migrations, then use Main's actual connection readiness. The first
    // unconfigured profile must not hide a later configured supplier.
    const service = dependencies.getMediaConfigurationService()
    const runtime = await service.listRuntimeCatalog()
    const data = await dependencies.getDataStore().read()
    const catalog = data.providerConfigurationV5
    if (!catalog) return undefined
    const readiness = new Map(runtime.providerConnections.map((connection) => [connection.id, connection]))
    for (const profile of catalog.providerProfiles) {
      if (
        !profile.enabled ||
        (providerInstallationId !== undefined && toProviderInstallationPublicId(profile.id) !== providerInstallationId)
      )
        continue
      const definition = dependencies.registry.providerDefinitions.get(profile.providerDefinitionId)
      if (!definition) continue
      for (const connection of catalog.providerConnections) {
        if (!connection.enabled || connection.providerProfileId !== profile.id) continue
        const ready = readiness.get(connection.id)
        if (ready?.endpoint.status !== 'configured' || !ready.credential.complete || !ready.credential.usable) continue
        const slot = definition.connectionSlots.find((candidate) => candidate.slotId === connection.slotId)
        const adapterId = slot?.allowedAdapterIds[0]
        if (!adapterId) continue
        try {
          const transport = await service.resolveProviderConnectionTransport(profile.id, connection.id, adapterId)
          return {
            ...transport,
            endpoint:
              profile.providerDefinitionId === 'third-party-compatible'
                ? thirdPartyOperationUrl(transport.endpoint, '/v1')
                : transport.endpoint,
            directoryProtocol: networkDirectoryProtocol(profile.providerDefinitionId, adapterId),
            // This Main-only string is incorporated in an HMAC by the IPC test
            // owner. Neither binding ids nor raw credential values cross IPC.
            connectionIdentity: JSON.stringify([
              profile.id,
              connection.id,
              connection.credentialBindingId,
              connection.endpointSchemaId,
              connection.endpointConfig,
            ]),
          }
        } catch {
          // A removed or concurrently changed connection is not a different
          // destination. Only an explicit choice of another configured supplier
          // (the loop when no installation was requested) can select a target.
        }
      }
    }
    return undefined
  }
