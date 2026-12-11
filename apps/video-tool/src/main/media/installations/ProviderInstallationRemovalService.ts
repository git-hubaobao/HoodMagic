import { createHash, randomUUID } from 'node:crypto'
import {
  addProviderModelDiscoveryRemoval,
  createDefaultProviderConfigurationV5,
  createDefaultProviderModelDiscoveryV1,
  isProviderModelDiscoveryRemoved,
  removeProviderModelDiscoveryRemoval,
  type VideoToolData,
} from '@hoodmagic/storage'
import type {
  InspectProviderInstallationRemovalRequest,
  ProviderInstallationRemovalInspectionPublicDto,
  RemoveManagedProviderModelRequest,
  RemoveManagedProviderModelsRequest,
  RemoveProviderInstallationRequest,
  RestoreManagedProviderModelRequest,
  RestoreManagedProviderModelResultPublicDto,
  SetManagedProviderModelEnabledRequest,
} from '../../../shared/providerInstallationContracts'
import type { VideoToolDataStore } from '../../videoToolDataStore'
import { resolveManualModelSupport } from '../discovery/CompatibleTextModelSupport'
import { discoveryConnectionEvidenceScope } from '../discovery/DiscoveryEvidenceScope'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../discovery/ModelSupportRegistry'
import { MediaConfigurationV5ServiceError } from '../mediaConfigurationV5Contracts'
import type {
  ProviderConfigurationTaskInspection,
  ProviderCapabilityManifestPublicDto,
  ProviderConfigurationMutationGuard,
  ProviderConfigurationMutationReference,
} from '../mediaConfigurationV5Contracts'
import type { MediaConfigurationV5Service } from '../mediaConfigurationV5Service'
import { isRunnableVideoConnection } from './ProviderInstallationConnectionScopes'
import { discoveryOnlyModelId } from './ProviderInstallationManagedModelProjection'
import { toProviderInstallationPublicId } from './ProviderInstallationProjection'
import { removedProviderModelBindings, stopRemovedModelLegacyTasks, type RemovedProviderModelBinding } from '../ProviderModelRemoval'
import {
  failProviderInstallation,
  validateProviderInstallationFingerprint,
  validateProviderInstallationIdentifier,
} from './ProviderInstallationValidation'

type Catalog = NonNullable<VideoToolData['providerConfigurationV5']>
type Discovery = NonNullable<VideoToolData['providerModelDiscoveryV1']>
type CatalogModel = Catalog['mediaModelConfigs'][number]
type DiscoveryIdentity = Readonly<{
  providerInstallationId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: number
  upstreamModel: string
}>
type Dependencies = Readonly<{
  dataStore: Pick<VideoToolDataStore, 'read' | 'transact'>
  mediaConfigurationV5Service: Pick<MediaConfigurationV5Service, 'listProviderCapabilityManifest'>
  configurationMutationGuard?: ProviderConfigurationMutationGuard
  /** Starts independent local cleanup after the durable deletion fact is visible. Never awaited. */
  onManagedModelsRemoved?: (bindings: readonly RemovedProviderModelBinding[]) => void
}>

const MAX_BATCH_MODEL_COUNT = 200

const removeDefaults = (catalog: Catalog, modelIds: ReadonlySet<string>): Catalog['defaults'] =>
  Object.fromEntries(Object.entries(catalog.defaults).filter(([, id]) => !modelIds.has(id)))

const modelRemovalIdentity = (catalog: Catalog, model: CatalogModel): DiscoveryIdentity | undefined => {
  const connection = catalog.providerConnections.find((candidate) => candidate.id === model.providerConnectionId)
  const profile =
    connection === undefined
      ? undefined
      : catalog.providerProfiles.find((candidate) => candidate.id === connection.providerProfileId)
  return connection && profile
    ? {
        providerInstallationId: toProviderInstallationPublicId(profile.id),
        providerConnectionId: connection.id,
        adapterId: model.adapterId,
        contractVersion: model.contractVersion,
        upstreamModel: model.upstreamModel,
      }
    : undefined
}

