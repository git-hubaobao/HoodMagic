import type { ArtifactLocator } from '../artifact'
import { immutableJsonSnapshot, type JsonObject, type JsonValue } from '../json'
import type { GenerationRunError, GenerationRunStatus } from '../run'

export type LegacyProjectionDiagnostic = Readonly<{
  code: string
  message: string
  legacyRunId: string
}>

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const nonBlankString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined

export const finiteNonNegativeInteger = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

const safeLegacyValue = (value: unknown): JsonValue | undefined => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) {
    return value.map(safeLegacyValue).filter((item): item is JsonValue => item !== undefined)
  }
  if (!isRecord(value)) return undefined
  const result: Record<string, JsonValue> = {}
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:authorization|api[-_]?key|access[-_]?token|cookie|secret|raw(?:[-_]?response)?)$/iu.test(key)) continue
    const safe = safeLegacyValue(child)
    if (safe !== undefined) result[key] = safe
  }
  return result
}

export const legacySnapshot = (source: unknown, allowedFields: readonly string[]): JsonObject => {
  if (!isRecord(source)) return immutableJsonSnapshot({})
  const result: Record<string, JsonValue> = {}
  for (const field of allowedFields) {
    const safe = safeLegacyValue(source[field])
    if (safe !== undefined) result[field] = safe
  }
  return immutableJsonSnapshot(result)
}

export const mapLegacyRunStatus = (value: unknown): GenerationRunStatus => {
  if (
    value === 'preparing' ||
    value === 'submitting' ||
    value === 'queued' ||
    value === 'running' ||
    value === 'succeeded' ||
    value === 'failed' ||
    value === 'cancelled' ||
    value === 'interrupted'
  ) {
    return value
  }
  return value === 'accepted' ? 'accepted' : 'interrupted'
}

export const safeLegacyError = (value: unknown): GenerationRunError | undefined => {
  if (!isRecord(value)) return undefined
  const code = nonBlankString(value.code)
  const message = nonBlankString(value.message)
  if (!message) return undefined
  const providerCode = nonBlankString(value.upstreamCode)
  const requestId = nonBlankString(value.requestId)
  return Object.freeze({
    code: code ?? 'legacy_generation_failed',
    message,
    retryable: false,
    ...(providerCode ? { providerCode } : {}),
    ...(requestId ? { requestId } : {}),
  })
}

export const legacyLocator = (value: unknown): ArtifactLocator | undefined => {
  const url = nonBlankString(value)
  if (!url) return undefined
  if (url.startsWith('hoodmagic-')) return { kind: 'controlled_local', url }
  if (url.startsWith('asset://')) return { kind: 'provider_asset', assetId: url.slice('asset://'.length) }
  if (url.startsWith('https://') || url.startsWith('http://')) {
    if (url.includes('?') || url.includes('#')) return undefined
    return { kind: 'remote_reference', url }
  }
  return undefined
}
