import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => void>(),
  showMessageBox: vi.fn(async () => ({ response: 0 })),
}))
vi.mock('electron', () => ({
  BrowserWindow: class {},
  ipcMain: {
    on: (channel: string, listener: (...args: unknown[]) => void) => electron.handlers.set(channel, listener),
  },
  dialog: { showMessageBox: electron.showMessageBox },
}))
class FakeWindow extends EventEmitter {
  isVisible() { return false }
  destroyed = false
  webContents: { id: number; mainFrame: object; send: ReturnType<typeof vi.fn> }
  constructor(id: number) {
    super()
    this.webContents = { id, mainFrame: {}, send: vi.fn() }
  }
  isDestroyed() {
    return this.destroyed
  }
  close() {
    let prevented = false
    this.emit('close', {
      preventDefault() {
        prevented = true
      },
    })
    if (!prevented) {
      this.destroyed = true
      this.emit('closed')
    }
  }
  requestId(): string {
    return [...this.webContents.send.mock.calls]
      .reverse()
      .find((call) => call[0] === 'video-tool:window:request-close')?.[1].requestId as string
  }
  respond(allowed: boolean, frame = this.webContents.mainFrame, requestId = this.requestId()) {
    electron.handlers.get('video-tool:window:close-result')?.(
      { sender: this.webContents, senderFrame: frame },
      { requestId, allowed },
    )
  }
}