const removalIdentityForRecord = (record: Discovery['models'][number]): DiscoveryIdentity => ({
  providerInstallationId: record.providerInstallationId,
  providerConnectionId: record.providerConnectionId,
  adapterId: record.adapterId,
  contractVersion: record.contractVersion,
  upstreamModel: record.upstreamModel,
})

const matchesDiscoveryModelId = (record: Discovery['models'][number], modelId: string): boolean =>
  record.modelConfigId === modelId ||
  (!record.supported && record.modelConfigId === undefined && discoveryOnlyModelId(record) === modelId)

const removalBelongsToInstallation = (
  removalIdentity: string,
  installationId: string,
  connectionIds: ReadonlySet<string>,
): boolean => {
  try {
    const [removedInstallationId, removedConnectionId] = JSON.parse(removalIdentity) as unknown[]
    return removedInstallationId === installationId || connectionIds.has(String(removedConnectionId))
  } catch {
    // A storage sanitizer normally prevents this. Retaining an unparseable
    // tombstone is safer than accidentally applying it to a future profile.
    return false
  }
}

const isModelContractSupported = (
  catalog: Catalog,
  manifest: ProviderCapabilityManifestPublicDto,
  model: CatalogModel,
): boolean => {
  const connection = catalog.providerConnections.find((candidate) => candidate.id === model.providerConnectionId)
  const profile =
    connection === undefined
      ? undefined
      : catalog.providerProfiles.find((candidate) => candidate.id === connection.providerProfileId)
  const definition =
    profile === undefined
      ? undefined
      : manifest.providerDefinitions.find((candidate) => candidate.id === profile.providerDefinitionId)
  const slot = definition?.connectionSlots.find((candidate) => candidate.slotId === connection?.slotId)
  const adapter = manifest.adapters.find(
    (candidate) => candidate.adapterId === model.adapterId && candidate.contractVersion === model.contractVersion,
  )
  const template =
    profile && model.templateId !== undefined && model.templateVersion === 1
      ? resolveManualModelSupport(
          profile.providerDefinitionId,
          model.upstreamModel,
          model.templateId,
          new ModelSupportRegistry(createBuiltInModelSupportDescriptors(manifest.modelPresets)),
        )
      : undefined
  const modelSupported =
    model.templateId !== undefined
      ? template &&
        template.adapterId === model.adapterId &&
        template.capabilitySchemaId === model.capabilitySchemaId &&
        Object.keys(template.capabilityValues).length === Object.keys(model.capabilityValues).length &&
        Object.entries(template.capabilityValues).every(
          ([key, value]) => JSON.stringify(model.capabilityValues[key]) === JSON.stringify(value),
        )
      : manifest.modelPresets.some(
          (preset) =>
            preset.providerDefinitionId === profile?.providerDefinitionId &&
            preset.adapterId === model.adapterId &&
            preset.contractVersion === model.contractVersion &&
            preset.upstreamModel === model.upstreamModel &&
            preset.mediaKind === model.mediaKind &&
            preset.capabilitySchemaId === model.capabilitySchemaId &&
            Object.keys(preset.capabilityValues).length === Object.keys(model.capabilityValues).length &&
            Object.entries(preset.capabilityValues).every(([key, value]) => JSON.stringify(model.capabilityValues[key]) === JSON.stringify(value)),
        )
  return Boolean(
    modelSupported &&
      connection &&
      profile &&
      (model.mediaKind !== 'video' || isRunnableVideoConnection(profile, connection)) &&
      slot &&
      adapter &&
      adapter.buildStatus.state === 'supported' &&
      adapter.mediaKind === model.mediaKind &&
      slot.allowedAdapterIds.includes(model.adapterId) &&
      adapter.supportedProviderDefinitionIds.includes(profile.providerDefinitionId) &&
      adapter.supportedConnectionSlotIds.includes(connection.slotId) &&
      adapter.endpointSchemaIds.includes(connection.endpointSchemaId) &&
      adapter.credentialSchemaIds.includes(connection.credentialSchemaId),
  )
}

