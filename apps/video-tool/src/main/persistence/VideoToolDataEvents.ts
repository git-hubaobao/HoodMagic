type Listener = (dataPath: string) => void
const listeners = new Set<Listener>()

/** Only the identity of a committed document is emitted. No credentials or catalog payloads. */
export function subscribeVideoToolDataCommitted(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function publishVideoToolDataCommitted(dataPath: string): void {
  for (const listener of listeners) {
    try { listener(dataPath) } catch { console.warn('[data store] committed-data observer failed') }
  }
}
