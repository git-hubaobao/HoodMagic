import type {
  AddManagedProviderModelRequest,
  AddSelectedProviderModelsRequest,
  ManagedProviderModelPublicDto,
  PreviewProviderModelsRequest,
  ProviderInstallationDefinitionsPublicDto,
  ProviderInstallationPublicDto,
  ProviderInstallationTestResultPublicDto,
  SetDefaultManagedProviderModelRequest,
  SetDefaultManagedProviderModelResultPublicDto,
  SetManagedProviderModelEnabledRequest,
  SetProviderInstallationEnabledRequest,
  SyncProviderModelsRequest,
  TestProviderInstallationRequest,
  UpsertProviderInstallationRequest,
} from '../../../shared/providerInstallationContracts'
import {
  inferProviderInstallationConnectionScope,
  isOfficialProviderUrl,
  providerInstallationConnectionScopeAcceptsUrl,
} from './ProviderInstallationConnectionScopes'
import { projectManagedProviderModels } from './ProviderInstallationManagedModelProjection'
import { resolveManualProviderModelAddition } from './ProviderInstallationManualModelAddition'
import {
  projectProviderInstallationDefinitions,
  projectProviderInstallations,
  toProviderInstallationPublicId,
} from './ProviderInstallationProjection'
import type { ProviderInstallationServiceDependencies } from './ProviderInstallationServiceContracts'
import {
  assertKnownProviderInstallationSetupFields,
  assertProviderInstallationConnectionScope,
  assertRequiredProviderInstallationSetupForMissingSlots,
  expectedConnectionForSlot,
  planProviderInstallationConnections,
  routeUrlKeyInstallation,
  validateProviderInstallationUpsertRequest,
} from './ProviderInstallationSetupPlan'
import {
  asProviderInstallationMediaKind,
  failProviderInstallation,
  ProviderInstallationServiceError,
  type ProviderInstallationServiceErrorCode,
  type ProviderInstallationStringMap,
  type ProviderInstallationWriteOnlySecretMap,
  validateProviderInstallationApiKey,
  validateProviderInstallationBoolean,
  validateProviderInstallationFingerprint,
  validateProviderInstallationIdentifier,
  validateProviderInstallationUpstreamModel,
} from './ProviderInstallationValidation'

export type { ProviderInstallationServiceDependencies } from './ProviderInstallationServiceContracts'
export { ProviderInstallationServiceError }
export type { ProviderInstallationServiceErrorCode }

export class ProviderInstallationService {
  constructor(private readonly dependencies: ProviderInstallationServiceDependencies) {}

  async listProviderDefinitions(): Promise<ProviderInstallationDefinitionsPublicDto> {
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    const definitions = projectProviderInstallationDefinitions(manifest).map((entry) => entry.definition)
    const setupTemplates = definitions
      .filter((definition) => definition.officialUrlPreset)
      .map((definition) => ({
        id: definition.id,
        displayNameKey: definition.displayNameKey,
        ...(definition.officialUrlPreset ? { officialUrlPreset: definition.officialUrlPreset } : {}),
        mediaKinds: definition.mediaKinds,
      }))
    return {
      registryFingerprint: manifest.registryFingerprint,
      definitions,
      setupTemplates,
      protocolOptions: definitions
        .filter(definition => definition.officialUrlPreset || definition.id === 'third-party-compatible')
        .map(definition => ({
          id: definition.id,
          displayNameKey: definition.displayNameKey,
          mediaKinds: definition.id === 'third-party-compatible' ? definition.mediaKinds : definition.mediaKinds.filter(kind => kind === 'text' || kind === 'image'),
        })),
    }
  }

  async listProviderInstallations(): Promise<readonly ProviderInstallationPublicDto[]> {
    const [manifest, catalog, discovery] = await Promise.all([
      this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest(),
      this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog(),
      this.dependencies.providerModelDiscoveryService?.listDiscoveryState(),
    ])
    const discoveryByInstallationId = new Map(
      (discovery?.providers ?? []).map((provider) => [provider.providerInstallationId, provider] as const),
    )
    const managedModels = projectManagedProviderModels(catalog, manifest, discovery)
    return projectProviderInstallations(manifest, catalog).map((projected) => {
      const installation = {
        ...projected,
        modelCount: managedModels.filter(
          (model) => model.providerInstallationId === projected.id && model.lifecycle === 'managed',
        ).length,
      }
      const state = discoveryByInstallationId.get(installation.id)
      if (!state) return installation
      return {
        ...installation,
        lastSync: {
          state: state.lastSyncState,
          completedAt: state.completedAt,
          reasonCodes: [...state.reasonCodes],
        },
      }
    })
  }

