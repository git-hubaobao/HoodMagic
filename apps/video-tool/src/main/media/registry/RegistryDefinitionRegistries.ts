import type {
  AdapterDefinition,
  CredentialSchema,
  EndpointSchema,
  ModelCapabilitySchema,
  ModelPreset,
  ProviderDefinition,
} from './ProviderCapabilityRegistry.types'
import {
  adapterKey,
  assertDistinct,
  assertIdentifier,
  assertVersionOne,
  compareIds,
  deepFreeze,
  fail,
  freezeList,
  validateBuildStatus,
  validateCapabilitySchema,
  validateConnectionTestSupport,
  validateCredentialSchema,
  validateEndpointSchema,
  validateModelPolicySyntax,
} from './RegistryValidation'

export class ProviderDefinitionRegistry {
  readonly #definitionsById: ReadonlyMap<string, ProviderDefinition>
  readonly #definitions: readonly ProviderDefinition[]

  constructor(definitions: readonly ProviderDefinition[]) {
    const definitionsById = new Map<string, ProviderDefinition>()
    for (const definition of definitions) {
      assertIdentifier(definition.id, 'providerDefinition.id')
      assertVersionOne(definition.version, `providerDefinition ${definition.id}.version`)
      if (!['official', 'compatible', 'internal'].includes(definition.classification)) {
        fail(
          'provider_definition_classification_invalid',
          `provider definition ${definition.id}.classification is invalid.`,
        )
      }
      assertIdentifier(definition.labelKey, `provider definition ${definition.id}.labelKey`)
      assertIdentifier(definition.descriptionKey, `provider definition ${definition.id}.descriptionKey`)
      if (definition.connectionSlots.length === 0)
        fail(
          'provider_definition_slots_empty',
          `provider definition ${definition.id} needs at least one connection slot.`,
        )
      assertDistinct(
        definition.connectionSlots.map((slot) => slot.slotId),
        `provider definition ${definition.id}.connectionSlots`,
      )
      if (definitionsById.has(definition.id))
        fail('provider_definition_duplicate', `provider definition ${definition.id} is registered more than once.`)
      definitionsById.set(definition.id, deepFreeze(definition))
    }
    this.#definitionsById = definitionsById
    this.#definitions = freezeList([...definitionsById.values()].sort((left, right) => compareIds(left.id, right.id)))
    Object.freeze(this)
  }

  get(id: string): ProviderDefinition | undefined {
    return this.#definitionsById.get(id)
  }

  list(): readonly ProviderDefinition[] {
    return this.#definitions
  }
}

abstract class SchemaRegistry<T extends { id: string }> {
  readonly #schemasById: ReadonlyMap<string, T>
  readonly #schemas: readonly T[]

  protected constructor(schemas: readonly T[], validate: (schema: T) => void, duplicateCode: string, label: string) {
    const schemasById = new Map<string, T>()
    for (const schema of schemas) {
      validate(schema)
      if (schemasById.has(schema.id)) fail(duplicateCode, `${label} ${schema.id} is duplicated.`)
      schemasById.set(schema.id, deepFreeze(schema))
    }
    this.#schemasById = schemasById
    this.#schemas = freezeList([...schemasById.values()].sort((left, right) => compareIds(left.id, right.id)))
  }

  get(id: string): T | undefined {
    return this.#schemasById.get(id)
  }

  list(): readonly T[] {
    return this.#schemas
  }
}

export class CredentialSchemaRegistry extends SchemaRegistry<CredentialSchema> {
  constructor(schemas: readonly CredentialSchema[]) {
    super(schemas, validateCredentialSchema, 'credential_schema_duplicate', 'credential schema')
    Object.freeze(this)
  }
}

export class EndpointSchemaRegistry extends SchemaRegistry<EndpointSchema> {
  constructor(schemas: readonly EndpointSchema[]) {
    super(schemas, validateEndpointSchema, 'endpoint_schema_duplicate', 'endpoint schema')
    Object.freeze(this)
  }
}

export class ModelCapabilitySchemaRegistry extends SchemaRegistry<ModelCapabilitySchema> {
  constructor(schemas: readonly ModelCapabilitySchema[]) {
    super(schemas, validateCapabilitySchema, 'capability_schema_duplicate', 'capability schema')
    Object.freeze(this)
  }
}

export class AdapterDefinitionRegistry {
  readonly #definitionsByKey: ReadonlyMap<string, AdapterDefinition>
  readonly #definitions: readonly AdapterDefinition[]

