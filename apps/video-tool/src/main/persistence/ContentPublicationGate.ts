import { AsyncLocalStorage } from 'node:async_hooks'
import { resolve } from 'node:path'

type Lease = { active: boolean }
const context = new AsyncLocalStorage<Map<string, Lease>>()
const tails = new Map<string, Promise<unknown>>()

/** Prevent a GC sweep from racing a newly published draft/library/import reference. */
export function withContentPublication<T>(dataDirectory: string, operation: () => Promise<T> | T): Promise<T> {
  const key = resolve(dataDirectory)
  if (context.getStore()?.get(key)?.active) return Promise.resolve().then(operation)
  const previous = tails.get(key) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(() => {
    const lease = { active: true }
    const ownership = new Map(context.getStore())
    ownership.set(key, lease)
    return context.run(ownership, async () => {
      try { return await operation() } finally { lease.active = false }
    })
  })
  tails.set(key, next)
  void next.finally(() => { if (tails.get(key) === next) tails.delete(key) }).catch(() => {})
  return next
}