  async getProviderInstallationEditorData(request: { providerInstallationId: string }) {
    if (Object.keys(request).some((key) => key !== 'providerInstallationId'))
      return failProviderInstallation('provider_installation_invalid')
    const id = validateProviderInstallationIdentifier(request.providerInstallationId)
    const catalog = await this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog()
    const profile = catalog.providerProfiles.find((item) => toProviderInstallationPublicId(item.id) === id)
    if (!profile) return failProviderInstallation('provider_installation_not_found')
    const installation = (await this.listProviderInstallations()).find((item) => item.id === id)
    if (!installation) return failProviderInstallation('provider_installation_not_found')
    return {
      id,
      displayName: installation.displayName,
      ...(installation.configurationRevision ? { configurationRevision: installation.configurationRevision } : {}),
      fieldStatuses: installation.fieldStatuses,
      editableValues: await this.dependencies.mediaConfigurationV5Service.getProviderEditorValues(profile.id),
    }
  }

  async upsertProviderInstallation(request: UpsertProviderInstallationRequest): Promise<ProviderInstallationPublicDto> {
    if (!request || typeof request !== 'object' || Array.isArray(request))
      return failProviderInstallation('provider_installation_invalid')
    if (request.addService !== undefined) {
      if (
        Object.keys(request).some(
          (key) => !['registryFingerprint', 'providerInstallationId', 'addService', 'apiKey'].includes(key),
        ) ||
        !['video', 'audio'].includes(request.addService)
      )
        return failProviderInstallation('provider_installation_invalid')
      const id = validateProviderInstallationIdentifier(request.providerInstallationId)
      const catalog = await this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog()
      const profile = catalog.providerProfiles.find((item) => toProviderInstallationPublicId(item.id) === id)
      if (!profile) return failProviderInstallation('provider_installation_not_found')
      await this.dependencies.mediaConfigurationV5Service.addMiniMaxInstallationService({
        providerProfileId: profile.id,
        registryFingerprint: validateProviderInstallationFingerprint(request.registryFingerprint),
        mediaKind: request.addService,
        ...(request.apiKey === undefined ? {} : { apiKey: validateProviderInstallationApiKey(request.apiKey) }),
      })
      await this.dependencies.providerModelDiscoveryService?.cancelProviderModelPreview?.(id)
      const installation = (await this.listProviderInstallations()).find((item) => item.id === id)
      if (!installation) return failProviderInstallation('provider_installation_not_found')
      return installation
    }
    const raw = validateProviderInstallationUpsertRequest(request)
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (raw.registryFingerprint !== manifest.registryFingerprint)
      return failProviderInstallation('provider_installation_invalid')
    const catalog = await this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog()
    const existingProfile =
      raw.providerInstallationId === undefined
        ? undefined
        : catalog.providerProfiles.find(
            (profile) => toProviderInstallationPublicId(profile.id) === raw.providerInstallationId,
          )
    if (raw.providerInstallationId !== undefined && !existingProfile) {
      return failProviderInstallation('provider_installation_not_found')
    }
    const providerDefinitionId = raw.providerDefinitionId ?? existingProfile?.providerDefinitionId
    if (providerDefinitionId === undefined) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const definition = manifest.providerDefinitions.find((candidate) => candidate.id === providerDefinitionId)
    if (!definition) return failProviderInstallation('provider_installation_definition_not_found')
    if (
      existingProfile &&
      raw.providerDefinitionId !== undefined &&
      existingProfile.providerDefinitionId !== definition.id
    ) {
      return failProviderInstallation('provider_installation_definition_mismatch')
    }

    const connectionKind = existingProfile?.connectionKind ?? raw.connectionKind
    if (existingProfile?.connectionKind && raw.connectionKind && existingProfile.connectionKind !== raw.connectionKind)
      return failProviderInstallation('provider_installation_definition_mismatch')
    const submittedUrl = raw.url ?? raw.endpointValues.baseUrl
    if (
      connectionKind === 'official' &&
      submittedUrl !== undefined &&
      !isOfficialProviderUrl(definition.id, submittedUrl)
    )
      return failProviderInstallation('provider_installation_url_key_unsupported')
    const usesUrlKeyInput = raw.url !== undefined || raw.apiKey !== undefined
    if (
      usesUrlKeyInput &&
      (Object.keys(raw.endpointValues).some((key) => !['textProtocol', 'chatTokenParameter', 'textOutputTokenLimit'].includes(key)) ||
        (request.credentialUpdates === undefined && Object.keys(raw.writeOnlySecretValues).length > 0))
    ) {
      return failProviderInstallation('provider_installation_invalid')
    }
    if (
      !existingProfile &&
      usesUrlKeyInput &&
      (raw.url === undefined || (raw.apiKey === undefined && typeof raw.writeOnlySecretValues.apiKey !== 'string'))
    ) {
      return failProviderInstallation('provider_installation_invalid')
    }
    if (!usesUrlKeyInput && raw.connectionScope !== undefined && !existingProfile) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const persistedConnectionScope =
      existingProfile === undefined
        ? undefined
        : inferProviderInstallationConnectionScope(
            definition.id,
            catalog.providerConnections
              .filter((connection) => connection.providerProfileId === existingProfile.id)
              .map((connection) => connection.slotId),
          )?.id
    if (
      persistedConnectionScope !== undefined &&
      raw.url !== undefined &&
      !providerInstallationConnectionScopeAcceptsUrl(definition.id, persistedConnectionScope, raw.url)
    ) {
      return failProviderInstallation('provider_installation_url_key_unsupported')
    }
    let urlKeyRoute = usesUrlKeyInput
      ? routeUrlKeyInstallation(
          manifest,
          definition,
          raw.url,
          persistedConnectionScope ??
            (connectionKind === 'custom' && definition.id === 'minimax' && raw.connectionScope === undefined
              ? 'minimax.language-image-legacy'
              : undefined),
          raw.connectionScope,
        )
      : undefined
    // Explicit supplementation can produce a reviewed subset with no named aggregate scope.
    // Ordinary edits retain precisely that subset; only addService may create missing slots.
    if (existingProfile && definition.id === 'minimax' && urlKeyRoute && persistedConnectionScope === undefined) {
      const slots = catalog.providerConnections
        .filter((item) => item.providerProfileId === existingProfile.id)
        .map((item) => item.slotId)
      urlKeyRoute = {
        ...urlKeyRoute,
        slotIds: slots,
        mediaKinds: definition.connectionSlots
          .filter((item) => slots.includes(item.slotId))
          .flatMap((item) => item.mediaKinds),
      }
    }
    if (connectionKind === 'custom' && definition.id !== 'third-party-compatible' && urlKeyRoute?.mediaKinds.includes('audio'))
      return failProviderInstallation('provider_installation_url_key_unsupported')
    assertProviderInstallationConnectionScope(catalog, existingProfile?.id, urlKeyRoute)
    const existingSlotIds =
      existingProfile === undefined
        ? undefined
        : catalog.providerConnections
            .filter((connection) => connection.providerProfileId === existingProfile.id)
            .map((connection) => connection.slotId)
    const targetedSlotIds =
      urlKeyRoute?.slotIds ?? existingSlotIds ?? definition.connectionSlots
        .filter((slot) => slot.slotId !== 'speech-generation' && slot.slotId !== 'music-generation')
        .map((slot) => slot.slotId)
    const endpointValues: ProviderInstallationStringMap =
      raw.url === undefined ? raw.endpointValues : { ...raw.endpointValues, baseUrl: raw.url }
    const writeOnlySecretValues: ProviderInstallationWriteOnlySecretMap =
      raw.apiKey === undefined ? raw.writeOnlySecretValues : { apiKey: raw.apiKey }

    assertKnownProviderInstallationSetupFields(manifest, definition, endpointValues, writeOnlySecretValues)
    assertRequiredProviderInstallationSetupForMissingSlots(
      manifest,
      definition,
      catalog,
      existingProfile?.id,
      endpointValues,
      writeOnlySecretValues,
      targetedSlotIds,
    )

    const connections = planProviderInstallationConnections(
      manifest,
      definition,
      existingProfile?.id,
      endpointValues,
      writeOnlySecretValues,
      targetedSlotIds,
    )

    const profile = await this.dependencies.mediaConfigurationV5Service.applyProviderInstallationPlan({
      ...(existingProfile === undefined ? {} : { providerProfileId: existingProfile.id }),
      providerDefinitionId: definition.id,
      ...(connectionKind === undefined ? {} : { connectionKind }),
      ...(raw.displayName === undefined ? {} : { displayName: raw.displayName }),
      ...(existingProfile === undefined && raw.displayName === undefined
        ? { autoNameBase: urlKeyRoute?.generatedNameBase ?? definition.labelKey }
        : {}),
      ...(raw.enabled === undefined ? {} : { enabled: raw.enabled }),
      registryFingerprint: raw.registryFingerprint,
      connections,
    })

    const installation = (await this.listProviderInstallations()).find(
      (candidate) => candidate.id === toProviderInstallationPublicId(profile.id),
    )
    if (!installation) return failProviderInstallation('provider_installation_compensated')
    return installation
  }

