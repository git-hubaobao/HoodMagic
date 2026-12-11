import { createBailianModelDiscoveryAdapters } from '../media/discovery/BailianModelDiscoveryAdapter'
import { createHash, randomUUID } from 'node:crypto'
import { thirdPartyOperationUrl, type ProviderFetch } from '@hoodmagic/provider-adapters'
import { createDefaultProviderModelDiscoveryV1, parseProviderConfigurationV5 } from '@hoodmagic/storage'
import { ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { createOpenAiModelDiscoveryAdapters } from '../media/discovery/OpenAiModelDiscoveryAdapter'
import { createGoogleGeminiModelDiscoveryAdapter } from '../media/discovery/GoogleGeminiModelDiscoveryAdapter'
import {
  createHybridProviderModelDiscoveryAdapter,
  type ProviderModelDiscoveryAdapter,
  ProviderModelDiscoveryAdapterRegistry,
} from '../media/discovery/ProviderModelDiscoveryAdapterRegistry'
import {
  type ProviderInstallationDiscoveryTarget,
  ProviderModelDiscoveryService,
} from '../media/discovery/ProviderModelDiscoveryService'
import { toProviderInstallationPublicId } from '../media/installations/ProviderInstallationProjection'
import type { MediaConfigurationV5Service, ProviderConfigurationV5Catalog } from '../media/mediaConfigurationV5Service'
import type { ProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import type { VideoToolDataStore } from './MainCoreAssetDependencies'

type Dependencies = Readonly<{
  getDataStore(): VideoToolDataStore
  getMediaConfigurationV5Service(): MediaConfigurationV5Service
  registry: ProviderCapabilityRegistry
  modelSupportRegistry: ModelSupportRegistry
  createDefaultCatalog(): ProviderConfigurationV5Catalog
  /** Main-only outbound transport, already guarded by the SSRF policy. */
  providerFetch?: ProviderFetch
  /**
   * Explicit package-fixture override for adapters whose reviewed fake
   * descriptors must be discovered from the local builtin catalog.
   */
  forceBuiltinModelListAdapterIds?: readonly string[]
}>

const builtinAdapterId = (adapterId: string): string => `builtin.${adapterId}.v1`

const REMOTE_MODELS_LIST_ADAPTER_IDS = new Set([
  'openai.chat-completions',
  'openai.images',
  'minimax.chat-completions',
  'deepseek.chat-completions',
  'minimax.images',
])
const REMOTE_MODELS_LIST_PROVIDER_DEFINITION_IDS = new Set(['openai-compatible', 'minimax', 'google', 'deepseek', 'bailian'])

/**
 * Remote discovery is opt-in only after its endpoint, authorization, response,
 * and pagination contract are independently reviewed. OpenAI-compatible and
 * MiniMax expose a reviewed one-page OpenAI-compatible Models response. Other
 * providers use the audited builtin catalog until they supply a dedicated
 * discovery adapter.
 */
export const createMainProviderModelDiscoveryService = (dependencies: Dependencies): ProviderModelDiscoveryService => {
  const descriptors = dependencies.modelSupportRegistry.list()
  const scopedSupportRegistry = (profile: ProviderInstallationDiscoveryTarget['providerProfile'], connection: ProviderInstallationDiscoveryTarget['connections'][number]['connection']): ModelSupportRegistry => {
    if (profile.providerDefinitionId !== 'third-party-compatible') return dependencies.modelSupportRegistry
    const presets = dependencies.registry.modelPresets.list().filter(preset => preset.providerDefinitionId === 'third-party-compatible')
    return new ModelSupportRegistry(descriptors.filter(descriptor =>
      descriptor.providerDefinitionId !== 'third-party-compatible' || presets.some(preset =>
        preset.adapterId === descriptor.adapterId && preset.providerDefinitionId === descriptor.providerDefinitionId &&
        descriptor.upstreamModelIds.includes(preset.upstreamModel))))
  }
  const forceBuiltinModelListAdapterIds = new Set(dependencies.forceBuiltinModelListAdapterIds ?? [])
  const builtinAdapters: ProviderModelDiscoveryAdapter[] = [
    ...new Set(descriptors.map((descriptor) => descriptor.adapterId)),
  ].map((adapterId) => ({
    id: builtinAdapterId(adapterId),
    async discover(request) {
      return {
        strategy: 'builtin' as const,
        models: scopedSupportRegistry(request.providerProfile, request.providerConnection).list()
          .filter(
            (descriptor) =>
              descriptor.providerDefinitionId === request.providerProfile.providerDefinitionId &&
              (descriptor.adapterId === adapterId ||
                Boolean(dependencies.registry.providerDefinitions.get(request.providerProfile.providerDefinitionId)
                  ?.connectionSlots.find(slot => slot.slotId === request.providerConnection.slotId)
                  ?.allowedAdapterIds.includes(descriptor.adapterId))),
          )
          .flatMap((descriptor) =>
            descriptor.upstreamModelIds.map((upstreamModel) => ({
              upstreamModel,
              displayLabel: upstreamModel,
              modelFamily: descriptor.modelFamily,
            })),
          ).filter((value,index,all) => all.findIndex(candidate => candidate.upstreamModel === value.upstreamModel) === index),
      }
    },
  }))
  const remoteModelsListAdapters =
    dependencies.providerFetch === undefined
      ? []
      : createOpenAiModelDiscoveryAdapters(
          dependencies.providerFetch,
          async (request, adapterId) =>
            dependencies
              .getMediaConfigurationV5Service()
              .resolveProviderConnectionTransport(request.providerProfile.id, request.providerConnection.id, adapterId),
          [...REMOTE_MODELS_LIST_ADAPTER_IDS],
        )
  const thirdPartyRemoteAdapters = dependencies.providerFetch === undefined ? [] : createOpenAiModelDiscoveryAdapters(
    dependencies.providerFetch, async (request, adapterId) => {
      const transport = await dependencies.getMediaConfigurationV5Service().resolveProviderConnectionTransport(request.providerProfile.id, request.providerConnection.id, adapterId)
      return { ...transport, endpoint: thirdPartyOperationUrl(transport.endpoint, '/v1') }
    },
    ['openai.chat-completions', 'openai.images', 'volcengine.seedance', 'minimax.speech'],
  ).map(adapter => ({ ...adapter, id: adapter.id.replace('remote.', 'remote.third-party.') }))
  const googleDiscoveryAdapters = dependencies.providerFetch === undefined ? [] : (['google.gemini-images', 'google.gemini-text'] as const).map(adapterId =>
    createGoogleGeminiModelDiscoveryAdapter(dependencies.providerFetch!, async (request, runtimeAdapterId) =>
      dependencies.getMediaConfigurationV5Service().resolveProviderConnectionTransport(request.providerProfile.id, request.providerConnection.id, runtimeAdapterId), adapterId),
  )
  const bailianAdapters = dependencies.providerFetch === undefined ? [] : createBailianModelDiscoveryAdapters(
    dependencies.providerFetch, async (request, adapterId) => dependencies.getMediaConfigurationV5Service()
      .resolveProviderConnectionTransport(request.providerProfile.id, request.providerConnection.id, adapterId))
  const hybridAdapters = [...remoteModelsListAdapters, ...bailianAdapters, ...googleDiscoveryAdapters].map(remote => {
    const adapterId = remote.id.slice('remote.'.length, -'.models.v1'.length)
    const builtin = builtinAdapters.find(candidate => candidate.id === builtinAdapterId(adapterId))
    return builtin ? createHybridProviderModelDiscoveryAdapter(remote.id, remote, builtin) : remote
  })
  const discoveryAdapters = new ProviderModelDiscoveryAdapterRegistry([...builtinAdapters, ...hybridAdapters, ...thirdPartyRemoteAdapters])

  return new ProviderModelDiscoveryService({
    installationResolver: {
      resolve: async (providerInstallationId): Promise<ProviderInstallationDiscoveryTarget | undefined> => {
        // Runtime read applies service migrations before reading persisted identities.
        const runtimeCatalog = await dependencies.getMediaConfigurationV5Service().listRuntimeCatalog()
        const data = await dependencies.getDataStore().read()
        const catalog = (data.providerConfigurationV5 ??
          dependencies.createDefaultCatalog()) as ProviderConfigurationV5Catalog
        const profile = catalog.providerProfiles.find(
          (candidate) => toProviderInstallationPublicId(candidate.id) === providerInstallationId,
        )
        if (!profile) return undefined
        const definition = dependencies.registry.providerDefinitions.get(profile.providerDefinitionId)
        if (!definition) return undefined
        const runtimeConnections = new Map(
          runtimeCatalog.providerConnections.map((connection) => [connection.id, connection]),
        )
        const connections = catalog.providerConnections.flatMap((connection) => {
          if (connection.providerProfileId !== profile.id) return []
          const slot = definition.connectionSlots.find((candidate) => candidate.slotId === connection.slotId)
          const [adapterId] = slot?.allowedAdapterIds ?? []
          const thirdPartyGroup = profile.providerDefinitionId === 'third-party-compatible'
          if (!slot || !adapterId) return []
          const runtime = runtimeConnections.get(connection.id)
          if (!runtime) return []
          const usesRemoteModelsList =
            dependencies.providerFetch !== undefined &&
            (thirdPartyGroup || REMOTE_MODELS_LIST_PROVIDER_DEFINITION_IDS.has(profile.providerDefinitionId)) &&
            (thirdPartyGroup || REMOTE_MODELS_LIST_ADAPTER_IDS.has(adapterId) || adapterId === 'google.gemini-images' || adapterId === 'google.gemini-text' || adapterId.startsWith('bailian.')) &&
            !forceBuiltinModelListAdapterIds.has(adapterId) &&
            Boolean(discoveryAdapters.get(`remote.${thirdPartyGroup ? 'third-party.' : ''}${adapterId}.models.v1`))
          return [
            {
              connection,
              discoveryAdapterId: usesRemoteModelsList ? `remote.${thirdPartyGroup ? 'third-party.' : ''}${adapterId}.models.v1` : builtinAdapterId(adapterId),
              generationAdapterIds: [...slot.allowedAdapterIds],
              endpointConfigured: runtime.endpoint.status === 'configured',
              credentialConfigured: runtime.credential.complete && runtime.credential.usable,
            },
          ]
        })
        const scopedConnections = await Promise.all(
          connections.map(async (candidate) => {
            if (
              !candidate.discoveryAdapterId.startsWith('remote.') ||
              !candidate.endpointConfigured ||
              !candidate.credentialConfigured
            )
              return candidate
            try {
              const transport = await dependencies
                .getMediaConfigurationV5Service()
                .resolveProviderConnectionTransport(
                  profile.id,
                  candidate.connection.id,
                  candidate.generationAdapterIds[0]!,
                )
              // Only a non-reversible, Main-local scope is shared with discovery.
              // Different credentials at the same URL must remain independent.
              const directoryScope = createHash('sha256')
                .update(
                  JSON.stringify([
                    profile.id,
                    profile.providerDefinitionId,
                    transport.endpoint,
                    candidate.generationAdapterIds[0],
                    Object.entries(transport.headers).sort(([left], [right]) => left.localeCompare(right)),
                  ]),
                )
                .digest('hex')
              return { ...candidate, directoryScope }
            } catch {
              return candidate
            }
          }),
        )
        return { providerInstallationId, providerProfile: profile, connections: scopedConnections }
      },
    },
    discoveryAdapters,
    supportRegistry: dependencies.modelSupportRegistry,
    supportRegistryForConnection: scopedSupportRegistry,
    persistence: {
      read: async () =>
        dependencies
          .getDataStore()
          .read()
          .then((data) => data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1()),
      transact: async (mutator) => {
        let published:
          | Readonly<{
              catalog: ProviderConfigurationV5Catalog
              discovery: ReturnType<typeof createDefaultProviderModelDiscoveryV1>
            }>
          | undefined
        await dependencies.getDataStore().transact(async (data) => {
          const current = {
            catalog: (data.providerConfigurationV5 ??
              dependencies.createDefaultCatalog()) as ProviderConfigurationV5Catalog,
            discovery: data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1(),
          }
          const next = await mutator(current)
          published = next
          return {
            ...data,
            providerConfigurationV5: parseProviderConfigurationV5(next.catalog),
            providerModelDiscoveryV1: next.discovery,
          }
        })
        if (!published) throw new Error('provider_model_discovery_transaction_unpublished')
        return published
      },
    },
    createModelConfigId: () => `model_${randomUUID().replaceAll('-', '')}`,
    now: () => new Date().toISOString(),
  })
}