const mutationReferenceForModels = (
  catalog: Catalog,
  modelIds: ReadonlySet<string>,
): ProviderConfigurationMutationReference => {
  const models = catalog.mediaModelConfigs.filter((model) => modelIds.has(model.id))
  const connectionIds = new Set(models.map((model) => model.providerConnectionId))
  const profileIds = new Set(
    catalog.providerConnections
      .filter((connection) => connectionIds.has(connection.id))
      .map((connection) => connection.providerProfileId),
  )
  return {
    providerProfileIds: [...profileIds],
    providerConnectionIds: [...connectionIds],
    modelConfigIds: models.map((model) => model.id),
  }
}

export class ProviderInstallationRemovalService {
  private readonly removalConfirmations = new Map<string, string>()
  private readonly removalOperations = new Map<string, Promise<void>>()
  private readonly removalTargetsInFlight = new Set<string>()
  constructor(private readonly dependencies: Dependencies) {}

  async inspectProviderInstallationRemoval(request: InspectProviderInstallationRemovalRequest): Promise<ProviderInstallationRemovalInspectionPublicDto> {
    const installationId = await this.validateRequest(request, 'providerInstallationId')
    if (this.removalTargetsInFlight.has(installationId)) {
      return {
        providerInstallationId: installationId,
        state: 'removal_pending',
        activeTaskCount: 0,
        historicalUnknownCount: 0,
      }
    }
    try {
      const { catalog, reference } = await this.removalContext(installationId)
      const inspection = await this.inspectMutation(reference)
      const confirmationToken = ['allowed', 'historical_unknown'].includes(inspection.state) ? randomUUID() : undefined
      if (confirmationToken) {
        this.removalConfirmations.set(confirmationToken, this.confirmationSignature(installationId, catalog, inspection))
        if (this.removalConfirmations.size > 200) this.removalConfirmations.delete(this.removalConfirmations.keys().next().value!)
      }
      return { providerInstallationId: installationId, state: inspection.state,
        activeTaskCount: inspection.activeTaskCount + (inspection.recoverableTaskCount ?? 0),
        historicalUnknownCount: inspection.historicalUnknownTaskIds.length, confirmationToken }
    } catch (error) {
      if (error instanceof Error && error.message === 'provider_installation_not_found')
        return { providerInstallationId: installationId, state: 'removed', activeTaskCount: 0, historicalUnknownCount: 0 }
      return { providerInstallationId: installationId, state: 'inspection_failed', activeTaskCount: 0, historicalUnknownCount: 0 }
    }
  }

  private async removalContext(installationId: string) {
    const current = await this.dependencies.dataStore.read()
    const catalog = current.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
    const profile = catalog.providerProfiles.find((candidate) => toProviderInstallationPublicId(candidate.id) === installationId)
    if (!profile) return failProviderInstallation('provider_installation_not_found')
    const connections = catalog.providerConnections.filter((connection) => connection.providerProfileId === profile.id)
    return { catalog, reference: { providerProfileIds: [profile.id], providerConnectionIds: connections.map((connection) => connection.id),
      modelConfigIds: catalog.mediaModelConfigs.filter((model) => connections.some((connection) => connection.id === model.providerConnectionId)).map((model) => model.id) } }
  }

  private confirmationSignature(installationId: string, catalog: Catalog, inspection: ProviderConfigurationTaskInspection): string {
    const profiles = catalog.providerProfiles.filter((profile) => toProviderInstallationPublicId(profile.id) === installationId)
    const connections = catalog.providerConnections.filter((connection) => profiles.some((profile) => profile.id === connection.providerProfileId))
    const models = catalog.mediaModelConfigs.filter((model) => connections.some((connection) => connection.id === model.providerConnectionId))
    const defaults = Object.fromEntries(Object.entries(catalog.defaults).filter(([, id]) => models.some((model) => model.id === id)))
    return createHash('sha256').update(JSON.stringify([installationId, profiles, connections, models, defaults, [...inspection.historicalUnknownTaskIds].sort()])).digest('hex')
  }

