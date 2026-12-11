import { isOfficialModelRetired } from './registry/officialModelRetirements'
import type {
  AdapterDefinition,
  CredentialBindingValues,
  CredentialSchema,
  EndpointConfig,
  EndpointSchema,
  ModelCapabilitySchema,
  ModelPreset,
  ProviderConfigurationV5Catalog,
  ProviderConfigurationV5MediaModelConfig,
  ProviderConfigurationV5ProviderConnection,
  ProviderConfigurationV5ProviderProfile,
  ProviderConnectionSlotDefinition,
  ProviderDefinition,
} from './mediaConfigurationV5Contracts'
import {
  assertExactKeys,
  fail,
  isRecord,
  isSensitiveCapabilityKey,
  MAX_CAPABILITY_STRING_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_UPSTREAM_MODEL_LENGTH,
  providerUrlPattern,
  validateDisplayString,
  validateId,
} from './mediaConfigurationV5Contracts'
import { audioIntentForAdapter, isAudioAdapterId } from '../features/generation/audio/AudioProviderAdapter'
import { normalizeProviderBaseUrl } from './providerBaseUrl'
import type { ProviderCapabilityRegistry } from './registry/ProviderCapabilityRegistry'
import { COMPATIBLE_TEXT_TEMPLATE_ID, resolveManualModelSupport } from './discovery/CompatibleTextModelSupport'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from './discovery/ModelSupportRegistry'
import { matchesModelSupportCapabilityContract } from './textProtocolCapabilityContract'

/**
 * Registry-backed catalog validation. This class receives only Main-owned
 * catalog values and never creates a public projection.
 */
export class MediaConfigurationV5CatalogValidator {
  constructor(private readonly registry: ProviderCapabilityRegistry) {}

  validateEndpointConfig(schema: EndpointSchema, value: unknown): EndpointConfig {
    const provided = value === undefined ? {} : value
    const record = assertExactKeys(
      provided,
      schema.fields.map((field) => field.key),
      schema.mode === 'fixed_official' ? [] : schema.fields.filter((field) => field.required).map((field) => field.key),
      'endpoint_schema_invalid',
    )
    if (schema.mode === 'fixed_official' && Object.keys(record).length > 0) return fail('endpoint_schema_invalid')
    const normalized: Record<string, string | number | boolean> = {}
    for (const field of schema.fields) {
      const raw = record[field.key]
      if (raw === undefined) continue
      if (field.key === 'textOutputTokenLimit' && !field.required && raw === '') continue
      if (
        typeof raw !== 'string' ||
        raw.length === 0 ||
        raw.length > field.maxLength ||
        (raw !== raw.trim() && !(schema.mode === 'custom_base_url' && field.key === 'baseUrl'))
      ) {
        return fail('endpoint_schema_invalid')
      }
      if (field.options && !field.options.some((option) => option.value === raw)) {
        return fail('endpoint_schema_invalid')
      }
      if (field.key === 'textOutputTokenLimit' && (!/^\d{1,7}$/u.test(raw) || Number(raw) < 1 || Number(raw) > 1_000_000)) {
        return fail('endpoint_schema_invalid')
      }
      normalized[field.key] =
        schema.mode === 'custom_base_url' && field.key === 'baseUrl' ? this.normalizeCustomProviderBaseUrl(raw) : raw
    }
    if (schema.mode !== 'custom_base_url' && Object.keys(record).some((key) => key.toLowerCase().includes('url'))) {
      return fail('endpoint_schema_invalid')
    }
    return normalized
  }

  endpointStatus(
    schema: EndpointSchema,
    endpointConfig: EndpointConfig,
  ): Readonly<{
    status: 'configured' | 'not_configured'
  }> {
    if (schema.mode === 'fixed_official') return { status: 'configured' }
    const complete = schema.fields.every((field) => {
      if (!field.required) return true
      const value = endpointConfig[field.key]
      return typeof value === 'string' && value.length > 0
    })
    return { status: complete ? 'configured' : 'not_configured' }
  }

