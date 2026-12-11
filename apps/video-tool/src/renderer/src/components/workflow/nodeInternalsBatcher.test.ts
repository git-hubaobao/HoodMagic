import { describe, expect, it, vi } from 'vitest'

import { createNodeInternalsBatcher } from './nodeInternalsBatcher'

describe('createNodeInternalsBatcher', () => {
  it('publishes 500 mounted text cards in one group refresh without abandoned IDs', () => {
    const pending: Array<() => void> = []
    const update = vi.fn()
    const batcher = createNodeInternalsBatcher(callback => pending.push(callback))
    const textNodeIds = Array.from({ length: 500 }, (_, index) => `text-${index}`)

    for (const id of textNodeIds) batcher.request(id, update)
    batcher.request('unmounted', update)
    batcher.cancel('unmounted')
    expect(pending).toHaveLength(1)
    pending.shift()?.()
    expect(update).toHaveBeenCalledExactlyOnceWith(textNodeIds)
  })

  it('coalesces duplicate node requests into one React Flow update', () => {
    const scheduled: Array<() => void> = []
    const queueMicrotask = vi.fn((callback: () => void) => scheduled.push(callback))
    const updateNodeInternals = vi.fn()
    const batcher = createNodeInternalsBatcher(queueMicrotask)

    batcher.request('video-1', updateNodeInternals)
    batcher.request('video-2', updateNodeInternals)
    batcher.request('video-1', updateNodeInternals)

    expect(queueMicrotask).toHaveBeenCalledTimes(1)
    expect(scheduled).toHaveLength(1)
    scheduled.shift()?.()

    expect(updateNodeInternals).toHaveBeenCalledTimes(1)
    expect(updateNodeInternals).toHaveBeenCalledWith(['video-1', 'video-2'])
  })

  it('does not update nodes cancelled before the batch is delivered', () => {
    const scheduled: Array<() => void> = []
    const updateNodeInternals = vi.fn()
    const batcher = createNodeInternalsBatcher((callback) => scheduled.push(callback))

    batcher.request('video-1', updateNodeInternals)
    batcher.cancel('video-1')
    scheduled.shift()?.()

    expect(updateNodeInternals).not.toHaveBeenCalled()
  })

  it('starts a new batch after an earlier batch has been delivered', () => {
    const scheduled: Array<() => void> = []
    const updateNodeInternals = vi.fn()
    const batcher = createNodeInternalsBatcher((callback) => scheduled.push(callback))

    batcher.request('video-1', updateNodeInternals)
    scheduled.shift()?.()
    batcher.request('video-2', updateNodeInternals)
    scheduled.shift()?.()

    expect(updateNodeInternals).toHaveBeenNthCalledWith(1, ['video-1'])
    expect(updateNodeInternals).toHaveBeenNthCalledWith(2, ['video-2'])
  })
})