  private async inspectMutation(reference: ProviderConfigurationMutationReference): Promise<ProviderConfigurationTaskInspection> {
    try {
      const guard = this.dependencies.configurationMutationGuard
      if (guard?.inspectMutation) return await guard.inspectMutation(reference)
      await guard?.assertMutationAllowed(reference)
      return { state: 'allowed', activeTaskCount: 0, historicalUnknownTaskIds: [] }
    } catch (error) {
      const code = error instanceof MediaConfigurationV5ServiceError ? error.code : undefined
      return { state: code === 'provider_configuration_in_flight' ? 'active_execution' : code === 'provider_configuration_recovering' ? 'recovering' : code === 'provider_configuration_recoverable_remote' ? 'recoverable_remote' : 'inspection_failed', activeTaskCount: code === 'provider_configuration_in_flight' ? 1 : 0, historicalUnknownTaskIds: [] }
    }
  }

  private withMutationAdmission<T>(operation: () => Promise<T>): Promise<T> {
    return this.dependencies.configurationMutationGuard?.withMutationAdmission?.(operation) ?? operation()
  }

  async removeProviderInstallation(request: RemoveProviderInstallationRequest): Promise<void> {
    // Validate before deduplication so extra fields or stale fingerprints cannot
    // borrow an already admitted operation. The final commit still revalidates.
    const { identity: providerInstallationId } = this.validateRequestStructure(request, 'providerInstallationId', true)
    const operationKey = JSON.stringify([request.registryFingerprint, providerInstallationId, request.confirmationToken ?? null])
    const previous = this.removalOperations.get(operationKey)
    if (previous) return previous
    if (this.removalTargetsInFlight.has(providerInstallationId))
      throw new MediaConfigurationV5ServiceError('provider_configuration_in_flight')
    this.removalTargetsInFlight.add(providerInstallationId)
    // Enter the admission boundary synchronously, in the same order as task
    // submissions. Fingerprint checks happen again inside that boundary.
    const operation = (async () => this.withMutationAdmission(() => this.commitProviderRemoval(request)))()
    this.removalOperations.set(operationKey, operation)
    try {
      return await operation
    } finally {
      this.removalOperations.delete(operationKey)
      this.removalTargetsInFlight.delete(providerInstallationId)
    }
  }

  private async commitProviderRemoval(request: RemoveProviderInstallationRequest): Promise<void> {
    const installationId = await this.validateRequest(request, 'providerInstallationId', true)
    let context: Awaited<ReturnType<ProviderInstallationRemovalService['removalContext']>>
    try { context = await this.removalContext(installationId) } catch (error) {
      if (error instanceof Error && error.message === 'provider_installation_not_found') throw error
      throw new MediaConfigurationV5ServiceError('provider_configuration_inspection_failed')
    }
    const inspection = await this.inspectMutation(context.reference)
    const errorCodes = { active_execution: 'provider_configuration_in_flight', recoverable_remote: 'provider_configuration_recoverable_remote', recovering: 'provider_configuration_recovering', inspection_failed: 'provider_configuration_inspection_failed' } as const
    if (inspection.state in errorCodes) throw new MediaConfigurationV5ServiceError(errorCodes[inspection.state as keyof typeof errorCodes])
    const signature = this.confirmationSignature(installationId, context.catalog, inspection)
    if (request.confirmationToken !== undefined && this.removalConfirmations.get(request.confirmationToken) !== signature) {
      throw new MediaConfigurationV5ServiceError('provider_configuration_state_changed')
    }
    if (inspection.historicalUnknownTaskIds.length > 0 && !request.confirmationToken) {
      throw new MediaConfigurationV5ServiceError('provider_configuration_confirmation_required')
    }
    await this.dependencies.dataStore.transact((data) => {
      const catalog = data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
      if (this.confirmationSignature(installationId, catalog, inspection) !== signature) throw new MediaConfigurationV5ServiceError('provider_configuration_state_changed')
      const discovery = data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1()
      const profile = catalog.providerProfiles.find(
        (candidate) => toProviderInstallationPublicId(candidate.id) === installationId,
      )
      if (!profile) return failProviderInstallation('provider_installation_not_found')
      const connectionIds = new Set(
        catalog.providerConnections.filter((item) => item.providerProfileId === profile.id).map((item) => item.id),
      )
      const modelIds = new Set(
        catalog.mediaModelConfigs.filter((item) => connectionIds.has(item.providerConnectionId)).map((item) => item.id),
      )
      // Catalog and discovery are published together. Historical runs, artifacts,
      // workflows, and Main credential bindings are outside this removal.
      return {
        ...data,
        providerConfigurationV5: {
          ...catalog,
          providerProfiles: catalog.providerProfiles.filter((item) => item.id !== profile.id),
          providerConnections: catalog.providerConnections.filter((item) => !connectionIds.has(item.id)),
          mediaModelConfigs: catalog.mediaModelConfigs.filter((item) => !modelIds.has(item.id)),
          defaults: removeDefaults(catalog, modelIds),
        },
        providerModelDiscoveryV1: {
          ...discovery,
          providers: discovery.providers.filter((item) => item.providerInstallationId !== installationId),
          models: discovery.models.filter(
            (item) => item.providerInstallationId !== installationId && !connectionIds.has(item.providerConnectionId),
          ),
          removedModels: (discovery.removedModels ?? []).filter(
            (item) => !removalBelongsToInstallation(item.identity, installationId, connectionIds),
          ),
        },
      }
    })
    if (request.confirmationToken) this.removalConfirmations.delete(request.confirmationToken)
  }

