import { randomUUID } from 'node:crypto'
import { providerConfigurationCapacityErrorCode } from './providerConfigurationCapacityError'
import { createBuiltInModelSupportDescriptors, type ModelSupportDescriptor } from './discovery/ModelSupportRegistry'
import { upgradeImageSizingCapabilities } from './imageSizingCapabilityUpgrade'
import type {
  AdapterDefinition,
  CredentialBindingValues,
  CredentialSchema,
  EndpointSchema,
  MediaKind,
  ModelCapabilitySchema,
  ProviderConfigurationMutationReference,
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5CatalogStore,
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5MediaModelPublicDto,
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderConnectionPublicDto,
  ProviderConfigurationV5ProviderProfile,
  ProviderConnectionSlotDefinition,
  ProviderConnectionTestExecutor,
  ProviderDefinition,
  ProviderModelDiscoveryReadinessResolver,
} from './mediaConfigurationV5Contracts'
import {
  type CredentialBindingStore,
  fail,
  type MediaConfigurationV5ServiceDependencies,
  type MediaConfigurationV5ServiceErrorCode,
  toCredentialBindingSchema,
  validateId,
} from './mediaConfigurationV5Contracts'
import { planAudioServiceScopeMigration } from './providerAudioServiceScopeMigration'
import type { ProviderCapabilityRegistry } from './registry/ProviderCapabilityRegistry'
import {
  createBuiltInProviderTransportBindingResolver,
  type ProviderTransportBindingResolver,
} from './runtime/ProviderTransportBindingResolver'
import { upgradeVolcengineVideoCapabilities } from './volcengineVideoCapabilityUpgrade'
import { upgradeReviewedTextCapabilities } from './textModelCapabilityUpgrade'

const rethrowCatalogStorageError = (error: unknown): never => {
  if (error instanceof Error && error.name === 'MediaConfigurationV5ServiceError') throw error
  // Only the production parser's structured reason proves a finite catalog
  // capacity rejection. Arbitrary storage/network error text is not evidence.
  const capacityCode = providerConfigurationCapacityErrorCode(error)
  if (capacityCode) return fail(capacityCode)
  return fail('media_configuration_storage_failed')
}

export abstract class MediaConfigurationV5ServiceBase {
  protected readonly catalogStore: ProviderConfigurationV5CatalogStore
  protected readonly credentialStore: CredentialBindingStore
  protected readonly registry: ProviderCapabilityRegistry
  protected readonly modelSupportDescriptors: readonly ModelSupportDescriptor[]
  protected readonly modelDiscoveryReadinessResolver: ProviderModelDiscoveryReadinessResolver | undefined
  protected readonly transportBindingResolver: Pick<ProviderTransportBindingResolver, 'resolve'>
  protected readonly connectionTestExecutors: ReadonlyMap<string, ProviderConnectionTestExecutor>
  private readonly configurationMutationGuard: MediaConfigurationV5ServiceDependencies['configurationMutationGuard']
  private readonly createId: () => string

  protected constructor(dependencies: MediaConfigurationV5ServiceDependencies) {
    this.catalogStore = dependencies.catalogStore
    this.credentialStore = dependencies.credentialStore
    this.registry = dependencies.registry
    this.modelSupportDescriptors = Object.freeze([
      ...(dependencies.modelSupportDescriptors ??
        createBuiltInModelSupportDescriptors(this.registry.modelPresets.list())),
    ])
    this.modelDiscoveryReadinessResolver = dependencies.modelDiscoveryReadinessResolver
    this.transportBindingResolver =
      dependencies.transportBindingResolver ?? createBuiltInProviderTransportBindingResolver(this.registry)
    this.connectionTestExecutors = this.createConnectionTestExecutorMap(dependencies.connectionTestExecutors ?? [])
    this.configurationMutationGuard = dependencies.configurationMutationGuard
    this.createId = dependencies.createId ?? randomUUID
  }

  protected abstract assertCatalogIntegrity(catalog: ProviderConfigurationV5Catalog): true

