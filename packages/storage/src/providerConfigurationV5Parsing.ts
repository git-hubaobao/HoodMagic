import {
  MAX_CAPABILITY_ARRAY_ITEMS,
  MAX_CAPABILITY_DEPTH,
  MAX_CAPABILITY_KEYS,
  MAX_CAPABILITY_STRING_LENGTH,
  MAX_ENDPOINT_LENGTH,
  MAX_IDENTIFIER_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_MODEL_COUNT,
  MAX_PROFILE_COUNT,
  fail,
  retainedProtocolMigrationTargets,
  type JsonValue,
  type RetainedLegacyProtocol,
  type V4MediaCatalogDefaults,
  type V4MediaModelConfig,
  type V4MediaProviderProfile,
} from './providerConfigurationV5Contracts'
import { retiredLegacyProtocolMediaKinds, type RetiredLegacyProtocol } from './legacy/retired/legacyProtocolParsing'

export const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export const requiredString = (value: unknown, field: string, maximumLength: number): string => {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maximumLength) {
    return fail(
      'invalid_provider_configuration',
      `${field} must be a non-blank string up to ${maximumLength} characters`,
    )
  }
  return value
}
const optionalString = (value: unknown, field: string, maximumLength: number): string | undefined =>
  value === undefined ? undefined : requiredString(value, field, maximumLength)
export const requiredBoolean = (value: unknown, field: string): boolean => {
  if (typeof value !== 'boolean') return fail('invalid_provider_configuration', `${field} must be a boolean`)
  return value
}
export const requiredArray = (
  value: unknown,
  field: string,
  maximumLength: number,
  capacityReasonCode = 'invalid_provider_configuration',
): readonly unknown[] => {
  if (!Array.isArray(value)) {
    return fail('invalid_provider_configuration', `${field} must be an array with at most ${maximumLength} items`)
  }
  if (value.length > maximumLength) {
    return fail(capacityReasonCode, `${field} must be an array with at most ${maximumLength} items`)
  }
  return value
}
export const requiredRecord = (value: unknown, field: string): Record<string, unknown> => {
  if (!isRecord(value)) return fail('invalid_provider_configuration', `${field} must be a plain object`)
  return value
}

const cloneJsonValue = (value: unknown, field: string, depth = 0): JsonValue => {
  if (depth > MAX_CAPABILITY_DEPTH)
    return fail('invalid_provider_configuration', `${field} exceeds the maximum nesting depth`)
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      return fail('invalid_provider_configuration', `${field} must not contain a non-finite number`)
    return value
  }
  if (typeof value === 'string') {
    if (value.length > MAX_CAPABILITY_STRING_LENGTH)
      return fail('invalid_provider_configuration', `${field} contains an oversized string`)
    return value
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_CAPABILITY_ARRAY_ITEMS)
      return fail('invalid_provider_configuration', `${field} contains too many array items`)
    return value.map((item, index) => cloneJsonValue(item, `${field}[${index}]`, depth + 1))
  }
  if (!isRecord(value)) return fail('invalid_provider_configuration', `${field} must contain JSON-compatible data`)
  const keys = Object.keys(value)
  if (keys.length > MAX_CAPABILITY_KEYS)
    return fail('invalid_provider_configuration', `${field} contains too many fields`)
  const cloned: Record<string, JsonValue> = {}
  for (const key of keys.sort()) cloned[key] = cloneJsonValue(value[key], `${field}.${key}`, depth + 1)
  return cloned
}

export const cloneCapabilityValues = (value: unknown, field: string): Readonly<Record<string, JsonValue>> => {
  const cloned = cloneJsonValue(requiredRecord(value, field), field)
  if (!isRecord(cloned)) return fail('invalid_provider_configuration', `${field} must be a JSON object`)
  return cloned as Readonly<Record<string, JsonValue>>
}
export const cloneEndpointConfig = (
  value: unknown,
  field: string,
): Readonly<Record<string, string | number | boolean>> => {
  const record = requiredRecord(value, field)
  const keys = Object.keys(record)
  if (keys.length > MAX_CAPABILITY_KEYS)
    return fail('invalid_provider_configuration', `${field} contains too many fields`)
  const cloned: Record<string, string | number | boolean> = {}
  for (const key of keys.sort()) {
    const current = record[key]
    if (typeof current === 'string') {
      if (current.length > MAX_ENDPOINT_LENGTH)
        return fail('invalid_provider_configuration', `${field}.${key} contains an oversized string`)
      cloned[key] = current
    } else if (typeof current === 'number' && Number.isFinite(current)) {
      cloned[key] = current
    } else if (typeof current === 'boolean') {
      cloned[key] = current
    } else {
      return fail('invalid_provider_configuration', `${field}.${key} must be a string, finite number, or boolean`)
    }
  }
  return cloned
}

