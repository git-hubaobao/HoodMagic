import { redactSensitiveText, redactSensitiveValue } from './ObservabilityRedaction'

export type SafeScalar = string | number | boolean | null
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogRecord {
  timestamp: string
  level: LogLevel
  component: string
  event: string
  correlationId?: string
  workflowIdHash?: string
  runId?: string
  provider?: string
  providerRequestId?: string
  durationMs?: number
  errorCode?: string
  retryable?: boolean
  fields?: Record<string, SafeScalar>
}

export type LogRecordInput = Readonly<Omit<LogRecord, 'timestamp' | 'fields'>> & {
  fields?: Readonly<Record<string, unknown>>
}

const MAX_LABEL_CHARS = 160
const MAX_FIELD_KEY_CHARS = 96
const MAX_FIELD_VALUE_CHARS = 2_048
const MAX_FIELD_COUNT = 64

const boundedText = (value: string, maxChars: number): string => {
  const redacted = redactSensitiveText(value.replace(/\s+/gu, ' ').trim())
  return redacted.length <= maxChars ? redacted : `${redacted.slice(0, maxChars - 12)}[TRUNCATED]`
}

const requiredLabel = (value: string, name: string): string => {
  if (typeof value !== 'string') throw new TypeError(`${name} must be a string.`)
  const safe = boundedText(value, MAX_LABEL_CHARS)
  if (!safe) throw new TypeError(`${name} must be a non-empty string.`)
  return safe
}

const optionalLabel = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : requiredLabel(value, 'Optional log label')

const safeFieldValue = (value: unknown): SafeScalar | undefined => {
  const redacted = redactSensitiveValue(value)
  if (redacted === undefined) return undefined
  if (redacted === null || typeof redacted === 'boolean') return redacted
  if (typeof redacted === 'number') return Number.isFinite(redacted) ? redacted : '[NON_FINITE_NUMBER]'
  if (typeof redacted === 'string') return boundedText(redacted, MAX_FIELD_VALUE_CHARS)
  return boundedText(JSON.stringify(redacted), MAX_FIELD_VALUE_CHARS)
}

const safeFields = (fields: Readonly<Record<string, unknown>> | undefined): Record<string, SafeScalar> | undefined => {
  if (!fields) return undefined
  if (typeof fields !== 'object' || Array.isArray(fields)) throw new TypeError('Log fields must be a record.')
  const result: Record<string, SafeScalar> = {}
  for (const [rawKey, value] of Object.entries(fields).sort(([left], [right]) => left.localeCompare(right))) {
    if (Object.keys(result).length >= MAX_FIELD_COUNT) break
    const key = boundedText(rawKey, MAX_FIELD_KEY_CHARS)
    if (!key || Object.hasOwn(result, key)) continue
    const safe = safeFieldValue(redactSensitiveValue(value, rawKey))
    if (safe !== undefined) result[key] = safe
  }
  if (Object.keys(fields).length > MAX_FIELD_COUNT) result.fieldsTruncated = true
  return Object.keys(result).length > 0 ? result : undefined
}

export const createLogRecord = (input: LogRecordInput, timestamp: string): LogRecord => {
  const parsedTimestamp = new Date(timestamp)
  if (Number.isNaN(parsedTimestamp.valueOf())) throw new TypeError('Log timestamp must be a valid date.')
  if (!(['debug', 'info', 'warn', 'error'] as const).includes(input.level)) {
    throw new TypeError('Log level is invalid.')
  }
  if (input.durationMs !== undefined && (!Number.isFinite(input.durationMs) || input.durationMs < 0)) {
    throw new TypeError('durationMs must be a finite, non-negative number.')
  }
  if (input.retryable !== undefined && typeof input.retryable !== 'boolean') {
    throw new TypeError('retryable must be a boolean.')
  }
  const fields = safeFields(input.fields)
  const correlationId = optionalLabel(input.correlationId)
  const workflowIdHash = optionalLabel(input.workflowIdHash)
  const runId = optionalLabel(input.runId)
  const provider = optionalLabel(input.provider)
  const providerRequestId = optionalLabel(input.providerRequestId)
  const errorCode = optionalLabel(input.errorCode)
  return Object.freeze({
    timestamp: parsedTimestamp.toISOString(),
    level: input.level,
    component: requiredLabel(input.component, 'component'),
    event: requiredLabel(input.event, 'event'),
    ...(correlationId ? { correlationId } : {}),
    ...(workflowIdHash ? { workflowIdHash } : {}),
    ...(runId ? { runId } : {}),
    ...(provider ? { provider } : {}),
    ...(providerRequestId ? { providerRequestId } : {}),
    ...(input.durationMs === undefined ? {} : { durationMs: input.durationMs }),
    ...(errorCode ? { errorCode } : {}),
    ...(input.retryable === undefined ? {} : { retryable: input.retryable }),
    ...(fields ? { fields } : {}),
  })
}

export const serializeLogRecord = (record: LogRecord): string => {
  const serialized = JSON.stringify(redactSensitiveValue(record))
  return `${redactSensitiveText(serialized)}\n`
}
