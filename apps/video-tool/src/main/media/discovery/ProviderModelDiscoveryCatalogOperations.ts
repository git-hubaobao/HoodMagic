import type { ModelDiscoveryState, ProviderDiscoveryState, ProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import type {
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5ProviderConnection,
} from '../mediaConfigurationV5Contracts'
import type { ModelSupportDescriptor, ModelSupportRegistry } from './ModelSupportRegistry'
import type {
  ProviderModelDiscoveryCandidate,
  ProviderModelDiscoveryStrategy,
} from './ProviderModelDiscoveryAdapterRegistry'

export type ProviderInstallationDiscoveryConnection = Readonly<{
  directoryScope?: string
  connection: ProviderConfigurationV5ProviderConnection
  discoveryAdapterId: string
  /**
   * Main-derived generation adapters this physical connection is allowed to
   * bind. Discovery transport IDs are intentionally not used as a capability
   * inference mechanism.
   */
  generationAdapterIds: readonly string[]
  endpointConfigured: boolean
  credentialConfigured: boolean
}>

export type SuccessfulConnectionObservation = Readonly<{
  connection: ProviderInstallationDiscoveryConnection
  strategy: ProviderModelDiscoveryStrategy
  candidates: readonly ProviderModelDiscoveryCandidate[]
  /**
   * Opaque Main-generated scope recorded only for a complete remote
   * directory. It is intentionally absent for builtin and partial results.
   */
  remoteDirectoryScope?: string
}>

export type SupportedDiscoveredModel = Readonly<{
  connection: ProviderInstallationDiscoveryConnection
  strategy: ProviderModelDiscoveryStrategy
  candidate: ProviderModelDiscoveryCandidate
  descriptor: ModelSupportDescriptor
  remoteDirectoryScope?: string
}>

export class NoKnownLegacyCapabilitySnapshotError extends Error {
  constructor() {
    super('no_known_legacy_capability_snapshot')
  }
}

export const uniqueReasonCodes = (values: readonly string[]): readonly string[] => [...new Set(values)].sort()

const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Every rule uses a full historical capability object, not a partial feature
 * check. A record with any different value is user- or provider-specific
 * configuration and must remain untouched until separately audited.
 */
type LegacyCapabilitySnapshotRule = Readonly<{
  providerDefinitionId: string
  adapterId: string
  contractVersion: 1
  mediaKind: ProviderConfigurationV5MediaModelConfig['mediaKind']
  upstreamModel: string
  capabilitySchemaId: string
  capabilityValues: ProviderConfigurationV5MediaModelConfig['capabilityValues']
  connectionIdentity: Readonly<{
    slotId: string
    endpointSchemaId: string
    credentialSchemaId: string
  }>
}>

const legacyCapabilitySnapshotRules: readonly LegacyCapabilitySnapshotRule[] = [
  {
    providerDefinitionId: 'openai-compatible',
    adapterId: 'openai.images',
    contractVersion: 1,
    mediaKind: 'image',
    upstreamModel: 'gpt-image-2',
    capabilitySchemaId: 'capability.openai.images.v1',
    capabilityValues: {
      textToImage: true,
      referenceImage: true,
      maskedEdit: true,
    },
    connectionIdentity: {
      slotId: 'image-generation',
      endpointSchemaId: 'endpoint.openai-compatible.v1',
      credentialSchemaId: 'credential.openai-bearer.v1',
    },
  },
]

const copyCapabilityValues = (
  capabilityValues: ModelSupportDescriptor['capabilityValues'],
): ProviderConfigurationV5MediaModelConfig['capabilityValues'] =>
  structuredClone(capabilityValues) as ProviderConfigurationV5MediaModelConfig['capabilityValues']

const matchingRuleForDescriptor = (descriptor: ModelSupportDescriptor): LegacyCapabilitySnapshotRule | undefined =>
  legacyCapabilitySnapshotRules.find(
    (rule) =>
      rule.providerDefinitionId === descriptor.providerDefinitionId &&
      rule.adapterId === descriptor.adapterId &&
      rule.contractVersion === descriptor.contractVersion &&
      rule.mediaKind === descriptor.mediaKind &&
      rule.upstreamModel === descriptor.upstreamModelIds[0] &&
      descriptor.upstreamModelIds.length === 1 &&
      rule.capabilitySchemaId === descriptor.capabilitySchemaId,
  )

const hasKnownLegacyInstallationIdentity = (
  connection: ProviderConfigurationV5ProviderConnection,
  profileId: string,
  rule: LegacyCapabilitySnapshotRule,
): boolean => {
  const profilePrefix = 'v5-profile:'
  const profileSuffix = `:${rule.providerDefinitionId}`
  if (
    !profileId.startsWith(profilePrefix) ||
    !profileId.endsWith(profileSuffix) ||
    connection.slotId !== rule.connectionIdentity.slotId ||
    connection.endpointSchemaId !== rule.connectionIdentity.endpointSchemaId ||
    connection.credentialSchemaId !== rule.connectionIdentity.credentialSchemaId
  ) {
    return false
  }
  const sourceProfileId = profileId.slice(profilePrefix.length, -profileSuffix.length)
  if (!sourceProfileId) return false
  const expectedConnectionId = `v5-connection:${sourceProfileId}:${rule.providerDefinitionId}:${rule.connectionIdentity.slotId}`
  return (
    connection.id === expectedConnectionId &&
    connection.credentialBindingId === `v5-credential-binding:${expectedConnectionId}`
  )
}

const matchingRuleForLegacySnapshot = (
  catalog: ProviderConfigurationV5Catalog,
  model: ProviderConfigurationV5MediaModelConfig,
): LegacyCapabilitySnapshotRule | undefined => {
  const connection = catalog.providerConnections.find((candidate) => candidate.id === model.providerConnectionId)
  const profile = connection
    ? catalog.providerProfiles.find((candidate) => candidate.id === connection.providerProfileId)
    : undefined
  return legacyCapabilitySnapshotRules.find(
    (rule) =>
      profile?.providerDefinitionId === rule.providerDefinitionId &&
      connection !== undefined &&
      hasKnownLegacyInstallationIdentity(connection, profile.id, rule) &&
      model.adapterId === rule.adapterId &&
      model.contractVersion === rule.contractVersion &&
      model.mediaKind === rule.mediaKind &&
      model.upstreamModel === rule.upstreamModel &&
      model.capabilitySchemaId === rule.capabilitySchemaId &&
      stableJson(model.capabilityValues) === stableJson(rule.capabilityValues),
  )
}

const reviewedDescriptorForLegacyRule = (
  rule: LegacyCapabilitySnapshotRule,
  supportRegistry: ModelSupportRegistry,
): ModelSupportDescriptor | undefined => {
  const descriptor = supportRegistry.match({
    providerDefinitionId: rule.providerDefinitionId,
    upstreamModel: rule.upstreamModel,
  })
  if (
    !descriptor ||
    matchingRuleForDescriptor(descriptor) !== rule ||
    stableJson(descriptor.capabilityValues) === stableJson(rule.capabilityValues)
  ) {
    return undefined
  }
  return descriptor
}

export const reconcileKnownLegacyCapabilitySnapshots = (
  catalog: ProviderConfigurationV5Catalog,
  supportRegistry: ModelSupportRegistry,
): Readonly<{ catalog: ProviderConfigurationV5Catalog; updatedCount: number }> => {
  let updatedCount = 0
  const mediaModelConfigs = catalog.mediaModelConfigs.map((model) => {
    const rule = matchingRuleForLegacySnapshot(catalog, model)
    const descriptor = rule ? reviewedDescriptorForLegacyRule(rule, supportRegistry) : undefined
    if (!descriptor) return model
    updatedCount += 1
    return {
      ...model,
      capabilityValues: copyCapabilityValues(descriptor.capabilityValues),
    }
  })
  return {
    catalog:
      updatedCount === 0
        ? catalog
        : {
            ...catalog,
            mediaModelConfigs,
          },
    updatedCount,
  }
}

export const sameDiscoveryConnection = (
  current: ProviderConfigurationV5ProviderConnection | undefined,
  observed: ProviderConfigurationV5ProviderConnection,
): boolean =>
  current !== undefined &&
  current.id === observed.id &&
  current.providerProfileId === observed.providerProfileId &&
  current.slotId === observed.slotId &&
  current.endpointSchemaId === observed.endpointSchemaId &&
  stableJson(current.endpointConfig) === stableJson(observed.endpointConfig) &&
  current.credentialSchemaId === observed.credentialSchemaId &&
  current.credentialBindingId === observed.credentialBindingId &&
  current.enabled === observed.enabled

export const aggregateStrategy = (
  observations: readonly SuccessfulConnectionObservation[],
  previous: ProviderDiscoveryState | undefined,
): ProviderModelDiscoveryStrategy => {
  const strategies = [...new Set(observations.map((observation) => observation.strategy))]
  if (strategies.length === 1) return strategies[0] ?? 'builtin'
  if (strategies.length > 1) return 'hybrid'
  return previous?.strategy ?? 'builtin'
}

const modelIdentity = (
  connectionId: string,
  descriptor: ModelSupportDescriptor,
  upstreamModel: string,
): readonly [string, string, number, string] => [
  connectionId,
  descriptor.adapterId,
  descriptor.contractVersion,
  upstreamModel,
]

export const sameModelIdentity = (
  model: ProviderConfigurationV5MediaModelConfig,
  identity: readonly [string, string, number, string],
): boolean =>
  model.providerConnectionId === identity[0] &&
  model.adapterId === identity[1] &&
  model.contractVersion === identity[2] &&
  model.upstreamModel === identity[3]

export const upsertCatalogModel = (
  catalog: ProviderConfigurationV5Catalog,
  discovered: SupportedDiscoveredModel,
  createModelConfigId: () => string,
): Readonly<{ catalog: ProviderConfigurationV5Catalog; modelConfigId: string; added: boolean; updated: boolean }> => {
  const identity = modelIdentity(
    discovered.connection.connection.id,
    discovered.descriptor,
    discovered.candidate.upstreamModel,
  )
  const existing = catalog.mediaModelConfigs.find((model) => sameModelIdentity(model, identity))
  if (discovered.descriptor.adapterId.startsWith('moyu.') || discovered.descriptor.adapterId === 'hoodmagic.seedance') {
    if (existing) return { catalog, modelConfigId: existing.id, added: false, updated: false }
    throw new Error('model_protocol_retired')
  }
  const desired = {
    providerConnectionId: discovered.connection.connection.id,
    mediaKind: discovered.descriptor.mediaKind,
    label: discovered.candidate.displayLabel,
    upstreamModel: discovered.candidate.upstreamModel,
    adapterId: discovered.descriptor.adapterId,
    contractVersion: discovered.descriptor.contractVersion,
    capabilitySchemaId: discovered.descriptor.capabilitySchemaId,
    capabilityValues: discovered.descriptor.capabilityValues,
    ...(discovered.descriptor.id.startsWith('template.')
      ? { templateId: discovered.descriptor.id.slice(9), templateVersion: 1 as const }
      : {}),
  } as const
  if (existing) {
    // A basic compatibility binding is a user selection. Directory refreshes
    // observe availability; they cannot rename, upgrade or reactivate it.
    if (existing.templateId === 'openai-compatible-text-v1') {
      return { catalog, modelConfigId: existing.id, added: false, updated: false }
    }
    // Referenced IDs retain their output and operation identity. A directory
    // refresh cannot repair a wrong-media snapshot in place.
    if (
      existing.mediaKind !== desired.mediaKind ||
      existing.capabilitySchemaId !== desired.capabilitySchemaId ||
      existing.capabilityValues.operation !== desired.capabilityValues.operation
    ) {
      return { catalog, modelConfigId: existing.id, added: false, updated: false }
    }
    const descriptorLegacyRule = matchingRuleForDescriptor(discovered.descriptor)
    const legacyRule = matchingRuleForLegacySnapshot(catalog, existing)
    // A reviewed descriptor is also used by custom connections. It must not
    // turn an existing user-owned snapshot into the reviewed capability set
    // merely because the upstream model ID happens to be the same. Only the
    // exact, independently identified legacy record may be repaired.
    const isReviewedLegacyDescriptor = descriptorLegacyRule !== undefined
    const isExactReviewedLegacySnapshot =
      isReviewedLegacyDescriptor && legacyRule !== undefined && legacyRule === descriptorLegacyRule
    if (isReviewedLegacyDescriptor && !isExactReviewedLegacySnapshot) {
      return {
        catalog,
        modelConfigId: existing.id,
        added: false,
        updated: false,
      }
    }
    if (isExactReviewedLegacySnapshot) {
      const replacement = {
        ...existing,
        capabilityValues: copyCapabilityValues(discovered.descriptor.capabilityValues),
      }
      const changed = stableJson(replacement) !== stableJson(existing)
      return {
        catalog: changed
          ? {
              ...catalog,
              mediaModelConfigs: catalog.mediaModelConfigs.map((model) =>
                model.id === existing.id ? replacement : model,
              ),
            }
          : catalog,
        modelConfigId: existing.id,
        added: false,
        updated: changed,
      }
    }
    const changed =
      existing.mediaKind !== desired.mediaKind ||
      existing.label !== desired.label ||
      existing.capabilitySchemaId !== desired.capabilitySchemaId ||
      JSON.stringify(existing.capabilityValues) !== JSON.stringify(desired.capabilityValues)
    const replacement: ProviderConfigurationV5MediaModelConfig = {
      ...existing,
      ...desired,
      enabled: existing.enabled,
    }
    return {
      catalog: changed
        ? {
            ...catalog,
            mediaModelConfigs: catalog.mediaModelConfigs.map((model) =>
              model.id === existing.id ? replacement : model,
            ),
          }
        : catalog,
      modelConfigId: existing.id,
      added: false,
      updated: changed,
    }
  }
  const modelConfigId = createModelConfigId().trim()
  if (!modelConfigId) throw new Error('model_config_id_invalid')
  const created: ProviderConfigurationV5MediaModelConfig = {
    id: modelConfigId,
    ...desired,
    // Discovery establishes a reviewed candidate, not an implicit user
    // selection. Existing records preserve their prior enabled state.
    enabled: false,
  }
  return {
    catalog: { ...catalog, mediaModelConfigs: [...catalog.mediaModelConfigs, created] },
    modelConfigId,
    added: true,
    updated: false,
  }
}

export const toDiscoveredState = (
  providerInstallationId: string,
  supported: SupportedDiscoveredModel,
  modelConfigId: string,
  remoteDirectoryScope?: string,
): ModelDiscoveryState => ({
  providerInstallationId,
  providerConnectionId: supported.connection.connection.id,
  adapterId: supported.descriptor.adapterId,
  contractVersion: supported.descriptor.contractVersion,
  upstreamModel: supported.candidate.upstreamModel,
  displayLabel: supported.candidate.displayLabel,
  ...(supported.candidate.modelFamily ? { modelFamily: supported.candidate.modelFamily } : {}),
  strategy: supported.strategy,
  remoteState: 'present',
  missingConfirmationCount: 0,
  supported: true,
  supportDescriptorId: supported.descriptor.id,
  contractEvidenceRevision: supported.descriptor.evidence.contractRevision,
  modelConfigId,
  ...(remoteDirectoryScope === undefined ? {} : { remoteDirectoryScope }),
})

export const toUnsupportedState = (
  providerInstallationId: string,
  observation: SuccessfulConnectionObservation,
  candidate: ProviderModelDiscoveryCandidate,
  remoteDirectoryScope?: string,
): ModelDiscoveryState => ({
  providerInstallationId,
  providerConnectionId: observation.connection.connection.id,
  adapterId: observation.connection.discoveryAdapterId,
  contractVersion: 1,
  upstreamModel: candidate.upstreamModel,
  displayLabel: candidate.displayLabel,
  ...(candidate.modelFamily ? { modelFamily: candidate.modelFamily } : {}),
  strategy: observation.strategy,
  remoteState: 'present',
  missingConfirmationCount: 0,
  supported: false,
  reasonCode: 'model_support_descriptor_missing',
  ...(remoteDirectoryScope === undefined ? {} : { remoteDirectoryScope }),
})

export const disableWithdrawnModels = (
  catalog: ProviderConfigurationV5Catalog,
  discovery: ProviderModelDiscoveryV1,
  providerInstallationId: string,
): Readonly<{ catalog: ProviderConfigurationV5Catalog; withdrawnCount: number }> => {
  const withdrawnIds = new Set(
    discovery.models
      .filter(
        (model) =>
          model.providerInstallationId === providerInstallationId &&
          model.supported &&
          model.remoteState === 'withdrawn' &&
          model.modelConfigId,
      )
      .map((model) => model.modelConfigId),
  )
  let withdrawnCount = 0
  let defaults = catalog.defaults
  const clearDefaultIfMatching = (
    mediaKind: ProviderConfigurationV5MediaModelConfig['mediaKind'],
    modelConfigId: string,
  ): void => {
    const key =
      mediaKind === 'text'
        ? 'defaultTextModelId'
        : mediaKind === 'image'
          ? 'defaultImageModelId'
          : mediaKind === 'video'
            ? 'defaultVideoModelId'
            : 'defaultAudioModelId'
    const keys: readonly (keyof typeof defaults)[] =
      mediaKind === 'audio' ? [key, 'defaultSpeechModelId', 'defaultSoundModelId', 'defaultMusicModelId', 'defaultVideoToSoundModelId', 'defaultTextToSoundModelId'] : [key]
    for (const candidate of keys) {
      if (defaults[candidate] !== modelConfigId) continue
      defaults = { ...defaults }
      delete defaults[candidate]
    }
  }
  return {
    catalog: {
      ...catalog,
      mediaModelConfigs: catalog.mediaModelConfigs.map((model) => {
        if (!withdrawnIds.has(model.id)) return model
        clearDefaultIfMatching(model.mediaKind, model.id)
        if (!model.enabled) return model
        withdrawnCount += 1
        return { ...model, enabled: false }
      }),
      defaults,
    },
    withdrawnCount,
  }
}
