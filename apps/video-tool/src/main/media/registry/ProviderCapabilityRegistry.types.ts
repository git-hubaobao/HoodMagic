import type { ProviderGenerationAdapterRegistry } from '../runtime/ProviderGenerationAdapterRegistry'
import type { MediaKind, ProviderGenerationAdapterRegistration } from '../runtime/ProviderGenerationContracts'

export type { MediaKind } from '../runtime/ProviderGenerationContracts'

export type ProviderDefinitionId = string
export type AdapterId = string
export type SchemaId = string
export type ModelPresetId = string

export type ProviderClassification = 'official' | 'compatible' | 'internal'
export type EndpointMode = 'fixed_official' | 'regional_official' | 'custom_base_url'

export type BuildStatus =
  | Readonly<{ state: 'supported' }>
  | Readonly<{ state: 'disabled_by_build'; reasonCode: string }>
  | Readonly<{ state: 'retired'; reasonCode: 'model_protocol_retired' }>

export type ConfigurationStatus =
  | Readonly<{ state: 'complete' }>
  | Readonly<{ state: 'incomplete'; missingFieldKeys: readonly string[] }>
  | Readonly<{ state: 'invalid'; reasonCodes: readonly string[] }>

export type RuntimeReadiness = Readonly<{ state: 'ready' }> | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type ConnectionTestSupport =
  | Readonly<{ mode: 'unsupported'; reasonCode: string }>
  | Readonly<{ mode: 'non_billable_probe' }>
  | Readonly<{ mode: 'billable_confirmation'; confirmationCopyKey: string }>

export type CredentialFieldDefinition = Readonly<{
  key: string
  labelKey: string
  control: 'secret_text' | 'text' | 'select'
  storageClass: 'encrypted' | 'public'
  required: boolean
  minLength?: number
  maxLength: number
  pattern?: string
  autocomplete?: 'off' | 'current-password'
  options?: readonly Readonly<{ value: string; labelKey: string }>[]
}>

export type CredentialSchema = Readonly<{
  id: SchemaId
  version: 1
  fields: readonly CredentialFieldDefinition[]
}>

export type EndpointFieldDefinition = Readonly<{
  key: string
  labelKey: string
  control: 'text' | 'select'
  required: boolean
  maxLength: number
  advanced?: true
  defaultValue?: string
  options?: readonly Readonly<{ value: string; labelKey: string }>[]
}>

/**
 * resolverId is a Main-only implementation selector. It is deliberately
 * omitted from the public capability manifest.
 */
export type EndpointSchema = Readonly<{
  id: SchemaId
  version: 1
  mode: EndpointMode
  fields: readonly EndpointFieldDefinition[]
  resolverId: string
}>

export type ModelCapabilityValueType = 'boolean' | 'integer' | 'string' | 'string_array'

export type ModelCapabilityFieldDefinition = Readonly<{
  key: string
  labelKey: string
  valueType: ModelCapabilityValueType
  required: boolean
  minimum?: number
  maximum?: number
  options?: readonly Readonly<{ value: string; labelKey: string }>[]
}>

export type ModelCapabilitySchema = Readonly<{
  id: SchemaId
  version: 1
  mediaKind: MediaKind
  fields: readonly ModelCapabilityFieldDefinition[]
}>

export type ModelCapabilityValue = string | number | boolean | readonly string[]

export type ModelRegistrationPolicy =
  | Readonly<{
      mode: 'official_preset_only'
      presetIds: readonly ModelPresetId[]
    }>
  | Readonly<{
      mode: 'compatible_custom_model'
      upstreamModelPattern: string
      maxLength: number
      capabilityTemplateIds: readonly SchemaId[]
    }>
  | Readonly<{
      mode: 'reviewed_preset_or_custom'
      presetIds: readonly ModelPresetId[]
      upstreamModelPattern: string
      maxLength: number
    }>

export type ProviderConnectionSlotDefinition = Readonly<{
  slotId: string
  labelKey: string
  mediaKinds: readonly MediaKind[]
  allowedAdapterIds: readonly AdapterId[]
  endpointSchemaId: SchemaId
  credentialSchemaId: SchemaId
  /**
   * Read-only compatibility contracts for already persisted profiles. New
   * installations always use endpointSchemaId and credentialSchemaId above.
   */
  legacyConnectionContracts?: readonly Readonly<{
    endpointSchemaId: SchemaId
    credentialSchemaId: SchemaId
  }>[]
  required: boolean
}>

