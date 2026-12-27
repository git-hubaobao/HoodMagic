import { randomUUID } from 'node:crypto'
import { type BrowserWindow, dialog, ipcMain } from 'electron'
import { WINDOW_LIFECYCLE_CHANNELS } from '../../shared/ipc/windowLifecycle'

type Entry = {
  window: BrowserWindow
  approved: boolean
  releasing?: boolean
  decisionDepth: number
  nativePrepare?: () => Promise<boolean>
  ownerId?: number
  lastRequestId?: string
  rendererDecisionRequestId?: string
  pending?: { id: string; promise: Promise<boolean>; settle(allowed: boolean): void; pause(): void; arm(): void; checking?: boolean }
}
const entries = new Map<number, Entry>()
const ownerGuards = new Map<number, Set<() => Promise<boolean>>>()
let installed = false

/** Business sessions in the main renderer participate after its ordinary leave/save barrier. */
export function registerWindowCloseGuard(ownerId: number, guard: () => Promise<boolean>): () => void {
  const guards = ownerGuards.get(ownerId) ?? new Set<() => Promise<boolean>>()
  guards.add(guard); ownerGuards.set(ownerId, guards)
  return () => {
    guards.delete(guard)
    if (!guards.size) ownerGuards.delete(ownerId)
  }
}

