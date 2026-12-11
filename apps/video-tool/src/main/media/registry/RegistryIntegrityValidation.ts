import type {
  ModelCapabilitySchema,
  ModelPreset,
  ModelRegistrationPolicy,
  ProviderConnectionSlotDefinition,
  ProviderDefinition,
} from './ProviderCapabilityRegistry.types'
import type {
  AdapterDefinitionRegistry,
  CredentialSchemaRegistry,
  EndpointSchemaRegistry,
  ModelCapabilitySchemaRegistry,
  ModelPresetRegistry,
  ProviderDefinitionRegistry,
} from './RegistryDefinitionRegistries'
import {
  assertDistinct,
  assertIdentifier,
  fail,
  isNonBlankString,
  MAX_SCHEMA_OPTIONS,
  requireDefined,
} from './RegistryValidation'

const validateConnectionSlot = (
  definition: ProviderDefinition,
  slot: ProviderConnectionSlotDefinition,
  credentialSchemas: CredentialSchemaRegistry,
  endpointSchemas: EndpointSchemaRegistry,
): void => {
  assertIdentifier(slot.slotId, `provider definition ${definition.id}.slotId`)
  assertIdentifier(slot.labelKey, `provider definition ${definition.id}.slot ${slot.slotId}.labelKey`)
  if (slot.mediaKinds.length === 0)
    fail(
      'provider_connection_slot_media_kinds_empty',
      `provider definition ${definition.id}.slot ${slot.slotId} has no media kind.`,
    )
  const mediaKinds = slot.mediaKinds as readonly string[]
  if (!mediaKinds.every((mediaKind) => ['text', 'image', 'video', 'audio'].includes(mediaKind))) {
    fail(
      'provider_connection_slot_media_kind_invalid',
      `provider definition ${definition.id}.slot ${slot.slotId} is invalid.`,
    )
  }
  assertDistinct(mediaKinds, `provider definition ${definition.id}.slot ${slot.slotId}.mediaKinds`)
  if (slot.allowedAdapterIds.length === 0) {
    fail(
      'provider_connection_slot_adapters_empty',
      `provider definition ${definition.id}.slot ${slot.slotId} must allow at least one adapter.`,
    )
  }
  assertDistinct(slot.allowedAdapterIds, `provider definition ${definition.id}.slot ${slot.slotId}.allowedAdapterIds`)
  assertIdentifier(slot.endpointSchemaId, `provider definition ${definition.id}.slot ${slot.slotId}.endpointSchemaId`)
  assertIdentifier(
    slot.credentialSchemaId,
    `provider definition ${definition.id}.slot ${slot.slotId}.credentialSchemaId`,
  )
  const endpointSchema = requireDefined(
    endpointSchemas.get(slot.endpointSchemaId),
    'provider_connection_slot_endpoint_schema_missing',
    `provider definition ${definition.id}.slot ${slot.slotId} references an unknown endpoint schema.`,
  )
  if (
    endpointSchema.mode === 'custom_base_url' &&
    definition.classification === 'official' &&
    definition.allowsCustomBaseUrl !== true
  ) {
    fail(
      'provider_connection_slot_custom_endpoint_not_allowed',
      `official provider definition ${definition.id}.slot ${slot.slotId} cannot use a custom endpoint.`,
    )
  }
  if (!credentialSchemas.get(slot.credentialSchemaId)) {
    fail(
      'provider_connection_slot_credential_schema_missing',
      `provider definition ${definition.id}.slot ${slot.slotId} references an unknown credential schema.`,
    )
  }
  for (const legacyContract of slot.legacyConnectionContracts ?? []) {
    const legacyEndpointSchema = endpointSchemas.get(legacyContract.endpointSchemaId)
    if (!legacyEndpointSchema || !credentialSchemas.get(legacyContract.credentialSchemaId)) {
      fail(
        'provider_connection_slot_legacy_contract_missing',
        `provider definition ${definition.id}.slot ${slot.slotId} references an unknown legacy schema.`,
      )
    }
  }
}

