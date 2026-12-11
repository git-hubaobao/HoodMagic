import { describe, expect, it, vi } from 'vitest'

import { ProviderTransportError } from './providerHttp'
import { ProviderCircuitBreaker, ProviderConcurrencyLimiter, type ProviderRuntimePolicy } from './providerRuntime'

const policy: ProviderRuntimePolicy = {
  maxConcurrent: 1,
  queueTimeoutMs: 1_000,
  failureThreshold: 2,
  circuitOpenMs: 5_000,
  healthProbe: 'passive',
}

describe('provider circuit breaker', () => {
  it('opens after consecutive transient failures, half-opens once, and closes after a successful probe', () => {
    let now = 100
    const circuit = new ProviderCircuitBreaker(policy, 'corr-1', () => now)
    const first = circuit.beforeRequest()
    const second = circuit.beforeRequest()

    circuit.recordFailure(first, { status: 503 })
    expect(circuit.getState()).toBe('closed')
    circuit.recordFailure(second, { errorCode: 'PROVIDER_TIMEOUT' })
    expect(circuit.getState()).toBe('open')
    expect(() => circuit.beforeRequest()).toThrowError(ProviderTransportError)

    now += 5_000
    expect(circuit.getState()).toBe('half_open')
    const probe = circuit.beforeRequest()
    expect(probe.probe).toBe(true)
    expect(() => circuit.beforeRequest()).toThrowError(ProviderTransportError)

    circuit.recordSuccess(probe)
    expect(circuit.getState()).toBe('closed')
    expect(circuit.beforeRequest().probe).toBe(false)
  })

  it('reopens when the half-open probe fails', () => {
    let now = 0
    const circuit = new ProviderCircuitBreaker({ ...policy, failureThreshold: 1 }, 'corr-2', () => now)
    circuit.recordFailure(circuit.beforeRequest(), { status: 502 })
    now = 5_000
    const probe = circuit.beforeRequest()

    circuit.recordFailure(probe, { status: 504 })

    expect(circuit.getState()).toBe('open')
    expect(circuit.getRetryAfterMs()).toBe(5_000)
  })

  it('marks 401/403 as a non-retryable configuration error until configuration is reset', () => {
    const circuit = new ProviderCircuitBreaker(policy, 'corr-auth')
    circuit.recordFailure(circuit.beforeRequest(), { status: 401 })

    expect(circuit.getState()).toBe('configuration_error')
    expect(() => circuit.beforeRequest()).toThrowError(
      expect.objectContaining({ code: 'AUTH_INVALID', retryable: false }),
    )

    circuit.resetConfiguration()
    expect(circuit.getState()).toBe('closed')
  })

  it('does not count validation failures as provider availability failures', () => {
    const circuit = new ProviderCircuitBreaker({ ...policy, failureThreshold: 1 }, 'corr-input')
    circuit.recordFailure(circuit.beforeRequest(), { status: 422 })

    expect(circuit.getState()).toBe('closed')
  })
})

describe('provider concurrency limiter', () => {
  it('queues above the provider concurrency bound and grants in FIFO order', async () => {
    const limiter = new ProviderConcurrencyLimiter(policy)
    const first = await limiter.acquire('corr-1')
    let secondGranted = false
    const secondPromise = limiter.acquire('corr-2').then((lease) => {
      secondGranted = true
      return lease
    })

    await Promise.resolve()
    expect(secondGranted).toBe(false)
    first.release()
    const second = await secondPromise
    expect(secondGranted).toBe(true)

    second.release()
    limiter.dispose()
  })

  it('fails a queued request predictably when its queue deadline expires', async () => {
    vi.useFakeTimers()
    try {
      const limiter = new ProviderConcurrencyLimiter(policy)
      const first = await limiter.acquire('corr-1')
      const queued = limiter.acquire('corr-timeout')
      const assertion = expect(queued).rejects.toMatchObject({
        code: 'PROVIDER_UNAVAILABLE',
        messageKey: 'provider.queue_timeout',
        retryable: true,
        correlationId: 'corr-timeout',
      })

      await vi.advanceTimersByTimeAsync(1_000)

      await assertion
      first.release()
      limiter.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('removes a canceled queued request without consuming the next lease', async () => {
    const limiter = new ProviderConcurrencyLimiter(policy)
    const first = await limiter.acquire('corr-1')
    const controller = new AbortController()
    const canceled = limiter.acquire('corr-cancel', controller.signal)
    const next = limiter.acquire('corr-next')

    controller.abort()
    await expect(canceled).rejects.toMatchObject({ code: 'CANCELED', retryable: false })
    first.release()
    const nextLease = await next
    nextLease.release()
    limiter.dispose()
  })

  it('rejects every queued request on disposal and makes disposal idempotent', async () => {
    const limiter = new ProviderConcurrencyLimiter(policy)
    const first = await limiter.acquire('corr-1')
    const queued = limiter.acquire('corr-queued')

    limiter.dispose()
    limiter.dispose()

    await expect(queued).rejects.toMatchObject({ messageKey: 'provider.runtime_disposed' })
    first.release()
    await expect(limiter.acquire('corr-late')).rejects.toMatchObject({ messageKey: 'provider.runtime_disposed' })
  })
})
