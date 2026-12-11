export type ProviderHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type ProviderExpectedContent = 'json' | 'binary' | 'empty'

/** Opt-in policy. Existing media callers retain their single timeoutMs deadline. */
export type ProviderHttpTimeoutPolicy = Readonly<{
  responseHeadersMs: number
  firstEventMs: number
  streamIdleMs: number
  totalMs: number
}>

export type ProviderHttpTimeoutStage = 'request_headers' | 'first_event' | 'stream_idle' | 'total'

export type ProviderHttpRequest = Readonly<{
  method: ProviderHttpMethod
  url: URL
  headers?: Readonly<Record<string, string>>
  body?: Uint8Array | string
  timeoutMs: number
  timeouts?: ProviderHttpTimeoutPolicy
  signal?: AbortSignal
  correlationId: string
  idempotencyKey?: string
  expectedContent: ProviderExpectedContent
  maxResponseBytes: number
}>

export type ProviderHttpResponse = Readonly<{
  status: number
  headers: Readonly<Record<string, string>>
  body: Uint8Array
  elapsedMs: number
  providerRequestId?: string
}>

export type ProviderHttpResponseHead = Readonly<{
  status: number
  headers: Readonly<Record<string, string>>
}>

export interface ProviderHttpResponseSink {
  start?(response: ProviderHttpResponseHead): Promise<void>
  write(chunk: Uint8Array): Promise<void | Readonly<{ stop?: true; eventReceived?: boolean }>>
  close(): Promise<void>
  abort(): Promise<void>
}

export type ProviderHttpStreamResponse = ProviderHttpResponse &
  Readonly<{
    streamedBytes: number
  }>

export interface ProviderHttpClient {
  request(request: ProviderHttpRequest): Promise<ProviderHttpResponse>
}

export interface ProviderStreamingHttpClient extends ProviderHttpClient {
  stream(request: ProviderHttpRequest, sink: ProviderHttpResponseSink): Promise<ProviderHttpStreamResponse>
}

export type GenerationErrorCode =
  | 'AUTH_INVALID'
  | 'MODEL_UNAVAILABLE'
  | 'INVALID_INPUT'
  | 'RATE_LIMITED'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_PROTOCOL_ERROR'
  | 'TASK_ID_MISSING'
  | 'OUTPUT_MISSING'
  | 'OUTPUT_EXPIRED'
  | 'LOCAL_IO_ERROR'
  | 'CANCELED'
  | 'UNKNOWN'

export type ProviderSafeErrorDetails = Readonly<Record<string, string | number | boolean>>

export type ProviderFailureDiagnostic = Readonly<{
  stage: 'binding' | 'request' | 'response' | 'stream' | 'result_locator' | 'download' | 'validate_audio' | 'persist'
  businessCode?: string | number
  httpStatus?: number
}>

export class ProviderTransportError extends Error {
  readonly code: GenerationErrorCode
  readonly messageKey: string
  readonly retryable: boolean
  readonly providerRequestId: string | undefined
  readonly correlationId: string
  readonly details: ProviderSafeErrorDetails | undefined
  readonly diagnostic: ProviderFailureDiagnostic | undefined

  constructor(
    input: Readonly<{
      code: GenerationErrorCode
      messageKey: string
      retryable: boolean
      correlationId: string
      providerRequestId?: string
      details?: ProviderSafeErrorDetails
      diagnostic?: ProviderFailureDiagnostic
    }>,
  ) {
    super(input.messageKey)
    this.name = 'ProviderTransportError'
    this.code = input.code
    this.messageKey = input.messageKey
    this.retryable = input.retryable
    this.correlationId = input.correlationId
    this.providerRequestId = typeof input.providerRequestId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(input.providerRequestId) ? input.providerRequestId : undefined
    const diagnostic = input.diagnostic
    if (diagnostic && ['binding', 'request', 'response', 'stream', 'result_locator', 'download', 'validate_audio', 'persist'].includes(diagnostic.stage)) {
      const code = diagnostic.businessCode
      this.diagnostic = {
        stage: diagnostic.stage,
        ...(typeof code === 'number' && Number.isSafeInteger(code) || typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/u.test(code) ? { businessCode: code } : {}),
        ...(Number.isInteger(diagnostic.httpStatus) && diagnostic.httpStatus! >= 100 && diagnostic.httpStatus! <= 599 ? { httpStatus: diagnostic.httpStatus } : {}),
      }
    }
    this.details = input.details
  }
}

export type ProviderAbortContext = Readonly<{
  signal: AbortSignal
  didTimeout: () => boolean
  timeoutStage: () => ProviderHttpTimeoutStage | undefined
  responseHeadersReceived: () => void
  streamEventReceived: () => void
  dispose: () => void
}>

type ProviderTimer = ReturnType<typeof setTimeout>

