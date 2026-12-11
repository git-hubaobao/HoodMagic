import { type CanvasAnnotationHistoryEvent, isCanvasAnnotationHistoryEvent } from './canvasAnnotationHistory'

const key = 'hoodmagic.video-annotation-history.v1'
/** Only an inbox and consumed receipts. Main is the authority for all saved documents. */
export class CanvasAnnotationEventJournal {
  private pendingEvents = new Map<string, CanvasAnnotationHistoryEvent>()
  private consumed = new Set<string>()
  constructor(private storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    try {
      const text = storage?.getItem(key)
      if (!text || text.length > 8_000_000) return
      const value = JSON.parse(text)
      for (const id of value.consumed ?? []) if (typeof id === 'string') this.consumed.add(id)
      for (const event of value.pending ?? [])
        if (isCanvasAnnotationHistoryEvent(event) && !this.consumed.has(event.receipt.operationId))
          this.pendingEvents.set(event.receipt.operationId, event)
    } catch {
      /* Corrupt optional history cannot change the authoritative graph. */
    }
  }
  record(event: CanvasAnnotationHistoryEvent) {
    if (!isCanvasAnnotationHistoryEvent(event) || this.consumed.has(event.receipt.operationId)) return
    this.pendingEvents.set(event.receipt.operationId, structuredClone(event))
    this.persist()
  }
  pending(workflowId: string) {
    return [...this.pendingEvents.values()]
      .filter((event) => event.workflow.id === workflowId)
      .sort((a, b) => a.workflow.revision - b.workflow.revision)
  }
  hasConsumed(id: string) {
    return this.consumed.has(id)
  }
  consume(ids: readonly string[]) {
    for (const id of ids) {
      this.pendingEvents.delete(id)
      this.consumed.add(id)
    }
    this.persist()
  }
  private persist() {
    try {
      this.storage?.setItem(
        key,
        JSON.stringify({ pending: [...this.pendingEvents.values()], consumed: [...this.consumed] }),
      )
    } catch {
      /* Main can replay pending receipts. */
    }
  }
}
let shared: CanvasAnnotationEventJournal | undefined
export function getCanvasAnnotationEventJournal() {
  if (!shared) {
    let storage: Storage | undefined
    try {
      if (typeof window !== 'undefined') storage = window.localStorage
    } catch {}
    shared = new CanvasAnnotationEventJournal(storage)
  }
  return shared
}
