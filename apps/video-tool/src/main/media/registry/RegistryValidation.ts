import type {
  BuildStatus,
  ConnectionTestSupport,
  CredentialFieldDefinition,
  CredentialSchema,
  EndpointFieldDefinition,
  EndpointSchema,
  ModelCapabilityFieldDefinition,
  ModelCapabilitySchema,
  ModelRegistrationPolicy,
} from './ProviderCapabilityRegistry.types'

const MAX_IDENTIFIER_LENGTH = 256
const MAX_SCHEMA_FIELDS = 32
export const MAX_SCHEMA_OPTIONS = 64
const MAX_CREDENTIAL_SERIALIZED_LENGTH = 32_768

export class ProviderCapabilityRegistryError extends Error {
  readonly code: string

  constructor(code: string, detail: string) {
    super(`Provider capability registry is invalid: ${detail}`)
    this.name = 'ProviderCapabilityRegistryError'
    this.code = code
  }
}

export const fail = (code: string, detail: string): never => {
  throw new ProviderCapabilityRegistryError(code, detail)
}

export const requireDefined = <T>(value: T | undefined, code: string, detail: string): T => {
  if (value === undefined) return fail(code, detail)
  return value
}

export const compareIds = <T extends string>(left: T, right: T): number => left.localeCompare(right, 'en')

