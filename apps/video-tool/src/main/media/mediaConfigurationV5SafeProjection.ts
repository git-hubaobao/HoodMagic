import type { JsonValue } from './mediaConfigurationV5JsonContracts'

export const sensitiveKeyPattern =
  /(?:auth|credential|secret|token|header|endpoint|base.?url|url|path|hash|base64|signature|signed|response)/iu
export const providerUrlPattern = /\bhttps?:\/\//iu

/**
 * `tokenParameter` is a reviewed text-model capability enum, not a credential.
 * All other sensitive-looking keys remain excluded from model capabilities
 * and Renderer-safe projections.
 */
export const isSensitiveCapabilityKey = (key: string): boolean =>
  key !== 'tokenParameter' && sensitiveKeyPattern.test(key)

const toSafeCapabilityValue = (value: JsonValue, key?: string): JsonValue | undefined => {
  if (key !== undefined && isSensitiveCapabilityKey(key)) return undefined
  if (typeof value === 'string') return providerUrlPattern.test(value) ? undefined : value
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    return value.map((entry) => toSafeCapabilityValue(entry)).filter((entry): entry is JsonValue => entry !== undefined)
  }
  const projected: Record<string, JsonValue> = {}
  for (const [nestedKey, nestedValue] of Object.entries(value)) {
    const safeValue = toSafeCapabilityValue(nestedValue, nestedKey)
    if (safeValue !== undefined) projected[nestedKey] = safeValue
  }
  return projected
}

export const toSafeCapabilityValues = (
  values: Readonly<Record<string, JsonValue>>,
): Readonly<Record<string, JsonValue>> => {
  const projected: Record<string, JsonValue> = {}
  for (const [key, value] of Object.entries(values)) {
    const safeValue = toSafeCapabilityValue(value, key)
    if (safeValue !== undefined) projected[key] = safeValue
  }
  return projected
}
