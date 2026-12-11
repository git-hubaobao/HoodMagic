import { describe, expect, it } from 'vitest'
import { pendingCanvasTransferStore } from './pendingCanvasTransferStore'

describe('profile-local pending Canvas transfer journal', () => {
  it('round-trips identities and a label, not preview URLs or a recipe', () => {
    const values = new Map<string, string>()
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) }, removeItem: (key: string) => { values.delete(key) } }
    const store = pendingCanvasTransferStore(storage)
    const source = { kind: 'generation_artifact' as const, workspaceItemId: 'chat-A', messageId: 'message-A', runId: 'historical-A', artifactId: 'audio-A' }
    const request = { operationId: 'same-operation', source, target: { kind: 'new' as const, title: 'New Canvas' } }
    store.save({ request, intent: { source, title: 'Historical audio', mediaKind: 'music', previewUrl: 'https://secret.invalid/raw-url' } })
    expect(store.load()).toEqual({ request, intent: { source, title: 'Historical audio', mediaKind: 'music' } })
    expect([...values.values()].join('')).not.toMatch(/https:|previewUrl|recipe/u)
    store.remember('canvas-B')
    store.clear()
    expect(store.load()).toBeUndefined()
    expect(store.recent()).toBe('canvas-B')
  })

  it('rejects corrupt, oversized, or injected request data without crashing the App', () => {
    for (const text of [
      '{bad JSON', 'x'.repeat(6001),
      JSON.stringify({ request: { operationId: 'op', source: { kind: 'video_task', workspaceItemId: 'chat', taskId: 'task', url: 'file:///private' }, target: { kind: 'new', title: 'Canvas' } }, mediaKind: 'video', title: 'Video' }),
    ]) {
      expect(pendingCanvasTransferStore({ getItem: () => text, setItem() {}, removeItem() {} }).load()).toBeUndefined()
    }
    const store = pendingCanvasTransferStore({ getItem() { throw new Error('storage denied') }, setItem() { throw new Error('storage denied') }, removeItem() { throw new Error('storage denied') } })
    expect(store.load()).toBeUndefined()
    expect(store.recent()).toBeUndefined()
    expect(() => store.clear()).not.toThrow()
  })
})
