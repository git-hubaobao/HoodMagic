import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ProviderRuntimeCatalogLoadTimeoutError,
  withProviderRuntimeCatalogLoadTimeout,
} from './ProviderRuntimeCatalogLoadTimeout'

describe('withProviderRuntimeCatalogLoadTimeout', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('releases application startup when the Main runtime catalog IPC never settles', async () => {
    vi.useFakeTimers()
    const pending = new Promise<never>(() => undefined)
    const outcome = withProviderRuntimeCatalogLoadTimeout(pending, 1_000).catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(1_000)

    await expect(outcome).resolves.toBeInstanceOf(ProviderRuntimeCatalogLoadTimeoutError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the deadline when the Main runtime catalog IPC settles', async () => {
    vi.useFakeTimers()

    await expect(withProviderRuntimeCatalogLoadTimeout(Promise.resolve('ready'), 1_000)).resolves.toBe('ready')
    expect(vi.getTimerCount()).toBe(0)
  })
})