  async removeManagedModel(request: RemoveManagedProviderModelRequest): Promise<void> {
    const modelId = await this.validateRequest(request, 'modelConfigId')
    await this.removeManagedModelIds([modelId])
  }

  async removeManagedModels(request: RemoveManagedProviderModelsRequest): Promise<void> {
    const modelConfigIds = await this.validateManagedModelRemovalRequest(request)
    await this.removeManagedModelIds(modelConfigIds)
  }

  private async removeManagedModelIds(modelConfigIds: readonly string[]): Promise<void> {
    return this.withMutationAdmission(() => this.commitManagedModelRemoval(modelConfigIds))
  }

  private async commitManagedModelRemoval(modelConfigIds: readonly string[]): Promise<void> {
    // Model removal has its own semantics. Task inspection, recovery and remote
    // cancellation cannot veto the local configuration transaction. Other
    // configuration operations still use the ordinary mutation guard.
    const published = await this.dependencies.dataStore.transact((data) => {
      const catalog = data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
      const discovery = data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1()
      const modelIds = new Set(modelConfigIds)
      const removals = modelConfigIds.map((modelId) => {
        const catalogModel = catalog.mediaModelConfigs.find((item) => item.id === modelId)
        const discoveryRecord = discovery.models.find((item) => matchesDiscoveryModelId(item, modelId))
        if (
          catalogModel === undefined &&
          !catalog.retiredModelBindings.some((item) => item.modelConfigId === modelId) &&
          discoveryRecord === undefined
        ) {
          return failProviderInstallation('provider_installation_not_found')
        }
        const removalIdentity =
          discoveryRecord === undefined
            ? catalogModel === undefined
              ? undefined
              : modelRemovalIdentity(catalog, catalogModel)
            : removalIdentityForRecord(discoveryRecord)
        if (catalogModel !== undefined && removalIdentity === undefined) {
          return failProviderInstallation('provider_installation_not_found')
        }
        return { removalIdentity }
      })
      let nextDiscovery = discovery
      const removedAt = new Date().toISOString()
      for (const { removalIdentity } of removals) {
        if (removalIdentity !== undefined) {
          nextDiscovery = addProviderModelDiscoveryRemoval(nextDiscovery, removalIdentity, removedAt)
        }
      }
      return stopRemovedModelLegacyTasks({
        ...data,
        providerConfigurationV5: {
          ...catalog,
          // Preserve the exact model binding so an explicit restore can expose
          // the same identity without guessing a capability or creating a new
          // runnable model. Tombstone-aware projections keep it out of normal
          // selection while it remains disabled.
          mediaModelConfigs: catalog.mediaModelConfigs.map((item) =>
            modelIds.has(item.id) ? { ...item, enabled: false } : item,
          ),
          retiredModelBindings: catalog.retiredModelBindings.filter((item) => !modelIds.has(item.modelConfigId)),
          defaults: removeDefaults(catalog, modelIds),
        },
        providerModelDiscoveryV1: nextDiscovery,
      })
    })
    try {
      const ids = new Set(modelConfigIds)
      this.dependencies.onManagedModelsRemoved?.(removedProviderModelBindings(published).filter(binding => ids.has(binding.modelConfigId)))
    } catch {
      // The tombstone is the recovery authority. A failed observer must never
      // turn a committed local deletion into a false failure acknowledgement.
      console.error('[video-tool main] model removal cleanup scheduling failed')
    }
  }