type ProviderAbortContextOptions = Readonly<{
  timeoutMs: number
  timeouts?: ProviderHttpTimeoutPolicy
  signal?: AbortSignal
  setTimer?: (callback: () => void, delayMs: number) => ProviderTimer
  clearTimer?: (timer: ProviderTimer) => void
}>

const timeoutReason = (): DOMException => new DOMException('Provider request timed out.', 'TimeoutError')

const canceledReason = (): DOMException => new DOMException('Provider request was canceled.', 'AbortError')

export const createProviderAbortContext = (options: ProviderAbortContextOptions): ProviderAbortContext => {
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new RangeError('Provider request timeoutMs must be a positive finite number.')
  }
  if (options.timeouts && [options.timeouts.responseHeadersMs, options.timeouts.firstEventMs, options.timeouts.streamIdleMs, options.timeouts.totalMs].some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new RangeError('Provider phase timeouts must be positive finite numbers.')
  }

  const controller = new AbortController()
  const setTimer = options.setTimer ?? setTimeout
  const clearTimer = options.clearTimer ?? clearTimeout
  let timedOut = false
  let timedOutStage: ProviderHttpTimeoutStage | undefined
  let disposed = false
  let phaseTimer: ProviderTimer | undefined
  const expire = (stage: ProviderHttpTimeoutStage): void => {
    if (!disposed && !controller.signal.aborted) {
      timedOut = true
      timedOutStage = stage
      controller.abort(timeoutReason())
    }
  }
  const setPhase = (stage: ProviderHttpTimeoutStage, delayMs: number): void => {
    if (phaseTimer !== undefined) clearTimer(phaseTimer)
    if (!disposed && !controller.signal.aborted) phaseTimer = setTimer(() => expire(stage), delayMs)
  }

  const abortFromCaller = (): void => {
    if (!controller.signal.aborted) {
      controller.abort(options.signal?.reason ?? canceledReason())
    }
  }

  if (options.signal?.aborted) {
    abortFromCaller()
  } else {
    options.signal?.addEventListener('abort', abortFromCaller, { once: true })
  }

  const timer = setTimer(() => expire('total'), options.timeouts?.totalMs ?? options.timeoutMs)
  if (options.timeouts) setPhase('request_headers', options.timeouts.responseHeadersMs)

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    timeoutStage: () => timedOutStage,
    responseHeadersReceived: () => {
      if (options.timeouts) setPhase('first_event', options.timeouts.firstEventMs)
    },
    streamEventReceived: () => {
      if (options.timeouts) setPhase('stream_idle', options.timeouts.streamIdleMs)
    },
    dispose: () => {
      if (disposed) {
        return
      }
      disposed = true
      clearTimer(timer)
      if (phaseTimer !== undefined) clearTimer(phaseTimer)
      options.signal?.removeEventListener('abort', abortFromCaller)
    },
  }
}

const normalizeContentType = (value: string | undefined): string | undefined =>
  value?.split(';', 1)[0]?.trim().toLowerCase() || undefined

const isJsonContentType = (contentType: string): boolean =>
  contentType === 'application/json' || contentType.endsWith('+json')

export type ProviderContentTypeValidation = Readonly<{
  accepted: boolean
  compatibilityType: boolean
  normalizedContentType?: string
}>

export const validateProviderContentType = (
  expectedContent: ProviderExpectedContent,
  contentTypeHeader: string | undefined,
  compatibleContentTypes: readonly string[] = [],
): ProviderContentTypeValidation => {
  const normalizedContentType = normalizeContentType(contentTypeHeader)
  if (expectedContent === 'empty') {
    return { accepted: true, compatibilityType: false, ...(normalizedContentType ? { normalizedContentType } : {}) }
  }

  if (!normalizedContentType) {
    return { accepted: false, compatibilityType: false }
  }

  const compatible = compatibleContentTypes.map(normalizeContentType).includes(normalizedContentType)
  const accepted =
    expectedContent === 'json'
      ? isJsonContentType(normalizedContentType) || compatible
      : (!isJsonContentType(normalizedContentType) && !normalizedContentType.startsWith('text/html')) || compatible

  return {
    accepted,
    compatibilityType: compatible,
    normalizedContentType,
  }
}

const SECRET_KEY =
  /(?:authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|secret|signature|credential|cookie)/i
