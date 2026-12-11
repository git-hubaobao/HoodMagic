import { createHash } from 'node:crypto'

import type {
  AdapterDefinition,
  AdapterDefinitionPublicDto,
  CredentialSchema,
  CredentialSchemaPublicDto,
  EndpointSchema,
  EndpointSchemaPublicDto,
  ModelCapabilitySchema,
  ModelCapabilitySchemaPublicDto,
  ModelPreset,
  ModelPresetPublicDto,
  ModelRegistrationPolicy,
  ProviderCapabilityManifestPublicDto,
  ProviderDefinition,
  ProviderDefinitionPublicDto,
} from './ProviderCapabilityRegistry.types'
import { compareIds, deepFreeze, fail } from './RegistryValidation'

const provider = (definition: ProviderDefinition): ProviderDefinitionPublicDto => ({
  id: definition.id,
  version: definition.version,
  classification: definition.classification,
  labelKey: definition.labelKey,
  descriptionKey: definition.descriptionKey,
  connectionSlots: definition.connectionSlots.map((slot) => ({
    ...slot,
    mediaKinds: [...slot.mediaKinds],
    allowedAdapterIds: [...slot.allowedAdapterIds],
  })),
})

const policy = (value: ModelRegistrationPolicy): ModelRegistrationPolicy => {
  if (value.mode === 'compatible_custom_model')
    return { ...value, capabilityTemplateIds: [...value.capabilityTemplateIds] }
  if (value.mode === 'official_preset_only') return { ...value, presetIds: [...value.presetIds] }
  return { ...value, presetIds: [...value.presetIds] }
}

const adapter = (definition: AdapterDefinition): AdapterDefinitionPublicDto => ({
  ...definition,
  supportedProviderDefinitionIds: [...definition.supportedProviderDefinitionIds],
  supportedConnectionSlotIds: [...definition.supportedConnectionSlotIds],
  endpointSchemaIds: [...definition.endpointSchemaIds],
  credentialSchemaIds: [...definition.credentialSchemaIds],
  modelPolicy: policy(definition.modelPolicy),
  connectionTestSupport: { ...definition.connectionTestSupport },
  buildStatus: { ...definition.buildStatus },
})

const credential = (schema: CredentialSchema): CredentialSchemaPublicDto => ({
  id: schema.id,
  version: schema.version,
  fields: schema.fields.map((field) => ({
    ...field,
    ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option })) }),
  })),
})

const endpoint = (schema: EndpointSchema): EndpointSchemaPublicDto => ({
  id: schema.id,
  version: schema.version,
  mode: schema.mode,
  fields: schema.fields.map((field) => ({
    ...field,
    ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option })) }),
  })),
})

const capability = (schema: ModelCapabilitySchema): ModelCapabilitySchemaPublicDto => ({
  id: schema.id,
  version: schema.version,
  mediaKind: schema.mediaKind,
  fields: schema.fields.map((field) => ({
    ...field,
    ...(field.options === undefined ? {} : { options: field.options.map((option) => ({ ...option })) }),
  })),
})

const preset = (value: ModelPreset): ModelPresetPublicDto => ({
  ...value,
  capabilityValues: { ...value.capabilityValues },
  evidence: { ...value.evidence },
})

const stableJson = (value: unknown): string => {
  if (value === null || ['boolean', 'number', 'string'].includes(typeof value)) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .sort(compareIds)
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`
  }
  return fail('registry_manifest_value_invalid', 'Safe manifest contains an unsupported value.')
}

export const createPublicManifest = (
  providerDefinitions: readonly ProviderDefinition[],
  adapters: readonly AdapterDefinition[],
  credentialSchemas: readonly CredentialSchema[],
  endpointSchemas: readonly EndpointSchema[],
  capabilitySchemas: readonly ModelCapabilitySchema[],
  modelPresets: readonly ModelPreset[],
): ProviderCapabilityManifestPublicDto => {
  const manifest = {
    manifestVersion: 1 as const,
    providerDefinitions: providerDefinitions.map(provider),
    adapters: adapters.map(adapter),
    credentialSchemas: credentialSchemas.map(credential),
    endpointSchemas: endpointSchemas.map(endpoint),
    capabilitySchemas: capabilitySchemas.map(capability),
    modelPresets: modelPresets.map(preset),
  }
  return deepFreeze({
    ...manifest,
    registryFingerprint: createHash('sha256').update(stableJson(manifest)).digest('hex'),
  })
}