export type ProviderDefinition = Readonly<{
  id: ProviderDefinitionId
  version: 1
  classification: ProviderClassification
  /** Explicit exception for an audited official protocol with a user-provided HTTPS base URL. */
  allowsCustomBaseUrl?: true
  labelKey: string
  descriptionKey: string
  connectionSlots: readonly ProviderConnectionSlotDefinition[]
}>

export type AdapterDefinition = Readonly<{
  adapterId: AdapterId
  contractVersion: 1
  mediaKind: MediaKind
  supportedProviderDefinitionIds: readonly ProviderDefinitionId[]
  supportedConnectionSlotIds: readonly string[]
  endpointSchemaIds: readonly SchemaId[]
  credentialSchemaIds: readonly SchemaId[]
  capabilitySchemaId: SchemaId
  modelPolicy: ModelRegistrationPolicy
  connectionTestSupport: ConnectionTestSupport
  buildStatus: BuildStatus
}>

export type ModelPresetEvidence = Readonly<{
  sourceKind: 'official_documentation' | 'captured_contract'
  sourceId: string
  verifiedAt: string
  contractRevision: string
}>

export type ModelPreset = Readonly<{
  id: ModelPresetId
  providerDefinitionId: ProviderDefinitionId
  adapterId: AdapterId
  contractVersion: 1
  upstreamModel: string
  mediaKind: MediaKind
  labelKey: string
  capabilitySchemaId: SchemaId
  capabilityValues: Readonly<Record<string, ModelCapabilityValue>>
  evidence: ModelPresetEvidence
}>

/**
 * Main composition supplies these markers after it registers its real
 * executor. The registry intentionally has no dependency on executor classes.
 */
export type ExecutorRegistrationMarker = Readonly<{
  adapterId: AdapterId
  contractVersion: 1
  executorRegistrationKey: string
}>

export type ProviderCapabilityRegistryInput = Readonly<{
  providerDefinitions: readonly ProviderDefinition[]
  adapterDefinitions: readonly AdapterDefinition[]
  credentialSchemas: readonly CredentialSchema[]
  endpointSchemas: readonly EndpointSchema[]
  modelCapabilitySchemas: readonly ModelCapabilitySchema[]
  modelPresets: readonly ModelPreset[]
  /**
   * Runtime registrations are supplied by Main composition. Definitions alone
   * never establish that an adapter is executable.
   */
  runtimeAdapterRegistrations?: readonly ProviderGenerationAdapterRegistration[]
  /**
   * A live Main-process registry is shared when supplied, so runtime
   * activation cannot be replaced by copied static registrations.
   */
  runtimeAdapterRegistry?: ProviderGenerationAdapterRegistry
  /** @deprecated Compatibility-only input. It is intentionally ignored. */
  executorRegistrations: readonly ExecutorRegistrationMarker[]
}>

export type ProviderDefinitionPublicDto = Readonly<{
  id: ProviderDefinitionId
  version: 1
  classification: ProviderClassification
  labelKey: string
  descriptionKey: string
  connectionSlots: readonly ProviderConnectionSlotDefinition[]
}>

export type AdapterDefinitionPublicDto = Readonly<{
  adapterId: AdapterId
  contractVersion: 1
  mediaKind: MediaKind
  supportedProviderDefinitionIds: readonly ProviderDefinitionId[]
  supportedConnectionSlotIds: readonly string[]
  endpointSchemaIds: readonly SchemaId[]
  credentialSchemaIds: readonly SchemaId[]
  capabilitySchemaId: SchemaId
  modelPolicy: ModelRegistrationPolicy
  connectionTestSupport: ConnectionTestSupport
  buildStatus: BuildStatus
}>

export type CredentialSchemaPublicDto = CredentialSchema

export type EndpointSchemaPublicDto = Readonly<{
  id: SchemaId
  version: 1
  mode: EndpointMode
  fields: readonly EndpointFieldDefinition[]
}>

export type ModelCapabilitySchemaPublicDto = ModelCapabilitySchema

export type ModelPresetPublicDto = ModelPreset

export type ProviderCapabilityManifestPublicDto = Readonly<{
  manifestVersion: 1
  registryFingerprint: string
  providerDefinitions: readonly ProviderDefinitionPublicDto[]
  adapters: readonly AdapterDefinitionPublicDto[]
  credentialSchemas: readonly CredentialSchemaPublicDto[]
  endpointSchemas: readonly EndpointSchemaPublicDto[]
  capabilitySchemas: readonly ModelCapabilitySchemaPublicDto[]
  modelPresets: readonly ModelPresetPublicDto[]
}>
