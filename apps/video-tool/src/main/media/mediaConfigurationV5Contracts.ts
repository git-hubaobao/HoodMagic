import type {
  CredentialBindingSchema,
  CredentialBindingStatus,
  CredentialBindingValues,
  CredentialStore,
} from '../credentials/credentialStore'
import type { ModelSupportDescriptor } from './discovery/ModelSupportRegistry'
import type { JsonValue } from './mediaConfigurationV5JsonContracts'
import { providerUrlPattern } from './mediaConfigurationV5SafeProjection'
import type { ProviderCapabilityRegistry } from './registry/ProviderCapabilityRegistry'
import type {
  AdapterDefinition,
  BuildStatus,
  ConfigurationStatus,
  ConnectionTestSupport,
  CredentialSchema,
  EndpointSchema,
  MediaKind,
  ModelCapabilitySchema,
  ModelPreset,
  ProviderCapabilityManifestPublicDto,
  ProviderConnectionSlotDefinition,
  ProviderDefinition,
  RuntimeReadiness,
} from './registry/ProviderCapabilityRegistry.types'
import type { ModelSurfaceAvailability } from './runtime/ProviderGenerationContracts'
import type {
  MainOnlyResolvedProviderTransport,
  ProviderTransportBindingResolver,
} from './runtime/ProviderTransportBindingResolver'

export type { JsonArray, JsonObject, JsonPrimitive, JsonValue } from './mediaConfigurationV5JsonContracts'
export {
  isSensitiveCapabilityKey,
  providerUrlPattern,
  sensitiveKeyPattern,
  toSafeCapabilityValues,
} from './mediaConfigurationV5SafeProjection'

export const MAX_ID_LENGTH = 200
export const MAX_LABEL_LENGTH = 200
export const MAX_UPSTREAM_MODEL_LENGTH = 200
export const MAX_CAPABILITY_STRING_LENGTH = 4_096

export type EndpointConfig = Readonly<Record<string, string | number | boolean>>

export type ProviderConfigurationV5ProviderProfile = Readonly<{
  connectionKind?: 'official' | 'custom'
  id: string
  providerDefinitionId: string
  name: string
  enabled: boolean
}>

export type ProviderConfigurationV5ProviderConnection = Readonly<{
  id: string
  providerProfileId: string
  slotId: string
  endpointSchemaId: string
  endpointConfig: EndpointConfig
  credentialSchemaId: string
  credentialBindingId: string
  enabled: boolean
}>

export type ProviderConfigurationV5MediaModelConfig = Readonly<{
  /** Main-only deny signal: raw normalization cannot authorize historical Seedance repair. */
  arkRevision3RepairBlocked?: true
  templateId?: string
  templateVersion?: number
  catalogSource?: 'remote' | 'builtin' | 'hybrid' | 'manual'
  id: string
  providerConnectionId: string
  mediaKind: MediaKind
  label: string
  upstreamModel: string
  adapterId: string
  contractVersion: 1
  capabilitySchemaId: string
  capabilityValues: Readonly<Record<string, JsonValue>>
  enabled: boolean
}>

export type ProviderConfigurationV5RetiredModelBinding = Readonly<{
  modelConfigId: string
  mediaKind: 'text' | 'image' | 'video' | 'audio'
  label: string
  reasonCode: string
}>

export type ProviderConfigurationV5Defaults = Readonly<{
  defaultTextModelId?: string
  defaultImageModelId?: string
  defaultVideoModelId?: string
  defaultAudioModelId?: string
  defaultSpeechModelId?: string
  defaultSoundModelId?: string
  defaultMusicModelId?: string
  defaultVideoToSoundModelId?: string
  defaultTextToSoundModelId?: string
}>

/**
 * This Main-only shape deliberately retains endpoint and credential binding
 * references. No public projection returns this catalog directly.
 */
export type ProviderConfigurationV5Catalog = Readonly<{
  version: 5
  providerProfiles: readonly ProviderConfigurationV5ProviderProfile[]
  providerConnections: readonly ProviderConfigurationV5ProviderConnection[]
  mediaModelConfigs: readonly ProviderConfigurationV5MediaModelConfig[]
  retiredModelBindings: readonly ProviderConfigurationV5RetiredModelBinding[]
  defaults: ProviderConfigurationV5Defaults
}>

export type ProviderConfigurationV5CatalogStore = Readonly<{
  read(): Promise<ProviderConfigurationV5Catalog>
  transact(
    mutator: (
      catalog: ProviderConfigurationV5Catalog,
    ) => ProviderConfigurationV5Catalog | Promise<ProviderConfigurationV5Catalog>,
  ): Promise<ProviderConfigurationV5Catalog>
}>