function resume(entry: Entry): void {
  entry.approved = false
  if (!entry.window.isDestroyed())
    entry.window.webContents.send(
      WINDOW_LIFECYCLE_CHANNELS.closeAborted,
      entry.lastRequestId ? { requestId: entry.lastRequestId } : undefined,
    )
}
function request(entry: Entry): Promise<boolean> {
  if (entry.window.isDestroyed() || entry.approved) return Promise.resolve(true)
  if (entry.pending) return entry.pending.promise
  const id = randomUUID()
  entry.lastRequestId = id
  let settlePromise!: (allowed: boolean) => void
  const promise = new Promise<boolean>((resolve) => {
    settlePromise = resolve
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const pause = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const arm = () => {
    pause()
    if (entry.decisionDepth > 0 || entry.rendererDecisionRequestId === id) return
    timer = setTimeout(() => {
      if (entry.pending?.id !== id) return
      entry.pending?.settle(false)
      if (!entry.window.isDestroyed() && !entry.releasing)
        void dialog.showMessageBox(entry.window, {
          type: 'warning',
          title: 'HoodMagic',
          buttons: ['保留窗口 / Keep open'],
          message:
            '暂时无法确认草稿已保存。窗口已保留。\nCould not confirm that drafts are saved. The window remains open.',
        })
    }, 15_000)
  }
  const settle = (allowed: boolean) => {
    if (entry.pending?.id !== id) return
    clearTimeout(timer)
    delete entry.pending
    delete entry.rendererDecisionRequestId
    if (!allowed) resume(entry)
    settlePromise(allowed)
  }
  entry.pending = { id, promise, settle, pause, arm }
  if (entry.nativePrepare) {
    void entry.nativePrepare().then(settle, () => settle(false))
  } else {
    // Parent closure checks its auxiliary editors while their Main services are still alive.
    const owned = [...entries.values()].filter((child) => child.ownerId === entry.window.webContents.id)
    if (!owned.length) {
      arm()
      entry.window.webContents.send(WINDOW_LIFECYCLE_CHANNELS.requestClose, { requestId: id })
      return promise
    }
    void Promise.all(owned.map(request)).then(
      (allowed) => {
        if (allowed.some((value) => !value)) {
          settle(false)
          return
        }
        if (!entry.pending || entry.window.isDestroyed()) {
          settle(true)
          return
        }
        arm()
        entry.window.webContents.send(WINDOW_LIFECYCLE_CHANNELS.requestClose, { requestId: id })
      },
      () => settle(false),
    )
  }
  return promise
}

export function installWindowCloseBarrier(
  window: BrowserWindow,
  options?: { nativePrepare: () => Promise<boolean>; ownerId: number },
): void {
  if (!installed) {
    installed = true
    ipcMain.on(WINDOW_LIFECYCLE_CHANNELS.decisionPending, (event, value: unknown) => {
      const entry = entries.get(event.sender.id)
      if (!entry || event.senderFrame !== event.sender.mainFrame ||
        !value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(key => key !== 'requestId' && key !== 'pending') ||
        !('requestId' in value) || !('pending' in value) || typeof value.pending !== 'boolean' ||
        typeof value.requestId !== 'string' || entry.pending?.id !== value.requestId) return
      if (value.pending) {
        if (entry.releasing) { entry.pending.settle(false); return }
        entry.rendererDecisionRequestId = value.requestId
        entry.pending.pause()
      } else {
        delete entry.rendererDecisionRequestId
        entry.pending.arm()
      }
    })
    ipcMain.on(WINDOW_LIFECYCLE_CHANNELS.closeResult, (event, value: unknown) => {
      const entry = entries.get(event.sender.id)
      if (
        !entry ||
        event.senderFrame !== event.sender.mainFrame ||
        !value ||
        typeof value !== 'object' ||
        !('requestId' in value) ||
        !('allowed' in value)
      )
        return
      if (typeof value.allowed !== 'boolean' || entry.pending?.id !== value.requestId) return
      if (!value.allowed) { entry.pending?.settle(false); return }
      const pending = entry.pending
      if (!pending) return
      const guards = [...(ownerGuards.get(event.sender.id) ?? [])]
      if (!guards.length) { pending.settle(true); return }
      if (pending.checking) return
      pending.checking = true
      // Renderer acknowledgement is not enough when its editor was unmounted or
      // an explicit annotation save is still pending. Fail closed on a guard error.
      void withWindowCloseDecision(entry.window, async () =>
        (await Promise.all(guards.map(guard => guard()))).every(Boolean),
      ).then(allowed => {
        if (entry.pending === pending) pending.settle(allowed)
      }, () => {
        if (entry.pending === pending) pending.settle(false)
      })
    })
  }
  const entry: Entry = { window, approved: false, decisionDepth: 0, ...options }
  const senderId = window.webContents.id
  entries.set(senderId, entry)
  window.on('close', (event) => {
    if (entry.approved) return
    event.preventDefault()
    void request(entry).then((allowed) => {
      if (!allowed || window.isDestroyed()) return
      entry.approved = true
      window.close()
    })
  })
  window.on('closed', () => {
    entry.pending?.settle(true)
    entries.delete(senderId)
    ownerGuards.delete(senderId)
  })
}

/** Native user decisions have no deadline; only the subsequent save acknowledgement does. */
export async function withWindowCloseDecision<T>(window: BrowserWindow, decision: () => Promise<T>): Promise<T> {
  const entry = entries.get(window.webContents.id)
  if (!entry) return decision()
  entry.decisionDepth += 1
  entry.pending?.pause()
  try {
    return await decision()
  } finally {
    entry.decisionDepth -= 1
    entry.pending?.arm()
  }
}

/** Called before runtime disposal, while IPC and document repositories still work. */
export async function prepareAllWindowsForClose(): Promise<boolean> {
  const active = [...entries.values()].filter((entry) => !entry.window.isDestroyed())
  const results = await Promise.all(active.map(request))
  if (results.some((allowed) => !allowed)) {
    active.forEach(resume)
    return false
  }
  active.forEach((entry) => {
    entry.approved = true
  })
  return true
}

/** A hidden project must never bypass the regular draft and native editor checks.
 * If another editor owns state or the user returns early, keep the original UI. */
export async function releaseHiddenWindow(window: BrowserWindow, signal: AbortSignal): Promise<void> {
  if (signal.aborted || window.isDestroyed() || window.isVisible() || entries.size !== 1) return
  const entry = entries.get(window.webContents.id)
  if (!entry || entry.pending || entry.approved || entry.decisionDepth || ownerGuards.get(window.webContents.id)?.size) return
  const abort = () => entry.pending?.settle(false)
  signal.addEventListener('abort', abort, { once: true })
  entry.releasing = true
  try {
    if (!await request(entry) || window.isDestroyed()) return
    if (signal.aborted || window.isVisible() || entries.size !== 1 || ownerGuards.get(window.webContents.id)?.size) {
      resume(entry)
      return
    }
    entry.approved = true
    window.close()
  } finally {
    delete entry.releasing
    signal.removeEventListener('abort', abort)
  }
}