  validateCredentialValues(schema: CredentialSchema, value: unknown): CredentialBindingValues {
    const record = assertExactKeys(
      value,
      schema.fields.map((field) => field.key),
      schema.fields.filter((field) => field.required).map((field) => field.key),
      'credential_schema_invalid',
    )
    const values: Record<string, string | undefined> = {}
    for (const field of schema.fields) {
      const raw = record[field.key]
      if (raw === undefined) continue
      if (
        typeof raw !== 'string' ||
        raw.length === 0 ||
        raw.length < (field.minLength ?? 0) ||
        raw.length > field.maxLength ||
        (field.pattern !== undefined && !new RegExp(field.pattern, 'u').test(raw)) ||
        (field.options !== undefined && !field.options.some((option) => option.value === raw))
      ) {
        return fail('credential_schema_invalid')
      }
      values[field.key] = raw
    }
    return values
  }

  validateModelInput(
    definition: ProviderDefinition,
    adapter: AdapterDefinition,
    raw: Record<string, unknown>,
  ): Readonly<{
    label: string
    upstreamModel: string
    capabilitySchemaId: string
    capabilityValues: Readonly<Record<string, string | number | boolean | readonly string[]>>
    templateId?: string
  }> {
    const requestedModel = typeof raw.modelPresetId === 'string'
      ? this.registry.modelPresets.get(raw.modelPresetId)?.upstreamModel
      : raw.upstreamModel
    if (typeof requestedModel === 'string' && isOfficialModelRetired(definition.id, requestedModel)) return fail('model_protocol_retired')
    if (raw.templateId !== undefined) {
      if (raw.templateId !== COMPATIBLE_TEXT_TEMPLATE_ID || raw.modelPresetId !== undefined)
        return fail('model_policy_invalid')
      const upstreamModel = validateDisplayString(raw.upstreamModel, MAX_UPSTREAM_MODEL_LENGTH, 'model_policy_invalid')
      const template = resolveManualModelSupport(
        definition.id, upstreamModel, COMPATIBLE_TEXT_TEMPLATE_ID,
        new ModelSupportRegistry(createBuiltInModelSupportDescriptors(this.registry.modelPresets.list())),
      )
      if (!template || template.adapterId !== adapter.adapterId || template.mediaKind !== adapter.mediaKind)
        return fail('model_policy_invalid')
      const capabilityValues = raw.capabilityValues === undefined
        ? template.capabilityValues
        : isRecord(raw.capabilityValues)
          ? { ...template.capabilityValues, ...raw.capabilityValues }
          : fail('model_policy_invalid')
      if (!matchesModelSupportCapabilityContract(template, capabilityValues)) return fail('model_policy_invalid')
      return {
        label: raw.label === undefined ? upstreamModel : validateDisplayString(raw.label, MAX_LABEL_LENGTH, 'model_policy_invalid'),
        upstreamModel,
        capabilitySchemaId: template.capabilitySchemaId,
        capabilityValues: this.validateCapabilityValues(this.requireCapabilitySchema(template.capabilitySchemaId), capabilityValues),
        templateId: COMPATIBLE_TEXT_TEMPLATE_ID,
      }
    }
    const modelPresetId = raw.modelPresetId
    if (modelPresetId !== undefined) {
      const preset = this.registry.modelPresets.get(validateId(modelPresetId, 'model_policy_invalid'))
      if (!preset || !this.policyAllowsPreset(adapter, preset) || preset.providerDefinitionId !== definition.id) {
        return fail('model_policy_invalid')
      }
      if (raw.upstreamModel !== undefined || raw.capabilityValues !== undefined) return fail('model_policy_invalid')
      return {
        label:
          raw.label === undefined
            ? preset.labelKey
            : validateDisplayString(raw.label, MAX_LABEL_LENGTH, 'model_policy_invalid'),
        upstreamModel: preset.upstreamModel,
        capabilitySchemaId: preset.capabilitySchemaId,
        capabilityValues: this.validateCapabilityValues(
          this.requireCapabilitySchema(preset.capabilitySchemaId),
          preset.capabilityValues,
        ),
      }
    }

    if (adapter.modelPolicy.mode === 'official_preset_only') return fail('model_policy_invalid')
    if (raw.upstreamModel === undefined || raw.capabilityValues === undefined) return fail('model_policy_invalid')
    const upstreamModel = validateDisplayString(raw.upstreamModel, MAX_UPSTREAM_MODEL_LENGTH, 'model_policy_invalid')
    if (
      upstreamModel.length > adapter.modelPolicy.maxLength ||
      !new RegExp(adapter.modelPolicy.upstreamModelPattern, 'u').test(upstreamModel)
    ) {
      return fail('model_policy_invalid')
    }
    const capabilitySchema = this.requireCapabilitySchema(adapter.capabilitySchemaId)
    if (
      adapter.modelPolicy.mode === 'compatible_custom_model' &&
      !adapter.modelPolicy.capabilityTemplateIds.includes(capabilitySchema.id)
    ) {
      return fail('model_policy_invalid')
    }
    return {
      label:
        raw.label === undefined
          ? upstreamModel
          : validateDisplayString(raw.label, MAX_LABEL_LENGTH, 'model_policy_invalid'),
      upstreamModel,
      capabilitySchemaId: capabilitySchema.id,
      capabilityValues: this.validateCapabilityValues(capabilitySchema, raw.capabilityValues),
    }
  }

