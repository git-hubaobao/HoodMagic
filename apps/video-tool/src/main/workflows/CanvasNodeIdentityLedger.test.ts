import { describe, expect, it } from 'vitest'

import { CanvasNodeIdentityLedger } from './CanvasNodeIdentityLedger'

describe('CanvasNodeIdentityLedger', () => {
  it('never reuses a deleted node identity or assigns its historical run to a new node', () => {
    const ledger = new CanvasNodeIdentityLedger('workflow-1', [
      { family: 'video', nodeId: 'video-1' },
      { family: 'video', nodeId: 'video-2' },
    ])

    ledger.reserveExisting('video-2')
    expect(ledger.allocate('video')).toBe('video-3')
    expect(ledger.allocate('video')).toBe('video-4')
    expect(ledger.snapshot().reservedNodeIds).toEqual(['video-1', 'video-2', 'video-3', 'video-4'])
  })

  it('skips another add_nodes draft without reserving that draft as a permanent identity', () => {
    const ledger = new CanvasNodeIdentityLedger('workflow-1', [{ family: 'image', nodeId: 'image-1' }])

    expect(ledger.allocate('image', new Set(['image-2']))).toBe('image-3')
    expect(ledger.isReserved('image-2')).toBe(false)
    expect(ledger.snapshot().reservedNodeIds).toEqual(['image-1', 'image-3'])
  })
})
