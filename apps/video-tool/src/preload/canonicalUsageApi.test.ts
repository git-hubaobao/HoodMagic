import { describe, expect, it, vi } from 'vitest'
import { CANONICAL_USAGE_IPC_CHANNELS, CanonicalUsageClientError } from '../shared/ipc/canonicalUsage'
import { createCanonicalUsageApi } from './canonicalUsageApi'

describe('canonical usage preload boundary', () => {
  it('uses only query channels and unwraps public read responses', async () => {
    const invoke = vi.fn(async () => ({ ok: true, value: { available: false, reason: 'deleted' } }))
    const api = createCanonicalUsageApi({ invoke, on: vi.fn(), removeListener: vi.fn() })
    await expect(api.locateGenerationSource('attempt')).resolves.toEqual({ available: false, reason: 'deleted' })
    expect(invoke).toHaveBeenCalledWith(CANONICAL_USAGE_IPC_CHANNELS.locate, 'attempt')
    expect(Object.keys(api).sort()).toEqual(
      [
        'locateGenerationSource',
        'onCanonicalUsageChanged',
        'queryGenerationHistory',
        'readGenerationTaskDetails',
      ].sort(),
    )
  })
  it('forwards only the exact read-only task target and preserves source mismatch failures', async () => {
    const target = { workspaceItemId: 'chat-A', taskId: 'task-A', runId: 'run-A' }
    const invoke = vi.fn(async () => ({ ok: true, value: { prompt: 'Historical prompt', outputs: [] } }))
    const api = createCanonicalUsageApi({ invoke, on: vi.fn(), removeListener: vi.fn() })
    await expect(api.readGenerationTaskDetails(target)).resolves.toMatchObject({ prompt: 'Historical prompt' })
    expect(invoke).toHaveBeenCalledWith(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, target)
    invoke.mockResolvedValueOnce({
      ok: false,
      error: { code: 'usage_source_mismatch', message: 'History source mismatch.' },
    } as never)
    await expect(api.readGenerationTaskDetails(target)).rejects.toMatchObject({ code: 'usage_source_mismatch' })
  })
  it('preserves stale-page codes for a refresh instead of showing fake empty results', async () => {
    const api = createCanonicalUsageApi({
      invoke: vi.fn(async () => ({ ok: false, error: { code: 'usage_page_changed', message: 'Refresh history.' } })),
      on: vi.fn(),
      removeListener: vi.fn(),
    })
    await expect(api.queryGenerationHistory({ timezone: 'UTC' })).rejects.toMatchObject({
      code: 'usage_page_changed',
      name: 'CanonicalUsageClientError',
    })
    expect(CanonicalUsageClientError.prototype).toBeInstanceOf(Error)
  })
  it('strips Electron event objects and makes unsubscribe idempotent', () => {
    const on = vi.fn(),
      removeListener = vi.fn(),
      listener = vi.fn()
    const api = createCanonicalUsageApi({ invoke: vi.fn(), on, removeListener })
    const unsubscribe = api.onCanonicalUsageChanged(listener)
    const subscription = on.mock.calls[0]
    if (!subscription) throw new Error('No usage change listener was registered.')
    const callback = subscription[1] as (...args: unknown[]) => void
    callback({ sender: 'not-public' }, { privatePayload: 'not-public' })
    expect(listener).toHaveBeenCalledWith()
    unsubscribe()
    unsubscribe()
    callback({})
    expect(removeListener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
