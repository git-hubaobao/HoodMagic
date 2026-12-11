import {
  CONTRACT_VERSION,
  MIGRATION_PLAN_VERSION,
  PROVIDER_CONFIGURATION_V5,
  fail,
  retainedProtocolMigrationTargets,
  type CredentialFanOutOperation,
  type MainOnlyProviderConfigurationMigrationOutput,
  type MediaKind,
  type MediaModelConfig,
  type ProviderConnection,
  type ProviderConnectionSlotId,
  type ProviderDefinitionId,
  type ProviderProfile,
  type RetainedLegacyProtocol,
  type RetiredModelBinding,
  type V4MediaCatalogDefaults,
  type V5ProviderCatalog,
} from './providerConfigurationV5Contracts'
import {
  MODEL_PROTOCOL_RETIRED_REASON_CODE,
  retiredLegacyProtocolMediaKinds,
  type RetiredLegacyProtocol,
} from './legacy/retired/legacyProtocolParsing'
import { parseV4Catalog, type ParsedV4MediaModelConfig } from './providerConfigurationV5Parsing'

const deterministicIdPart = (value: string): string => encodeURIComponent(value)
const createProviderProfileId = (v4ProfileId: string, providerDefinitionId: ProviderDefinitionId): string =>
  `v5-profile:${deterministicIdPart(v4ProfileId)}:${providerDefinitionId}`
const createConnectionId = (
  v4ProfileId: string,
  providerDefinitionId: ProviderDefinitionId,
  slotId: ProviderConnectionSlotId,
): string => `v5-connection:${deterministicIdPart(v4ProfileId)}:${providerDefinitionId}:${slotId}`
const createCredentialBindingId = (connectionId: string): string => `v5-credential-binding:${connectionId}`

const migrateEndpointConfig = (
  endpointSchemaId: string,
  legacyBaseUrl: string,
): Readonly<Record<string, string | number | boolean>> => {
  if (endpointSchemaId === 'endpoint.volcengine-seed-audio.v1') return {}
  if (endpointSchemaId === 'endpoint.volcengine-ark.v1') return { region: 'cn-beijing' }
  return { baseUrl: legacyBaseUrl }
}

const createRetiredModelBinding = (model: ParsedV4MediaModelConfig): RetiredModelBinding | undefined => {
  const mediaKind = retiredLegacyProtocolMediaKinds[model.protocol as RetiredLegacyProtocol]
  if (!mediaKind) return undefined
  return {
    modelConfigId: model.id,
    mediaKind,
    retiredProtocol: model.protocol as RetiredLegacyProtocol,
    label: model.label,
    retiredAtDataVersion: PROVIDER_CONFIGURATION_V5,
    reasonCode: MODEL_PROTOCOL_RETIRED_REASON_CODE,
  }
}

export const reconcileDefaults = (
  defaults: V4MediaCatalogDefaults,
  models: readonly MediaModelConfig[],
): V4MediaCatalogDefaults => {
  const isRetainedModel = (modelId: string | undefined, mediaKind: MediaKind): boolean => {
    if (!modelId) return false
    const model = models.find((candidate) => candidate.id === modelId)
    return model?.mediaKind === mediaKind
  }
  return {
    ...(isRetainedModel(defaults.defaultTextModelId, 'text')
      ? { defaultTextModelId: defaults.defaultTextModelId }
      : {}),
    ...(isRetainedModel(defaults.defaultImageModelId, 'image')
      ? { defaultImageModelId: defaults.defaultImageModelId }
      : {}),
    ...(isRetainedModel(defaults.defaultVideoModelId, 'video')
      ? { defaultVideoModelId: defaults.defaultVideoModelId }
      : {}),
    ...(isRetainedModel(defaults.defaultAudioModelId, 'audio')
      ? { defaultAudioModelId: defaults.defaultAudioModelId }
      : {}),
  }
}

export const migrateV4Catalog = (input: unknown): MainOnlyProviderConfigurationMigrationOutput => {
  const parsed = parseV4Catalog(input)
  const providerProfiles: ProviderProfile[] = []
  const providerConnections: ProviderConnection[] = []
  const mediaModelConfigs: MediaModelConfig[] = []
  const retiredModelBindings: RetiredModelBinding[] = []
  const credentialFanOut: CredentialFanOutOperation[] = []
  for (const sourceProfile of parsed.mediaProviderProfiles) {
    const profilesByDefinition = new Map<ProviderDefinitionId, ProviderProfile>()
    const connectionsBySlot = new Map<string, ProviderConnection>()
    for (const model of sourceProfile.modelConfigs) {
      const retiredBinding = createRetiredModelBinding(model)
      if (retiredBinding) {
        retiredModelBindings.push(retiredBinding)
        continue
      }
      const target = retainedProtocolMigrationTargets[model.protocol as RetainedLegacyProtocol]
      if (!target)
        fail('unsupported_legacy_model_protocol', 'A V4 model reached migration without an approved retained target')
      let profile = profilesByDefinition.get(target.providerDefinitionId)
      if (!profile) {
        profile = {
          id: createProviderProfileId(sourceProfile.id, target.providerDefinitionId),
          providerDefinitionId: target.providerDefinitionId,
          name: sourceProfile.name,
          enabled: sourceProfile.enabled,
        }
        profilesByDefinition.set(target.providerDefinitionId, profile)
        providerProfiles.push(profile)
      }
      const connectionKey = `${target.providerDefinitionId}:${target.slotId}`
      let connection = connectionsBySlot.get(connectionKey)
      if (!connection) {
        const id = createConnectionId(sourceProfile.id, target.providerDefinitionId, target.slotId)
        connection = {
          id,
          providerProfileId: profile.id,
          slotId: target.slotId,
          endpointSchemaId: target.endpointSchemaId,
          endpointConfig: migrateEndpointConfig(target.endpointSchemaId, sourceProfile.baseUrl),
          credentialSchemaId: target.credentialSchemaId,
          credentialBindingId: createCredentialBindingId(id),
          enabled: sourceProfile.enabled,
        }
        connectionsBySlot.set(connectionKey, connection)
        providerConnections.push(connection)
        credentialFanOut.push({
          sourceV4ProfileId: sourceProfile.id,
          sourceCredentialId: sourceProfile.credentialId,
          targetProviderConnectionId: connection.id,
          targetCredentialBindingId: connection.credentialBindingId,
          credentialSchemaId: connection.credentialSchemaId,
        })
      }
      mediaModelConfigs.push({
        id: model.id,
        providerConnectionId: connection.id,
        mediaKind: model.mediaKind,
        label: model.label,
        upstreamModel: model.upstreamModel,
        adapterId: target.adapterId,
        contractVersion: CONTRACT_VERSION,
        capabilitySchemaId: target.capabilitySchemaId,
        capabilityValues: model.capabilities,
        enabled: model.enabled,
      })
    }
  }
  const catalog: V5ProviderCatalog = {
    version: PROVIDER_CONFIGURATION_V5,
    providerProfiles,
    providerConnections,
    mediaModelConfigs,
    retiredModelBindings,
    defaults: reconcileDefaults(parsed.settings, mediaModelConfigs),
  }
  return {
    catalog,
    migrationPlan: {
      version: MIGRATION_PLAN_VERSION,
      sourceDataVersion: 4,
      targetDataVersion: PROVIDER_CONFIGURATION_V5,
      status: 'requires_credential_fan_out',
      credentialFanOut,
    },
  }
}
