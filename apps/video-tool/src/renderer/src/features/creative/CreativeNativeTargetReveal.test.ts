import { describe, expect, it, vi } from 'vitest'
import type { ChatTextMessage } from '../../../../shared/workbench/chatText'
import { GenerationSourceFocusStore } from '../usage/GenerationSourceFocus'
import { CreativeChatTextRevealStore, focusCreativeChatTextTarget, readCreativeChatTextReveal, requestCreativeNativeTargetReveal, retainRevealedCreativeChatText } from './CreativeNativeTargetReveal'

const stores = () => ({ text: new CreativeChatTextRevealStore(), generation: new GenerationSourceFocusStore() })
const message = (id: string, workspaceItemId = 'chat-A'): ChatTextMessage => ({ id, workspaceItemId, revision: 3, role: 'assistant', text: `Saved ${id}`, createdAt: '2026-11-07T00:00:00.000Z', updatedAt: '2026-11-07T00:00:00.000Z' })

describe('creative native object reveal', () => {
  it('queues the exact Main-owned Canvas workflow/node and never substitutes a run ID or current selection', () => {
    const s = stores()
    expect(requestCreativeNativeTargetReveal({ id: 'canvas-A', targetId: 'node-A', source: { available: true, owner: { kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: 'workflow-A', nodeId: 'node-A' }, runId: 'run-A' } }, 'canvas', s)).toBe('generation')
    expect(s.generation.snapshot()?.owner).toEqual({ kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: 'workflow-A', nodeId: 'node-A' })
    expect(s.generation.matches('canvas-B', 'canvas', 'workflow-A')).toBe(false)
    expect(() => requestCreativeNativeTargetReveal({ id: 'canvas-B', targetId: 'node-A', source: s.generation.snapshot()! }, 'canvas', s)).toThrow('owner')
    expect(() => requestCreativeNativeTargetReveal({ id: 'canvas-A', targetId: 'wrong-node', source: s.generation.snapshot()! }, 'canvas', s)).toThrow('Main owner')
    expect(() => requestCreativeNativeTargetReveal({ id: 'canvas-A', targetId: 'node-A' }, 'canvas', s)).toThrow('Main owner')
  })
  it('uses actual legacy media identity and routes native text to its independent exact-message store', () => {
    const s = stores()
    requestCreativeNativeTargetReveal({ id: 'chat-A', targetId: 'legacy-image', media: 'image', source: { available: true, owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'native-media' }, legacyTaskId: 'legacy-image' } }, 'chat', s)
    expect(s.generation.snapshot()?.legacyTaskId).toBe('legacy-image')
    expect(requestCreativeNativeTargetReveal({ id: 'chat-A', targetId: 'run-text', media: 'text', source: { available: true, owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'native-text' }, runId: 'run-text' } }, 'chat', s)).toBe('text')
    expect(s.text.snapshot()?.messageId).toBe('native-text'); expect(s.generation.snapshot()).toBeUndefined()
    requestCreativeNativeTargetReveal({ id: 'canvas-A', targetId: 'node', source: { available: true, owner: { kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: 'workflow', nodeId: 'node' } } }, 'canvas', s)
    expect(s.text.snapshot()).toBeUndefined()
    expect(requestCreativeNativeTargetReveal({ id: 'chat-A' }, 'chat', s)).toBe('workspace'); expect(s.generation.snapshot()).toBeUndefined()
  })
  it('expires and consumes captured text requests without consuming a newer target', () => {
    const s = new CreativeChatTextRevealStore(), listener = vi.fn(), unsubscribe = s.subscribe(listener)
    s.request('chat-A', 'message-A', 1000); const first = s.snapshot()!
    expect(s.matches(first, 'chat-A', 1001)).toBe(true); expect(s.matches(first, 'chat-B', 1001)).toBe(false)
    expect(s.matches(first, 'chat-A', 121000)).toBe(false); expect(s.matches(first, 'chat-A', 999)).toBe(false)
    s.request('chat-A', 'message-B', 1001); s.consume(first.sequence)
    expect(s.snapshot()?.messageId).toBe('message-B'); expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe(); s.consume(s.snapshot()!.sequence); expect(listener).toHaveBeenCalledTimes(2)
    expect(() => s.request('chat-A', '\u0000bad')).toThrow('target')
  })
  it('reads a real message directly through Main once, with no writes or blind history-page loops', async () => {
    const s = new CreativeChatTextRevealStore(); s.request('chat-A', 'older-message')
    const api = { getChatTextMessage: vi.fn(async () => message('older-message')) }
    expect(await readCreativeChatTextReveal(s.snapshot()!, 'chat-A', api, s)).toEqual(message('older-message'))
    expect(api.getChatTextMessage).toHaveBeenCalledExactlyOnceWith({ workspaceItemId: 'chat-A', messageId: 'older-message' })
    expect(await readCreativeChatTextReveal(s.snapshot()!, 'chat-B', api, s)).toBeUndefined(); expect(api.getChatTextMessage).toHaveBeenCalledTimes(1)
  })
  it('rejects deleted/mismatched responses and ignores a response overtaken by another navigation', async () => {
    const s = new CreativeChatTextRevealStore(); s.request('chat-A', 'message-A')
    for (const response of [undefined, message('message-B'), message('message-A', 'chat-B'), { ...message('message-A'), deletedAt: '2026-11-07' }]) {
      await expect(readCreativeChatTextReveal(s.snapshot()!, 'chat-A', { getChatTextMessage: async () => response }, s)).rejects.toThrow('unavailable')
    }
    let complete!: (message: ChatTextMessage) => void
    const pending = readCreativeChatTextReveal(s.snapshot()!, 'chat-A', { getChatTextMessage: () => new Promise(resolve => { complete = resolve }) }, s)
    s.request('chat-B', 'message-B'); complete(message('message-A'))
    expect(await pending).toBeUndefined(); expect(s.snapshot()?.workspaceItemId).toBe('chat-B')
  })
  it('retains exact older target across newest-page refresh without replacing a dirty message or leaking owner scope', () => {
    const old = message('older'), newest = message('newest'), target = { workspaceItemId: 'chat-A', messageId: 'older' }
    expect(retainRevealedCreativeChatText([old], [newest], target)).toEqual([newest, old])
    const updated = { ...old, revision: 4, text: 'Read latest' }
    expect(retainRevealedCreativeChatText([old], [updated, newest], target)).toEqual([updated, newest])
    expect(retainRevealedCreativeChatText([message('older', 'chat-B')], [newest], target)).toEqual([newest])
    expect(retainRevealedCreativeChatText([{ ...old, deletedAt: 'deleted' }], [newest], target)).toEqual([newest])
  })
  it('matches DOM attributes exactly, refuses hidden owners, and never interpolates target data into a selector', () => {
    const id = 'message-"][data-other="escaped', doc = { activeElement: undefined as unknown }, scroll = vi.fn()
    const target = { getAttribute: () => id, closest: () => null, scrollIntoView: scroll, focus: () => { doc.activeElement = target }, ownerDocument: doc }
    const other = { getAttribute: () => 'wrong', closest: () => null, scrollIntoView: vi.fn(), focus: vi.fn(), ownerDocument: doc }
    const query = vi.fn(() => [other, target]), root = { closest: () => null, querySelectorAll: query }
    const request = { workspaceItemId: 'chat-A', messageId: id, sequence: 1, requestedAt: Date.now() }
    expect(focusCreativeChatTextTarget(root as unknown as HTMLElement, request)).toBe(true)
    expect(query).toHaveBeenCalledWith('[data-message-id]'); expect(scroll).toHaveBeenCalledOnce(); expect(other.focus).not.toHaveBeenCalled()
    expect(focusCreativeChatTextTarget({ ...root, closest: () => ({}) } as unknown as HTMLElement, request)).toBe(false)
    expect(focusCreativeChatTextTarget(root as unknown as HTMLElement, { ...request, messageId: 'missing' })).toBe(false)
  })
})
