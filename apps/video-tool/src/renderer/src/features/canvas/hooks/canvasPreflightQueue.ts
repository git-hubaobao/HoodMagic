type PendingPreflight = Readonly<{
  owner: symbol
  priority: 'background' | 'event'
  run: () => Promise<unknown>
}>

/**
 * Pending work is replaceable, but an admitted IPC owns its slot until it
 * settles. No timeout, cleanup or newer revision can pretend it was aborted.
 */
export const createCanvasPreflightQueue = (concurrency = 4) => {
  const pending = new Map<string, PendingPreflight>()
  const activeKeys = new Set<string>()
  let preferEvent = true

  const pump = () => {
    while (activeKeys.size < concurrency) {
      let background: [string, PendingPreflight] | undefined
      let event: [string, PendingPreflight] | undefined
      for (const entry of pending) {
        if (activeKeys.has(entry[0])) continue
        if (entry[1].priority === 'event') event ??= entry
        else background ??= entry
        if (background && event) break
      }
      const next = preferEvent ? (event ?? background) : (background ?? event)
      if (!next) return
      // Changed rows get an early turn without starving the untouched backlog.
      if (background && event) preferEvent = !preferEvent
      const [key, task] = next
      pending.delete(key)
      activeKeys.add(key)
      const release = () => {
        activeKeys.delete(key)
        pump()
      }
      void Promise.resolve().then(task.run).then(release, release)
    }
  }

  return {
    enqueue(
      key: string,
      owner: symbol,
      run: PendingPreflight['run'],
      priority: PendingPreflight['priority'] = 'background',
    ) {
      pending.set(key, { owner, priority, run })
      pump()
    },
    cancel(owner: symbol) {
      for (const [key, task] of pending) {
        if (task.owner === owner) pending.delete(key)
      }
    },
  }
}
