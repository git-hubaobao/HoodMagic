import type { RendererGenerationRuntimeCatalogDto } from '../../shared/providerConfigurationV5Contracts'
import { audioIntentForAdapter, isAudioAdapterId } from '../features/generation/audio/AudioProviderAdapter'
import { MediaConfigurationV5ServiceInstallationBase } from './MediaConfigurationV5ServiceInstallationBase'
import { GenerationModelResolver } from './runtime/GenerationModelResolver'
import type {
  CreateMediaModelV5Input,
  CreateProviderConnectionV5Input,
  CreateProviderProfileV5Input,
  CredentialBindingValues,
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5Defaults,
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5MediaModelPublicDto,
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderConnectionPublicDto,
  ProviderConfigurationV5ProviderProfile,
  ProviderConfigurationV5ProviderProfilePublicDto,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from './mediaConfigurationV5Contracts'
import {
  assertExactKeys,
  clone,
  fail,
  MAX_LABEL_LENGTH,
  validateDisplayString,
  validateId,
} from './mediaConfigurationV5Contracts'
import type { MediaKind, ProviderCapabilityManifestPublicDto } from './registry/ProviderCapabilityRegistry.types'

export type { ApplyProviderInstallationPlanV5Input } from './MediaConfigurationV5ServiceInstallationBase'
export * from './mediaConfigurationV5Contracts'

export class MediaConfigurationV5Service extends MediaConfigurationV5ServiceInstallationBase {
  async listProviderCapabilityManifest(): Promise<ProviderCapabilityManifestPublicDto> {
    return this.registry.toPublicManifest()
  }

  async listRuntimeCatalog(options: { persistUpgrades?: boolean } = {}): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto> {
    return this.projectRuntimeCatalog(await this.readCatalog(options))
  }

  async getProviderEditorValues(providerProfileId: string): Promise<Readonly<Record<string, string>>> {
    const catalog = await this.readCatalog()
    this.requireProfile(catalog, providerProfileId)
    const values = catalog.providerConnections
      .filter((item) => item.providerProfileId === providerProfileId)
      .map((item) => item.endpointConfig.baseUrl)
    if (!values.length || !values.every((value) => typeof value === 'string' && value === values[0])) return {}
    const baseUrl = values[0] as string
    try {
      const url = new URL(baseUrl)
      // Never project partial redactions: an unsafe legacy value stays Main-owned.
      if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash)
        return {}
      const textConnection = catalog.providerConnections.find((item) =>
        item.providerProfileId === providerProfileId && item.slotId === 'text-generation',
      )
      const advanced = Object.fromEntries(
        ['textProtocol', 'chatTokenParameter', 'textOutputTokenLimit'].flatMap((key) => {
          const value = textConnection?.endpointConfig[key]
          return typeof value === 'string' ? [[key, value]] : []
        }),
      )
      return { baseUrl, ...advanced }
    } catch {
      return {}
    }
  }

  async listRendererGenerationRuntimeCatalog(): Promise<RendererGenerationRuntimeCatalogDto> {
    return this.projectRendererGenerationRuntimeCatalog(await this.readCatalog())
  }

  async createProviderProfile(
    input: CreateProviderProfileV5Input,
  ): Promise<ProviderConfigurationV5ProviderProfilePublicDto> {
    const raw = assertExactKeys(
      input,
      ['providerDefinitionId', 'name', 'enabled', 'registryFingerprint'],
      ['providerDefinitionId', 'name'],
      'invalid_provider_catalog',
    )
    this.assertRegistryFingerprint(raw.registryFingerprint)
    const providerDefinitionId = validateId(raw.providerDefinitionId, 'provider_definition_not_found')
    const definition = this.registry.providerDefinitions.get(providerDefinitionId)
    if (!definition) return fail('provider_definition_not_found')
    const candidate: ProviderConfigurationV5ProviderProfile = {
      id: this.nextId('invalid_provider_catalog'),
      providerDefinitionId: definition.id,
      name: validateDisplayString(raw.name, MAX_LABEL_LENGTH, 'invalid_provider_catalog'),
      enabled: raw.enabled === undefined ? true : this.validateBoolean(raw.enabled, 'invalid_provider_catalog'),
    }

    const catalog = await this.transactCatalog(async (current) => {
      this.assertUnusedIdentity(current, candidate.id)
      return this.reconcileDefaults({
        ...current,
        providerProfiles: [...current.providerProfiles, candidate],
      })
    })
    const profile = catalog.providerProfiles.find((entry) => entry.id === candidate.id)
    if (!profile) return fail('media_configuration_storage_failed')
    return this.projectProfile(profile)
  }

  async setProviderProfileEnabled(
    providerProfileId: string,
    enabled: boolean,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5ProviderProfilePublicDto> {
    return this.withProviderConfigurationAdmission(async () => {
    this.assertRegistryFingerprint(registryFingerprint)
    const id = validateId(providerProfileId, 'provider_profile_not_found')
    const normalizedEnabled = this.validateBoolean(enabled, 'invalid_provider_catalog')
    const current = await this.readCatalog()
    const currentProfile = this.requireProfile(current, id)
    if (currentProfile.enabled && !normalizedEnabled) {
      await this.assertProviderConfigurationMutationAllowed({
        providerProfileIds: [currentProfile.id],
        providerConnectionIds: current.providerConnections
          .filter((connection) => connection.providerProfileId === currentProfile.id)
          .map((connection) => connection.id),
      })
    }
    const catalog = await this.transactCatalog(async (current) => {
      this.requireProfile(current, id)
      return this.reconcileDefaults({
        ...current,
        providerProfiles: current.providerProfiles.map((profile) =>
          profile.id === id ? { ...profile, enabled: normalizedEnabled } : profile,
        ),
      })
    })
    const profile = catalog.providerProfiles.find((entry) => entry.id === id)
    if (!profile) return fail('media_configuration_storage_failed')
    return this.projectProfile(profile)
      })
  }

  async renameProviderProfile(
    providerProfileId: string,
    name: string,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5ProviderProfilePublicDto> {
    this.assertRegistryFingerprint(registryFingerprint)
    const id = validateId(providerProfileId, 'provider_profile_not_found')
    const normalizedName = validateDisplayString(name, MAX_LABEL_LENGTH, 'invalid_provider_catalog')
    const catalog = await this.transactCatalog(async (current) => {
      this.requireProfile(current, id)
      return {
        ...current,
        providerProfiles: current.providerProfiles.map((profile) =>
          profile.id === id ? { ...profile, name: normalizedName } : profile,
        ),
      }
    })
    const profile = catalog.providerProfiles.find((entry) => entry.id === id)
    if (!profile) return fail('media_configuration_storage_failed')
    return this.projectProfile(profile)
  }

  async createProviderConnection(
    input: CreateProviderConnectionV5Input,
  ): Promise<ProviderConfigurationV5ProviderConnectionPublicDto> {
    const raw = assertExactKeys(
      input,
      ['providerProfileId', 'slotId', 'endpointConfig', 'credentialValues', 'enabled', 'registryFingerprint'],
      ['providerProfileId', 'slotId'],
      'invalid_provider_catalog',
    )
    this.assertRegistryFingerprint(raw.registryFingerprint)
    const current = await this.readCatalog()
    const profileId = validateId(raw.providerProfileId, 'provider_profile_not_found')
    const profile = this.requireProfile(current, profileId)
    const definition = this.requireProviderDefinition(profile)
    const slot = this.requireSlot(definition, raw.slotId)
    const endpointSchema = this.requireEndpointSchema(slot.endpointSchemaId)
    const credentialSchema = this.requireCredentialSchema(slot.credentialSchemaId)
    const endpointConfig = this.validateEndpointConfig(endpointSchema, raw.endpointConfig)
    const credentialValues =
      raw.credentialValues === undefined
        ? undefined
        : this.validateCredentialValues(credentialSchema, raw.credentialValues)
    const connectionId = this.nextId('invalid_provider_catalog')
    const credentialBindingId = this.nextId('invalid_provider_catalog')
    this.assertUnusedIdentity(current, connectionId)
    this.assertUnusedIdentity(current, credentialBindingId)
    const candidate: ProviderConfigurationV5ProviderConnection = {
      id: connectionId,
      providerProfileId: profile.id,
      slotId: slot.slotId,
      endpointSchemaId: endpointSchema.id,
      endpointConfig,
      credentialSchemaId: credentialSchema.id,
      credentialBindingId,
      enabled: raw.enabled === undefined ? true : this.validateBoolean(raw.enabled, 'invalid_provider_catalog'),
    }

    await this.replaceBindingBeforeCatalogPublish(credentialBindingId, credentialSchema, credentialValues)
    let catalog: ProviderConfigurationV5Catalog
    try {
      catalog = await this.transactCatalog(async (next) => {
        this.requireProfile(next, profile.id)
        this.assertUnusedIdentity(next, connectionId)
        this.assertUnusedIdentity(next, credentialBindingId)
        return this.reconcileDefaults({
          ...next,
          providerConnections: [...next.providerConnections, candidate],
        })
      })
    } catch (error) {
      await this.deleteBindingBestEffort(credentialBindingId, credentialSchema)
      throw error
    }
    return this.requirePublicConnection(await this.projectRuntimeCatalog(catalog), connectionId)
  }

  async setProviderConnectionEnabled(
    providerProfileId: string,
    providerConnectionId: string,
    enabled: boolean,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5ProviderConnectionPublicDto> {
    return this.withProviderConfigurationAdmission(async () => {
    this.assertRegistryFingerprint(registryFingerprint)
    const profileId = validateId(providerProfileId, 'provider_profile_not_found')
    const connectionId = validateId(providerConnectionId, 'provider_connection_not_found')
    const normalizedEnabled = this.validateBoolean(enabled, 'invalid_provider_catalog')
    const current = await this.readCatalog()
    this.requireProfile(current, profileId)
    const currentConnection = this.requireConnection(current, connectionId)
    this.requireConnectionProfile(currentConnection, profileId)
    if (currentConnection.enabled && !normalizedEnabled) {
      await this.assertProviderConfigurationMutationAllowed({
        providerConnectionIds: [currentConnection.id],
      })
    }
    const catalog = await this.transactCatalog(async (current) => {
      this.requireProfile(current, profileId)
      const connection = this.requireConnection(current, connectionId)
      this.requireConnectionProfile(connection, profileId)
      return this.reconcileDefaults({
        ...current,
        providerConnections: current.providerConnections.map((candidate) =>
          candidate.id === connectionId ? { ...candidate, enabled: normalizedEnabled } : candidate,
        ),
      })
    })
    return this.requirePublicConnection(await this.projectRuntimeCatalog(catalog), connectionId)
      })
  }

  async replaceProviderConnectionCredentials(
    providerProfileId: string,
    providerConnectionId: string,
    credentialValues: CredentialBindingValues,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5ProviderConnectionPublicDto> {
    return this.withProviderConfigurationAdmission(async () => {
    this.assertRegistryFingerprint(registryFingerprint)
    const profileId = validateId(providerProfileId, 'provider_profile_not_found')
    const connectionId = validateId(providerConnectionId, 'provider_connection_not_found')
    const current = await this.readCatalog()
    this.requireProfile(current, profileId)
    const existingConnection = this.requireConnection(current, connectionId)
    this.requireConnectionProfile(existingConnection, profileId)
    const credentialSchema = this.requireCredentialSchema(existingConnection.credentialSchemaId)
    const normalizedValues = this.validateCredentialValues(credentialSchema, credentialValues)
    await this.assertProviderConfigurationMutationAllowed({
      providerConnectionIds: [existingConnection.id],
    })
    const replacementBindingId = this.nextId('invalid_provider_catalog')
    this.assertUnusedIdentity(current, replacementBindingId)

    await this.replaceBindingBeforeCatalogPublish(replacementBindingId, credentialSchema, normalizedValues)
    let catalog: ProviderConfigurationV5Catalog
    try {
      catalog = await this.transactCatalog(async (next) => {
        this.requireProfile(next, profileId)
        const connection = this.requireConnection(next, connectionId)
        this.requireConnectionProfile(connection, profileId)
        this.assertUnusedIdentity(next, replacementBindingId)
        return this.reconcileDefaults({
          ...next,
          providerConnections: next.providerConnections.map((candidate) =>
            candidate.id === connectionId ? { ...candidate, credentialBindingId: replacementBindingId } : candidate,
          ),
        })
      })
    } catch (error) {
      await this.deleteBindingBestEffort(replacementBindingId, credentialSchema)
      throw error
    }
    await this.deleteBindingBestEffort(existingConnection.credentialBindingId, credentialSchema)
    return this.requirePublicConnection(await this.projectRuntimeCatalog(catalog), connectionId)
      })
  }

  async createMediaModel(input: CreateMediaModelV5Input): Promise<ProviderConfigurationV5MediaModelPublicDto> {
    const raw = assertExactKeys(
      input,
      [
        'providerProfileId',
        'providerConnectionId',
        'adapterId',
        'modelPresetId',
        'templateId',
        'label',
        'upstreamModel',
        'capabilityValues',
        'enabled',
        'registryFingerprint',
      ],
      ['providerProfileId', 'providerConnectionId', 'adapterId'],
      'invalid_provider_catalog',
    )
    this.assertRegistryFingerprint(raw.registryFingerprint)
    const current = await this.readCatalog()
    const profileId = validateId(raw.providerProfileId, 'provider_profile_not_found')
    const connectionId = validateId(raw.providerConnectionId, 'provider_connection_not_found')
    const profile = this.requireProfile(current, profileId)
    const connection = this.requireConnection(current, connectionId)
    this.requireConnectionProfile(connection, profile.id)
    const definition = this.requireProviderDefinition(profile)
    const slot = this.requireSlot(definition, connection.slotId)
    const adapterId = validateId(raw.adapterId, 'provider_connection_contract_mismatch')
    const adapter = this.registry.adapters.get(adapterId, 1)
    if (!adapter || !this.registry.hasExecutor(adapter.adapterId, adapter.contractVersion)) {
      return fail('provider_connection_contract_mismatch')
    }
    this.assertConnectionMatchesAdapter(profile, connection, slot, adapter)
    const modelInput = this.validateModelInput(definition, adapter, raw)
    const modelId = this.nextId('invalid_provider_catalog')
    this.assertUnusedIdentity(current, modelId)
    const candidate: ProviderConfigurationV5MediaModelConfig = {
      id: modelId,
      providerConnectionId: connection.id,
      mediaKind: adapter.mediaKind,
      label: modelInput.label,
      upstreamModel: modelInput.upstreamModel,
      adapterId: adapter.adapterId,
      contractVersion: adapter.contractVersion,
      capabilitySchemaId: modelInput.capabilitySchemaId,
      capabilityValues: modelInput.capabilityValues,
      ...(modelInput.templateId ? { templateId: modelInput.templateId, templateVersion: 1 } : {}),
      ...(modelInput.templateId ? { catalogSource: 'manual' as const } : {}),
      enabled: raw.enabled === undefined ? true : this.validateBoolean(raw.enabled, 'invalid_provider_catalog'),
    }
    const admission = new GenerationModelResolver(this.modelSupportDescriptors, this.registry.protocolAvailability).resolve(profile, candidate)
    if (admission.reasonCode === 'model_support_evidence_missing' || admission.reasonCode === 'model_support_evidence_conflict')
      return fail('model_policy_invalid')
    const directoryEvidence = await this.modelDiscoveryReadinessResolver?.(candidate)
    if (directoryEvidence?.state === 'unavailable' && directoryEvidence.reasonCode === 'model_support_evidence_conflict')
      return fail('model_policy_invalid')
    const catalog = await this.transactCatalog(async (next) => {
      this.assertUnusedIdentity(next, modelId)
      const nextProfile = this.requireProfile(next, profile.id)
      const nextConnection = this.requireConnection(next, connection.id)
      this.requireConnectionProfile(nextConnection, nextProfile.id)
      this.assertNoModelIdentityConflict(next, candidate)
      return this.reconcileDefaults({
        ...next,
        mediaModelConfigs: [...next.mediaModelConfigs, candidate],
      })
    })
    return this.requirePublicModel(await this.projectRuntimeCatalog(catalog), modelId)
  }

  async createMediaModelFromPreset(
    providerConnectionId: string,
    modelPresetId: string,
    enabled = true,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5MediaModelPublicDto> {
    this.assertRegistryFingerprint(registryFingerprint)
    const connectionId = validateId(providerConnectionId, 'provider_connection_not_found')
    const presetId = validateId(modelPresetId, 'model_policy_invalid')
    const catalog = await this.readCatalog()
    const connection = this.requireConnection(catalog, connectionId)
    const profile = this.requireProfile(catalog, connection.providerProfileId)
    const preset = this.registry.modelPresets.get(presetId)
    if (!preset) return fail('model_policy_invalid')
    return this.createMediaModel({
      providerProfileId: profile.id,
      providerConnectionId: connection.id,
      adapterId: preset.adapterId,
      modelPresetId: preset.id,
      enabled: this.validateBoolean(enabled, 'invalid_provider_catalog'),
      ...(registryFingerprint === undefined ? {} : { registryFingerprint }),
    })
  }

  async setMediaModelEnabled(
    providerProfileId: string,
    modelConfigId: string,
    enabled: boolean,
    registryFingerprint?: string,
  ): Promise<ProviderConfigurationV5MediaModelPublicDto> {
    return this.withProviderConfigurationAdmission(async () => {
    this.assertRegistryFingerprint(registryFingerprint)
    const profileId = validateId(providerProfileId, 'provider_profile_not_found')
    const modelId = validateId(modelConfigId, 'media_model_not_found')
    const normalizedEnabled = this.validateBoolean(enabled, 'invalid_provider_catalog')
    const current = await this.readCatalog()
    this.requireProfile(current, profileId)
    const currentModel = this.requireModel(current, modelId)
    const currentConnection = this.requireConnection(current, currentModel.providerConnectionId)
    this.requireConnectionProfile(currentConnection, profileId)
    if (normalizedEnabled) {
      const directoryEvidence = await this.modelDiscoveryReadinessResolver?.(currentModel)
      if (directoryEvidence?.state === 'unavailable' && directoryEvidence.reasonCode === 'model_support_evidence_conflict')
        return fail('model_policy_invalid')
    }
    if (currentModel.enabled && !normalizedEnabled) {
      await this.assertProviderConfigurationMutationAllowed({
        providerProfileIds: [profileId],
        providerConnectionIds: [currentConnection.id],
        modelConfigIds: [currentModel.id],
      })
    }
    const catalog = await this.transactCatalog(async (current) => {
      this.requireProfile(current, profileId)
      const model = this.requireModel(current, modelId)
      const connection = this.requireConnection(current, model.providerConnectionId)
      this.requireConnectionProfile(connection, profileId)
      const adapter = this.registry.adapters.get(model.adapterId, model.contractVersion)
      if (!adapter || !this.registry.hasExecutor(model.adapterId, model.contractVersion)) {
        return fail('provider_connection_contract_mismatch')
      }
      const profile = this.requireProfile(current, connection.providerProfileId)
      const definition = this.requireProviderDefinition(profile)
      const slot = this.requireSlot(definition, connection.slotId)
      this.assertConnectionMatchesAdapter(profile, connection, slot, adapter)
      if (normalizedEnabled) {
        const admission = new GenerationModelResolver(this.modelSupportDescriptors, this.registry.protocolAvailability).resolve(profile, model)
        if (admission.reasonCode === 'model_support_evidence_missing' || admission.reasonCode === 'model_support_evidence_conflict')
          return fail('model_policy_invalid')
      }
      const defaults = { ...current.defaults }
      if (!normalizedEnabled) {
        for (const key of [
          'defaultTextModelId', 'defaultImageModelId', 'defaultVideoModelId',
          'defaultAudioModelId', 'defaultSpeechModelId', 'defaultSoundModelId', 'defaultMusicModelId', 'defaultVideoToSoundModelId', 'defaultTextToSoundModelId',
        ] as const) {
          if (defaults[key] === model.id) delete defaults[key]
        }
      }
      return this.reconcileDefaults({
        ...current,
        defaults,
        mediaModelConfigs: current.mediaModelConfigs.map((candidate) =>
          candidate.id === modelId ? { ...candidate, enabled: normalizedEnabled } : candidate,
        ),
      })
    })
    return this.requirePublicModel(await this.projectRuntimeCatalog(catalog), modelId)
      })
  }

  async setDefaultMediaModel(
    mediaKind: MediaKind,
    modelConfigId?: string,
    registryFingerprint?: string,
    audioIntent?: 'speech' | 'sound' | 'music' | 'video_to_sound' | 'text_to_sound',
  ): Promise<ProviderConfigurationV5Defaults> {
    this.assertRegistryFingerprint(registryFingerprint)
    if (!this.isMediaKind(mediaKind)) return fail('invalid_provider_catalog')
    if (audioIntent !== undefined && (mediaKind !== 'audio' ||
      !['speech', 'sound', 'music', 'video_to_sound', 'text_to_sound'].includes(audioIntent))) return fail('media_model_kind_mismatch')
    if (audioIntent === 'sound') audioIntent = 'speech'
    const id = modelConfigId === undefined ? undefined : validateId(modelConfigId, 'media_model_not_found')
    const current = await this.readCatalog()
    let expectedModel: ProviderConfigurationV5MediaModelConfig | undefined
    if (id !== undefined) {
      const model = this.requireModel(current, id)
      if (model.mediaKind !== mediaKind) return fail('media_model_kind_mismatch')
      if (mediaKind === 'audio') {
        if (!isAudioAdapterId(model.adapterId)) return fail('media_model_kind_mismatch')
        const actual = audioIntentForAdapter(model.adapterId)
        if (audioIntent && audioIntent !== actual) return fail('media_model_kind_mismatch')
        audioIntent = actual
      }
      const evaluation = await this.evaluateModel(current, model)
      if (evaluation.runtimeReadiness.state !== 'ready') return fail('model_runtime_unavailable')
      expectedModel = model
    }
    const catalog = await this.transactCatalog(async (next) => {
      if (expectedModel) {
        const currentModel = this.requireModel(next, expectedModel.id)
        const expectedConnection = this.requireConnection(current, expectedModel.providerConnectionId)
        const currentConnection = this.requireConnection(next, currentModel.providerConnectionId)
        const expectedProfile = this.requireProfile(current, expectedConnection.providerProfileId)
        const currentProfile = this.requireProfile(next, currentConnection.providerProfileId)
        if (
          JSON.stringify(currentConnection) !== JSON.stringify(expectedConnection) ||
          currentProfile.enabled !== expectedProfile.enabled ||
          currentProfile.connectionKind !== expectedProfile.connectionKind ||
          currentProfile.providerDefinitionId !== expectedProfile.providerDefinitionId ||
          currentModel.mediaKind !== expectedModel.mediaKind ||
          currentModel.providerConnectionId !== expectedModel.providerConnectionId ||
          currentModel.adapterId !== expectedModel.adapterId ||
          currentModel.contractVersion !== expectedModel.contractVersion ||
          currentModel.upstreamModel !== expectedModel.upstreamModel ||
          currentModel.enabled !== expectedModel.enabled ||
          JSON.stringify(currentModel.capabilityValues) !== JSON.stringify(expectedModel.capabilityValues)
        ) {
          return fail('model_runtime_unavailable')
        }
      }
      const defaults = { ...next.defaults }
      if (mediaKind === 'audio' && id === undefined && audioIntent) {
        const legacy = next.mediaModelConfigs.find((model) => model.id === defaults.defaultAudioModelId)
        if (legacy && isAudioAdapterId(legacy.adapterId) && audioIntentForAdapter(legacy.adapterId) === audioIntent)
          delete defaults.defaultAudioModelId
      }
      this.setDefaultValue(defaults, mediaKind, id, audioIntent)
      // Discovery readiness was evaluated before entering the serialized data
      // transaction. Re-reading discovery from inside this mutation can
      // deadlock the Main-owned data store. Runtime catalog projection still
      // reconciles every default against current discovery on subsequent reads.
      return { ...next, defaults }
    })
    return clone(catalog.defaults)
  }
}