export type CredentialBindingStore = Pick<
  CredentialStore,
  'replaceBinding' | 'getBinding' | 'bindingStatus' | 'deleteBinding'
>

type CredentialFieldStatusPublicDto = Readonly<{
  fieldKey: string
  configured: boolean
}>

export type ProviderConfigurationV5CredentialStatusPublicDto = Readonly<{
  fields: readonly CredentialFieldStatusPublicDto[]
  complete: boolean
  usable: boolean
  reason?: 'encryption_unavailable'
}>

export type ProviderConfigurationV5EndpointStatusPublicDto = Readonly<{
  status: 'configured' | 'not_configured'
}>

export type ProviderConfigurationV5ProviderProfilePublicDto = Readonly<{
  connectionKind?: 'official' | 'custom'
  id: string
  providerDefinitionId: string
  name: string
  enabled: boolean
}>

export type ProviderConfigurationV5ProviderConnectionPublicDto = Readonly<{
  id: string
  providerProfileId: string
  slotId: string
  enabled: boolean
  endpoint: ProviderConfigurationV5EndpointStatusPublicDto
  credential: ProviderConfigurationV5CredentialStatusPublicDto
  configurationStatus: ConfigurationStatus
}>

export type ProviderConfigurationV5MediaModelPublicDto = Readonly<{
  textInputPolicy?: import('../../shared/textInputPolicy').TextInputPolicyPublicDto
  textCompatibility?: 'unverified'
  catalogSource?: 'remote' | 'builtin' | 'hybrid' | 'manual'
  id: string
  providerConnectionId: string
  mediaKind: MediaKind
  label: string
  upstreamModel: string
  adapterId: string
  contractVersion: 1
  capabilitySchemaId: string
  capabilityValues: Readonly<Record<string, JsonValue>>
  enabled: boolean
  buildStatus: BuildStatus
  configurationStatus: ConfigurationStatus
  connectionTestSupport: ConnectionTestSupport
  runtimeReadiness: RuntimeReadiness
  surfaceAvailability?: ModelSurfaceAvailability
}>

export type ProviderConfigurationV5RetiredModelBindingPublicDto = Readonly<{
  modelConfigId: string
  mediaKind: 'text' | 'image' | 'video' | 'audio'
  label: string
  reasonCode: string
}>

export type ProviderConfigurationV5RuntimeCatalogPublicDto = Readonly<{
  version: 5
  providerProfiles: readonly ProviderConfigurationV5ProviderProfilePublicDto[]
  providerConnections: readonly ProviderConfigurationV5ProviderConnectionPublicDto[]
  mediaModelConfigs: readonly ProviderConfigurationV5MediaModelPublicDto[]
  retiredModelBindings: readonly ProviderConfigurationV5RetiredModelBindingPublicDto[]
  defaults: ProviderConfigurationV5Defaults
}>

export type MainOnlyResolvedProviderRuntimeBinding = Readonly<{
  /** Main-only replacement identity; never projected as a raw id into run snapshots or IPC. */
  credentialBindingId?: string
  providerDefinitionId?: string
  modelConfigId: string
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
  upstreamModel: string
  endpointSchemaId: string
  endpointConfig: EndpointConfig
  credentials: Readonly<Record<string, string>>
  /**
   * Main-only endpoint/auth material compiled from the shared resolver
   * registry. It is optional in the type only so historical test fixtures and
   * read-only legacy snapshots stay structurally readable.
   */
  transport?: MainOnlyResolvedProviderTransport
  capabilitySchemaId: string
  capabilityValues: Readonly<Record<string, JsonValue>>
}>

export type CreateProviderProfileV5Input = Readonly<{
  providerDefinitionId: string
  name: string
  enabled?: boolean
  registryFingerprint?: string
}>

export type CreateProviderConnectionV5Input = Readonly<{
  providerProfileId: string
  slotId: string
  endpointConfig?: Readonly<Record<string, unknown>>
  credentialValues?: CredentialBindingValues
  enabled?: boolean
  registryFingerprint?: string
}>

export type CreateMediaModelV5Input = Readonly<{
  /** Main-owned template selector, never a Renderer capability override. */
  templateId?: string
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  modelPresetId?: string
  label?: string
  upstreamModel?: string
  capabilityValues?: Readonly<Record<string, unknown>>
  enabled?: boolean
  registryFingerprint?: string
}>