  async restoreManagedModel(
    request: RestoreManagedProviderModelRequest,
  ): Promise<RestoreManagedProviderModelResultPublicDto> {
    const modelId = await this.validateRequest(request, 'modelConfigId')
    let result: RestoreManagedProviderModelResultPublicDto | undefined
    await this.dependencies.dataStore.transact((data) => {
      const catalog = data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
      const discovery = data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1()
      const catalogModel = catalog.mediaModelConfigs.find((item) => item.id === modelId)
      const discoveryRecord = discovery.models.find((item) => matchesDiscoveryModelId(item, modelId))
      const removalIdentity =
        discoveryRecord === undefined
          ? catalogModel === undefined
            ? undefined
            : modelRemovalIdentity(catalog, catalogModel)
          : removalIdentityForRecord(discoveryRecord)
      if (removalIdentity === undefined || !isProviderModelDiscoveryRemoved(discovery, removalIdentity)) {
        return failProviderInstallation('provider_installation_not_found')
      }

      if (discoveryRecord?.supported && catalogModel === undefined) {
        // Older physical-deletion records do not retain enough trusted
        // capability data to recreate a runnable model in this boundary.
        // Keep the tombstone intact and make the caller refresh/sync instead.
        result = {
          state: 'unavailable',
          modelConfigId: modelId,
          reasonCode: 'restore_requires_model_sync',
        }
        return data
      }

      result =
        catalogModel === undefined
          ? {
              state: 'restored_candidate',
              modelConfigId: modelId,
            }
          : {
              state: 'restored_disabled',
              modelConfigId: modelId,
            }
      return {
        ...data,
        providerModelDiscoveryV1: removeProviderModelDiscoveryRemoval(discovery, removalIdentity),
      }
    })
    if (result === undefined) return failProviderInstallation('provider_installation_not_found')
    return result
  }

  async setManagedModelsEnabled(request: SetManagedProviderModelEnabledRequest): Promise<void> {
    return this.withMutationAdmission(() => this.commitManagedModelsEnabled(request))
  }

  private async commitManagedModelsEnabled(request: SetManagedProviderModelEnabledRequest): Promise<void> {
    const validated = await this.validateManagedModelEnableRequest(request)
    if (!validated.enabled) {
      const current = await this.dependencies.dataStore.read()
      const currentCatalog = current.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
      const enabledModelIds = new Set(
        validated.modelConfigIds.filter((modelId) =>
          currentCatalog.mediaModelConfigs.some((model) => model.id === modelId && model.enabled),
        ),
      )
      await this.assertMutationAllowed(mutationReferenceForModels(currentCatalog, enabledModelIds))
    }
    await this.dependencies.dataStore.transact((data) => {
      const catalog = data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()
      const discovery = data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1()
      const modelIds = new Set(validated.modelConfigIds)
      const models = validated.modelConfigIds.map((modelId) =>
        catalog.mediaModelConfigs.find((candidate) => candidate.id === modelId),
      )
      if (models.some((model) => model === undefined)) {
        return failProviderInstallation('provider_installation_not_found')
      }
      for (const model of models) {
        if (model === undefined) continue
        const removalIdentity = modelRemovalIdentity(catalog, model)
        const connection = catalog.providerConnections.find(item => item.id === model.providerConnectionId)
        const evidenceScope = connection && discoveryConnectionEvidenceScope(toProviderInstallationPublicId(connection.providerProfileId), connection)
        const conflictingEvidence = discovery.models.some(item => item.providerConnectionId === model.providerConnectionId &&
          item.upstreamModel === model.upstreamModel && item.reasonCode === 'model_support_evidence_conflict' &&
          evidenceScope !== undefined && item.remoteDirectoryScope === evidenceScope)
        if (
          removalIdentity === undefined ||
          isProviderModelDiscoveryRemoved(discovery, removalIdentity) ||
          (validated.enabled && (conflictingEvidence || !isModelContractSupported(catalog, validated.manifest, model)))
        ) {
          return failProviderInstallation('provider_installation_invalid')
        }
      }
      return {
        ...data,
        providerConfigurationV5: {
          ...catalog,
          mediaModelConfigs: catalog.mediaModelConfigs.map((model) =>
            modelIds.has(model.id) ? { ...model, enabled: validated.enabled } : model,
          ),
          ...(validated.enabled ? {} : { defaults: removeDefaults(catalog, modelIds) }),
        },
      }
    })
  }