export const readDefaults = (value: unknown, field: string): V4MediaCatalogDefaults => {
  const record = requiredRecord(value, field)
  const defaultTextModelId = optionalString(
    record.defaultTextModelId,
    `${field}.defaultTextModelId`,
    MAX_IDENTIFIER_LENGTH,
  )
  const defaultImageModelId = optionalString(
    record.defaultImageModelId,
    `${field}.defaultImageModelId`,
    MAX_IDENTIFIER_LENGTH,
  )
  const defaultVideoModelId = optionalString(
    record.defaultVideoModelId,
    `${field}.defaultVideoModelId`,
    MAX_IDENTIFIER_LENGTH,
  )
  const defaultAudioModelId = optionalString(
    record.defaultAudioModelId,
    `${field}.defaultAudioModelId`,
    MAX_IDENTIFIER_LENGTH,
  )
  return {
    ...(defaultTextModelId === undefined ? {} : { defaultTextModelId }),
    ...(defaultImageModelId === undefined ? {} : { defaultImageModelId }),
    ...(defaultVideoModelId === undefined ? {} : { defaultVideoModelId }),
    ...(defaultAudioModelId === undefined ? {} : { defaultAudioModelId }),
  }
}

export const readV5Defaults = (value: unknown, field: string) => {
  const record = requiredRecord(value, field)
  const base = readDefaults(value, field)
  const defaultSpeechModelId = optionalString(record.defaultSpeechModelId, `${field}.defaultSpeechModelId`, MAX_IDENTIFIER_LENGTH)
  const defaultSoundModelId = optionalString(record.defaultSoundModelId, `${field}.defaultSoundModelId`, MAX_IDENTIFIER_LENGTH)
  const defaultVideoToSoundModelId = optionalString(record.defaultVideoToSoundModelId, `${field}.defaultVideoToSoundModelId`, MAX_IDENTIFIER_LENGTH)
  const defaultTextToSoundModelId = optionalString(record.defaultTextToSoundModelId, `${field}.defaultTextToSoundModelId`, MAX_IDENTIFIER_LENGTH)
  const defaultMusicModelId = optionalString(record.defaultMusicModelId, `${field}.defaultMusicModelId`, MAX_IDENTIFIER_LENGTH)
  return {
    ...base,
    ...(defaultSpeechModelId === undefined ? {} : { defaultSpeechModelId }),
    ...(defaultSoundModelId === undefined ? {} : { defaultSoundModelId }),
    ...(defaultMusicModelId === undefined ? {} : { defaultMusicModelId }),
    ...(defaultVideoToSoundModelId === undefined ? {} : { defaultVideoToSoundModelId }),
    ...(defaultTextToSoundModelId === undefined ? {} : { defaultTextToSoundModelId }),
  }
}

export type ParsedV4MediaModelConfig = Omit<V4MediaModelConfig, 'protocol'> & Readonly<{ protocol: string }>
export type ParsedV4MediaProviderProfile = Omit<V4MediaProviderProfile, 'modelConfigs'> &
  Readonly<{
    modelConfigs: readonly ParsedV4MediaModelConfig[]
  }>