  async setProviderInstallationEnabled(
    request: SetProviderInstallationEnabledRequest,
  ): Promise<ProviderInstallationPublicDto> {
    const registryFingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const installationId = validateProviderInstallationIdentifier(request.providerInstallationId)
    const enabled = validateProviderInstallationBoolean(request.enabled)
    const catalog = await this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog()
    const profile = catalog.providerProfiles.find(
      (candidate) => toProviderInstallationPublicId(candidate.id) === installationId,
    )
    if (!profile) {
      return failProviderInstallation('provider_installation_not_found')
    }
    await this.dependencies.mediaConfigurationV5Service.setProviderProfileEnabled(
      profile.id,
      enabled,
      registryFingerprint,
    )
    const installation = (await this.listProviderInstallations()).find((candidate) => candidate.id === installationId)
    if (!installation) return failProviderInstallation('provider_installation_not_found')
    return installation
  }

  async testProviderInstallation(
    request: TestProviderInstallationRequest,
  ): Promise<ProviderInstallationTestResultPublicDto> {
    const registryFingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const installationId = validateProviderInstallationIdentifier(request.providerInstallationId)
    const [manifest, catalog] = await Promise.all([
      this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest(),
      this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog(),
    ])
    const profile = catalog.providerProfiles.find(
      (candidate) => toProviderInstallationPublicId(candidate.id) === installationId,
    )
    if (!profile) return failProviderInstallation('provider_installation_not_found')
    const definition = manifest.providerDefinitions.find((candidate) => candidate.id === profile.providerDefinitionId)
    if (!definition) return failProviderInstallation('provider_installation_definition_not_found')
    const results = await Promise.all(
      definition.connectionSlots.flatMap((slot) => {
        const connection = expectedConnectionForSlot(catalog, profile.id, slot.slotId)
        if (!connection) return []
        return slot.allowedAdapterIds.map(adapterId =>
          this.dependencies.mediaConfigurationV5Service.executeProviderConnectionTest({
            providerProfileId: profile.id,
            providerConnectionId: connection.id,
            adapterId,
            contractVersion: 1,
            registryFingerprint,
          }),
        )
      }),
    )
    if (results.length === 0) return { state: 'unavailable', reasonCode: 'configuration_incomplete' }
    if (results.some((result) => result.state === 'failed')) {
      return { state: 'failed', reasonCode: 'provider_connection_test_failed' }
    }
    if (results.some((result) => result.state === 'unavailable')) {
      return { state: 'unavailable', reasonCode: 'configuration_incomplete' }
    }
    if (results.some((result) => result.state === 'confirmation_required')) {
      return { state: 'confirmation_required' }
    }
    if (results.some((result) => result.state === 'succeeded')) return { state: 'succeeded' }
    return { state: 'unsupported', reasonCode: 'connection_test_not_supported' }
  }

