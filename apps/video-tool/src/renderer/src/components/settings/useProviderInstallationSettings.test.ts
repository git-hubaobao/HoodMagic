import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ProviderInstallationSettingsLoadTimeoutError,
  withProviderInstallationSettingsLoadTimeout,
} from './useProviderInstallationSettings'

describe('withProviderInstallationSettingsLoadTimeout', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('rejects an IPC request that never settles instead of leaving Settings loading forever', async () => {
    vi.useFakeTimers()
    const pending = new Promise<never>(() => undefined)
    const outcome = withProviderInstallationSettingsLoadTimeout(pending, 1_000).catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(1_000)

    await expect(outcome).resolves.toBeInstanceOf(ProviderInstallationSettingsLoadTimeoutError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the deadline when the IPC request settles', async () => {
    vi.useFakeTimers()

    await expect(withProviderInstallationSettingsLoadTimeout(Promise.resolve(['ready']), 1_000)).resolves.toEqual([
      'ready',
    ])
    expect(vi.getTimerCount()).toBe(0)
  })
})
