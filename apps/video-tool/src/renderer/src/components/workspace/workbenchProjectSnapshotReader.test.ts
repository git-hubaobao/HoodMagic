import { describe, expect, it, vi } from 'vitest'
import type { CreativeSnapshot } from '../../../../shared/creative/contracts'
import { createWorkbenchProjectSnapshotReader } from './workbenchProjectSnapshotReader'

const snapshot = (lastSequence: number): CreativeSnapshot => ({ projects: [], sessions: [], documents: [], tasks: [], work: [], links: [], events: [], lastSequence })
function deferred() {
  let resolve!: (value: CreativeSnapshot) => void
  const promise = new Promise<CreativeSnapshot>(accept => { resolve = accept })
  return { promise, resolve }
}

describe('Workbench project snapshot concurrency', () => {
  it('allows a slow snapshot to finish while subsequent background polls coalesce', async () => {
    const reader = createWorkbenchProjectSnapshotReader(), held = deferred(), publish = vi.fn(), load = vi.fn(() => held.promise)
    const current = reader.read('canvas:a', load, publish)
    await reader.read('canvas:a', load, publish, true)
    await reader.read('canvas:a', load, publish, true)
    await reader.read('canvas:a', load, publish, true)
    expect(load).toHaveBeenCalledOnce()
    held.resolve(snapshot(1)); await current
    expect(publish).toHaveBeenCalledExactlyOnceWith({ contextKey: 'canvas:a', snapshot: snapshot(1), failed: false })
    await reader.read('canvas:a', async () => snapshot(2), publish, true)
    expect(publish).toHaveBeenLastCalledWith({ contextKey: 'canvas:a', snapshot: snapshot(2), failed: false })
  })

  it('reads navigation immediately and prevents a late old snapshot from replacing it', async () => {
    const reader = createWorkbenchProjectSnapshotReader(), old = deferred(), publish = vi.fn()
    const previous = reader.read('canvas:old', () => old.promise, publish)
    reader.invalidate()
    await reader.read('canvas:new', async () => snapshot(2), publish)
    old.resolve(snapshot(1)); await previous
    expect(publish).toHaveBeenCalledExactlyOnceWith({ contextKey: 'canvas:new', snapshot: snapshot(2), failed: false })
  })

  it('lets explicit post-move refresh supersede a poll and exposes read failure without losing the last snapshot', async () => {
    const reader = createWorkbenchProjectSnapshotReader(), old = deferred(), publish = vi.fn()
    const polling = reader.read('canvas:a', () => old.promise, publish, true)
    await reader.read('canvas:a', async () => snapshot(3), publish)
    old.resolve(snapshot(1)); await polling
    expect(publish).toHaveBeenCalledExactlyOnceWith({ contextKey: 'canvas:a', snapshot: snapshot(3), failed: false })
    await reader.read('canvas:a', async () => { throw new Error('Main unavailable') }, publish, true)
    expect(publish).toHaveBeenLastCalledWith({ contextKey: 'canvas:a', snapshot: snapshot(3), failed: true })
    await reader.read('canvas:a', async () => snapshot(4), publish, true)
    expect(publish).toHaveBeenLastCalledWith({ contextKey: 'canvas:a', snapshot: snapshot(4), failed: false })
  })
})
