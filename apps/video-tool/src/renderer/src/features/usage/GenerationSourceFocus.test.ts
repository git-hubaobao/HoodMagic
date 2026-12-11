import { describe, expect, it } from 'vitest'
import { GenerationSourceFocusStore } from './GenerationSourceFocus'

describe('captured generation source navigation', () => {
  it('never retargets a delayed focus request to the current workspace or another workflow', () => {
    const store = new GenerationSourceFocusStore()
    store.requestFocus({ available: true, owner: { kind: 'canvas', workspaceItemId: 'A', workflowId: 'workflow-A', nodeId: 'node-A' }, runId: 'run-A' }, 1000)
    expect(store.matches('A', 'canvas', 'workflow-A', 1001)).toBe(true)
    expect(store.matches('B', 'canvas', 'workflow-A', 1001)).toBe(false)
    expect(store.matches('A', 'canvas', 'workflow-B', 1001)).toBe(false)
    expect(store.matches('A', 'chat', undefined, 1001)).toBe(false)
  })
  it('stale completion cannot consume a newer navigation request', () => {
    const store = new GenerationSourceFocusStore()
    const source = { available: true as const, owner: { kind: 'chat' as const, workspaceItemId: 'A', messageId: 'message-A' } }
    store.requestFocus(source, 1000)
    const earlier = store.snapshot()!.sequence
    store.requestFocus(source, 1001)
    store.consume(earlier)
    expect(store.snapshot()).toBeDefined()
    store.consume(store.snapshot()!.sequence)
    expect(store.snapshot()).toBeUndefined()
  })
  it('expires abandoned navigation without creating a hidden canvas', () => {
    const store = new GenerationSourceFocusStore()
    store.requestFocus({ available: true, owner: { kind: 'chat', workspaceItemId: 'A', messageId: 'message' } }, 1000)
    expect(store.matches('A', 'chat', undefined, 121001)).toBe(false)
    expect(store.snapshot()!.owner).not.toHaveProperty('workflowId')
  })
})