export type MediaConfigurationV5ServiceErrorCode =
  | 'media_configuration_storage_failed'
  | 'provider_profile_capacity_exceeded'
  | 'media_model_capacity_exceeded'
  | 'invalid_provider_catalog'
  | 'registry_fingerprint_invalid'
  | 'registry_fingerprint_stale'
  | 'provider_configuration_conflict'
  | 'provider_definition_not_found'
  | 'provider_profile_not_found'
  | 'provider_connection_not_found'
  | 'provider_connection_profile_mismatch'
  | 'provider_connection_contract_mismatch'
  | 'endpoint_schema_invalid'
  | 'credential_schema_invalid'
  | 'credential_operation_failed'
  | 'media_model_not_found'
  | 'media_model_kind_mismatch'
  | 'media_model_identity_conflict'
  | 'model_policy_invalid'
  | 'model_capability_invalid'
  | 'model_runtime_unavailable'
  | 'connection_test_unavailable'
  | 'provider_configuration_in_flight'
  | 'provider_configuration_recoverable_remote'
  | 'provider_configuration_recovering'
  | 'provider_configuration_inspection_failed'
  | 'provider_configuration_confirmation_required'
  | 'provider_configuration_state_changed'
  | 'model_protocol_retired'

export class MediaConfigurationV5ServiceError extends Error {
  constructor(readonly code: MediaConfigurationV5ServiceErrorCode) {
    super(code)
    this.name = 'MediaConfigurationV5ServiceError'
  }
}

/**
 * Main-only identities whose mutable provider configuration would invalidate
 * an already accepted, nonterminal generation task. This intentionally omits
 * endpoint and credential material.
 */
export type ProviderConfigurationMutationReference = Readonly<{
  providerProfileIds?: readonly string[]
  providerConnectionIds?: readonly string[]
  modelConfigIds?: readonly string[]
}>

/**
 * Main composition supplies the durable task interlock. Configuration services
 * depend only on this narrow interface so task storage remains out of the
 * provider catalog and Renderer boundaries.
 */
export type ProviderConfigurationTaskInspection = Readonly<{
  state: 'allowed' | 'active_execution' | 'recoverable_remote' | 'historical_unknown' | 'recovering' | 'inspection_failed'
  activeTaskCount: number
  recoverableTaskCount?: number
  historicalUnknownTaskIds: readonly string[]
}>

export type ProviderConfigurationMutationGuard = Readonly<{
  inspectMutation?(reference: ProviderConfigurationMutationReference): Promise<ProviderConfigurationTaskInspection>
  withMutationAdmission?<T>(operation: () => Promise<T>): Promise<T>
  assertMutationAllowed(reference: ProviderConfigurationMutationReference): Promise<void>
}>

export type MediaConfigurationV5ServiceDependencies = Readonly<{
  catalogStore: ProviderConfigurationV5CatalogStore
  credentialStore: CredentialBindingStore
  registry: ProviderCapabilityRegistry
  /**
   * Main-owned reviewed descriptors shared with discovery. Models without an
   * exact descriptor remain unavailable even when their discovery succeeds.
   */
  modelSupportDescriptors?: readonly ModelSupportDescriptor[]
  modelDiscoveryReadinessResolver?: ProviderModelDiscoveryReadinessResolver
  /** Shared Main-owned endpoint/auth compilation registry. */
  transportBindingResolver?: Pick<ProviderTransportBindingResolver, 'resolve'>
  connectionTestExecutors?: readonly ProviderConnectionTestExecutor[]
  configurationMutationGuard?: ProviderConfigurationMutationGuard
  createId?: () => string
}>

export type ConnectionEvaluation = Readonly<{
  endpoint: ProviderConfigurationV5EndpointStatusPublicDto
  credential: ProviderConfigurationV5CredentialStatusPublicDto
  configurationStatus: ConfigurationStatus
}>

export type ModelEvaluation = Readonly<{
  buildStatus: BuildStatus
  configurationStatus: ConfigurationStatus
  connectionTestSupport: ConnectionTestSupport
  runtimeReadiness: RuntimeReadiness
  surfaceAvailability: ModelSurfaceAvailability
}>

export type MainOnlyProviderConnectionTestBinding = Readonly<{
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: 1
  mediaKind: MediaKind
  endpointSchemaId: string
  endpointConfig: EndpointConfig
  credentials: Readonly<Record<string, string>>
}>

export type ProviderConnectionTestExecutor = Readonly<{
  adapterId: string
  contractVersion: 1
  execute(
    binding: MainOnlyProviderConnectionTestBinding,
  ): Promise<Readonly<{ succeeded: true }> | Readonly<{ succeeded: false; reasonCode: string }>>
}>

