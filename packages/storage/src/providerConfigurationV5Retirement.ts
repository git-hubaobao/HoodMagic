import type { RetiredLegacyProtocol } from './legacy/retired/legacyProtocolParsing'
import type { RetiredModelBinding, V5ProviderCatalog } from './providerConfigurationV5Contracts'
import { retiredMoyuAdapterTargets } from './providerConfigurationV5ExpandedTargets'
import { assertV5Catalog } from './providerConfigurationV5Validation'
import { reconcileProviderConfigurationV5Defaults } from './mediaCatalogDefaults'

/** Pure, idempotent read migration. The data store's atomic write owns durability.
 * Exact persisted adapter identities are authoritative; names and URLs never
 * turn a generic connection into a retired vendor connection.
 */
export function retireMoyuProviderConfiguration(input: unknown): V5ProviderCatalog {
  assertV5Catalog(input, true)
  const retiredIds = new Set<string>(retiredMoyuAdapterTargets.map(target => target.adapterId))
  const retiring = input.mediaModelConfigs.filter(model => retiredIds.has(model.adapterId))
  if (retiring.length === 0) return input
  const models = input.mediaModelConfigs.filter(model => !retiredIds.has(model.adapterId))
  const retired: RetiredModelBinding[] = retiring.map(model => ({
    modelConfigId: model.id,
    mediaKind: model.mediaKind,
    retiredProtocol: model.adapterId as RetiredLegacyProtocol,
    label: model.label,
    retiredAtDataVersion: 5,
    retirementRevision: 1,
    reasonCode: 'model_protocol_retired',
    sourceModel: structuredClone(model),
  }))
  const touched = new Set(retiring.map(model => model.providerConnectionId))
  const liveConnections = new Set(models.map(model => model.providerConnectionId))
  const providerConnections = input.providerConnections.map(connection =>
    touched.has(connection.id) && !liveConnections.has(connection.id)
      ? { ...connection, enabled: false } : connection)
  const catalog = {
    ...input,
    providerConnections,
    mediaModelConfigs: models,
    retiredModelBindings: [...input.retiredModelBindings, ...retired],
  }
  return { ...catalog, defaults: reconcileProviderConfigurationV5Defaults(catalog) }
}