  validateCapabilityValues(
    schema: ModelCapabilitySchema,
    value: unknown,
  ): Readonly<Record<string, string | number | boolean | readonly string[]>> {
    if (!isRecord(value)) return fail('model_capability_invalid')
    const knownFields = new Map(schema.fields.map((field) => [field.key, field]))
    if (Object.keys(value).some((key) => !knownFields.has(key) || isSensitiveCapabilityKey(key))) {
      return fail('model_capability_invalid')
    }
    const normalized: Record<string, string | number | boolean | readonly string[]> = {}
    for (const field of schema.fields) {
      const raw = value[field.key]
      if (raw === undefined) {
        if (field.required) return fail('model_capability_invalid')
        continue
      }
      const optionValues = field.options?.map((option) => option.value)
      if (field.valueType === 'boolean') {
        if (typeof raw !== 'boolean') return fail('model_capability_invalid')
        normalized[field.key] = raw
        continue
      }
      if (field.valueType === 'integer') {
        if (
          typeof raw !== 'number' ||
          !Number.isSafeInteger(raw) ||
          (field.minimum !== undefined && raw < field.minimum) ||
          (field.maximum !== undefined && raw > field.maximum)
        ) {
          return fail('model_capability_invalid')
        }
        normalized[field.key] = raw
        continue
      }
      if (field.valueType === 'string') {
        if (
          typeof raw !== 'string' ||
          raw.length === 0 ||
          raw.length > MAX_CAPABILITY_STRING_LENGTH ||
          providerUrlPattern.test(raw) ||
          (optionValues !== undefined && !optionValues.includes(raw))
        ) {
          return fail('model_capability_invalid')
        }
        normalized[field.key] = raw
        continue
      }
      if (
        !Array.isArray(raw) ||
        raw.length === 0 ||
        raw.some(
          (entry) =>
            typeof entry !== 'string' ||
            entry.length === 0 ||
            entry.length > MAX_CAPABILITY_STRING_LENGTH ||
            providerUrlPattern.test(entry) ||
            (optionValues !== undefined && !optionValues.includes(entry)),
        )
      ) {
        return fail('model_capability_invalid')
      }
      normalized[field.key] = [...raw]
    }
    return normalized
  }