beforeEach(() => {
  vi.resetModules()
  electron.handlers.clear()
  electron.showMessageBox.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('native window close save acknowledgement', () => {
  it('only releases a hidden renderer after its own successful save, never after an early return', async () => {
    const { installWindowCloseBarrier, releaseHiddenWindow, registerWindowCloseGuard } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(101)
    const owner = window as unknown as BrowserWindow
    installWindowCloseBarrier(owner)
    const controller = new AbortController()
    const removeGuard = registerWindowCloseGuard(101, async () => true)
    await releaseHiddenWindow(owner, controller.signal)
    expect(window.webContents.send).not.toHaveBeenCalled()
    removeGuard()
    const rejected = releaseHiddenWindow(owner, controller.signal)
    window.respond(false)
    await rejected
    expect(window.destroyed).toBe(false)
    const cancelled = releaseHiddenWindow(owner, controller.signal)
    controller.abort()
    window.respond(true)
    await cancelled
    expect(window.destroyed).toBe(false)
    const confirmed = releaseHiddenWindow(owner, new AbortController().signal)
    window.respond(true)
    await confirmed
    expect(window.destroyed).toBe(true)
  })
  it('keeps a hidden renderer without showing a timeout dialog when drafts cannot be confirmed', async () => {
    vi.useFakeTimers()
    const { installWindowCloseBarrier, releaseHiddenWindow } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(102)
    const owner = window as unknown as BrowserWindow
    installWindowCloseBarrier(owner)
    const attempt = releaseHiddenWindow(owner, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(15000)
    await attempt
    expect(window.destroyed).toBe(false)
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    expect(window.webContents.send).toHaveBeenCalledWith('video-tool:window:close-aborted', { requestId: window.requestId() })
  })
  it('pauses only the owner main-frame matching request for a renderer decision, then rearms ordinary save timeout', async () => {
    vi.useFakeTimers()
    const { installWindowCloseBarrier } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(303)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    window.close()
    const handler = electron.handlers.get('video-tool:window:close-decision-pending')!
    const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame }
    handler({ ...event, senderFrame: {} }, { requestId: window.requestId(), pending: true })
    handler(event, { requestId: 'forged', pending: true })
    expect(vi.getTimerCount()).toBe(1)
    handler(event, { requestId: window.requestId(), pending: true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(window.destroyed).toBe(false)
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    handler(event, { requestId: window.requestId(), pending: false })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(electron.showMessageBox).toHaveBeenCalledOnce()
    expect(window.destroyed).toBe(false)
  })
  it('checks in-App media owner guards after renderer acknowledgement, deduplicates and retains the App on rejection', async () => {
    const { installWindowCloseBarrier, registerWindowCloseGuard } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(304)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    let finish!: (value: boolean) => void
    const guard = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve }))
    const unguard = registerWindowCloseGuard(304, guard)
    window.close(); window.respond(true); window.respond(true)
    await Promise.resolve()
    expect(guard).toHaveBeenCalledTimes(1)
    expect(window.destroyed).toBe(false)
    finish(false)
    for (let i = 0; i < 10; i++) await Promise.resolve()
    expect(window.destroyed).toBe(false)
    expect(window.webContents.send).toHaveBeenCalledWith('video-tool:window:close-aborted', { requestId: window.requestId() })
    unguard()
    window.close(); window.respond(true)
    await Promise.resolve()
    expect(window.destroyed).toBe(true)
  })
  it('does not let a queued timeout from an old request settle a new close', async () => {
    vi.useFakeTimers()
    const timers = vi.spyOn(globalThis, 'setTimeout')
    const { installWindowCloseBarrier } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(901)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    window.close()
    const oldTimeout = timers.mock.calls.at(-1)![0] as () => void
    window.respond(false)
    await Promise.resolve()
    window.close()
    const current = window.requestId()
    oldTimeout()
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    window.respond(true, window.webContents.mainFrame, current)
    await Promise.resolve()
    expect(window.destroyed).toBe(true)
    timers.mockRestore()
  })
  it('keeps parent and editor open when an owned native editor rejects closing', async () => {
    const { installWindowCloseBarrier } = await import('./ElectronWindowCloseBarrier')
    const parent = new FakeWindow(101),
      editor = new FakeWindow(102)
    installWindowCloseBarrier(parent as unknown as BrowserWindow)
    installWindowCloseBarrier(editor as unknown as BrowserWindow, { ownerId: 101, nativePrepare: async () => false })
    parent.close()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect(parent.destroyed || editor.destroyed).toBe(false)
    expect(parent.webContents.send).toHaveBeenCalledWith('video-tool:window:close-aborted', {
      requestId: expect.any(String),
    })
    expect(parent.webContents.send.mock.calls.some((call) => call[0] === 'video-tool:window:request-close')).toBe(false)
  })
  it('deduplicates a native close decision across parent closure and global quit', async () => {
    const { installWindowCloseBarrier, prepareAllWindowsForClose } = await import('./ElectronWindowCloseBarrier')
    const parent = new FakeWindow(201),
      editor = new FakeWindow(202)
    const prepare = vi.fn(async () => true)
    installWindowCloseBarrier(parent as unknown as BrowserWindow)
    installWindowCloseBarrier(editor as unknown as BrowserWindow, { ownerId: 201, nativePrepare: prepare })
    const pending = prepareAllWindowsForClose()
    for (let i = 0; i < 5; i++) await Promise.resolve()
    parent.respond(true)
    await expect(pending).resolves.toBe(true)
    expect(prepare).toHaveBeenCalledTimes(1)
    parent.close()
    editor.close()
    expect(parent.destroyed && editor.destroyed).toBe(true)
  })
  it('pauses timeout for a native user decision and resumes it after the decision', async () => {
    vi.useFakeTimers()
    const { installWindowCloseBarrier, withWindowCloseDecision } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(88)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    window.close()
    let finish!: () => void
    const decision = withWindowCloseDecision(
      window as unknown as BrowserWindow,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    await vi.advanceTimersByTimeAsync(60_000)
    expect(electron.showMessageBox).not.toHaveBeenCalled()
    expect(window.destroyed).toBe(false)
    finish()
    await decision
    await vi.advanceTimersByTimeAsync(15_000)
    expect(electron.showMessageBox).toHaveBeenCalledOnce()
    window.close()
    window.respond(true)
    await Promise.resolve()
  })
  it('closes only after the owning main frame acknowledges the exact request', async () => {
    const { installWindowCloseBarrier } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(1)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    window.close()
    expect(window.destroyed).toBe(false)
    window.respond(true, {})
    window.respond(true, window.webContents.mainFrame, 'forged-request')
    await Promise.resolve()
    expect(window.destroyed).toBe(false)
    window.respond(true)
    await Promise.resolve()
    expect(window.destroyed).toBe(true)
  })
  it('keeps the window open after rejection and allows a later save-and-close', async () => {
    const { installWindowCloseBarrier } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(2)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    window.close()
    window.respond(false)
    await Promise.resolve()
    expect(window.destroyed).toBe(false)
    expect(window.webContents.send).toHaveBeenCalledWith('video-tool:window:close-aborted', {
      requestId: window.requestId(),
    })
    window.close()
    window.respond(true)
    await Promise.resolve()
    expect(window.destroyed).toBe(true)
  })
  it('does not force-close a timed-out renderer', async () => {
    vi.useFakeTimers()
    const { installWindowCloseBarrier } = await import('./ElectronWindowCloseBarrier')
    const window = new FakeWindow(3)
    installWindowCloseBarrier(window as unknown as BrowserWindow)
    window.close()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(window.destroyed).toBe(false)
    expect(electron.showMessageBox).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('requires all windows to save before allowing global shutdown', async () => {
    const { installWindowCloseBarrier, prepareAllWindowsForClose } = await import('./ElectronWindowCloseBarrier')
    const first = new FakeWindow(4),
      second = new FakeWindow(5)
    installWindowCloseBarrier(first as unknown as BrowserWindow)
    installWindowCloseBarrier(second as unknown as BrowserWindow)
    const pending = prepareAllWindowsForClose()
    first.respond(true)
    second.respond(false)
    await expect(pending).resolves.toBe(false)
    expect(first.destroyed || second.destroyed).toBe(false)
    const retry = prepareAllWindowsForClose()
    first.respond(true)
    second.respond(true)
    await expect(retry).resolves.toBe(true)
    first.close()
    second.close()
    expect(first.destroyed && second.destroyed).toBe(true)
  })
})