export const isNonBlankString = (value: unknown, maximum = MAX_IDENTIFIER_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim() === value

export function assertIdentifier(value: unknown, location: string): asserts value is string {
  if (!isNonBlankString(value)) fail('registry_identifier_invalid', `${location} must be a bounded non-blank string.`)
}

export const assertDistinct = (values: readonly string[], location: string): void => {
  const seen = new Set<string>()
  for (const value of values) {
    assertIdentifier(value, location)
    if (seen.has(value)) fail('registry_duplicate_reference', `${location} contains duplicate value ${value}.`)
    seen.add(value)
  }
}

export function assertVersionOne(value: unknown, location: string): asserts value is 1 {
  if (value !== 1) fail('registry_contract_version_invalid', `${location} must be contract version 1.`)
}

export const deepFreeze = <T>(value: T, seen = new WeakSet<object>()): T => {
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return value
  seen.add(value)
  for (const property of Reflect.ownKeys(value)) {
    deepFreeze(Reflect.get(value, property) as unknown, seen)
  }
  return Object.freeze(value)
}

export const freezeList = <T>(values: readonly T[]): readonly T[] => deepFreeze([...values])

export const adapterKey = (adapterId: string, contractVersion: number): string => `${adapterId}@${contractVersion}`

const validateOptions = (options: readonly Readonly<{ value: string; labelKey: string }>[], location: string): void => {
  if (options.length === 0 || options.length > MAX_SCHEMA_OPTIONS) {
    fail('registry_schema_options_invalid', `${location} must contain between one and ${MAX_SCHEMA_OPTIONS} options.`)
  }
  assertDistinct(
    options.map((option) => option.value),
    `${location}.value`,
  )
  for (const option of options) assertIdentifier(option.labelKey, `${location}.labelKey`)
}

const validateCredentialField = (field: CredentialFieldDefinition, location: string): void => {
  assertIdentifier(field.key, `${location}.key`)
  assertIdentifier(field.labelKey, `${location}.labelKey`)
  if (!['secret_text', 'text', 'select'].includes(field.control)) {
    fail('credential_schema_control_invalid', `${location}.control is invalid.`)
  }
  if (!['encrypted', 'public'].includes(field.storageClass)) {
    fail('credential_schema_storage_class_invalid', `${location}.storageClass is invalid.`)
  }
  if (typeof field.required !== 'boolean')
    fail('credential_schema_required_invalid', `${location}.required is invalid.`)
  if (!Number.isSafeInteger(field.maxLength) || field.maxLength < 1 || field.maxLength > 16_384) {
    fail('credential_schema_max_length_invalid', `${location}.maxLength is invalid.`)
  }
  if (
    field.minLength !== undefined &&
    (!Number.isSafeInteger(field.minLength) || field.minLength < 0 || field.minLength > field.maxLength)
  ) {
    fail('credential_schema_min_length_invalid', `${location}.minLength is invalid.`)
  }
  if (field.pattern !== undefined) {
    assertIdentifier(field.pattern, `${location}.pattern`)
    try {
      new RegExp(field.pattern, 'u')
    } catch {
      fail('credential_schema_pattern_invalid', `${location}.pattern is invalid.`)
    }
  }
  if (field.autocomplete !== undefined && !['off', 'current-password'].includes(field.autocomplete)) {
    fail('credential_schema_autocomplete_invalid', `${location}.autocomplete is invalid.`)
  }
  if (field.options !== undefined) {
    if (field.control !== 'select')
      fail('credential_schema_options_invalid', `${location}.options require select control.`)
    validateOptions(field.options, `${location}.options`)
  } else if (field.control === 'select') {
    fail('credential_schema_options_missing', `${location}.select requires options.`)
  }
}

export const validateCredentialSchema = (schema: CredentialSchema): void => {
  assertIdentifier(schema.id, 'credentialSchema.id')
  assertVersionOne(schema.version, `credentialSchema ${schema.id}.version`)
  if (schema.fields.length === 0 || schema.fields.length > MAX_SCHEMA_FIELDS) {
    fail('credential_schema_fields_invalid', `credential schema ${schema.id} has an invalid field count.`)
  }
  if (schema.fields.reduce((total, field) => total + field.maxLength, 0) > MAX_CREDENTIAL_SERIALIZED_LENGTH) {
    fail('credential_schema_size_invalid', `credential schema ${schema.id} exceeds the serialized-size limit.`)
  }
  assertDistinct(
    schema.fields.map((field) => field.key),
    `credential schema ${schema.id}.fields`,
  )
  for (const field of schema.fields) validateCredentialField(field, `credential schema ${schema.id}.field ${field.key}`)
}

const validateEndpointField = (field: EndpointFieldDefinition, location: string): void => {
  assertIdentifier(field.key, `${location}.key`)
  assertIdentifier(field.labelKey, `${location}.labelKey`)
  if (!['text', 'select'].includes(field.control))
    fail('endpoint_schema_control_invalid', `${location}.control is invalid.`)
  if (typeof field.required !== 'boolean') fail('endpoint_schema_required_invalid', `${location}.required is invalid.`)
  if (!Number.isSafeInteger(field.maxLength) || field.maxLength < 1 || field.maxLength > 2_048) {
    fail('endpoint_schema_max_length_invalid', `${location}.maxLength is invalid.`)
  }
  if (field.options !== undefined) {
    if (field.control !== 'select')
      fail('endpoint_schema_options_invalid', `${location}.options require select control.`)
    validateOptions(field.options, `${location}.options`)
  } else if (field.control === 'select') {
    fail('endpoint_schema_options_missing', `${location}.select requires options.`)
  }
  if (
    (field.advanced !== undefined && field.advanced !== true) ||
    (field.defaultValue !== undefined &&
      (field.control !== 'select' || !field.options?.some((option) => option.value === field.defaultValue)))
  ) {
    fail('endpoint_schema_options_invalid', `${location} has invalid advanced/default metadata.`)
  }
}

export const validateEndpointSchema = (schema: EndpointSchema): void => {
  assertIdentifier(schema.id, 'endpointSchema.id')
  assertVersionOne(schema.version, `endpointSchema ${schema.id}.version`)
  assertIdentifier(schema.resolverId, `endpointSchema ${schema.id}.resolverId`)
  if (schema.fields.length > MAX_SCHEMA_FIELDS)
    fail('endpoint_schema_fields_invalid', `endpoint schema ${schema.id} has too many fields.`)
  assertDistinct(
    schema.fields.map((field) => field.key),
    `endpoint schema ${schema.id}.fields`,
  )
  for (const field of schema.fields) validateEndpointField(field, `endpoint schema ${schema.id}.field ${field.key}`)
  if (schema.mode === 'fixed_official') {
    if (schema.fields.length !== 0)
      fail('endpoint_schema_fixed_fields_invalid', `fixed endpoint schema ${schema.id} must not expose fields.`)
    return
  }
  if (schema.mode === 'regional_official') {
    const [region] = schema.fields
    if (
      schema.fields.length !== 1 ||
      region?.key !== 'region' ||
      region.control !== 'select' ||
      region.required !== true ||
      region.options === undefined
    ) {
      fail(
        'endpoint_schema_regional_fields_invalid',
        `regional endpoint schema ${schema.id} must expose one required region selector.`,
      )
    }
    return
  }
  if (schema.mode === 'custom_base_url') {
    const [baseUrl, ...advanced] = schema.fields
    if (
      advanced.some((field) =>
        field.key === 'textOutputTokenLimit'
          ? schema.id !== 'endpoint.openai-compatible.v1' || field.control !== 'text' ||
            field.required !== false || field.advanced !== true || field.maxLength !== 7 ||
            field.options !== undefined || field.defaultValue !== undefined
          : !['textProtocol', 'chatTokenParameter'].includes(field.key) ||
            field.control !== 'select' || field.required || field.advanced !== true ||
            field.maxLength > 32 ||
            field.options?.some((option) =>
              !(field.key === 'textProtocol'
                ? ['chat-completions', 'responses']
                : ['max_tokens', 'max_completion_tokens']).includes(option.value)),
      ) ||
      baseUrl?.key !== 'baseUrl' ||
      baseUrl.control !== 'text' ||
      baseUrl.required !== true ||
      baseUrl.maxLength !== 2_048
    ) {
      fail(
        'endpoint_schema_custom_fields_invalid',
        `custom endpoint schema ${schema.id} must expose one bounded baseUrl editor and only reviewed text settings.`,
      )
    }
    return
  }
  fail('endpoint_schema_mode_invalid', `endpoint schema ${schema.id} has an unknown mode.`)
}

const validateCapabilityField = (field: ModelCapabilityFieldDefinition, location: string): void => {
  assertIdentifier(field.key, `${location}.key`)
  assertIdentifier(field.labelKey, `${location}.labelKey`)
  if (!['boolean', 'integer', 'string', 'string_array'].includes(field.valueType)) {
    fail('capability_schema_value_type_invalid', `${location}.valueType is invalid.`)
  }
  if (typeof field.required !== 'boolean')
    fail('capability_schema_required_invalid', `${location}.required is invalid.`)
  if (
    (field.minimum !== undefined && (!Number.isFinite(field.minimum) || !Number.isSafeInteger(field.minimum))) ||
    (field.maximum !== undefined && (!Number.isFinite(field.maximum) || !Number.isSafeInteger(field.maximum))) ||
    (field.minimum !== undefined && field.maximum !== undefined && field.minimum > field.maximum)
  ) {
    fail('capability_schema_bounds_invalid', `${location} bounds are invalid.`)
  }
  if (field.options !== undefined) {
    if (!['string', 'string_array'].includes(field.valueType))
      fail('capability_schema_options_invalid', `${location}.options require a string value type.`)
    validateOptions(field.options, `${location}.options`)
  }
}

export const validateCapabilitySchema = (schema: ModelCapabilitySchema): void => {
  assertIdentifier(schema.id, 'capabilitySchema.id')
  assertVersionOne(schema.version, `capabilitySchema ${schema.id}.version`)
  if (!['text', 'image', 'video', 'audio'].includes(schema.mediaKind))
    fail('capability_schema_media_kind_invalid', `capability schema ${schema.id}.mediaKind is invalid.`)
  if (schema.fields.length === 0 || schema.fields.length > MAX_SCHEMA_FIELDS)
    fail('capability_schema_fields_invalid', `capability schema ${schema.id} has an invalid field count.`)
  assertDistinct(
    schema.fields.map((field) => field.key),
    `capability schema ${schema.id}.fields`,
  )
  for (const field of schema.fields) validateCapabilityField(field, `capability schema ${schema.id}.field ${field.key}`)
}

export const validateConnectionTestSupport = (value: ConnectionTestSupport, location: string): void => {
  if (value.mode === 'unsupported') {
    assertIdentifier(value.reasonCode, `${location}.reasonCode`)
    return
  }
  if (value.mode === 'non_billable_probe') return
  if (value.mode === 'billable_confirmation') {
    assertIdentifier(value.confirmationCopyKey, `${location}.confirmationCopyKey`)
    return
  }
  fail('adapter_connection_test_support_invalid', `${location} is invalid.`)
}

export const validateBuildStatus = (value: BuildStatus, location: string): void => {
  if (value.state === 'supported') return
  if (value.state === 'disabled_by_build') {
    assertIdentifier(value.reasonCode, `${location}.reasonCode`)
    return
  }
  if (value.state === 'retired' && value.reasonCode === 'model_protocol_retired') {
    fail('adapter_retired_not_allowed', `${location} cannot be retired in an active registry.`)
  }
  fail('adapter_build_status_invalid', `${location} is invalid.`)
}

export const validateModelPolicySyntax = (policy: ModelRegistrationPolicy, location: string): void => {
  const validateCustom = (pattern: string, maxLength: number): void => {
    assertIdentifier(pattern, `${location}.upstreamModelPattern`)
    if (!Number.isSafeInteger(maxLength) || maxLength < 1 || maxLength > 512) {
      fail('adapter_model_policy_max_length_invalid', `${location}.maxLength is invalid.`)
    }
    try {
      new RegExp(pattern, 'u')
    } catch {
      fail('adapter_model_policy_pattern_invalid', `${location}.upstreamModelPattern is invalid.`)
    }
  }
  if (policy.mode === 'official_preset_only') {
    if (policy.presetIds.length === 0) fail('adapter_model_policy_empty', `${location} needs at least one preset.`)
    assertDistinct(policy.presetIds, `${location}.presetIds`)
    return
  }
  if (policy.mode === 'compatible_custom_model') {
    validateCustom(policy.upstreamModelPattern, policy.maxLength)
    if (policy.capabilityTemplateIds.length === 0)
      fail('adapter_model_policy_empty', `${location} needs at least one capability template.`)
    assertDistinct(policy.capabilityTemplateIds, `${location}.capabilityTemplateIds`)
    return
  }
  if (policy.mode === 'reviewed_preset_or_custom') {
    validateCustom(policy.upstreamModelPattern, policy.maxLength)
    if (policy.presetIds.length === 0) fail('adapter_model_policy_empty', `${location} needs at least one preset.`)
    assertDistinct(policy.presetIds, `${location}.presetIds`)
    return
  }
  fail('adapter_model_policy_invalid', `${location} is invalid.`)
}
