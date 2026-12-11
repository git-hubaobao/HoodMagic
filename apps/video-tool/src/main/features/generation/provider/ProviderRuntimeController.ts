import {
  type GenerationErrorCode,
  ProviderCircuitBreaker,
  type ProviderCircuitFailure,
  type ProviderCircuitPermit,
  type ProviderConcurrencyLease,
  ProviderConcurrencyLimiter,
  type ProviderRuntimePolicy,
  ProviderTransportError,
} from '@hoodmagic/video-core'

export type ProviderRuntimeOperation = 'cancel' | 'create' | 'reconcile'

export type ProviderRuntimeBinding = Readonly<{
  accountScope: string
  provider: string
}>

export type ProviderRuntimeCall = Readonly<{
  binding: ProviderRuntimeBinding
  operation: ProviderRuntimeOperation
  correlationId: string
  signal?: AbortSignal
}>

export type ProviderRuntimeFailureClassifier = (error: unknown) => ProviderCircuitFailure

export type ProviderRuntimeControllerOptions = Readonly<{
  policy: ProviderRuntimePolicy
  now?: () => number
  instanceName?: string
  classifyFailure?: ProviderRuntimeFailureClassifier
}>

export const DEFAULT_PROVIDER_RUNTIME_POLICY = Object.freeze({
  maxConcurrent: 2,
  queueTimeoutMs: 30_000,
  failureThreshold: 3,
  circuitOpenMs: 30_000,
  healthProbe: 'passive',
} satisfies ProviderRuntimePolicy)

type ProviderRuntimeEntry = Readonly<{
  circuit: ProviderCircuitBreaker
  limiter: ProviderConcurrencyLimiter
}>

const generationErrorCodes = new Set<GenerationErrorCode>([
  'AUTH_INVALID',
  'MODEL_UNAVAILABLE',
  'INVALID_INPUT',
  'RATE_LIMITED',
  'PROVIDER_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_PROTOCOL_ERROR',
  'TASK_ID_MISSING',
  'OUTPUT_MISSING',
  'OUTPUT_EXPIRED',
  'LOCAL_IO_ERROR',
  'CANCELED',
  'UNKNOWN',
])

const errorCode = (value: unknown): GenerationErrorCode | undefined =>
  typeof value === 'string' && generationErrorCodes.has(value as GenerationErrorCode)
    ? (value as GenerationErrorCode)
    : undefined

const nonBlank = (value: string): boolean => value.trim().length > 0

const unavailable = (correlationId: string, messageKey: string, retryable = true): ProviderTransportError =>
  new ProviderTransportError({
    code: 'PROVIDER_UNAVAILABLE',
    messageKey,
    retryable,
    correlationId,
  })

const cancellation = (correlationId: string): ProviderTransportError =>
  new ProviderTransportError({
    code: 'CANCELED',
    messageKey: 'provider.request_canceled',
    retryable: false,
    correlationId,
  })

const withCorrelationId = (error: ProviderTransportError, correlationId: string): ProviderTransportError =>
  new ProviderTransportError({
    code: error.code,
    messageKey: error.messageKey,
    retryable: error.retryable,
    correlationId,
    ...(error.providerRequestId ? { providerRequestId: error.providerRequestId } : {}),
    ...(error.details ? { details: error.details } : {}),
  })

/** The default classifier accepts only safe transport-shaped availability signals. */
export const defaultProviderRuntimeFailure: ProviderRuntimeFailureClassifier = (error) => {
  if (error instanceof ProviderTransportError) {
    return Object.freeze({ errorCode: error.code })
  }

  const candidate = error as Readonly<{
    status?: unknown
    transportCode?: unknown
    providerCode?: unknown
    retryable?: unknown
  }>
  const transportCode = errorCode(candidate?.transportCode) ?? errorCode(candidate?.providerCode)
  if (typeof candidate?.status === 'number' || transportCode) {
    return Object.freeze({
      ...(typeof candidate.status === 'number' ? { status: candidate.status } : {}),
      ...(transportCode ? { errorCode: transportCode } : {}),
    })
  }

  return candidate?.retryable === true ? Object.freeze({ errorCode: 'PROVIDER_UNAVAILABLE' }) : Object.freeze({})
}

/**
 * Main-only, provider/account scoped admission controller. The half-open
 * operation must be an existing-task reconcile, never a paid create.
 */
export class ProviderRuntimeController {
  private readonly entries = new Map<string, ProviderRuntimeEntry>()
  private readonly now: () => number
  private readonly instanceName: string
  private readonly classifyFailure: ProviderRuntimeFailureClassifier

  constructor(private readonly options: ProviderRuntimeControllerOptions) {
    if (options.policy.requestsPerMinute !== undefined) {
      throw new RangeError('Provider requestsPerMinute requires a token-bucket implementation.')
    }
    this.now = options.now ?? Date.now
    this.instanceName = options.instanceName ?? 'provider-runtime'
    this.classifyFailure = options.classifyFailure ?? defaultProviderRuntimeFailure
  }

  static keyFor(binding: ProviderRuntimeBinding): string {
    return JSON.stringify([binding.provider, binding.accountScope])
  }

  getState(binding: ProviderRuntimeBinding) {
    return this.entryFor(binding).circuit.getState()
  }

  resetConfiguration(binding: ProviderRuntimeBinding): void {
    this.entryFor(binding).circuit.resetConfiguration()
  }

  /** Releases queued work for a removed or explicitly reset provider profile. */
  disposeScope(binding: ProviderRuntimeBinding): void {
    const key = ProviderRuntimeController.keyFor(binding)
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.delete(key)
    entry.limiter.dispose()
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      entry.limiter.dispose()
    }
    this.entries.clear()
  }

  async execute<T>(call: ProviderRuntimeCall, invoke: () => Promise<T>): Promise<T> {
    if (!nonBlank(call.binding.accountScope) || !nonBlank(call.correlationId)) {
      throw unavailable(call.correlationId || 'provider-runtime', 'provider.runtime_input_invalid', false)
    }

    const entry = this.entryFor(call.binding)
    let lease: ProviderConcurrencyLease | undefined
    let permit: ProviderCircuitPermit | undefined
    try {
      lease = await entry.limiter.acquire(call.correlationId, call.signal)
      if (call.signal?.aborted) throw cancellation(call.correlationId)

      if (entry.circuit.getState() === 'half_open' && call.operation !== 'reconcile') {
        throw unavailable(call.correlationId, 'provider.circuit_probe_requires_reconcile')
      }

      try {
        permit = entry.circuit.beforeRequest()
      } catch (error) {
        if (error instanceof ProviderTransportError) throw withCorrelationId(error, call.correlationId)
        throw error
      }

      try {
        const result = await invoke()
        entry.circuit.recordSuccess(permit)
        return result
      } catch (error) {
        entry.circuit.recordFailure(permit, this.classifyFailure(error))
        throw error
      }
    } finally {
      lease?.release()
    }
  }

  private entryFor(binding: ProviderRuntimeBinding): ProviderRuntimeEntry {
    const key = ProviderRuntimeController.keyFor(binding)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = Object.freeze({
        circuit: new ProviderCircuitBreaker(this.options.policy, `${this.instanceName}:${key}`, this.now),
        limiter: new ProviderConcurrencyLimiter(this.options.policy),
      })
      this.entries.set(key, entry)
    }
    return entry
  }
}
