import type { CreativeSnapshot } from '../../../../shared/creative/contracts'

export type WorkbenchProjectSnapshotRead = Readonly<{ contextKey: string; snapshot?: CreativeSnapshot; failed: boolean }>

/** Background polls coalesce; navigation and explicit refresh may supersede an older read. */
export function createWorkbenchProjectSnapshotReader() {
  let sequence = 0
  let pending: number | undefined
  let snapshot: CreativeSnapshot | undefined
  return {
    invalidate() { sequence++; pending = undefined },
    async read(contextKey: string, load: () => Promise<CreativeSnapshot>, publish: (read: WorkbenchProjectSnapshotRead) => void, poll = false) {
      if (poll && pending !== undefined) return
      const current = ++sequence
      pending = current
      try {
        const loaded = await load()
        if (current !== sequence) return
        snapshot = loaded
        publish({ contextKey, snapshot, failed: false })
      } catch {
        if (current === sequence) publish({ contextKey, ...(snapshot ? { snapshot } : {}), failed: true })
      } finally {
        if (pending === current) pending = undefined
      }
    },
  }
}