const SECRET_QUERY = /([?&](?:api[-_]?key|access[-_]?token|token|signature|x-amz-[^=]+|credential)=)[^&#\s"']*/gi
const BEARER_TOKEN = /\bBearer\s+[^\s,;"']+/gi
const URL_WITH_QUERY = /https?:\/\/[^\s<>"']+/gi

const redactText = (value: string): string =>
  value
    .replace(BEARER_TOKEN, 'Bearer [REDACTED]')
    .replace(SECRET_QUERY, '$1[REDACTED]')
    .replace(URL_WITH_QUERY, (url) => {
      try {
        const parsed = new URL(url)
        parsed.username = ''
        parsed.password = ''
        parsed.search = ''
        parsed.hash = ''
        return parsed.toString()
      } catch {
        return '[REDACTED_URL]'
      }
    })

const redactStructuredValue = (value: unknown, depth = 0): unknown => {
  if (depth >= 6) {
    return '[TRUNCATED]'
  }
  if (typeof value === 'string') {
    return redactText(value)
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactStructuredValue(item, depth + 1))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 30)
        .map(([key, child]) => [key, SECRET_KEY.test(key) ? '[REDACTED]' : redactStructuredValue(child, depth + 1)]),
    )
  }
  return value
}

const truncate = (value: string, maxChars: number): string =>
  value.length <= maxChars ? value : `${value.slice(0, Math.max(0, maxChars - 1))}…`

export const summarizeProviderErrorBody = (
  value: unknown,
  options: Readonly<{ contentType?: string; maxChars?: number }> = {},
): string => {
  const maxChars = options.maxChars ?? 1_024
  if (!Number.isInteger(maxChars) || maxChars < 32) {
    throw new RangeError('Provider error summary maxChars must be an integer of at least 32.')
  }

  const contentType = normalizeContentType(options.contentType)
  const summary =
    typeof value === 'string'
      ? contentType === 'text/html'
        ? value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ')
        : value
      : JSON.stringify(redactStructuredValue(value))

  return truncate(redactText(summary.replace(/\s+/g, ' ').trim()), maxChars)
}

export const sanitizeProviderRequestUrl = (url: URL): string => {
  const safe = new URL(url.origin)
  safe.pathname = url.pathname
  return safe.toString()
}

export type ProviderRetryOperation = 'read' | 'paid_create' | 'idempotent_write' | 'cancel'

export type ProviderRetryPolicy = Readonly<{
  maxAttempts: number
  baseDelayMs: number
  maxDelayMs: number
  maxRetryAfterMs: number
  jitterRatio: number
}>

export const DEFAULT_PROVIDER_RETRY_POLICY: ProviderRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
  maxRetryAfterMs: 30_000,
  jitterRatio: 0.2,
}

const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504])
const RETRYABLE_CODE = new Set<GenerationErrorCode>(['PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED'])

export const isProviderRetryAllowed = (
  input: Readonly<{
    operation: ProviderRetryOperation
    attempt: number
    policy?: ProviderRetryPolicy
    status?: number
    errorCode?: GenerationErrorCode
    idempotencyKey?: string
    serverIdempotencySupported?: boolean
    cancelIsIdempotent?: boolean
  }>,
): boolean => {
  const policy = input.policy ?? DEFAULT_PROVIDER_RETRY_POLICY
  if (input.attempt < 1 || input.attempt >= policy.maxAttempts) {
    return false
  }
  const retryableFailure =
    input.status !== undefined
      ? RETRYABLE_STATUS.has(input.status)
      : input.errorCode !== undefined && RETRYABLE_CODE.has(input.errorCode)
  if (!retryableFailure) {
    return false
  }
  if (input.operation === 'read') {
    return true
  }
  if (input.operation === 'cancel') {
    return input.cancelIsIdempotent === true
  }
  return Boolean(input.idempotencyKey?.trim()) && input.serverIdempotencySupported === true
}

export const parseProviderRetryAfterMs = (
  value: string | undefined,
  nowMs: number,
  maxRetryAfterMs: number,
): number | undefined => {
  if (!value?.trim() || !Number.isFinite(nowMs) || !Number.isFinite(maxRetryAfterMs) || maxRetryAfterMs < 0) {
    return undefined
  }
  const seconds = Number(value)
  const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : Date.parse(value) - nowMs
  if (!Number.isFinite(delay) || delay < 0) {
    return undefined
  }
  return Math.min(Math.round(delay), maxRetryAfterMs)
}

export const computeProviderRetryDelayMs = (
  input: Readonly<{
    attempt: number
    retryAfterMs?: number
    policy?: ProviderRetryPolicy
    random?: () => number
  }>,
): number => {
  const policy = input.policy ?? DEFAULT_PROVIDER_RETRY_POLICY
  if (!Number.isInteger(input.attempt) || input.attempt < 1) {
    throw new RangeError('Provider retry attempt must be a positive integer.')
  }
  if (input.retryAfterMs !== undefined) {
    return Math.min(Math.max(0, input.retryAfterMs), policy.maxRetryAfterMs)
  }
  const bounded = Math.min(policy.baseDelayMs * 2 ** (input.attempt - 1), policy.maxDelayMs)
  const random = Math.min(1, Math.max(0, (input.random ?? Math.random)()))
  const jitter = bounded * policy.jitterRatio * (random * 2 - 1)
  return Math.min(policy.maxDelayMs, Math.max(0, Math.round(bounded + jitter)))
}