  private validateRequestStructure(value: unknown, identityKey: string, allowConfirmation = false): Readonly<{ identity: string; fingerprint: string }> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const request = value as Record<string, unknown>
    if (Object.keys(request).some((key) => key !== 'registryFingerprint' && key !== identityKey && !(allowConfirmation && key === 'confirmationToken'))) {
      return failProviderInstallation('provider_installation_invalid')
    }
    if (request.confirmationToken !== undefined && (typeof request.confirmationToken !== 'string' || !/^[0-9a-f-]{36}$/.test(request.confirmationToken))) return failProviderInstallation('provider_installation_invalid')
    const fingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const identity = validateProviderInstallationIdentifier(request[identityKey])
    return { identity, fingerprint }
  }

  private async validateRequest(value: unknown, identityKey: string, allowConfirmation = false): Promise<string> {
    const { identity, fingerprint } = this.validateRequestStructure(value, identityKey, allowConfirmation)
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (fingerprint !== manifest.registryFingerprint) return failProviderInstallation('provider_installation_invalid')
    return identity
  }

  private async assertMutationAllowed(reference: ProviderConfigurationMutationReference): Promise<void> {
    await this.dependencies.configurationMutationGuard?.assertMutationAllowed(reference)
  }

  private async validateManagedModelEnableRequest(value: unknown): Promise<
    Readonly<{
      modelConfigIds: readonly string[]
      enabled: boolean
      manifest: ProviderCapabilityManifestPublicDto
    }>
  > {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const request = value as Record<string, unknown>
    const hasSingleId = Object.hasOwn(request, 'modelConfigId')
    const hasBatchIds = Object.hasOwn(request, 'modelConfigIds')
    if (
      hasSingleId === hasBatchIds ||
      Object.keys(request).some(
        (key) => !['registryFingerprint', 'modelConfigId', 'modelConfigIds', 'enabled'].includes(key),
      )
    ) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const modelConfigIds = hasSingleId
      ? [validateProviderInstallationIdentifier(request.modelConfigId)]
      : Array.isArray(request.modelConfigIds) &&
          request.modelConfigIds.length > 0 &&
          request.modelConfigIds.length <= MAX_BATCH_MODEL_COUNT
        ? request.modelConfigIds.map((modelConfigId) => validateProviderInstallationIdentifier(modelConfigId))
        : failProviderInstallation('provider_installation_invalid')
    if (new Set(modelConfigIds).size !== modelConfigIds.length) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const enabled =
      typeof request.enabled === 'boolean' ? request.enabled : failProviderInstallation('provider_installation_invalid')
    const fingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (fingerprint !== manifest.registryFingerprint) return failProviderInstallation('provider_installation_invalid')
    return { modelConfigIds, enabled, manifest }
  }

  private async validateManagedModelRemovalRequest(value: unknown): Promise<readonly string[]> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const request = value as Record<string, unknown>
    if (
      Object.keys(request).some((key) => !['registryFingerprint', 'modelConfigIds'].includes(key)) ||
      !Object.hasOwn(request, 'registryFingerprint') ||
      !Object.hasOwn(request, 'modelConfigIds') ||
      !Array.isArray(request.modelConfigIds) ||
      request.modelConfigIds.length === 0 ||
      request.modelConfigIds.length > MAX_BATCH_MODEL_COUNT
    ) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const modelConfigIds = request.modelConfigIds.map((modelConfigId) =>
      validateProviderInstallationIdentifier(modelConfigId),
    )
    if (new Set(modelConfigIds).size !== modelConfigIds.length) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const fingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (fingerprint !== manifest.registryFingerprint) return failProviderInstallation('provider_installation_invalid')
    return modelConfigIds
  }
}