  protected async readCatalog(options: { persistUpgrades?: boolean } = {}): Promise<ProviderConfigurationV5Catalog> {
    const prepared: ProviderConfigurationV5ProviderConnection[] = []
    try {
      let catalog = await this.catalogStore.read()
      if (options.persistUpgrades === false) {
        // Reference admission runs under a workflow lock. Pure capability
        // projection is safe here; catalog and credential-scope publication
        // stay with normal startup/settings reads outside that lock.
        catalog = upgradeReviewedTextCapabilities(
          upgradeVolcengineVideoCapabilities(upgradeImageSizingCapabilities(catalog)), this.modelSupportDescriptors)
        // A recognized old Music model may still point at the shared Audio
        // service. Validate its complete migrated shape, but do not project a
        // connection whose credential copy has not been formally published.
        const scoped = planAudioServiceScopeMigration(catalog).catalog
        this.assertCatalogIntegrity(scoped)
        const deferred = new Set(catalog.mediaModelConfigs.filter(model =>
          scoped.mediaModelConfigs.find(candidate => candidate.id === model.id)?.providerConnectionId !== model.providerConnectionId,
        ).map(model => model.id))
        if (deferred.size) catalog = {
          ...catalog, mediaModelConfigs: catalog.mediaModelConfigs.filter(model => !deferred.has(model.id)),
          defaults: Object.fromEntries(Object.entries(catalog.defaults).filter(([, id]) => !id || !deferred.has(id))),
        }
        this.assertCatalogIntegrity(catalog)
        return structuredClone(catalog)
      }
      const upgraded = planAudioServiceScopeMigration(
        upgradeReviewedTextCapabilities(
          upgradeVolcengineVideoCapabilities(upgradeImageSizingCapabilities(catalog)), this.modelSupportDescriptors),
      ).catalog
      if (upgraded !== catalog) {
        catalog = await this.catalogStore.transact((current) => this.upgradeCatalog(current, prepared))
      }
      this.assertCatalogIntegrity(catalog)
      return structuredClone(catalog)
    } catch (error) {
      await this.reclaimUnpublishedMigrationBindings(prepared)
      return rethrowCatalogStorageError(error)
    }
  }

  private async upgradeCatalog(
    current: ProviderConfigurationV5Catalog,
    prepared: ProviderConfigurationV5ProviderConnection[],
  ): Promise<ProviderConfigurationV5Catalog> {
    const migration = planAudioServiceScopeMigration(
      upgradeReviewedTextCapabilities(
        upgradeVolcengineVideoCapabilities(upgradeImageSizingCapabilities(current)), this.modelSupportDescriptors),
    )
    for (const { source, target } of migration.credentialCopies) {
      const schema = toCredentialBindingSchema(this.requireCredentialSchema(source.credentialSchemaId))
      const values = await this.credentialStore.getBinding(source.credentialBindingId, schema)
      if (values) {
        prepared.push(target)
        await this.credentialStore.replaceBinding(target.credentialBindingId, schema, values)
      }
    }
    return migration.catalog
  }

  private async reclaimUnpublishedMigrationBindings(
    prepared: readonly ProviderConfigurationV5ProviderConnection[],
  ): Promise<void> {
    if (!prepared.length) return
    // Serialize pointer inspection and reclamation with other migrations.
    // If storage cannot enter a transaction, retain the bounded deterministic
    // binding for retry rather than risk deleting a concurrently published key.
    try {
      await this.catalogStore.transact(async (current) => {
        for (const target of prepared) {
          if (!current.providerConnections.some((item) => item.credentialBindingId === target.credentialBindingId))
            await this.deleteBindingBestEffort(
              target.credentialBindingId,
              this.requireCredentialSchema(target.credentialSchemaId),
            )
        }
        return current
      })
    } catch {
      /* A later retry reuses the same binding identity. */
    }
  }

  protected async transactCatalog(
    mutator: (
      catalog: ProviderConfigurationV5Catalog,
    ) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>,
  ): Promise<ProviderConfigurationV5Catalog> {
    const prepared: ProviderConfigurationV5ProviderConnection[] = []
    try {
      const catalog = await this.catalogStore.transact(async (current) => {
        const upgraded = await this.upgradeCatalog(current, prepared)
        this.assertCatalogIntegrity(upgraded)
        const next = await mutator(structuredClone(upgraded))
        this.assertCatalogIntegrity(next)
        return structuredClone(next)
      })
      this.assertCatalogIntegrity(catalog)
      return structuredClone(catalog)
    } catch (error) {
      await this.reclaimUnpublishedMigrationBindings(prepared)
      return rethrowCatalogStorageError(error)
    }
  }

  protected createConnectionTestExecutorMap(
    executors: readonly ProviderConnectionTestExecutor[],
  ): ReadonlyMap<string, ProviderConnectionTestExecutor> {
    const entries = new Map<string, ProviderConnectionTestExecutor>()
    for (const executor of executors) {
      const adapterId = validateId(executor.adapterId, 'invalid_provider_catalog')
      if (executor.contractVersion !== 1 || typeof executor.execute !== 'function') {
        return fail('invalid_provider_catalog')
      }
      const adapter = this.registry.adapters.get(adapterId, executor.contractVersion)
      if (!adapter || adapter.connectionTestSupport.mode !== 'non_billable_probe') {
        return fail('invalid_provider_catalog')
      }
      const key = this.connectionTestExecutorKey(adapterId, executor.contractVersion)
      if (entries.has(key)) return fail('invalid_provider_catalog')
      entries.set(key, executor)
    }
    return entries
  }

  protected connectionTestExecutorKey(adapterId: string, contractVersion: 1): string {
    return `${adapterId}@${contractVersion}`
  }