  async listManagedModels(): Promise<readonly ManagedProviderModelPublicDto[]> {
    const [catalog, manifest, discovery] = await Promise.all([
      this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog(),
      this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest(),
      this.dependencies.providerModelDiscoveryService?.listDiscoveryState(),
    ])
    return projectManagedProviderModels(catalog, manifest, discovery)
  }

  async addManagedModel(request: AddManagedProviderModelRequest): Promise<ManagedProviderModelPublicDto> {
    const raw = this.validateManualModelRequest(request)
    const discoveryService = this.dependencies.providerModelDiscoveryService
    if (!discoveryService) return failProviderInstallation('provider_installation_model_discovery_unavailable')
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (raw.registryFingerprint !== manifest.registryFingerprint)
      return failProviderInstallation('provider_installation_invalid')
    let addedModelId: string | undefined
    if (discoveryService.addManualModel) {
      addedModelId = await discoveryService.addManualModel(
        raw.providerInstallationId,
        raw.upstreamModel,
        raw.displayName,
        raw.templateId,
      )
    } else {
      const addition = resolveManualProviderModelAddition(
        manifest,
        await this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog(),
        await discoveryService.listDiscoveryState(),
        raw.providerInstallationId,
        raw.upstreamModel,
        raw.templateId,
      )
      if (addition.presetId) await this.dependencies.mediaConfigurationV5Service.createMediaModelFromPreset(
        addition.connection.id,
        addition.presetId,
        true,
        raw.registryFingerprint,
      )
      else await this.dependencies.mediaConfigurationV5Service.createMediaModel({
        providerProfileId: addition.profile.id,
        providerConnectionId: addition.connection.id,
        adapterId: addition.adapterId,
        upstreamModel: raw.upstreamModel,
        ...(raw.displayName ? { label: raw.displayName } : {}),
        ...(addition.templateId ? { templateId: addition.templateId } : {}),
        enabled: true,
        registryFingerprint: raw.registryFingerprint,
      })
    }
    const model = (await this.listManagedModels()).find((candidate) =>
      addedModelId !== undefined
        ? candidate.id === addedModelId
        : candidate.providerInstallationId === raw.providerInstallationId &&
          candidate.upstreamModel === raw.upstreamModel,
    )
    if (!model) return failProviderInstallation('provider_installation_model_runtime_unavailable')
    return model
  }

