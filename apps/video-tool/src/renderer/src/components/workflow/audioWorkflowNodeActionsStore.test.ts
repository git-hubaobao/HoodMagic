import { describe, expect, it, vi } from 'vitest'
import type { AudioGenerationNodeViewDto } from '../../../../shared/video'
import type { AudioWorkflowNodeActions } from './AudioWorkflowNodes'
import { createAudioWorkflowNodeActionsStore } from './audioWorkflowNodeActionsStore'

const EMPTY_MODELS = Object.freeze([])

const view = (runtimeV2Enabled: boolean): AudioGenerationNodeViewDto =>
  Object.freeze({
    runtimeV2Enabled,
    runs: Object.freeze([]),
    artifacts: Object.freeze([]),
  })

const actions = (overrides: Partial<AudioWorkflowNodeActions> = {}): AudioWorkflowNodeActions => ({
  views: new Map(),
  enabled: true,
  modelOptions: EMPTY_MODELS,
  onUpdate: () => undefined,
  onCancel: () => undefined,
  onRetry: () => undefined,
  ...overrides,
})

describe('AudioWorkflowNodeActionsStore', () => {
  it('notifies only the audio node whose normalized view changed', () => {
    const store = createAudioWorkflowNodeActionsStore(actions())
    const nodeAListener = vi.fn()
    const nodeBListener = vi.fn()
    const nodeABefore = store.getSnapshot('node-a')
    const nodeBBefore = store.getSnapshot('node-b')
    store.subscribe('node-a', nodeAListener)
    store.subscribe('node-b', nodeBListener)
    const nodeAView = view(true)

    store.update(actions({ views: new Map([['node-a', nodeAView]]) }))

    expect(nodeAListener).toHaveBeenCalledOnce()
    expect(nodeBListener).not.toHaveBeenCalled()
    expect(store.getSnapshot('node-a')).not.toBe(nodeABefore)
    expect(store.getSnapshot('node-a').views.get('node-a')).toBe(nodeAView)
    expect(store.getSnapshot('node-b')).toBe(nodeBBefore)
  })

  it('reuses snapshots when a parent recreates an equivalent aggregate view map', () => {
    const nodeAView = view(true)
    const store = createAudioWorkflowNodeActionsStore(actions({ views: new Map([['node-a', nodeAView]]) }))
    const listener = vi.fn()
    const before = store.getSnapshot('node-a')
    store.subscribe('node-a', listener)

    store.update(actions({ views: new Map([['node-a', nodeAView]]) }))

    expect(store.getSnapshot('node-a')).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })

  it('dispatches through the latest action callbacks without invalidating node snapshots', async () => {
    const firstCancel = vi.fn()
    const nextCancel = vi.fn()
    const store = createAudioWorkflowNodeActionsStore(actions({ onCancel: firstCancel }))
    const listener = vi.fn()
    const before = store.getSnapshot('node-a')
    store.subscribe('node-a', listener)

    store.update(actions({ onCancel: nextCancel }))
    await store.getSnapshot('node-a').onCancel('node-a')

    expect(firstCancel).not.toHaveBeenCalled()
    expect(nextCancel).toHaveBeenCalledWith('node-a')
    expect(store.getSnapshot('node-a')).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })

  it('keeps a 500-node audio runtime update scoped to one subscriber', () => {
    const store = createAudioWorkflowNodeActionsStore(actions())
    const listeners = Array.from({ length: 500 }, () => vi.fn())
    listeners.forEach((listener, index) => {
      const nodeId = `audio-${index}`
      store.getSnapshot(nodeId)
      store.subscribe(nodeId, listener)
    })

    store.update(actions({ views: new Map([['audio-317', view(true)]]) }))

    expect(listeners[317]).toHaveBeenCalledOnce()
    expect(listeners.reduce((total, listener) => total + listener.mock.calls.length, 0)).toBe(1)
  })
})
