import { spawn, type ChildProcess } from 'node:child_process'
import type { BrowserWindow, Rectangle } from 'electron'
import { releaseHiddenWindow } from '../security/ElectronWindowCloseBarrier'

// Only the application window participates, never a preview or offscreen renderer.
let owner: BrowserWindow | undefined
let active: { key: string; child: ChildProcess; presented: boolean; ready: Promise<void> } | undefined
const managed = process.argv.includes('--hoodmagic-window-handoff')
let waiting = managed
let recreate: (() => Promise<void>) | undefined

export function registerProjectWindowRestore(create: () => Promise<void>) { recreate = create }
export function hasPresentedProject() { return !!active?.presented }

export function bindProjectWindow(window: BrowserWindow) {
  owner = window
  window.once('closed', () => { if (owner === window) owner = undefined })
}

export function focusProjectWindow() {
  if (active?.presented) {
    if (active.child.connected) active.child.send('focus', () => {})
    return
  }
  if (!owner || owner.isDestroyed() || waiting) return
  if (owner.isMinimized()) owner.restore()
  owner.show()
  owner.focus()
}

export function isWaitingForParent() { return waiting }

// Called after the initial project checkpoint and renderer navigation have succeeded.
export function projectWindowReady(quit: () => void) {
  if (!managed) return
  if (!process.connected || !process.send) return quit()
  process.once('disconnect', () => { if (waiting) quit() })
  process.on('message', (message: { type?: string; bounds: Rectangle; maximized: boolean } | string) => {
    if (message === 'focus') return focusProjectWindow()
    if (typeof message !== 'object' || message?.type !== 'present' || !waiting || !owner || owner.isDestroyed()) return
    owner.setBounds(message.bounds)
    waiting = false
    if (message.maximized) owner.maximize()
    focusProjectWindow()
    if (!owner.isVisible()) return quit()
    process.send?.('shown', undefined, undefined, error => { if (error) quit() })
  })
  process.send('ready', undefined, undefined, (error) => { if (error && waiting) quit() })
}

export async function presentProject(key: string, args: string[]) {
  const window = owner
  if (!window || window.isDestroyed()) throw new Error('Application window unavailable.')
  if (active) {
    if (active.key !== key) throw new Error('Another project is already opening.')
    await active.ready
    focusProjectWindow()
    return
  }
  const child = spawn(process.execPath, [...args, '--hoodmagic-window-handoff'], {
    // SW_HIDE suppresses the first explicit show() on Windows. BrowserWindow starts hidden.
    windowsHide: false, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const ready = new Promise<void>((resolve, reject) => {
    const lifetime = new AbortController()
    const restore = () => {
      if (active?.child !== child) return
      const hidden = active.presented
      lifetime.abort()
      active = undefined
      if (!hidden) return
      if (!window.isDestroyed()) focusProjectWindow()
      else if (recreate) void recreate()
    }
    const fail = () => {
      clearTimeout(timeout)
      child.off('message', receive)
      if (child.connected) child.disconnect()
      restore()
      reject(new Error('The project window could not confirm its initial checkpoint.'))
    }
    const receive = (message: unknown) => {
      if (active?.child !== child || window.isDestroyed()) return fail()
      if (message === 'ready' && !active.presented) {
        const bounds = window.getNormalBounds()
        const maximized = window.isMaximized()
        active.presented = true
        window.hide()
        child.send({ type: 'present', bounds, maximized }, error => { if (error) fail() })
      } else if (message === 'shown' && active.presented) {
        clearTimeout(timeout)
        child.off('message', receive)
        child.off('error', fail)
        child.off('exit', fail)
        child.once('exit', restore)
        resolve()
        // The caller can be inside navigateWorkspace, which the close barrier
        // flushes. Let the launch IPC finish before asking for draft saves.
        if (recreate) setImmediate(() => {
          void releaseHiddenWindow(window, lifetime.signal).catch(() => {
            console.warn('[project] Kept the previous window because release was not confirmed.')
          })
        })
      }
    }
    const timeout = setTimeout(fail, 60_000)
    child.once('error', fail)
    child.once('exit', fail)
    child.on('message', receive)
  })
  active = { key, child, presented: false, ready }
  await ready
}
