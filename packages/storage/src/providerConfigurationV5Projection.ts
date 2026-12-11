import {
  PROVIDER_CONFIGURATION_V5,
  type JsonValue,
  type ProviderConnection,
  type RuntimeCatalogSafeProjection,
  type V5ProviderCatalog,
} from './providerConfigurationV5Contracts'

const hasEndpointConfiguration = (connection: ProviderConnection): boolean =>
  connection.endpointSchemaId === 'endpoint.volcengine-seed-audio.v1' ||
  Object.values(connection.endpointConfig).some((value) => (typeof value === 'string' ? value.trim().length > 0 : true))
const sensitiveCapabilityKey =
  /(?:auth|credential|secret|token|header|endpoint|base.?url|url|path|hash|base64|signature|signed|response)/iu
const providerUrlValue = /\bhttps?:\/\//iu
const toSafeCapabilityValue = (value: JsonValue, key?: string): JsonValue | undefined => {
  if (key && sensitiveCapabilityKey.test(key)) return undefined
  if (typeof value === 'string') return providerUrlValue.test(value) ? undefined : value
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value))
    return value.map((item) => toSafeCapabilityValue(item)).filter((item): item is JsonValue => item !== undefined)
  const projected: Record<string, JsonValue> = {}
  for (const [nestedKey, nestedValue] of Object.entries(value)) {
    const safeValue = toSafeCapabilityValue(nestedValue, nestedKey)
    if (safeValue !== undefined) projected[nestedKey] = safeValue
  }
  return projected
}

export const toRuntimeCatalogSafeProjection = (catalog: V5ProviderCatalog): RuntimeCatalogSafeProjection => ({
  version: PROVIDER_CONFIGURATION_V5,
  providerProfiles: catalog.providerProfiles.map((profile) => ({
    id: profile.id,
    providerDefinitionId: profile.providerDefinitionId,
    name: profile.name,
    enabled: profile.enabled,
  })),
  providerConnections: catalog.providerConnections.map((connection) => ({
    id: connection.id,
    providerProfileId: connection.providerProfileId,
    slotId: connection.slotId,
    enabled: connection.enabled,
    endpoint: { status: hasEndpointConfiguration(connection) ? 'configured' : 'not_configured' },
  })),
  mediaModelConfigs: catalog.mediaModelConfigs.map((model) => ({
    id: model.id,
    providerConnectionId: model.providerConnectionId,
    mediaKind: model.mediaKind,
    label: model.label,
    upstreamModel: model.upstreamModel,
    adapterId: model.adapterId,
    contractVersion: model.contractVersion,
    capabilitySchemaId: model.capabilitySchemaId,
    capabilityValues: toSafeCapabilityValue(model.capabilityValues) as Readonly<Record<string, JsonValue>>,
    enabled: model.enabled,
  })),
  retiredModelBindings: catalog.retiredModelBindings.map((binding) => ({
    modelConfigId: binding.modelConfigId,
    mediaKind: binding.mediaKind,
    label: binding.label,
    reasonCode: binding.reasonCode,
  })),
  defaults: { ...catalog.defaults },
})
