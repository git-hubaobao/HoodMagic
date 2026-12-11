const REDACTED = '[REDACTED]'
const REDACTED_HEADERS = '[REDACTED_HEADERS]'
const REDACTED_URL = '[REDACTED_URL]'

const SECRET_KEY_PATTERN =
  /(?:api.?key|access.?token|refresh.?token|authorization|bearer|credential|password|private.?key|secret|signature|session.?token)/iu
const HEADER_CONTAINER_PATTERN = /(?:^|[-_])(?:request|response)?headers?$/iu
const HEADER_KEY_PATTERN =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-amz-security-token)$/iu
const URL_KEY_PATTERN = /(?:^|[-_])(?:url|uri|href|endpoint|locator)$/iu
const URL_PATTERN = /https?:\/\/[^\s"'<>\\)\]}]+/giu

const redactUrl = (candidate: string): string => {
  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? REDACTED_URL : REDACTED
  } catch {
    return REDACTED_URL
  }
}

export const redactSensitiveText = (value: string): string =>
  value
    .replace(URL_PATTERN, redactUrl)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/giu, `Bearer ${REDACTED}`)
    .replace(/\bBasic\s+[A-Za-z0-9+/=]+/giu, `Basic ${REDACTED}`)
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/gu, REDACTED)
    .replace(/\bAKIA[0-9A-Z]{16}\b/gu, REDACTED)
    .replace(/\bLTAI[A-Za-z0-9]{12,}\b/gu, REDACTED)
    .replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/gu, REDACTED)
    .replace(
      /\b([A-Za-z0-9_-]*(?:api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|password|secret|signature|credential)[A-Za-z0-9_-]*)\s*[:=]\s*([^\s,;"']+)/giu,
      (_match, label: string) => `${label}=${REDACTED}`,
    )

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const redactSensitiveValue = (value: unknown, key = '', seen = new WeakSet<object>()): unknown => {
  if (SECRET_KEY_PATTERN.test(key) || HEADER_KEY_PATTERN.test(key)) return REDACTED
  if (HEADER_CONTAINER_PATTERN.test(key)) return REDACTED_HEADERS
  if (URL_KEY_PATTERN.test(key) && typeof value === 'string') return REDACTED_URL
  if (typeof value === 'string') return redactSensitiveText(value)
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : '[NON_FINITE_NUMBER]'
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'undefined') return undefined
  if (typeof value === 'symbol' || typeof value === 'function') return '[UNSUPPORTED_VALUE]'
  if (seen.has(value)) return '[CIRCULAR]'
  seen.add(value)
  if (Array.isArray(value)) {
    return value.map((child) => redactSensitiveValue(child, '', seen))
  }
  if (value instanceof Error) {
    return {
      name: redactSensitiveText(value.name),
      message: redactSensitiveText(value.message),
      ...('code' in value && typeof value.code === 'string' ? { code: redactSensitiveText(value.code) } : {}),
    }
  }
  if (value instanceof Date) return value.toISOString()
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([childKey, child]) => [childKey, redactSensitiveValue(child, childKey, seen)])
        .filter((entry) => entry[1] !== undefined),
    )
  }
  return '[UNSUPPORTED_VALUE]'
}

export const redactionMarkers = Object.freeze({
  secret: REDACTED,
  headers: REDACTED_HEADERS,
  url: REDACTED_URL,
})
