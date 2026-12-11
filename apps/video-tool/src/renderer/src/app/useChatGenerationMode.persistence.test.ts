import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useChatGenerationMode } from './useChatGenerationMode'
import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'

const effects = vi.hoisted(() => ({ setup: [] as (() => void | (() => void))[] }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useEffect: (setup: () => void | (() => void)) => effects.setup.push(setup) }))
let cleanups: (() => void)[] = []
afterEach(() => { cleanups.forEach((cleanup) => cleanup()); cleanups = []; effects.setup = [] })
function mount(send: ReturnType<typeof vi.fn>) {
  let mode!: ReturnType<typeof useChatGenerationMode>
  function Harness() { mode = useChatGenerationMode({ setChatGenerationMode: send } as never, vi.fn(), 'en'); return null }
  renderToStaticMarkup(createElement(Harness))
  cleanups = effects.setup.map((setup) => setup()).filter((cleanup): cleanup is () => void => typeof cleanup === 'function')
  return mode
}

describe('Chat mode leave durability (T03 / AC05-06)', () => {
  it('waits for the latest queued mode before allowing close', async () => {
    const pending: (() => void)[] = []
    const send = vi.fn(() => new Promise<void>((resolve) => pending.push(resolve)))
    const mode = mount(send)
    mode.select('chat', 'image'); mode.select('chat', 'audio')
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    let left = false
    const close = workspaceLeaveBarrier.prepare('window-close').then(() => { left = true })
    await Promise.resolve(); await Promise.resolve()
    expect(left).toBe(false)
    pending[0]!()
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send).toHaveBeenLastCalledWith('chat', 'audio')
    expect(left).toBe(false)
    pending[1]!(); await close
    await workspaceLeaveBarrier.prepare('navigation')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('blocks on storage failure and retries the latest mode on the next leave', async () => {
    const send = vi.fn().mockRejectedValue(new Error('disk unavailable'))
    const mode = mount(send)
    mode.select('chat', 'image'); mode.select('chat', 'audio')
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    await expect(workspaceLeaveBarrier.prepare('navigation')).rejects.toThrow('disk unavailable')
    send.mockResolvedValue(undefined)
    await expect(workspaceLeaveBarrier.prepare('window-close')).resolves.toBeUndefined()
    expect(send).toHaveBeenLastCalledWith('chat', 'audio')
  })
})