  /**
   * Guard destructive catalog changes against nonterminal Main tasks. A guard
   * failure is intentionally fail-closed because the task's historic
   * endpoint/credential transport is never persisted alongside a Run.
   */
  protected async assertProviderConfigurationMutationAllowed(
    reference: ProviderConfigurationMutationReference,
  ): Promise<void> {
    const hasReference =
      (reference.providerProfileIds?.length ?? 0) > 0 ||
      (reference.providerConnectionIds?.length ?? 0) > 0 ||
      (reference.modelConfigIds?.length ?? 0) > 0
    if (!hasReference || !this.configurationMutationGuard) return
    try {
      await this.configurationMutationGuard.assertMutationAllowed(reference)
    } catch (error) {
      if (error instanceof Error && error.name === 'MediaConfigurationV5ServiceError') throw error
      return fail('provider_configuration_inspection_failed')
    }
  }

  protected withProviderConfigurationAdmission<T>(operation: () => Promise<T>): Promise<T> {
    return this.configurationMutationGuard?.withMutationAdmission?.(operation) ?? operation()
  }

  protected assertRegistryFingerprint(value: unknown): void {
    if (value === undefined) return
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) {
      fail('registry_fingerprint_invalid')
    }
    if (value !== this.registry.toPublicManifest().registryFingerprint) {
      fail('registry_fingerprint_stale')
    }
  }

  protected validateConnectionTestReasonCode(value: unknown): string {
    if (
      typeof value !== 'string' ||
      value.length === 0 ||
      value.length > 128 ||
      value !== value.trim() ||
      !/^[a-z][a-z0-9_]*$/u.test(value)
    ) {
      return 'connection_test_failed'
    }
    return value
  }

  protected requireProviderDefinition(profile: ProviderConfigurationV5ProviderProfile): ProviderDefinition {
    const definition = this.registry.providerDefinitions.get(profile.providerDefinitionId)
    if (!definition) return fail('invalid_provider_catalog')
    return definition
  }

  protected requireSlot(definition: ProviderDefinition, slotId: unknown): ProviderConnectionSlotDefinition {
    const normalizedSlotId = validateId(slotId, 'provider_connection_contract_mismatch')
    const slot = definition.connectionSlots.find((candidate) => candidate.slotId === normalizedSlotId)
    if (!slot) return fail('provider_connection_contract_mismatch')
    return slot
  }

  protected requireEndpointSchema(id: string): EndpointSchema {
    const schema = this.registry.endpointSchemas.get(id)
    if (!schema) return fail('provider_connection_contract_mismatch')
    return schema
  }

  protected requireCredentialSchema(id: string): CredentialSchema {
    const schema = this.registry.credentialSchemas.get(id)
    if (!schema) return fail('provider_connection_contract_mismatch')
    return schema
  }

  protected requireCapabilitySchema(id: string): ModelCapabilitySchema {
    const schema = this.registry.modelCapabilitySchemas.get(id)
    if (!schema) return fail('model_capability_invalid')
    return schema
  }

  protected requireProfile(
    catalog: ProviderConfigurationV5Catalog,
    providerProfileId: string,
  ): ProviderConfigurationV5ProviderProfile {
    const profile = catalog.providerProfiles.find((candidate) => candidate.id === providerProfileId)
    if (!profile) return fail('provider_profile_not_found')
    return profile
  }

  protected requireConnection(
    catalog: ProviderConfigurationV5Catalog,
    providerConnectionId: string,
  ): ProviderConfigurationV5ProviderConnection {
    const connection = catalog.providerConnections.find((candidate) => candidate.id === providerConnectionId)
    if (!connection) return fail('provider_connection_not_found')
    return connection
  }

  protected requireModel(
    catalog: ProviderConfigurationV5Catalog,
    modelConfigId: string,
  ): ProviderConfigurationV5MediaModelConfig {
    const model = catalog.mediaModelConfigs.find((candidate) => candidate.id === modelConfigId)
    if (!model) return fail('media_model_not_found')
    return model
  }

  protected requireConnectionProfile(
    connection: ProviderConfigurationV5ProviderConnection,
    providerProfileId: string,
  ): void {
    if (connection.providerProfileId !== providerProfileId) fail('provider_connection_profile_mismatch')
  }

  protected assertConnectionMatchesAdapter(
    profile: ProviderConfigurationV5ProviderProfile,
    connection: ProviderConfigurationV5ProviderConnection,
    slot: ProviderConnectionSlotDefinition,
    adapter: AdapterDefinition,
  ): void {
    if (
      !adapter.supportedProviderDefinitionIds.includes(profile.providerDefinitionId) ||
      !adapter.supportedConnectionSlotIds.includes(slot.slotId) ||
      !slot.allowedAdapterIds.includes(adapter.adapterId) ||
      !slot.mediaKinds.includes(adapter.mediaKind) ||
      !adapter.endpointSchemaIds.includes(connection.endpointSchemaId) ||
      !adapter.credentialSchemaIds.includes(connection.credentialSchemaId)
    ) {
      fail('provider_connection_contract_mismatch')
    }
  }

  protected assertUnusedIdentity(catalog: ProviderConfigurationV5Catalog, id: string): void {
    if (
      catalog.providerProfiles.some((entry) => entry.id === id) ||
      catalog.providerConnections.some((entry) => entry.id === id || entry.credentialBindingId === id) ||
      catalog.mediaModelConfigs.some((entry) => entry.id === id) ||
      catalog.retiredModelBindings.some((entry) => entry.modelConfigId === id)
    ) {
      fail('media_model_identity_conflict')
    }
  }

  protected assertNoModelIdentityConflict(
    catalog: ProviderConfigurationV5Catalog,
    candidate: ProviderConfigurationV5MediaModelConfig,
  ): void {
    if (
      catalog.mediaModelConfigs.some(
        (model) =>
          model.providerConnectionId === candidate.providerConnectionId &&
          model.adapterId === candidate.adapterId &&
          model.upstreamModel === candidate.upstreamModel,
      )
    ) {
      fail('media_model_identity_conflict')
    }
  }

  protected requirePublicConnection(
    catalog: import('./mediaConfigurationV5Contracts').ProviderConfigurationV5RuntimeCatalogPublicDto,
    connectionId: string,
  ): ProviderConfigurationV5ProviderConnectionPublicDto {
    const connection = catalog.providerConnections.find((candidate) => candidate.id === connectionId)
    if (!connection) return fail('media_configuration_storage_failed')
    return connection
  }

  protected requirePublicModel(
    catalog: import('./mediaConfigurationV5Contracts').ProviderConfigurationV5RuntimeCatalogPublicDto,
    modelId: string,
  ): ProviderConfigurationV5MediaModelPublicDto {
    const model = catalog.mediaModelConfigs.find((candidate) => candidate.id === modelId)
    if (!model) return fail('media_configuration_storage_failed')
    return model
  }

  protected async replaceBindingBeforeCatalogPublish(
    credentialBindingId: string,
    schema: CredentialSchema,
    values: CredentialBindingValues | undefined,
  ): Promise<void> {
    if (values === undefined) return
    try {
      await this.credentialStore.replaceBinding(credentialBindingId, toCredentialBindingSchema(schema), values)
    } catch {
      return fail('credential_operation_failed')
    }
  }

  protected async deleteBindingBestEffort(credentialBindingId: string, schema: CredentialSchema): Promise<void> {
    try {
      await this.credentialStore.deleteBinding(credentialBindingId, toCredentialBindingSchema(schema))
    } catch {
      // The catalog pointer is authoritative after publish; cleanup is best-effort.
    }
  }

  protected nextId(code: MediaConfigurationV5ServiceErrorCode): string {
    return validateId(this.createId(), code)
  }

  protected validateBoolean(value: unknown, code: MediaConfigurationV5ServiceErrorCode): boolean {
    if (typeof value !== 'boolean') return fail(code)
    return value
  }

  protected isMediaKind(value: unknown): value is MediaKind {
    return value === 'text' || value === 'image' || value === 'video' || value === 'audio'
  }

  protected setDefaultValue(
    defaults: {
      defaultTextModelId?: string
      defaultImageModelId?: string
      defaultVideoModelId?: string
      defaultAudioModelId?: string
      defaultSpeechModelId?: string
      defaultSoundModelId?: string
      defaultMusicModelId?: string
      defaultVideoToSoundModelId?: string
      defaultTextToSoundModelId?: string
    },
    mediaKind: MediaKind,
    modelId: string | undefined,
    audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound',
  ): void {
    const key =
      mediaKind === 'text'
        ? 'defaultTextModelId'
        : mediaKind === 'image'
          ? 'defaultImageModelId'
          : mediaKind === 'video'
            ? 'defaultVideoModelId'
            : 'defaultAudioModelId'
    if (mediaKind === 'audio' && audioIntent) {
      const intentKey =
        audioIntent === 'speech' || audioIntent === 'sound' ? 'defaultSpeechModelId' :
        audioIntent === 'video_to_sound' ? 'defaultVideoToSoundModelId' :
        audioIntent === 'text_to_sound' ? 'defaultTextToSoundModelId' : 'defaultMusicModelId'
      if (modelId === undefined) {
        if (defaults[key] === defaults[intentKey]) delete defaults[key]
        delete defaults[intentKey]
      } else {
        defaults[key] = modelId
        defaults[intentKey] = modelId
      }
    } else if (modelId === undefined) delete defaults[key]
    else defaults[key] = modelId
  }
}
