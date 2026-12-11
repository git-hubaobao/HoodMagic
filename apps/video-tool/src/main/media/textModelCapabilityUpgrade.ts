import type { ModelSupportDescriptor } from './discovery/ModelSupportRegistry'
import type { ProviderConfigurationV5Catalog } from './mediaConfigurationV5Contracts'

const reviewedOldTextModels = new Set([
  'gpt-5.5',
  'doubao-seed-2-1-pro-260628',
  'doubao-seed-2-1-turbo-260628',
])

const equalCapabilities = (left: Readonly<Record<string, unknown>>, right: Readonly<Record<string, unknown>>): boolean =>
  Object.keys(left).length === Object.keys(right).length &&
  Object.entries(right).every(([key, value]) => JSON.stringify(left[key]) === JSON.stringify(value))

/**
 * Upgrade only the complete prior builtin snapshot, including its exact
 * provider/model/adapter identity. Explicit false values, custom limits and
 * unreviewed aliases remain owned by the user. IDs, defaults and disabled
 * state are untouched, and an explicit Responses override is preserved.
 */
export const upgradeReviewedTextCapabilities = (
  catalog: ProviderConfigurationV5Catalog,
  descriptors: readonly ModelSupportDescriptor[],
): ProviderConfigurationV5Catalog => {
  let changed = false
  const mediaModelConfigs = catalog.mediaModelConfigs.map((model) => {
    if (model.mediaKind !== 'text' || !reviewedOldTextModels.has(model.upstreamModel)) return model
    const connection = catalog.providerConnections.find((entry) => entry.id === model.providerConnectionId)
    const profile = catalog.providerProfiles.find((entry) => entry.id === connection?.providerProfileId)
    const descriptor = descriptors.find((entry) =>
      entry.providerDefinitionId === profile?.providerDefinitionId &&
      entry.adapterId === model.adapterId && entry.contractVersion === model.contractVersion &&
      entry.mediaKind === model.mediaKind && entry.capabilitySchemaId === model.capabilitySchemaId &&
      entry.upstreamModelIds.includes(model.upstreamModel))
    if (!descriptor || descriptor.capabilityValues.supportsImageInput !== true) return model
    const { supportsImageInput: _image, ...oldValues } = descriptor.capabilityValues
    const { protocol, ...actual } = model.capabilityValues
    if (protocol !== undefined && protocol !== 'responses' && protocol !== 'chat-completions') return model
    const expected = protocol === 'responses' && actual.tokenParameter === 'max_output_tokens'
      ? { ...oldValues, tokenParameter: 'max_output_tokens' } : oldValues
    if (!equalCapabilities(actual, expected)) return model
    changed = true
    return { ...model, capabilityValues: { ...model.capabilityValues, supportsImageInput: true } }
  })
  return changed ? { ...catalog, mediaModelConfigs } : catalog
}
