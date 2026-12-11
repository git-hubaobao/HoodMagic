import { describe, expect, it, vi } from 'vitest'
import { STORYBOARD_IPC, STORYBOARD_CHANGED } from '../../../shared/ipc/storyboard'
import { registerStoryboardIpc, storyboardWireError } from './registerStoryboardIpc'
import type { StoryboardRuntime } from './StoryboardRuntime'

function fixture() {
  const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>(), send = vi.fn(), removeHandler = vi.fn()
  let change: (event: unknown) => void = () => {}
  const api = {
    ...Object.fromEntries(Object.keys(STORYBOARD_IPC).map(method => [method, vi.fn(async (input: unknown) => input)])) as Record<keyof typeof STORYBOARD_IPC, ReturnType<typeof vi.fn<(input: unknown) => Promise<unknown>>>>,
    onStoryboardChanged: vi.fn((listener: (event: unknown) => void) => { change = listener; return vi.fn() }),
    onStoryboardGenerationChanged: vi.fn(() => vi.fn()),
  }
  const runtime = { api, initialize: vi.fn(async () => {}) } as unknown as StoryboardRuntime
  const sender = { id: 1, mainFrame: {}, isDestroyed: () => false, send }
  let trusted = true
  const registration = registerStoryboardIpc({ handle: (channel, listener) => { handlers.set(channel, (...args: unknown[]) => listener(args[0] as Parameters<typeof listener>[0], args[1], ...args.slice(2))) }, removeHandler }, () => runtime, () => trusted)
  return { handlers, api, sender, send, removeHandler, registration, change: (e: unknown) => change(e), deny: () => { trusted = false } }
}
describe('Storyboard trusted named IPC', () => {
  it('registers exactly the typed channels and disposes every handler', () => {
    const f = fixture()
    expect([...f.handlers.keys()]).toEqual(Object.values(STORYBOARD_IPC))
    f.registration.dispose()
    expect(f.removeHandler).toHaveBeenCalledTimes(Object.keys(STORYBOARD_IPC).length)
  })
  it('refuses untrusted senders before executing an action', async () => {
    const f = fixture(); f.deny()
    await expect(f.handlers.get(STORYBOARD_IPC.createStoryboardBook)!({ sender: f.sender }, {})).rejects.toThrow('Untrusted')
    expect(f.api.createStoryboardBook).not.toHaveBeenCalled()
  })
  it('rejects missing and extra payloads without invoking a method', async () => {
    const f = fixture(), handler = f.handlers.get(STORYBOARD_IPC.createStoryboardBook)!
    expect(await handler({ sender: f.sender }, undefined)).toMatchObject({ ok: false })
    expect(await handler({ sender: f.sender }, {}, 'extra')).toMatchObject({ ok: false })
    expect(f.api.createStoryboardBook).not.toHaveBeenCalled()
  })
  it('publishes only to still trusted live renderers', async () => {
    const f = fixture()
    expect(await f.handlers.get(STORYBOARD_IPC.getStoryboardBook)!({ sender: f.sender }, 'book')).toEqual({ ok: true, value: 'book' })
    f.change({ bookId: 'book' }); expect(f.send).toHaveBeenCalledWith(STORYBOARD_CHANGED, { bookId: 'book' })
    f.deny(); f.change({ bookId: 'book' }); expect(f.send).toHaveBeenCalledTimes(1)
  })
  it('never exposes exception text, paths, credentials or upstream errors', () => {
    expect(storyboardWireError(new Error('C:/private Bearer secret'))).toEqual({ code: 'storyboard_operation_failed', retryable: true })
    expect(storyboardWireError({ code: 'https://private/key' }).code).toBe('storyboard_operation_failed')
    expect(storyboardWireError({ code: 'storyboard_revision_conflict' })).toEqual({ code: 'storyboard_revision_conflict', retryable: false })
  })
})