  assertCatalogIntegrity(catalog: ProviderConfigurationV5Catalog): true {
    if (!isRecord(catalog) || catalog.version !== 5) return fail('invalid_provider_catalog')
    if (
      !Array.isArray(catalog.providerProfiles) ||
      !Array.isArray(catalog.providerConnections) ||
      !Array.isArray(catalog.mediaModelConfigs) ||
      !Array.isArray(catalog.retiredModelBindings) ||
      !isRecord(catalog.defaults)
    ) {
      return fail('invalid_provider_catalog')
    }
    const identities = new Set<string>()
    const profiles = new Map<string, ProviderConfigurationV5ProviderProfile>()
    const connections = new Map<string, ProviderConfigurationV5ProviderConnection>()
    const models = new Map<string, ProviderConfigurationV5MediaModelConfig>()

    for (const profile of catalog.providerProfiles) {
      const id = validateId(profile.id, 'invalid_provider_catalog')
      if (identities.has(id)) return fail('invalid_provider_catalog')
      identities.add(id)
      if (!this.registry.providerDefinitions.get(profile.providerDefinitionId)) return fail('invalid_provider_catalog')
      validateDisplayString(profile.name, MAX_LABEL_LENGTH, 'invalid_provider_catalog')
      if (typeof profile.enabled !== 'boolean') return fail('invalid_provider_catalog')
      profiles.set(id, profile)
    }
    for (const connection of catalog.providerConnections) {
      const id = validateId(connection.id, 'invalid_provider_catalog')
      if (identities.has(id)) return fail('invalid_provider_catalog')
      identities.add(id)
      const profile = profiles.get(connection.providerProfileId)
      if (!profile) return fail('invalid_provider_catalog')
      const definition = this.requireProviderDefinition(profile)
      const slot = this.requireSlot(definition, connection.slotId)
      const matchesCurrentContract =
        connection.endpointSchemaId === slot.endpointSchemaId &&
        connection.credentialSchemaId === slot.credentialSchemaId
      const matchesLegacyContract = (slot.legacyConnectionContracts ?? []).some(
        (legacyContract) =>
          connection.endpointSchemaId === legacyContract.endpointSchemaId &&
          connection.credentialSchemaId === legacyContract.credentialSchemaId,
      )
      if ((!matchesCurrentContract && !matchesLegacyContract) || typeof connection.enabled !== 'boolean') {
        return fail('invalid_provider_catalog')
      }
      this.validateEndpointConfig(this.requireEndpointSchema(connection.endpointSchemaId), connection.endpointConfig)
      this.requireCredentialSchema(connection.credentialSchemaId)
      const credentialBindingId = validateId(connection.credentialBindingId, 'invalid_provider_catalog')
      if (identities.has(credentialBindingId)) return fail('invalid_provider_catalog')
      identities.add(credentialBindingId)
      connections.set(id, connection)
    }
    for (const model of catalog.mediaModelConfigs) {
      const id = validateId(model.id, 'invalid_provider_catalog')
      if (identities.has(id)) return fail('invalid_provider_catalog')
      identities.add(id)
      const connection = connections.get(model.providerConnectionId)
      if (!connection) return fail('invalid_provider_catalog')
      const profile = profiles.get(connection.providerProfileId)
      if (!profile) return fail('invalid_provider_catalog')
      const definition = this.requireProviderDefinition(profile)
      const slot = this.requireSlot(definition, connection.slotId)
      const adapter = this.registry.adapters.get(model.adapterId, model.contractVersion)
      if (!adapter || !this.registry.hasExecutor(model.adapterId, model.contractVersion)) {
        return fail('invalid_provider_catalog')
      }
      this.assertConnectionMatchesAdapter(profile, connection, slot, adapter)
      if (
        model.mediaKind !== adapter.mediaKind ||
        model.capabilitySchemaId !== adapter.capabilitySchemaId ||
        typeof model.enabled !== 'boolean'
      ) {
        return fail('invalid_provider_catalog')
      }
      validateDisplayString(model.label, MAX_LABEL_LENGTH, 'invalid_provider_catalog')
      validateDisplayString(model.upstreamModel, MAX_UPSTREAM_MODEL_LENGTH, 'invalid_provider_catalog')
      this.validateCapabilityValues(this.requireCapabilitySchema(model.capabilitySchemaId), model.capabilityValues)
      models.set(id, model)
    }
    for (const binding of catalog.retiredModelBindings) {
      const modelConfigId = validateId(binding.modelConfigId, 'invalid_provider_catalog')
      if (identities.has(modelConfigId)) return fail('invalid_provider_catalog')
      identities.add(modelConfigId)
      if (
        !['text', 'image', 'video', 'audio'].includes(binding.mediaKind) ||
        binding.reasonCode !== 'model_protocol_retired'
      ) {
        return fail('invalid_provider_catalog')
      }
      validateDisplayString(binding.label, MAX_LABEL_LENGTH, 'invalid_provider_catalog')
    }
    for (const [mediaKind, defaultId] of [
      ['text', catalog.defaults.defaultTextModelId],
      ['image', catalog.defaults.defaultImageModelId],
      ['video', catalog.defaults.defaultVideoModelId],
      ['audio', catalog.defaults.defaultAudioModelId],
      ['audio', catalog.defaults.defaultSpeechModelId],
      ['audio', catalog.defaults.defaultSoundModelId],
      ['audio', catalog.defaults.defaultMusicModelId],
      ['audio', catalog.defaults.defaultVideoToSoundModelId],
      ['audio', catalog.defaults.defaultTextToSoundModelId],
    ] as const) {
      if (defaultId !== undefined) {
        const model = models.get(defaultId)
        if (!model || model.mediaKind !== mediaKind) return fail('invalid_provider_catalog')
      }
    }
    for (const [intent, id] of [
      ['speech', catalog.defaults.defaultSpeechModelId],
      ['speech', catalog.defaults.defaultSoundModelId],
      ['music', catalog.defaults.defaultMusicModelId],
      ['video_to_sound', catalog.defaults.defaultVideoToSoundModelId],
      ['text_to_sound', catalog.defaults.defaultTextToSoundModelId],
    ] as const) {
      if (!id) continue
      const model = models.get(id)
      if (!model || !isAudioAdapterId(model.adapterId) || audioIntentForAdapter(model.adapterId) !== intent)
        return fail('invalid_provider_catalog')
    }
    return true
  }

