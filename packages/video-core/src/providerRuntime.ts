import { type GenerationErrorCode, ProviderTransportError } from './providerHttp'

export type ProviderRuntimePolicy = Readonly<{
  maxConcurrent: number
  requestsPerMinute?: number
  queueTimeoutMs: number
  failureThreshold: number
  circuitOpenMs: number
  healthProbe?: 'passive' | 'active'
}>

export type ProviderCircuitState = 'closed' | 'open' | 'half_open' | 'configuration_error'

export type ProviderCircuitPermit = Readonly<{
  generation: number
  probe: boolean
}>

export type ProviderCircuitFailure = Readonly<{
  status?: number
  errorCode?: GenerationErrorCode
}>

const validatePolicy = (policy: ProviderRuntimePolicy): void => {
  if (!Number.isInteger(policy.maxConcurrent) || policy.maxConcurrent < 1) {
    throw new RangeError('Provider maxConcurrent must be a positive integer.')
  }
  if (!Number.isInteger(policy.failureThreshold) || policy.failureThreshold < 1) {
    throw new RangeError('Provider failureThreshold must be a positive integer.')
  }
  if (!Number.isFinite(policy.queueTimeoutMs) || policy.queueTimeoutMs <= 0) {
    throw new RangeError('Provider queueTimeoutMs must be a positive finite number.')
  }
  if (!Number.isFinite(policy.circuitOpenMs) || policy.circuitOpenMs <= 0) {
    throw new RangeError('Provider circuitOpenMs must be a positive finite number.')
  }
}

const isConfigurationFailure = (failure: ProviderCircuitFailure): boolean =>
  failure.status === 401 || failure.status === 403 || failure.errorCode === 'AUTH_INVALID'

const countsTowardCircuit = (failure: ProviderCircuitFailure): boolean =>
  failure.status === 408 ||
  failure.status === 429 ||
  failure.status === 502 ||
  failure.status === 503 ||
  failure.status === 504 ||
  failure.errorCode === 'PROVIDER_TIMEOUT' ||
  failure.errorCode === 'PROVIDER_UNAVAILABLE' ||
  failure.errorCode === 'RATE_LIMITED'

export class ProviderCircuitBreaker {
  private state: ProviderCircuitState = 'closed'
  private consecutiveFailures = 0
  private openedAtMs = 0
  private generation = 0
  private probeInFlight = false

  constructor(
    private readonly policy: ProviderRuntimePolicy,
    private readonly correlationId: string,
    private readonly now: () => number = Date.now,
  ) {
    validatePolicy(policy)
  }

  getState(): ProviderCircuitState {
    this.refreshOpenState()
    return this.state
  }

  getRetryAfterMs(): number | undefined {
    if (this.state !== 'open') {
      return undefined
    }
    return Math.max(0, this.openedAtMs + this.policy.circuitOpenMs - this.now())
  }

  beforeRequest(): ProviderCircuitPermit {
    this.refreshOpenState()
    if (this.state === 'configuration_error') {
      throw new ProviderTransportError({
        code: 'AUTH_INVALID',
        messageKey: 'provider.configuration_invalid',
        retryable: false,
        correlationId: this.correlationId,
      })
    }
    if (this.state === 'open' || (this.state === 'half_open' && this.probeInFlight)) {
      throw new ProviderTransportError({
        code: 'PROVIDER_UNAVAILABLE',
        messageKey: 'provider.circuit_open',
        retryable: true,
        correlationId: this.correlationId,
        ...(this.getRetryAfterMs() !== undefined ? { details: { retryAfterMs: this.getRetryAfterMs() ?? 0 } } : {}),
      })
    }

    const probe = this.state === 'half_open'
    if (probe) {
      this.probeInFlight = true
    }
    return { generation: this.generation, probe }
  }

  recordSuccess(permit: ProviderCircuitPermit): void {
    if (permit.generation !== this.generation) {
      return
    }
    if (permit.probe) {
      this.close()
      return
    }
    if (this.state === 'closed') {
      this.consecutiveFailures = 0
    }
  }

  recordFailure(permit: ProviderCircuitPermit, failure: ProviderCircuitFailure): void {
    if (permit.generation !== this.generation) {
      return
    }
    if (isConfigurationFailure(failure)) {
      this.generation += 1
      this.state = 'configuration_error'
      this.consecutiveFailures = 0
      this.probeInFlight = false
      return
    }
    if (permit.probe) {
      this.open()
      return
    }
    if (this.state !== 'closed') {
      return
    }
    if (!countsTowardCircuit(failure)) {
      this.consecutiveFailures = 0
      return
    }
    this.consecutiveFailures += 1
    if (this.consecutiveFailures >= this.policy.failureThreshold) {
      this.open()
    }
  }