  async setManagedModelEnabled(request: SetManagedProviderModelEnabledRequest): Promise<ManagedProviderModelPublicDto> {
    // Batch writes use the transactional tombstone-aware removal service at
    // the IPC boundary. Keep this direct compatibility method single-model
    // only so it cannot silently turn a batch into partial writes.
    if (!('modelConfigId' in request)) return failProviderInstallation('provider_installation_invalid')
    const registryFingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const modelConfigId = validateProviderInstallationIdentifier(request.modelConfigId)
    const enabled = validateProviderInstallationBoolean(request.enabled)
    const catalog = await this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog()
    const model = catalog.mediaModelConfigs.find((candidate) => candidate.id === modelConfigId)
    if (!model) return failProviderInstallation('provider_installation_not_found')
    const connection = catalog.providerConnections.find((candidate) => candidate.id === model.providerConnectionId)
    if (!connection) return failProviderInstallation('provider_installation_not_found')
    await this.dependencies.mediaConfigurationV5Service.setMediaModelEnabled(
      connection.providerProfileId,
      modelConfigId,
      enabled,
      registryFingerprint,
    )
    const updated = (await this.listManagedModels()).find((candidate) => candidate.id === modelConfigId)
    if (!updated) return failProviderInstallation('provider_installation_not_found')
    return updated
  }

  async setDefaultManagedModel(
    request: SetDefaultManagedProviderModelRequest,
  ): Promise<SetDefaultManagedProviderModelResultPublicDto> {
    const registryFingerprint = validateProviderInstallationFingerprint(request.registryFingerprint)
    const mediaKind = this.validateMediaKind(request.mediaKind)
    const modelConfigId =
      request.modelConfigId === undefined ? undefined : validateProviderInstallationIdentifier(request.modelConfigId)
    await this.dependencies.mediaConfigurationV5Service.setDefaultMediaModel(
      mediaKind,
      modelConfigId,
      registryFingerprint,
      request.audioIntent,
    )
    return {
      mediaKind,
      ...(request.audioIntent === undefined ? {} : { audioIntent: request.audioIntent }),
      ...(modelConfigId === undefined ? {} : { modelConfigId }),
    }
  }

  cancelProviderModelPreview(request: { providerInstallationId: string; previewToken?: string }): void {
    this.dependencies.providerModelDiscoveryService?.cancelProviderModelPreview?.(
      validateProviderInstallationIdentifier(request.providerInstallationId),
      request.previewToken,
    )
  }

  async renameManagedModel(request: { registryFingerprint: string; modelConfigId: string; displayName: string }) {
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (request.registryFingerprint !== manifest.registryFingerprint)
      return failProviderInstallation('provider_installation_invalid')
    const id = validateProviderInstallationIdentifier(request.modelConfigId)
    const displayName = validateProviderInstallationUpstreamModel(request.displayName)
    const service = this.dependencies.providerModelDiscoveryService
    if (!service?.renameManagedModel)
      return failProviderInstallation('provider_installation_model_discovery_unavailable')
    await service.renameManagedModel(id, displayName)
    const model = (await this.listManagedModels()).find((model) => model.id === id)
    if (!model) return failProviderInstallation('provider_installation_not_found')
    return model
  }