  private normalizeCustomProviderBaseUrl(value: string): string {
    try {
      return normalizeProviderBaseUrl(value)
    } catch {
      return fail('endpoint_schema_invalid')
    }
  }

  private requireProviderDefinition(profile: ProviderConfigurationV5ProviderProfile): ProviderDefinition {
    const definition = this.registry.providerDefinitions.get(profile.providerDefinitionId)
    if (!definition) return fail('invalid_provider_catalog')
    return definition
  }

  private requireSlot(definition: ProviderDefinition, slotId: unknown): ProviderConnectionSlotDefinition {
    const normalizedSlotId = validateId(slotId, 'provider_connection_contract_mismatch')
    const slot = definition.connectionSlots.find((candidate) => candidate.slotId === normalizedSlotId)
    if (!slot) return fail('provider_connection_contract_mismatch')
    return slot
  }

  private requireEndpointSchema(id: string): EndpointSchema {
    const schema = this.registry.endpointSchemas.get(id)
    if (!schema) return fail('provider_connection_contract_mismatch')
    return schema
  }

  private requireCredentialSchema(id: string): CredentialSchema {
    const schema = this.registry.credentialSchemas.get(id)
    if (!schema) return fail('provider_connection_contract_mismatch')
    return schema
  }

  private requireCapabilitySchema(id: string): ModelCapabilitySchema {
    const schema = this.registry.modelCapabilitySchemas.get(id)
    if (!schema) return fail('model_capability_invalid')
    return schema
  }

  private assertConnectionMatchesAdapter(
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

  private policyAllowsPreset(adapter: AdapterDefinition, preset: ModelPreset): boolean {
    if (
      preset.adapterId !== adapter.adapterId ||
      preset.contractVersion !== adapter.contractVersion ||
      preset.mediaKind !== adapter.mediaKind ||
      preset.capabilitySchemaId !== adapter.capabilitySchemaId
    ) {
      return false
    }
    return adapter.modelPolicy.mode !== 'compatible_custom_model' && adapter.modelPolicy.presetIds.includes(preset.id)
  }
}
