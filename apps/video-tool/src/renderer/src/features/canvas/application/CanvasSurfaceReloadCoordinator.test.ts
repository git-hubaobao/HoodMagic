import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CanvasReloadError,
  type CanvasReloadOperation,
  CanvasSurfaceReloadCoordinator,
} from './CanvasSurfaceReloadCoordinator'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
const operation = (): CanvasReloadOperation<number> => ({
  isCurrent: () => true,
  phase: vi.fn(),
  prepare: vi.fn(async () => true),
  read: vi.fn(async () => 1),
  isStale: () => false,
  commit: vi.fn(),
  succeeded: vi.fn(),
  failed: vi.fn(),
})
afterEach(() => vi.useRealTimers())

describe('safe Canvas reload lifecycle', () => {
  it('settles saving before reading, and coalesces repeated toolbar/conflict clicks', async () => {
    const saved = deferred<boolean>()
    const op = { ...operation(), prepare: vi.fn(() => saved.promise) }
    const coordinator = new CanvasSurfaceReloadCoordinator()
    const first = coordinator.reload(op)
    const repeated = coordinator.reload(op)
    await Promise.resolve()
    expect(repeated).toBe(first)
    expect(op.prepare).toHaveBeenCalledOnce()
    expect(op.read).not.toHaveBeenCalled()
    saved.resolve(true)
    await first
    expect(op.commit).toHaveBeenCalledExactlyOnceWith(1)
    expect(op.succeeded).toHaveBeenCalledOnce()
    expect(op.phase).toHaveBeenLastCalledWith('idle')
  })

  it.each(['save', 'runtime', 'assets'] as const)('retains the current graph/history when %s fails', async (stage) => {
    const failure = new Error(stage)
    const op = {
      ...operation(),
      ...(stage === 'save'
        ? {
            prepare: vi.fn(async () => {
              throw failure
            }),
          }
        : {
            read: vi.fn(async () => {
              throw failure
            }),
          }),
    }
    await new CanvasSurfaceReloadCoordinator().reload(op)
    expect(op.commit).not.toHaveBeenCalled()
    expect(op.succeeded).not.toHaveBeenCalled()
    expect(op.failed).toHaveBeenCalledExactlyOnceWith(failure)
    expect(op.phase).toHaveBeenLastCalledWith('failed')
  })

  it('keeps the old state after declining to discard a conflicting draft', async () => {
    const op = { ...operation(), prepare: vi.fn(async () => false) }
    await new CanvasSurfaceReloadCoordinator().reload(op)
    expect(op.read).not.toHaveBeenCalled()
    expect(op.commit).not.toHaveBeenCalled()
    expect(op.failed).not.toHaveBeenCalled()
  })

  it('rejects an unknown save outcome without resetting its command identity', async () => {
    const op = {
      ...operation(),
      prepare: vi.fn(async () => {
        throw new CanvasReloadError('pending')
      }),
    }
    await new CanvasSurfaceReloadCoordinator().reload(op)
    expect(op.read).not.toHaveBeenCalled()
    expect(op.commit).not.toHaveBeenCalled()
    expect(op.failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'pending' }))
  })

  it('re-reads when a newer Main document event overtakes the snapshot', async () => {
    const op = {
      ...operation(),
      read: vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2),
      isStale: (revision: number) => revision < 2,
    }
    await new CanvasSurfaceReloadCoordinator().reload(op)
    expect(op.read).toHaveBeenCalledTimes(2)
    expect(op.commit).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('bounds repeated revision races and preserves history instead of applying an old graph', async () => {
    const op = { ...operation(), isStale: () => true }
    await new CanvasSurfaceReloadCoordinator().reload(op)
    expect(op.read).toHaveBeenCalledTimes(3)
    expect(op.commit).not.toHaveBeenCalled()
    expect(op.failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'changed' }))
  })

  it.each([false, true])(
    'does not publish late results or errors after switching/closing Canvas (%s)',
    async (reject) => {
      const read = deferred<number>()
      let current = true
      const op = { ...operation(), isCurrent: () => current, read: vi.fn(() => read.promise) }
      const coordinator = new CanvasSurfaceReloadCoordinator()
      const pending = coordinator.reload(op)
      await vi.waitFor(() => expect(op.read).toHaveBeenCalledOnce())
      current = false
      coordinator.cancel()
      if (reject) read.reject(new Error('late error'))
      else read.resolve(1)
      await pending
      expect(op.commit).not.toHaveBeenCalled()
      expect(op.succeeded).not.toHaveBeenCalled()
      expect(op.failed).not.toHaveBeenCalled()
    },
  )

  it('times out visibly without clearing an unresolved write and ignores its eventual reply', async () => {
    vi.useFakeTimers()
    const saving = deferred<boolean>()
    const op = { ...operation(), prepare: vi.fn(() => saving.promise) }
    const coordinator = new CanvasSurfaceReloadCoordinator(100)
    const first = coordinator.reload(op)
    await vi.advanceTimersByTimeAsync(100)
    await first
    expect(op.failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'timeout' }))
    saving.resolve(true)
    await Promise.resolve()
    expect(op.commit).not.toHaveBeenCalled()
    expect(op.read).not.toHaveBeenCalled()
    const retry = operation()
    await coordinator.reload(retry)
    expect(retry.commit).toHaveBeenCalledOnce()
  })
})