  constructor(definitions: readonly AdapterDefinition[]) {
    const definitionsByKey = new Map<string, AdapterDefinition>()
    for (const definition of definitions) {
      assertIdentifier(definition.adapterId, 'adapterDefinition.adapterId')
      assertVersionOne(definition.contractVersion, `adapterDefinition ${definition.adapterId}.contractVersion`)
      if (!['text', 'image', 'video', 'audio'].includes(definition.mediaKind))
        fail('adapter_media_kind_invalid', `adapter definition ${definition.adapterId}.mediaKind is invalid.`)
      if (
        definition.supportedProviderDefinitionIds.length === 0 ||
        definition.supportedConnectionSlotIds.length === 0
      ) {
        fail(
          'adapter_support_empty',
          `adapter definition ${definition.adapterId} must declare a provider and connection slot.`,
        )
      }
      assertDistinct(definition.supportedProviderDefinitionIds, `adapter ${definition.adapterId}.providers`)
      assertDistinct(definition.supportedConnectionSlotIds, `adapter ${definition.adapterId}.slots`)
      assertDistinct(definition.endpointSchemaIds, `adapter ${definition.adapterId}.endpointSchemas`)
      assertDistinct(definition.credentialSchemaIds, `adapter ${definition.adapterId}.credentialSchemas`)
      assertIdentifier(definition.capabilitySchemaId, `adapter ${definition.adapterId}.capabilitySchemaId`)
      validateModelPolicySyntax(definition.modelPolicy, `adapter ${definition.adapterId}.modelPolicy`)
      validateConnectionTestSupport(
        definition.connectionTestSupport,
        `adapter ${definition.adapterId}.connectionTestSupport`,
      )
      validateBuildStatus(definition.buildStatus, `adapter ${definition.adapterId}.buildStatus`)
      const key = adapterKey(definition.adapterId, definition.contractVersion)
      if (definitionsByKey.has(key)) fail('adapter_definition_duplicate', `adapter definition ${key} is duplicated.`)
      definitionsByKey.set(key, deepFreeze(definition))
    }
    this.#definitionsByKey = definitionsByKey
    this.#definitions = freezeList(
      [...definitionsByKey.values()].sort((left, right) =>
        compareIds(
          adapterKey(left.adapterId, left.contractVersion),
          adapterKey(right.adapterId, right.contractVersion),
        ),
      ),
    )
    Object.freeze(this)
  }

  get(adapterId: string, contractVersion: 1): AdapterDefinition | undefined {
    return this.#definitionsByKey.get(adapterKey(adapterId, contractVersion))
  }

  list(): readonly AdapterDefinition[] {
    return this.#definitions
  }
}

export class ModelPresetRegistry extends SchemaRegistry<ModelPreset> {
  constructor(presets: readonly ModelPreset[]) {
    super(
      presets,
      (preset) => {
        assertIdentifier(preset.id, 'modelPreset.id')
        assertIdentifier(preset.providerDefinitionId, `modelPreset ${preset.id}.providerDefinitionId`)
        assertIdentifier(preset.adapterId, `modelPreset ${preset.id}.adapterId`)
        assertVersionOne(preset.contractVersion, `modelPreset ${preset.id}.contractVersion`)
        if (!['text', 'image', 'video', 'audio'].includes(preset.mediaKind))
          fail('model_preset_media_kind_invalid', `model preset ${preset.id}.mediaKind is invalid.`)
        assertIdentifier(preset.upstreamModel, `modelPreset ${preset.id}.upstreamModel`)
        assertIdentifier(preset.labelKey, `modelPreset ${preset.id}.labelKey`)
        assertIdentifier(preset.capabilitySchemaId, `modelPreset ${preset.id}.capabilitySchemaId`)
        assertIdentifier(preset.evidence.sourceId, `modelPreset ${preset.id}.evidence.sourceId`)
        assertIdentifier(preset.evidence.verifiedAt, `modelPreset ${preset.id}.evidence.verifiedAt`)
        assertIdentifier(preset.evidence.contractRevision, `modelPreset ${preset.id}.evidence.contractRevision`)
        if (!['official_documentation', 'captured_contract'].includes(preset.evidence.sourceKind)) {
          fail('model_preset_evidence_invalid', `model preset ${preset.id}.evidence.sourceKind is invalid.`)
        }
      },
      'model_preset_duplicate',
      'model preset',
    )
    Object.freeze(this)
  }
}
