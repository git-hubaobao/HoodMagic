/**
 * Public storage entry point for V4-to-V5 provider configuration migration.
 *
 * Main-only catalog values remain inside the migration result. Renderer callers
 * must consume only the redacted runtime catalog projection.
 */
import {
  fail,
  MIGRATION_PLAN_VERSION,
  PROVIDER_CONFIGURATION_V5,
  type ProviderConfigurationV5MigrationResult,
  type V5ProviderCatalog,
} from './providerConfigurationV5Contracts'
import { migrateV4Catalog } from './providerConfigurationV5Migration'
import { requiredRecord } from './providerConfigurationV5Parsing'
import { toRuntimeCatalogSafeProjection } from './providerConfigurationV5Projection'
import { reconcileProviderConfigurationV5Defaults } from './mediaCatalogDefaults'
import { retireMoyuProviderConfiguration } from './providerConfigurationV5Retirement'
import { assertV5Catalog } from './providerConfigurationV5Validation'

export type { RetiredLegacyProtocol } from './legacy/retired/legacyProtocolParsing'
export { MODEL_PROTOCOL_RETIRED_REASON_CODE } from './legacy/retired/legacyProtocolParsing'
export type {
  AdapterId,
  CapabilitySchemaId,
  CredentialFanOutOperation,
  CredentialSchemaId,
  EndpointConfigurationStatus,
  EndpointSchemaId,
  JsonArray,
  JsonObject,
  JsonPrimitive,
  JsonValue,
  LegacyMediaModelProtocol,
  MainOnlyProviderConfigurationMigrationOutput,
  MediaKind,
  MediaModelConfig,
  MigrationPlan,
  ProviderConfigurationV5MigrationResult,
  ProviderConnection,
  ProviderConnectionSlotId,
  ProviderDefinitionId,
  ProviderProfile,
  RetainedLegacyProtocol,
  RetiredModelBinding,
  RuntimeCatalogSafeMediaModelConfig,
  RuntimeCatalogSafeProjection,
  RuntimeCatalogSafeProviderConnection,
  RuntimeCatalogSafeProviderProfile,
  RuntimeCatalogSafeRetiredModelBinding,
  V4MediaCatalogDefaults,
  V4MediaModelConfig,
  V4MediaProviderProfile,
  V4ProviderCatalogDocument,
  V5ProviderCatalog,
} from './providerConfigurationV5Contracts'
export {
  activeProviderAdapterTargets,
  MAX_MODEL_COUNT,
  MAX_PROFILE_COUNT,
  ProviderConfigurationV5MigrationError,
  retainedProtocolMigrationTargets,
} from './providerConfigurationV5Contracts'
export { toRuntimeCatalogSafeProjection } from './providerConfigurationV5Projection'

export const migrateProviderConfigurationV4ToV5 = (input: unknown): ProviderConfigurationV5MigrationResult => {
  const record = requiredRecord(input, 'provider configuration')
  if (record.version === PROVIDER_CONFIGURATION_V5) {
    const normalized = parseProviderConfigurationV5(input)
    const catalog = JSON.stringify(normalized) === JSON.stringify(input) ? input as V5ProviderCatalog : normalized
    return {
      status: 'already_migrated',
      mainOnly: {
        catalog,
        migrationPlan: {
          version: MIGRATION_PLAN_VERSION,
          sourceDataVersion: PROVIDER_CONFIGURATION_V5,
          targetDataVersion: PROVIDER_CONFIGURATION_V5,
          status: 'already_migrated',
          credentialFanOut: [],
        },
      },
      runtimeCatalog: toRuntimeCatalogSafeProjection(catalog),
    }
  }
  if (record.version !== 4) {
    fail('unsupported_provider_configuration_version', 'Provider configuration must be V4 or V5')
  }
  const migrated = migrateV4Catalog(input)
  const mainOnly = { ...migrated, catalog: { ...migrated.catalog, defaults: reconcileProviderConfigurationV5Defaults(migrated.catalog) } }
  return {
    status: 'migrated',
    mainOnly,
    runtimeCatalog: toRuntimeCatalogSafeProjection(mainOnly.catalog),
  }
}

export { assertV5Catalog } from './providerConfigurationV5Validation'

/** Validate the complete finite storage contract before crossing the Main persistence boundary. */
export const parseProviderConfigurationV5 = (input: unknown): V5ProviderCatalog => {
  const catalog = retireMoyuProviderConfiguration(input)
  assertV5Catalog(catalog)
  return structuredClone({ ...catalog, defaults: reconcileProviderConfigurationV5Defaults(catalog) })
}
