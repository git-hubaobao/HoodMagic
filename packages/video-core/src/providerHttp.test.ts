import { describe, expect, it, vi } from 'vitest'

import {
  computeProviderRetryDelayMs,
  createProviderAbortContext,
  isProviderRetryAllowed,
  type ProviderRetryPolicy,
  parseProviderRetryAfterMs,
  sanitizeProviderRequestUrl,
  summarizeProviderErrorBody,
  validateProviderContentType,
} from './providerHttp'

const retryPolicy: ProviderRetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 1_000,
  maxDelayMs: 8_000,
  maxRetryAfterMs: 30_000,
  jitterRatio: 0.2,
}

describe('provider HTTP policy', () => {
  it('moves between opt-in deadlines and disposes every timer and caller listener', () => {
    vi.useFakeTimers()
    try {
      const caller = new AbortController()
      const remove = vi.spyOn(caller.signal, 'removeEventListener')
      const context = createProviderAbortContext({ timeoutMs: 2_000, signal: caller.signal,
        timeouts: { responseHeadersMs: 100, firstEventMs: 200, streamIdleMs: 300, totalMs: 1_000 } })
      vi.advanceTimersByTime(90)
      context.responseHeadersReceived()
      vi.advanceTimersByTime(190)
      context.streamEventReceived()
      vi.advanceTimersByTime(290)
      context.streamEventReceived()
      vi.advanceTimersByTime(300)
      expect(context.didTimeout()).toBe(true)
      expect(context.timeoutStage()).toBe('stream_idle')
      context.dispose()
      expect(vi.getTimerCount()).toBe(0)
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    } finally { vi.useRealTimers() }
  })

  it('keeps the total deadline while valid stream events refresh idle waiting', () => {
    vi.useFakeTimers()
    try {
      const context = createProviderAbortContext({ timeoutMs: 2_000,
        timeouts: { responseHeadersMs: 200, firstEventMs: 200, streamIdleMs: 200, totalMs: 400 } })
      context.responseHeadersReceived()
      for (let step = 0; step < 4; step += 1) { context.streamEventReceived(); vi.advanceTimersByTime(100) }
      expect(context.timeoutStage()).toBe('total')
      context.dispose()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('combines caller cancellation with a bounded timeout and only aborts once', () => {
    vi.useFakeTimers()
    try {
      const caller = new AbortController()
      const context = createProviderAbortContext({ timeoutMs: 1_000, signal: caller.signal })
      const onAbort = vi.fn()
      context.signal.addEventListener('abort', onAbort)

      caller.abort()
      vi.advanceTimersByTime(1_000)

      expect(context.signal.aborted).toBe(true)
      expect(context.signal.reason).toMatchObject({ name: 'AbortError' })
      expect(context.didTimeout()).toBe(false)
      expect(onAbort).toHaveBeenCalledTimes(1)
      context.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('marks a timeout when it wins the timeout and cancellation race', () => {
    vi.useFakeTimers()
    try {
      const caller = new AbortController()
      const context = createProviderAbortContext({ timeoutMs: 250, signal: caller.signal })

      vi.advanceTimersByTime(250)
      caller.abort()

      expect(context.signal.reason).toMatchObject({ name: 'TimeoutError' })
      expect(context.didTimeout()).toBe(true)
      context.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects invalid timeout configuration before a request can start', () => {
    expect(() => createProviderAbortContext({ timeoutMs: 0 })).toThrow(RangeError)
    expect(() => createProviderAbortContext({ timeoutMs: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })

  it('accepts JSON suffixes and makes compatibility content types explicit', () => {
    expect(validateProviderContentType('json', 'application/problem+json; charset=utf-8')).toEqual({
      accepted: true,
      compatibilityType: false,
      normalizedContentType: 'application/problem+json',
    })
    expect(validateProviderContentType('json', 'text/plain', ['text/plain'])).toEqual({
      accepted: true,
      compatibilityType: true,
      normalizedContentType: 'text/plain',
    })
    expect(validateProviderContentType('json', 'text/html')).toMatchObject({ accepted: false })
    expect(validateProviderContentType('binary', 'application/json')).toMatchObject({ accepted: false })
  })

  it('redacts secrets and signed query strings from bounded JSON diagnostics', () => {
    const summary = summarizeProviderErrorBody(
      {
        message: 'download https://media.example/video.mp4?X-Amz-Signature=top-secret&token=also-secret',
        apiKey: 'api-key-secret',
        nested: { Authorization: 'Bearer token-secret' },
      },
      { contentType: 'application/json', maxChars: 240 },
    )

    expect(summary).toContain('[REDACTED]')
    expect(summary).toContain('https://media.example/video.mp4')
    expect(summary).not.toContain('top-secret')
    expect(summary).not.toContain('also-secret')
    expect(summary).not.toContain('api-key-secret')
    expect(summary).not.toContain('token-secret')
    expect(summary.length).toBeLessThanOrEqual(240)
  })

  it('strips executable HTML and bounds an HTML error summary', () => {
    const summary = summarizeProviderErrorBody(
      `<html><script>Bearer script-secret</script><body>${'failure '.repeat(30)}</body></html>`,
      { contentType: 'text/html', maxChars: 64 },
    )

    expect(summary).not.toContain('script-secret')
    expect(summary).not.toContain('<')
    expect(summary.length).toBeLessThanOrEqual(64)
  })

  it('removes credentials, query, and fragment from request diagnostics', () => {
    const url = new URL('https://user:password@provider.example/v1/tasks/123?token=secret#fragment')

    expect(sanitizeProviderRequestUrl(url)).toBe('https://provider.example/v1/tasks/123')
  })

  it.each([
    { status: 408 },
    { status: 429 },
    { status: 502 },
    { status: 503 },
    { status: 504 },
    { errorCode: 'PROVIDER_TIMEOUT' as const },
    { errorCode: 'PROVIDER_UNAVAILABLE' as const },
  ])('retries a safe read for $status$errorCode', (failure) => {
    expect(isProviderRetryAllowed({ operation: 'read', attempt: 1, policy: retryPolicy, ...failure })).toBe(true)
  })

  it.each([400, 401, 403, 422, 500])('does not retry status %i without an explicit safe rule', (status) => {
    expect(isProviderRetryAllowed({ operation: 'read', attempt: 1, policy: retryPolicy, status })).toBe(false)
  })

  it('never retries a paid create unless the server contract guarantees the idempotency key', () => {
    expect(
      isProviderRetryAllowed({
        operation: 'paid_create',
        attempt: 1,
        status: 503,
        policy: retryPolicy,
        idempotencyKey: 'command-1',
        serverIdempotencySupported: false,
      }),
    ).toBe(false)
    expect(
      isProviderRetryAllowed({
        operation: 'paid_create',
        attempt: 1,
        status: 503,
        policy: retryPolicy,
        idempotencyKey: 'command-1',
        serverIdempotencySupported: true,
      }),
    ).toBe(true)
  })

  it('honors a bounded Retry-After delta or HTTP date', () => {
    const now = Date.parse('2026-07-28T00:00:00.000Z')

    expect(parseProviderRetryAfterMs('1.5', now, 30_000)).toBe(1_500)
    expect(parseProviderRetryAfterMs('Tue, 28 Jul 2026 00:00:04 GMT', now, 30_000)).toBe(4_000)
    expect(parseProviderRetryAfterMs('120', now, 30_000)).toBe(30_000)
    expect(parseProviderRetryAfterMs('invalid', now, 30_000)).toBeUndefined()
  })

  it('computes deterministic bounded exponential backoff with jitter', () => {
    expect(computeProviderRetryDelayMs({ attempt: 1, policy: retryPolicy, random: () => 0 })).toBe(800)
    expect(computeProviderRetryDelayMs({ attempt: 2, policy: retryPolicy, random: () => 0.5 })).toBe(2_000)
    expect(computeProviderRetryDelayMs({ attempt: 5, policy: retryPolicy, random: () => 1 })).toBe(8_000)
    expect(computeProviderRetryDelayMs({ attempt: 1, retryAfterMs: 60_000, policy: retryPolicy })).toBe(30_000)
  })
})
