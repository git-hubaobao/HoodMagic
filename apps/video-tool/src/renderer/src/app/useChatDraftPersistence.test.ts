import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatVideoDraft } from '@hoodmagic/storage'
import { useChatDraftPersistence } from './useChatDraftPersistence'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'
import { chatVideoDraftCache } from '../views/generation/ChatVideoDraftCache'

const effects = vi.hoisted(() => ({ setup: [] as (() => void | (() => void))[] }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useEffect: (setup: () => void | (() => void)) => effects.setup.push(setup) }))
let cleanups: (() => void)[] = []
afterEach(() => { cleanups.forEach((cleanup) => cleanup()); cleanups = []; effects.setup = [] })
const draft = (prompt: string) => ({ composer: { videoPrompt: prompt } }) as ChatVideoDraft
function mount(send: ReturnType<typeof vi.fn>) {
  let persist!: ReturnType<typeof useChatDraftPersistence>
  function Harness() { persist = useChatDraftPersistence({ setChatVideoDraft: send } as never, vi.fn(), 'en'); return null }
  renderToStaticMarkup(createElement(Harness))
  cleanups = effects.setup.map((setup) => setup()).filter((cleanup): cleanup is () => void => typeof cleanup === 'function')
  return persist
}

describe('Chat draft leave durability (T03 / AC05-06)', () => {
  it('drops deleted Chat retries and ignores the late in-flight acknowledgement', async () => {
    let finish!: (value: unknown) => void
    const send = vi.fn(() => new Promise((resolve) => { finish = resolve }))
    const persist = mount(send)
    persist('deleted-chat', draft('first'))
    persist('deleted-chat', draft('queued'))
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    chatVideoDraftCache.delete('deleted-chat')
    finish({ composer: { image: { references: [] } } })
    await workspaceLeaveBarrier.prepare('window-close')
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(send).toHaveBeenCalledOnce()
    expect(chatVideoDraftCache.read('deleted-chat')).toBeUndefined()
  })
  it('captures input before asynchronous writes and drains the latest queued edit', async () => {
    const pending: (() => void)[] = []
    const send = vi.fn(() => new Promise<void>((resolve) => pending.push(resolve)))
    const persist = mount(send)
    const first = draft('first')
    persist('chat', first)
    first.composer!.videoPrompt = 'mutated after dispatch'
    persist('chat', draft('latest'))
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenNthCalledWith(1, 'chat', draft('first'))
    let left = false
    const close = workspaceLeaveBarrier.prepare('window-close').then(() => { left = true })
    pending[0]!()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(left).toBe(false)
    expect(send).toHaveBeenLastCalledWith('chat', draft('latest'))
    pending[1]!(); await close
    await workspaceLeaveBarrier.prepare('navigation')
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('waits for a pending write before allowing close', async () => {
    let finish!: () => void
    const send = vi.fn(() => new Promise<void>((resolve) => { finish = resolve }))
    mount(send)('chat', draft('pending'))
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    let left = false
    const close = workspaceLeaveBarrier.prepare('window-close').then(() => { left = true })
    await Promise.resolve(); await Promise.resolve()
    expect(left).toBe(false)
    finish(); await close
    expect(left).toBe(true)
  })

  it('retains a failed draft, blocks a failed retry, and retries it on the next leave', async () => {
    const send = vi.fn().mockRejectedValue(new Error('disk unavailable'))
    mount(send)('chat', draft('keep me'))
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    await expect(workspaceLeaveBarrier.prepare('navigation')).rejects.toThrow('disk unavailable')
    send.mockResolvedValue(undefined)
    await expect(workspaceLeaveBarrier.prepare('window-close')).resolves.toBeUndefined()
    expect(send).toHaveBeenLastCalledWith('chat', draft('keep me'))
  })
})
