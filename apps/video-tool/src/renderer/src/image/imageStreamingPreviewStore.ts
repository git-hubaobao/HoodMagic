import { sanitizeImageTaskStreamPreview, type ImageTaskEvent, type ImageTaskOrigin, type ImageTaskStreamPreview } from '@hoodmagic/image-core'

export type ImagePreviewSelector = Readonly<{ taskId: string }> | Readonly<{ workflowId: string; nodeId: string; runId: string }>
type Entry = { preview: ImageTaskStreamPreview; origin: ImageTaskOrigin; expiresAt: number }
const terminal = new Set(['succeeded','failed','cancelled','submission_unknown','deleted'])
/** Process-memory only. Never connected to persistence, artifact creation or project export. */
export class ImageStreamingPreviewStore {
  private readonly entries = new Map<string, Entry>()
  private readonly settled = new Set<string>()
  private readonly listeners = new Set<() => void>()
  constructor(private readonly now: () => number = Date.now) {}
  subscribe = (callback: () => void): (() => void) => { this.listeners.add(callback); return () => { this.listeners.delete(callback) } }
  private notify() { for (const listener of this.listeners) listener() }
  accept = (event: ImageTaskEvent): void => {
    if (!event?.task?.id || typeof event.task.id !== 'string') return
    const id = event.task.id
    if (terminal.has(event.type) || terminal.has(event.task.status)) {
      const changed = this.entries.delete(id)
      this.settled.add(id)
      while (this.settled.size > 128) this.settled.delete(this.settled.values().next().value!)
      if (changed) this.notify()
      return
    }
    if (event.type !== 'preview' || event.task.status !== 'running' || this.settled.has(id)) return
    let preview: ImageTaskStreamPreview
    try { preview = sanitizeImageTaskStreamPreview(event.preview) } catch { return }
    const previous = this.entries.get(id)
    if (previous && previous.preview.sequence >= preview.sequence) return
    const origin = event.task.request.origin
    if (origin.kind !== 'chat' && origin.kind !== 'workflow') return
    this.entries.delete(id)
    this.entries.set(id, { preview, origin: { ...origin }, expiresAt: this.now() + 120_000 })
    while (this.entries.size > 16) this.entries.delete(this.entries.keys().next().value!)
    this.notify()
  }
  get = (selector: ImagePreviewSelector): ImageTaskStreamPreview | undefined => {
    if ('taskId' in selector) { const entry = this.entries.get(selector.taskId); return entry && entry.expiresAt > this.now() ? entry.preview : undefined }
    for (const entry of this.entries.values()) {
      const origin = entry.origin
      if (entry.expiresAt > this.now() && origin.kind === 'workflow' && origin.workflowId === selector.workflowId && origin.nodeId === selector.nodeId && origin.runId === selector.runId) return entry.preview
    }
    return undefined
  }
  expire = (): void => { let changed = false; for (const [id, entry] of this.entries) if (entry.expiresAt <= this.now()) { this.entries.delete(id); changed = true } if (changed) this.notify() }
  clear = (): void => { this.entries.clear(); this.settled.clear(); this.notify() }
}
