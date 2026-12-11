/**
 * This module is the storage-only boundary for reading V4 protocol strings
 * during migration and historical model lookup. It must not be used to
 * configure, execute, retry, or connection-test a provider.
 */

export const MODEL_PROTOCOL_RETIRED_REASON_CODE = 'model_protocol_retired' as const

export const retainedLegacyProtocolAliases = Object.freeze({
  'openai-llm': 'openai.chat-completions',
  'openai-images': 'openai.images',
  'volcengine-seedance': 'volcengine.seedance',
  'hoodmagic-seedance': 'hoodmagic.seedance',
  'volcengine-audio-generation': 'volcengine.seed-audio',
} as const)

export const retiredLegacyProtocols = Object.freeze([
  'moyu.chat-completions',
  'moyu.anthropic',
  'moyu.gemini-text',
  'moyu.images',
  'moyu.seedream-images',
  'moyu.async-images',
  'moyu.video',
  'moyu.seed-audio',
  'moyu.mureka',
  'hoodmagic-openai-video',
  'openai-speech',
  'hoodmagic-speech',
] as const)

export const retiredLegacyProtocolMediaKinds = Object.freeze({
  'moyu.chat-completions': 'text',
  'moyu.anthropic': 'text',
  'moyu.gemini-text': 'text',
  'moyu.images': 'image',
  'moyu.seedream-images': 'image',
  'moyu.async-images': 'image',
  'moyu.video': 'video',
  'moyu.seed-audio': 'audio',
  'moyu.mureka': 'audio',
  'hoodmagic-openai-video': 'video',
  'openai-speech': 'audio',
  'hoodmagic-speech': 'audio',
} as const)

export type RetainedLegacyProtocol = keyof typeof retainedLegacyProtocolAliases
export type RetainedLegacyAdapterId = (typeof retainedLegacyProtocolAliases)[RetainedLegacyProtocol]
export type RetiredLegacyProtocol = (typeof retiredLegacyProtocols)[number]

export type RetainedLegacyProtocolBinding = Readonly<{
  protocol: RetainedLegacyProtocol
  adapterId: RetainedLegacyAdapterId
  contractVersion: 1
}>

export type RetiredModelBinding = Readonly<{
  modelConfigId: string
  mediaKind: 'text' | 'image' | 'video' | 'audio'
  retiredProtocol: RetiredLegacyProtocol
  label: string
  retiredAtDataVersion: 5
}>

export type LegacyModelProtocolClassification =
  | Readonly<{
      state: 'retired'
      reasonCode: typeof MODEL_PROTOCOL_RETIRED_REASON_CODE
      retiredProtocol: RetiredLegacyProtocol
    }>
  | Readonly<{ state: 'retained' }>
  | Readonly<{ state: 'unsupported' }>

const MAX_LEGACY_MODEL_CONFIG_ID_LENGTH = 200
const MAX_LEGACY_MODEL_LABEL_LENGTH = 200

const retiredLegacyProtocolSet: ReadonlySet<RetiredLegacyProtocol> = new Set(retiredLegacyProtocols)

const hasOwn = (record: Record<string, unknown>, key: string): boolean => Object.hasOwn(record, key)

const asBoundedNonBlankString = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength || value.trim().length === 0) {
    return undefined
  }
  return value
}

const asRecord = (value: unknown): Record<string, unknown> | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  return value as Record<string, unknown>
}

export const isRetainedLegacyProtocol = (value: unknown): value is RetainedLegacyProtocol =>
  typeof value === 'string' && hasOwn(retainedLegacyProtocolAliases, value)

export const isRetiredLegacyProtocol = (value: unknown): value is RetiredLegacyProtocol =>
  typeof value === 'string' && retiredLegacyProtocolSet.has(value as RetiredLegacyProtocol)

/**
 * Returns the only permitted V4-to-V5 retained-protocol alias. Retired and
 * unknown values intentionally return undefined so callers cannot re-route
 * historic models into a new execution path.
 */
export const parseRetainedLegacyProtocol = (value: unknown): RetainedLegacyProtocolBinding | undefined => {
  if (!isRetainedLegacyProtocol(value)) {
    return undefined
  }

  return Object.freeze({
    protocol: value,
    adapterId: retainedLegacyProtocolAliases[value],
    contractVersion: 1,
  })
}

export const classifyLegacyModelProtocol = (value: unknown): LegacyModelProtocolClassification => {
  if (isRetiredLegacyProtocol(value)) {
    return Object.freeze({
      state: 'retired' as const,
      reasonCode: MODEL_PROTOCOL_RETIRED_REASON_CODE,
      retiredProtocol: value,
    })
  }

  return Object.freeze({
    state: isRetainedLegacyProtocol(value) ? ('retained' as const) : ('unsupported' as const),
  })
}

/**
 * Projects one strict V4 media-model record into the V5 read-only tombstone
 * shape. It intentionally does not preserve endpoint, credential, capability,
 * or any other execution-related data.
 */
export const createRetiredModelBinding = (value: unknown): RetiredModelBinding | undefined => {
  const record = asRecord(value)
  if (
    !record ||
    !hasOwn(record, 'id') ||
    !hasOwn(record, 'mediaKind') ||
    !hasOwn(record, 'label') ||
    !hasOwn(record, 'protocol')
  ) {
    return undefined
  }

  const modelConfigId = asBoundedNonBlankString(record.id, MAX_LEGACY_MODEL_CONFIG_ID_LENGTH)
  const label = asBoundedNonBlankString(record.label, MAX_LEGACY_MODEL_LABEL_LENGTH)
  const mediaKind = record.mediaKind === 'text' || record.mediaKind === 'image' || record.mediaKind === 'video' || record.mediaKind === 'audio' ? record.mediaKind : undefined
  const retiredProtocol = isRetiredLegacyProtocol(record.protocol) ? record.protocol : undefined

  if (!modelConfigId || !label || !mediaKind || !retiredProtocol) {
    return undefined
  }

  if (retiredLegacyProtocolMediaKinds[retiredProtocol] !== mediaKind) return undefined

  return Object.freeze({
    modelConfigId,
    mediaKind,
    retiredProtocol,
    label,
    retiredAtDataVersion: 5,
  })
}