  async previewProviderModels(request: PreviewProviderModelsRequest) {
    const id = validateProviderInstallationIdentifier(request.providerInstallationId)
    const service = this.dependencies.providerModelDiscoveryService
    if (!service?.previewProviderModels)
      return failProviderInstallation('provider_installation_model_discovery_unavailable')
    const preview = await service.previewProviderModels(id)
    if (!service.markPreviewAdded) return preview
    const [catalog, models] = await Promise.all([
      this.dependencies.mediaConfigurationV5Service.listRuntimeCatalog(),
      this.listManagedModels(),
    ])
    return service.markPreviewAdded(
      preview,
      catalog.mediaModelConfigs,
      new Set(models.filter((model) => model.lifecycle === 'removed').map((model) => model.id)),
    )
  }

  async addSelectedProviderModels(request: AddSelectedProviderModelsRequest) {
    const id = validateProviderInstallationIdentifier(request.providerInstallationId)
    const manifest = await this.dependencies.mediaConfigurationV5Service.listProviderCapabilityManifest()
    if (request.registryFingerprint !== manifest.registryFingerprint)
      return failProviderInstallation('provider_installation_invalid')
    const service = this.dependencies.providerModelDiscoveryService
    if (!service?.addSelectedProviderModels)
      return failProviderInstallation('provider_installation_model_discovery_unavailable')
    const addedCount = await service.addSelectedProviderModels(
      id,
      request.previewToken,
      request.selectedModelIds,
      undefined,
      request.selectedTemplates,
    )
    return {
      addedCount,
      models: (await this.listManagedModels()).filter(
        (model) => model.providerInstallationId === id && model.lifecycle === 'managed',
      ),
    }
  }

  async syncProviderModels(request: SyncProviderModelsRequest) {
    const providerInstallationId = validateProviderInstallationIdentifier(request.providerInstallationId)
    if (!this.dependencies.providerModelDiscoveryService) {
      return {
        providerInstallationId,
        state: 'failed' as const,
        discoveredCount: 0,
        supportedCount: 0,
        unsupportedCount: 0,
        addedCount: 0,
        updatedCount: 0,
        withdrawnCount: 0,
        completedAt: new Date().toISOString(),
        reasonCodes: ['provider_model_discovery_unavailable'],
      }
    }
    if (!this.dependencies.providerModelDiscoveryService.previewProviderModels)
      return this.dependencies.providerModelDiscoveryService.syncProviderModels(providerInstallationId)
    const preview = await this.previewProviderModels({ providerInstallationId })
    return {
      providerInstallationId,
      state: preview.state,
      discoveredCount: preview.items.length,
      supportedCount: preview.items.filter((item) => item.supportState === 'supported').length,
      unsupportedCount: preview.items.filter((item) => item.supportState !== 'supported').length,
      addedCount: 0,
      updatedCount: 0,
      withdrawnCount: 0,
      completedAt: preview.completedAt,
      reasonCodes: preview.reasonCodes,
    }
  }

  private validateMediaKind(value: unknown) {
    return asProviderInstallationMediaKind(value) ?? failProviderInstallation('provider_installation_invalid')
  }

  private validateManualModelRequest(value: unknown): AddManagedProviderModelRequest {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return failProviderInstallation('provider_installation_invalid')
    }
    const request = value as Record<string, unknown>
    if (
      Object.keys(request).some(
        (key) =>
          !['registryFingerprint', 'providerInstallationId', 'upstreamModel', 'displayName', 'templateId'].includes(
            key,
          ),
      )
    ) {
      return failProviderInstallation('provider_installation_invalid')
    }
    return {
      registryFingerprint: validateProviderInstallationFingerprint(request.registryFingerprint),
      providerInstallationId: validateProviderInstallationIdentifier(request.providerInstallationId),
      upstreamModel: validateProviderInstallationUpstreamModel(request.upstreamModel),
      ...(request.displayName === undefined
        ? {}
        : { displayName: validateProviderInstallationUpstreamModel(request.displayName) }),
      ...(request.templateId === undefined
        ? {}
        : typeof request.templateId === 'string' && request.templateId.length <= 200
          ? { templateId: request.templateId }
          : failProviderInstallation('provider_installation_invalid')),
    }
  }
}
