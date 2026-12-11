import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import { ProviderRuntimeCatalogLoadTimeoutError } from './ProviderRuntimeCatalogLoadTimeout'
import { ProviderRuntimeCatalogRefresh } from './ProviderRuntimeCatalogRefresh'

const catalog = (id: string): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1, models: [], retiredModels: [], defaults: { text: id },
})
const deferred = () => {
  let resolve!: (value: ProviderRuntimeCatalogPublicDto) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<ProviderRuntimeCatalogPublicDto>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const settle = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }

describe('settings runtime catalog refresh', () => {
  afterEach(() => vi.useRealTimers())

  it('coalesces repeated closes into one fresh trailing read and ignores the old model', async () => {
    const first = deferred(), last = deferred(), onCatalog = vi.fn(), onError = vi.fn()
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise)
    const refresh = new ProviderRuntimeCatalogRefresh({ load, onCatalog, onError })
    for (let i = 0; i < 13; i++) refresh.request()
    expect(load).toHaveBeenCalledTimes(1)
    first.resolve(catalog('old')); await settle()
    expect(onCatalog).not.toHaveBeenCalled()
    expect(load).toHaveBeenCalledTimes(2)
    last.resolve(catalog('new')); await settle()
    expect(onCatalog).toHaveBeenCalledExactlyOnceWith(catalog('new'))
    expect(onError).not.toHaveBeenCalled()
    refresh.dispose()
  })

  it('ignores obsolete failures while surfacing the latest real failure', async () => {
    const old = deferred(), latest = deferred(), onError = vi.fn()
    const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise)
    const refresh = new ProviderRuntimeCatalogRefresh({ load, onCatalog: vi.fn(), onError })
    refresh.request(); refresh.request()
    old.reject(new Error('obsolete')); await settle()
    expect(onError).not.toHaveBeenCalled()
    const failure = new Error('current configuration failure')
    latest.reject(failure); await settle()
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
    refresh.dispose()
  })

  it('keeps the actual IPC held after the unchanged 10 second deadline', async () => {
    vi.useFakeTimers()
    const first = deferred(), last = deferred(), onError = vi.fn(), onCatalog = vi.fn()
    const load = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise)
    const refresh = new ProviderRuntimeCatalogRefresh({ load, onCatalog, onError })
    refresh.request()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(ProviderRuntimeCatalogLoadTimeoutError))
    for (let i = 0; i < 13; i++) refresh.request()
    expect(load).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onError).toHaveBeenCalledTimes(2)
    expect(load).toHaveBeenCalledTimes(1)
    first.reject(new Error('late obsolete failure')); await settle()
    expect(load).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledTimes(2)
    last.resolve(catalog('latest')); await settle()
    expect(onCatalog).toHaveBeenCalledExactlyOnceWith(catalog('latest'))
    expect(vi.getTimerCount()).toBe(0)
    refresh.dispose()
  })

  it('uses the latest close deadline without reporting an obsolete timeout', async () => {
    vi.useFakeTimers()
    const pending = deferred(), onError = vi.fn()
    const refresh = new ProviderRuntimeCatalogRefresh({ load: () => pending.promise, onCatalog: vi.fn(), onError })
    refresh.request(); await vi.advanceTimersByTimeAsync(9_000); refresh.request()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(onError).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(9_000)
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(ProviderRuntimeCatalogLoadTimeoutError))
    refresh.dispose()
  })

  it('does not publish or restart disposed work and supports effect reactivation', async () => {
    vi.useFakeTimers()
    const old = deferred(), next = deferred(), onCatalog = vi.fn(), onError = vi.fn()
    const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    const refresh = new ProviderRuntimeCatalogRefresh({ load, onCatalog, onError })
    refresh.request(); refresh.request(); refresh.dispose(); refresh.activate()
    old.reject(new Error('previous mount')); await settle()
    expect(load).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    refresh.request(); next.resolve(catalog('reactivated')); await settle()
    expect(onCatalog).toHaveBeenCalledExactlyOnceWith(catalog('reactivated'))
    refresh.dispose()
  })

  it('keeps a previous mount IPC held if a new close arrives before it settles', async () => {
    const old = deferred(), next = deferred(), onCatalog = vi.fn(), onError = vi.fn()
    const load = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
    const refresh = new ProviderRuntimeCatalogRefresh({ load, onCatalog, onError })
    refresh.request(); refresh.dispose(); refresh.activate(); refresh.request()
    expect(load).toHaveBeenCalledTimes(1)
    old.resolve(catalog('previous mount')); await settle()
    expect(onCatalog).not.toHaveBeenCalled()
    expect(load).toHaveBeenCalledTimes(2)
    next.resolve(catalog('new mount')); await settle()
    expect(onCatalog).toHaveBeenCalledExactlyOnceWith(catalog('new mount'))
    expect(onError).not.toHaveBeenCalled()
    refresh.dispose()
  })
})