const validateProviderAdapterReferences = (
  providers: ProviderDefinitionRegistry,
  adapters: AdapterDefinitionRegistry,
): void => {
  for (const provider of providers.list()) {
    for (const slot of provider.connectionSlots) {
      for (const adapterId of slot.allowedAdapterIds) {
        const adapter = requireDefined(
          adapters.get(adapterId, 1),
          'provider_connection_slot_adapter_missing',
          `provider ${provider.id}.slot ${slot.slotId} references unknown adapter ${adapterId}.`,
        )
        if (
          !adapter.supportedProviderDefinitionIds.includes(provider.id) ||
          !adapter.supportedConnectionSlotIds.includes(slot.slotId)
        ) {
          fail(
            'provider_connection_slot_adapter_mismatch',
            `provider ${provider.id}.slot ${slot.slotId} is not declared by adapter ${adapterId}.`,
          )
        }
      }
    }
  }
}

const policyPresetIds = (policy: ModelRegistrationPolicy): readonly string[] =>
  policy.mode === 'compatible_custom_model' ? [] : policy.presetIds

const validatePresetCapabilityValues = (preset: ModelPreset, schema: ModelCapabilitySchema): void => {
  const schemaFields = new Map(schema.fields.map((field) => [field.key, field]))
  for (const key of Object.keys(preset.capabilityValues)) {
    if (!schemaFields.has(key))
      fail('model_preset_capability_unknown', `model preset ${preset.id} contains unknown capability ${key}.`)
  }
  for (const field of schema.fields) {
    const value = preset.capabilityValues[field.key]
    if (value === undefined) {
      if (field.required)
        fail('model_preset_capability_missing', `model preset ${preset.id} is missing capability ${field.key}.`)
      continue
    }
    const optionValues = field.options?.map((option) => option.value)
    if (field.valueType === 'boolean') {
      if (typeof value !== 'boolean')
        fail('model_preset_capability_type_invalid', `model preset ${preset.id}.${field.key} must be boolean.`)
      continue
    }
    if (field.valueType === 'integer') {
      if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        (field.minimum !== undefined && value < field.minimum) ||
        (field.maximum !== undefined && value > field.maximum)
      ) {
        fail('model_preset_capability_bounds_invalid', `model preset ${preset.id}.${field.key} is out of bounds.`)
      }
      continue
    }
    if (field.valueType === 'string') {
      if (!isNonBlankString(value, 512) || (optionValues !== undefined && !optionValues.includes(value))) {
        fail('model_preset_capability_value_invalid', `model preset ${preset.id}.${field.key} is invalid.`)
      }
      continue
    }
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.length > MAX_SCHEMA_OPTIONS ||
      value.some((entry) => !isNonBlankString(entry, 512)) ||
      (optionValues !== undefined && value.some((entry) => !optionValues.includes(entry)))
    ) {
      fail('model_preset_capability_value_invalid', `model preset ${preset.id}.${field.key} is invalid.`)
    }
  }
}

const validateAdapterReferences = (
  adapters: AdapterDefinitionRegistry,
  providers: ProviderDefinitionRegistry,
  credentials: CredentialSchemaRegistry,
  endpoints: EndpointSchemaRegistry,
  capabilities: ModelCapabilitySchemaRegistry,
): void => {
  for (const adapter of adapters.list()) {
    if (!capabilities.get(adapter.capabilitySchemaId))
      fail('adapter_capability_schema_missing', `adapter ${adapter.adapterId} references an unknown capability schema.`)
    if (!adapter.endpointSchemaIds.every((schemaId) => endpoints.get(schemaId) !== undefined))
      fail('adapter_endpoint_schema_missing', `adapter ${adapter.adapterId} references an unknown endpoint schema.`)
    if (!adapter.credentialSchemaIds.every((schemaId) => credentials.get(schemaId) !== undefined))
      fail('adapter_credential_schema_missing', `adapter ${adapter.adapterId} references an unknown credential schema.`)
    for (const providerId of adapter.supportedProviderDefinitionIds) {
      const provider = requireDefined(
        providers.get(providerId),
        'adapter_provider_definition_missing',
        `adapter ${adapter.adapterId} references ${providerId}.`,
      )
      const matchingSlots = provider.connectionSlots.filter((slot) =>
        adapter.supportedConnectionSlotIds.includes(slot.slotId),
      )
      if (matchingSlots.length === 0)
        fail('adapter_connection_slot_missing', `adapter ${adapter.adapterId} has no slot on provider ${provider.id}.`)
      for (const slot of matchingSlots) {
        if (!slot.allowedAdapterIds.includes(adapter.adapterId))
          fail(
            'adapter_connection_slot_not_allowed',
            `adapter ${adapter.adapterId} is not allowed by provider ${provider.id}.slot ${slot.slotId}.`,
          )
        if (!slot.mediaKinds.includes(adapter.mediaKind))
          fail(
            'adapter_connection_slot_media_mismatch',
            `adapter ${adapter.adapterId} does not match provider ${provider.id}.slot ${slot.slotId}.`,
          )
        if (!adapter.endpointSchemaIds.includes(slot.endpointSchemaId))
          fail(
            'adapter_connection_slot_endpoint_mismatch',
            `adapter ${adapter.adapterId} does not include provider ${provider.id}.slot ${slot.slotId} endpoint schema.`,
          )
        if (!adapter.credentialSchemaIds.includes(slot.credentialSchemaId))
          fail(
            'adapter_connection_slot_credential_mismatch',
            `adapter ${adapter.adapterId} does not include provider ${provider.id}.slot ${slot.slotId} credential schema.`,
          )
      }
    }
  }
}

