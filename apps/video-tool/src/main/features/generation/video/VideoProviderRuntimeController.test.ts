import { VideoProviderError } from '@hoodmagic/provider-adapters'
import { type ProviderRuntimePolicy, ProviderTransportError } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { VideoProviderRuntimeController } from './VideoProviderRuntimeController'

const policy: ProviderRuntimePolicy = Object.freeze({
  maxConcurrent: 1,
  queueTimeoutMs: 1_000,
  failureThreshold: 2,
  circuitOpenMs: 500,
  healthProbe: 'passive',
})

type RuntimeBinding = Readonly<{ provider: 'hoodmagic'; accountScope: string }>

const accountA: RuntimeBinding = Object.freeze({ provider: 'hoodmagic', accountScope: 'account-a' })
const accountB: RuntimeBinding = Object.freeze({ provider: 'hoodmagic', accountScope: 'account-b' })

const call = (
  binding: RuntimeBinding,
  operation: 'cancel' | 'create' | 'reconcile',
  correlationId: string,
  signal?: AbortSignal,
) => ({ binding, operation, correlationId, ...(signal ? { signal } : {}) })

const timeout = (correlationId: string): ProviderTransportError =>
  new ProviderTransportError({
    code: 'PROVIDER_TIMEOUT',
    messageKey: 'provider.timeout',
    retryable: true,
    correlationId,
  })

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

describe('VideoProviderRuntimeController', () => {
  it('rejects an RPM policy until a token-bucket implementation exists', () => {
    expect(
      () =>
        new VideoProviderRuntimeController({
          policy: { ...policy, requestsPerMinute: 60 },
        }),
    ).toThrow('token-bucket')
  })

  it('uses an unambiguous provider/account key', () => {
    expect(
      VideoProviderRuntimeController.keyFor({ provider: 'hoodmagic', accountScope: 'scope\0with-separator' }),
    ).toBe('["hoodmagic","scope\\u0000with-separator"]')
  })

  it('serializes calls for one provider account but leaves another account independent', async () => {
    const controller = new VideoProviderRuntimeController({ policy })
    const first = deferred<void>()
    const second = deferred<void>()
    let starts = 0

    const firstCall = controller.execute(call(accountA, 'reconcile', 'a-1'), async () => {
      starts += 1
      await first.promise
    })
    const secondCall = controller.execute(call(accountA, 'reconcile', 'a-2'), async () => {
      starts += 1
      await second.promise
    })
    const otherAccountCall = controller.execute(call(accountB, 'reconcile', 'b-1'), async () => {
      starts += 1
    })

    await expect(otherAccountCall).resolves.toBeUndefined()
    expect(starts).toBe(2)

    first.resolve()
    await expect(firstCall).resolves.toBeUndefined()
    expect(starts).toBe(3)

    second.resolve()
    await expect(secondCall).resolves.toBeUndefined()
  })

  it('cancels while queued without invoking the provider and frees the queue entry', async () => {
    const controller = new VideoProviderRuntimeController({ policy })
    const hold = deferred<void>()
    const running = controller.execute(call(accountA, 'reconcile', 'running'), () => hold.promise)
    const abort = new AbortController()
    let invoked = false
    const queued = controller.execute(call(accountA, 'reconcile', 'queued', abort.signal), async () => {
      invoked = true
    })

    abort.abort()
    await expect(queued).rejects.toMatchObject({ code: 'CANCELED', correlationId: 'queued' })
    expect(invoked).toBe(false)

    hold.resolve()
    await expect(running).resolves.toBeUndefined()
  })

  it('disposes a provider scope by rejecting queued work and allowing its key to be released', async () => {
    const controller = new VideoProviderRuntimeController({ policy })
    const hold = deferred<void>()
    const running = controller.execute(call(accountA, 'reconcile', 'running'), () => hold.promise)
    const queued = controller.execute(call(accountA, 'reconcile', 'queued'), async () => undefined)

    controller.disposeScope(accountA)
    await expect(queued).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })

    hold.resolve()
    await expect(running).resolves.toBeUndefined()
    await expect(
      controller.execute(call(accountA, 'reconcile', 'new-scope'), async () => undefined),
    ).resolves.toBeUndefined()
  })

  it('opens after transient failures and preserves the active operation correlation id', async () => {
    const controller = new VideoProviderRuntimeController({ policy })

    await expect(
      controller.execute(call(accountA, 'reconcile', 'timeout-1'), async () => Promise.reject(timeout('upstream-1'))),
    ).rejects.toBeInstanceOf(ProviderTransportError)
    await expect(
      controller.execute(call(accountA, 'reconcile', 'timeout-2'), async () => Promise.reject(timeout('upstream-2'))),
    ).rejects.toBeInstanceOf(ProviderTransportError)
    expect(controller.getState(accountA)).toBe('open')

    let invoked = false
    await expect(
      controller.execute(call(accountA, 'reconcile', 'blocked-correlation'), async () => {
        invoked = true
      }),
    ).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      correlationId: 'blocked-correlation',
    })
    expect(invoked).toBe(false)
  })

  it('allows only an existing-task reconcile as a half-open probe and closes after it succeeds', async () => {
    let now = 0
    const controller = new VideoProviderRuntimeController({ policy, now: () => now })

    for (const id of ['timeout-1', 'timeout-2']) {
      await expect(
        controller.execute(call(accountA, 'reconcile', id), async () => Promise.reject(timeout(id))),
      ).rejects.toBeInstanceOf(ProviderTransportError)
    }
    now = policy.circuitOpenMs
    expect(controller.getState(accountA)).toBe('half_open')

    let createInvoked = false
    await expect(
      controller.execute(call(accountA, 'create', 'unsafe-create'), async () => {
        createInvoked = true
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', correlationId: 'unsafe-create' })
    expect(createInvoked).toBe(false)
    expect(controller.getState(accountA)).toBe('half_open')

    await expect(
      controller.execute(call(accountA, 'reconcile', 'safe-probe'), async () => undefined),
    ).resolves.toBeUndefined()
    expect(controller.getState(accountA)).toBe('closed')
  })

  it('marks unauthorized provider responses as a configuration error until explicitly reset', async () => {
    const controller = new VideoProviderRuntimeController({ policy })
    await expect(
      controller.execute(call(accountA, 'reconcile', 'auth-failure'), async () => {
        throw new VideoProviderError('provider_401', 'Unauthorized', { status: 401 })
      }),
    ).rejects.toBeInstanceOf(VideoProviderError)

    expect(controller.getState(accountA)).toBe('configuration_error')
    await expect(
      controller.execute(call(accountA, 'reconcile', 'blocked-auth'), async () => undefined),
    ).rejects.toMatchObject({
      code: 'AUTH_INVALID',
      correlationId: 'blocked-auth',
    })

    controller.resetConfiguration(accountA)
    expect(controller.getState(accountA)).toBe('closed')
  })
})