  resetConfiguration(): void {
    if (this.state === 'configuration_error') {
      this.close()
    }
  }

  private refreshOpenState(): void {
    if (this.state === 'open' && this.now() - this.openedAtMs >= this.policy.circuitOpenMs) {
      this.state = 'half_open'
      this.probeInFlight = false
    }
  }

  private open(): void {
    this.generation += 1
    this.state = 'open'
    this.openedAtMs = this.now()
    this.consecutiveFailures = 0
    this.probeInFlight = false
  }

  private close(): void {
    this.generation += 1
    this.state = 'closed'
    this.consecutiveFailures = 0
    this.probeInFlight = false
  }
}

export type ProviderConcurrencyLease = Readonly<{
  release: () => void
}>

type ProviderQueueEntry = {
  resolve: (lease: ProviderConcurrencyLease) => void
  reject: (error: ProviderTransportError) => void
  correlationId: string
  signal?: AbortSignal
  onAbort?: () => void
  timer?: ReturnType<typeof setTimeout>
  settled: boolean
}

type ProviderConcurrencyLimiterOptions = Readonly<{
  setTimer?: typeof setTimeout
  clearTimer?: typeof clearTimeout
}>

export class ProviderConcurrencyLimiter {
  private readonly queue: ProviderQueueEntry[] = []
  private readonly setTimer: typeof setTimeout
  private readonly clearTimer: typeof clearTimeout
  private active = 0
  private disposed = false

  constructor(
    private readonly policy: ProviderRuntimePolicy,
    options: ProviderConcurrencyLimiterOptions = {},
  ) {
    validatePolicy(policy)
    this.setTimer = options.setTimer ?? setTimeout
    this.clearTimer = options.clearTimer ?? clearTimeout
  }

  acquire(correlationId: string, signal?: AbortSignal): Promise<ProviderConcurrencyLease> {
    if (this.disposed) {
      return Promise.reject(this.error('PROVIDER_UNAVAILABLE', 'provider.runtime_disposed', false, correlationId))
    }
    if (signal?.aborted) {
      return Promise.reject(this.error('CANCELED', 'provider.request_canceled', false, correlationId))
    }
    if (this.active < this.policy.maxConcurrent && this.queue.length === 0) {
      this.active += 1
      return Promise.resolve(this.createLease())
    }

    return new Promise((resolve, reject) => {
      const entry: ProviderQueueEntry = {
        resolve,
        reject,
        correlationId,
        ...(signal ? { signal } : {}),
        settled: false,
      }
      const rejectEntry = (code: GenerationErrorCode, messageKey: string): void => {
        if (entry.settled) {
          return
        }
        entry.settled = true
        this.removeEntry(entry)
        reject(this.error(code, messageKey, code === 'PROVIDER_UNAVAILABLE', correlationId))
      }
      entry.onAbort = () => rejectEntry('CANCELED', 'provider.request_canceled')
      signal?.addEventListener('abort', entry.onAbort, { once: true })
      entry.timer = this.setTimer(
        () => rejectEntry('PROVIDER_UNAVAILABLE', 'provider.queue_timeout'),
        this.policy.queueTimeoutMs,
      )
      this.queue.push(entry)
    })
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    for (const entry of [...this.queue]) {
      if (!entry.settled) {
        entry.settled = true
        this.cleanupEntry(entry)
        entry.reject(this.error('PROVIDER_UNAVAILABLE', 'provider.runtime_disposed', false, entry.correlationId))
      }
    }
    this.queue.length = 0
  }

  private createLease(): ProviderConcurrencyLease {
    let released = false
    return {
      release: () => {
        if (released) {
          return
        }
        released = true
        this.active = Math.max(0, this.active - 1)
        this.grantNext()
      },
    }
  }

  private grantNext(): void {
    if (this.disposed || this.active >= this.policy.maxConcurrent) {
      return
    }
    const next = this.queue.shift()
    if (!next) {
      return
    }
    if (next.settled) {
      this.grantNext()
      return
    }
    next.settled = true
    this.cleanupEntry(next)
    this.active += 1
    next.resolve(this.createLease())
  }

  private removeEntry(entry: ProviderQueueEntry): void {
    const index = this.queue.indexOf(entry)
    if (index >= 0) {
      this.queue.splice(index, 1)
    }
    this.cleanupEntry(entry)
  }

  private cleanupEntry(entry: ProviderQueueEntry): void {
    if (entry.timer !== undefined) {
      this.clearTimer(entry.timer)
    }
    if (entry.onAbort) {
      entry.signal?.removeEventListener('abort', entry.onAbort)
    }
  }

  private error(
    code: GenerationErrorCode,
    messageKey: string,
    retryable: boolean,
    correlationId: string,
  ): ProviderTransportError {
    return new ProviderTransportError({ code, messageKey, retryable, correlationId })
  }
}