const validatePresetReferences = (
  presets: ModelPresetRegistry,
  adapters: AdapterDefinitionRegistry,
  providers: ProviderDefinitionRegistry,
  capabilities: ModelCapabilitySchemaRegistry,
): void => {
  for (const preset of presets.list()) {
    if (!providers.get(preset.providerDefinitionId))
      fail('model_preset_provider_definition_missing', `model preset ${preset.id} has no provider definition.`)
    const adapter = requireDefined(
      adapters.get(preset.adapterId, preset.contractVersion),
      'model_preset_adapter_missing',
      `model preset ${preset.id} has no adapter definition.`,
    )
    if (!adapter.supportedProviderDefinitionIds.includes(preset.providerDefinitionId))
      fail('model_preset_provider_mismatch', `model preset ${preset.id} does not match adapter ${preset.adapterId}.`)
    if (adapter.mediaKind !== preset.mediaKind)
      fail('model_preset_media_kind_mismatch', `model preset ${preset.id} does not match adapter ${preset.adapterId}.`)
    const capabilitySchema = requireDefined(
      capabilities.get(preset.capabilitySchemaId),
      'model_preset_capability_schema_mismatch',
      `model preset ${preset.id} has an invalid capability schema.`,
    )
    if (adapter.capabilitySchemaId !== preset.capabilitySchemaId)
      fail('model_preset_capability_schema_mismatch', `model preset ${preset.id} has an invalid capability schema.`)
    validatePresetCapabilityValues(preset, capabilitySchema)
    if (!policyPresetIds(adapter.modelPolicy).includes(preset.id))
      fail('model_preset_not_allowed', `model preset ${preset.id} is not allowed by adapter ${preset.adapterId}.`)
  }
  for (const adapter of adapters.list()) {
    if (adapter.modelPolicy.mode === 'compatible_custom_model') {
      for (const capabilitySchemaId of adapter.modelPolicy.capabilityTemplateIds) {
        if (!capabilities.get(capabilitySchemaId))
          fail(
            'adapter_model_policy_capability_missing',
            `adapter ${adapter.adapterId} references unknown capability template ${capabilitySchemaId}.`,
          )
      }
      continue
    }
    for (const presetId of adapter.modelPolicy.presetIds) {
      const preset = requireDefined(
        presets.get(presetId),
        'adapter_model_policy_preset_missing',
        `adapter ${adapter.adapterId} references ${presetId}.`,
      )
      if (preset.adapterId !== adapter.adapterId || preset.contractVersion !== adapter.contractVersion)
        fail('adapter_model_policy_preset_mismatch', `adapter ${adapter.adapterId} references a mismatched preset.`)
    }
  }
}

export const validateRegistryIntegrity = (
  providers: ProviderDefinitionRegistry,
  adapters: AdapterDefinitionRegistry,
  credentials: CredentialSchemaRegistry,
  endpoints: EndpointSchemaRegistry,
  capabilities: ModelCapabilitySchemaRegistry,
  presets: ModelPresetRegistry,
): void => {
  for (const provider of providers.list()) {
    for (const slot of provider.connectionSlots) validateConnectionSlot(provider, slot, credentials, endpoints)
  }
  validateProviderAdapterReferences(providers, adapters)
  validateAdapterReferences(adapters, providers, credentials, endpoints, capabilities)
  validatePresetReferences(presets, adapters, providers, capabilities)
}
