import { describe, expect, it, vi } from 'vitest'
import { WorkspaceLeaveBarrier } from './WorkspaceLeaveBarrier'

describe('workspace leave barrier', () => {
  it('waits for persistence before resolving a navigation or close', async () => {
    const barrier = new WorkspaceLeaveBarrier()
    let settle!: () => void
    const prepare = vi.fn(() => new Promise<void>((resolve) => { settle = resolve }))
    barrier.register({ id: 'canvas', prepare })
    let left = false
    const pending = barrier.prepare('workspace').then(() => { left = true })
    await Promise.resolve()
    expect(left).toBe(false)
    settle()
    await pending
    expect(left).toBe(true)
  })
  it('blocks failed saves and permits a subsequent explicit retry', async () => {
    const barrier = new WorkspaceLeaveBarrier()
    const prepare = vi.fn().mockRejectedValueOnce(new Error('recovery retained')).mockResolvedValueOnce(undefined)
    barrier.register({ id: 'canvas', prepare })
    await expect(barrier.prepare('window-close')).rejects.toThrow('recovery retained')
    await expect(barrier.prepare('workspace')).resolves.toBeUndefined()
  })
  it('does not unregister a new owner when an old owner unmounts', async () => {
    const barrier = new WorkspaceLeaveBarrier()
    const dispose = barrier.register({ id: 'canvas', prepare: vi.fn() })
    const current = vi.fn(async () => {})
    barrier.register({ id: 'canvas', prepare: current })
    dispose()
    await barrier.prepare('navigation')
    expect(current).toHaveBeenCalledOnce()
  })
})