/**
 * Main-only admission decision for a model discovered through the reviewed
 * provider catalog. A known preset cannot make an unsynchronized model ready.
 */
export type ProviderModelDiscoveryReadinessResolver = (
  model: ProviderConfigurationV5MediaModelConfig,
) => Promise<Readonly<{ state: 'ready' }> | Readonly<{ state: 'unavailable'; reasonCode: string }>>

export type ExecuteProviderConnectionTestV5Input = Readonly<{
  providerProfileId: string
  providerConnectionId: string
  adapterId: string
  contractVersion: 1
  registryFingerprint?: string
}>

export type ProviderConnectionTestResultPublicDto =
  | Readonly<{
      state: 'unsupported'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      reasonCode: string
    }>
  | Readonly<{
      state: 'confirmation_required'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      confirmationCopyKey: string
    }>
  | Readonly<{
      state: 'unavailable'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      reasonCode: string
    }>
  | Readonly<{
      state: 'succeeded'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
    }>
  | Readonly<{
      state: 'failed'
      adapterId: string
      contractVersion: 1
      mediaKind: MediaKind
      reasonCode: string
    }>

export type {
  AdapterDefinition,
  BuildStatus,
  ConfigurationStatus,
  ConnectionTestSupport,
  CredentialBindingSchema,
  CredentialBindingStatus,
  CredentialBindingValues,
  CredentialSchema,
  EndpointSchema,
  MediaKind,
  ModelCapabilitySchema,
  ModelPreset,
  ProviderCapabilityManifestPublicDto,
  ProviderConnectionSlotDefinition,
  ProviderDefinition,
  RuntimeReadiness,
}

const hasControlCharacters = (value: string): boolean =>
  [...value].some((character) => {
    const codePoint = character.codePointAt(0)
    return codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)
  })

export const fail = (code: MediaConfigurationV5ServiceErrorCode): never => {
  throw new MediaConfigurationV5ServiceError(code)
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const clone = <T>(value: T): T => structuredClone(value)

export const validateId = (value: unknown, code: MediaConfigurationV5ServiceErrorCode): string => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_ID_LENGTH ||
    value !== value.trim() ||
    hasControlCharacters(value)
  ) {
    return fail(code)
  }
  return value
}

export const validateDisplayString = (
  value: unknown,
  maximumLength: number,
  code: MediaConfigurationV5ServiceErrorCode,
): string => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maximumLength ||
    value !== value.trim() ||
    providerUrlPattern.test(value) ||
    hasControlCharacters(value)
  ) {
    return fail(code)
  }
  return value
}

export const assertExactKeys = (
  value: unknown,
  allowedKeys: readonly string[],
  requiredKeys: readonly string[],
  code: MediaConfigurationV5ServiceErrorCode,
): Record<string, unknown> => {
  if (!isRecord(value)) return fail(code)
  const keys = Object.keys(value)
  if (keys.some((key) => !allowedKeys.includes(key)) || requiredKeys.some((key) => !Object.hasOwn(value, key))) {
    return fail(code)
  }
  return value
}

export const copyBuildStatus = (status: BuildStatus): BuildStatus => ({ ...status })

export const copyConfigurationStatus = (status: ConfigurationStatus): ConfigurationStatus => {
  if (status.state === 'complete') return { state: 'complete' }
  if (status.state === 'incomplete') return { state: 'incomplete', missingFieldKeys: [...status.missingFieldKeys] }
  return { state: 'invalid', reasonCodes: [...status.reasonCodes] }
}

export const copyConnectionTestSupport = (support: ConnectionTestSupport): ConnectionTestSupport => ({ ...support })

export const copyRuntimeReadiness = (readiness: RuntimeReadiness): RuntimeReadiness => ({ ...readiness })

export const toCredentialBindingSchema = (schema: CredentialSchema): CredentialBindingSchema => ({
  id: schema.id,
  version: schema.version,
  fields: schema.fields.map((field) => ({
    key: field.key,
    storageClass: field.storageClass,
    required: field.required,
    ...(field.minLength === undefined ? {} : { minLength: field.minLength }),
    maxLength: field.maxLength,
  })),
})

export const statusFromBinding = (
  status: CredentialBindingStatus,
): ProviderConfigurationV5CredentialStatusPublicDto => ({
  fields: status.fields.map((field) => ({ fieldKey: field.fieldKey, configured: field.configured })),
  complete: status.complete,
  usable: status.usable,
  ...(status.reason === undefined ? {} : { reason: status.reason }),
})
