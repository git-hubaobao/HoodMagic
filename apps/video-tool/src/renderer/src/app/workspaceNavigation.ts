import { workspaceLeaveBarrier } from './WorkspaceLeaveBarrier'

let tail: Promise<unknown> = Promise.resolve()
let pending = 0
let stage: HTMLElement | null = null
let wasInert = false
const nextFrame = () => typeof requestAnimationFrame === 'function' ? new Promise<void>((resolve) => requestAnimationFrame(() => resolve())) : Promise.resolve()

/** Navigation is serialized; the editable surface stays inert until its owning write completes. */
export function navigateWorkspace<T>(operation: () => Promise<T> | T): Promise<T> {
  if (pending++ === 0 && typeof document !== 'undefined') {
    stage = document.querySelector<HTMLElement>('.view-stage')
    wasInert = stage?.inert ?? false
    if (stage) stage.inert = true
  }
  const result = tail.catch(() => {}).then(async () => {
    await workspaceLeaveBarrier.prepare('workspace')
    const value = await operation()
    await nextFrame()
    return value
  })
  tail = result
  void result.finally(() => {
    pending -= 1
    if (!pending) { if (stage?.isConnected) stage.inert = wasInert; stage = null }
  }).catch(() => {})
  return result
}

/** Await before acquiring the close barrier, not from a barrier participant. */
export async function flushWorkspaceNavigation(): Promise<void> { await tail.catch(() => {}) }