const parseV4Model = (value: unknown, providerId: string, field: string): ParsedV4MediaModelConfig => {
  const record = requiredRecord(value, field)
  const id = requiredString(record.id, `${field}.id`, MAX_IDENTIFIER_LENGTH)
  const modelProviderId = requiredString(record.providerId, `${field}.providerId`, MAX_IDENTIFIER_LENGTH)
  if (modelProviderId !== providerId)
    return fail('invalid_provider_configuration', `${field}.providerId must match its V4 profile id`)
  const mediaKind = record.mediaKind
  if (mediaKind !== 'text' && mediaKind !== 'image' && mediaKind !== 'video' && mediaKind !== 'audio') {
    return fail('invalid_provider_configuration', `${field}.mediaKind is unsupported`)
  }
  return {
    id,
    providerId,
    mediaKind,
    protocol: requiredString(record.protocol, `${field}.protocol`, MAX_IDENTIFIER_LENGTH),
    label: requiredString(record.label, `${field}.label`, MAX_LABEL_LENGTH),
    upstreamModel: requiredString(record.upstreamModel, `${field}.upstreamModel`, MAX_LABEL_LENGTH),
    enabled: requiredBoolean(record.enabled, `${field}.enabled`),
    capabilities: cloneCapabilityValues(record.capabilities, `${field}.capabilities`),
  }
}

const validateLegacyProtocol = (model: ParsedV4MediaModelConfig, field: string): void => {
  const retainedTarget = retainedProtocolMigrationTargets[model.protocol as RetainedLegacyProtocol]
  if (retainedTarget) {
    if (retainedTarget.mediaKind !== model.mediaKind)
      fail('invalid_provider_configuration', `${field}.protocol does not match ${field}.mediaKind`)
    return
  }
  const retiredMediaKind = retiredLegacyProtocolMediaKinds[model.protocol as RetiredLegacyProtocol]
  if (retiredMediaKind) {
    if (retiredMediaKind !== model.mediaKind)
      fail('invalid_provider_configuration', `${field}.protocol does not match ${field}.mediaKind`)
    return
  }
  fail('unsupported_legacy_model_protocol', `${field}.protocol is not an approved V4 migration alias`)
}

export const parseV4Catalog = (
  value: unknown,
): Readonly<{
  settings: V4MediaCatalogDefaults
  mediaProviderProfiles: readonly ParsedV4MediaProviderProfile[]
}> => {
  const record = requiredRecord(value, 'V4 provider catalog')
  if (record.version !== 4) return fail('invalid_provider_configuration', 'V4 provider catalog must have version 4')
  const settings = readDefaults(record.settings, 'V4 provider catalog.settings')
  const sourceProfiles = requiredArray(
    record.mediaProviderProfiles,
    'V4 provider catalog.mediaProviderProfiles',
    MAX_PROFILE_COUNT,
  )
  const profileIds = new Set<string>()
  const modelIds = new Set<string>()
  let totalModels = 0
  const mediaProviderProfiles = sourceProfiles.map((value, profileIndex) => {
    const field = `V4 provider catalog.mediaProviderProfiles[${profileIndex}]`
    const recordProfile = requiredRecord(value, field)
    const id = requiredString(recordProfile.id, `${field}.id`, MAX_IDENTIFIER_LENGTH)
    if (profileIds.has(id)) return fail('invalid_provider_configuration', `${field}.id duplicates another V4 profile`)
    profileIds.add(id)
    const baseUrl = recordProfile.baseUrl
    if (typeof baseUrl !== 'string' || baseUrl.length > MAX_ENDPOINT_LENGTH)
      return fail(
        'invalid_provider_configuration',
        `${field}.baseUrl must be a string up to ${MAX_ENDPOINT_LENGTH} characters`,
      )
    const sourceModels = requiredArray(recordProfile.modelConfigs, `${field}.modelConfigs`, MAX_MODEL_COUNT)
    totalModels += sourceModels.length
    if (totalModels > MAX_MODEL_COUNT)
      return fail('invalid_provider_configuration', 'V4 provider catalog contains too many media models')
    return {
      id,
      name: requiredString(recordProfile.name, `${field}.name`, MAX_LABEL_LENGTH),
      baseUrl,
      credentialId: requiredString(recordProfile.credentialId, `${field}.credentialId`, MAX_IDENTIFIER_LENGTH),
      enabled: requiredBoolean(recordProfile.enabled, `${field}.enabled`),
      modelConfigs: sourceModels.map((model, modelIndex) => {
        const modelField = `${field}.modelConfigs[${modelIndex}]`
        const parsed = parseV4Model(model, id, modelField)
        if (modelIds.has(parsed.id))
          return fail('invalid_provider_configuration', `${modelField}.id duplicates another V4 model`)
        modelIds.add(parsed.id)
        validateLegacyProtocol(parsed, modelField)
        return parsed
      }),
    }
  })
  return { settings, mediaProviderProfiles }
}
