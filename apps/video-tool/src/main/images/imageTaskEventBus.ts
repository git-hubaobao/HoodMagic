import { sanitizeImageTaskStreamPreview, type ImageTaskEvent } from '@hoodmagic/image-core'
import { sanitizeImageTask } from '@hoodmagic/storage'

export type ImageTaskEventCallback = (event: ImageTaskEvent) => void

const validEventTypes = new Set<ImageTaskEvent['type']>([
  'preview',
  'created',
  'updated',
  'submission_unknown',
  'succeeded',
  'failed',
  'cancelled',
  'deleted',
])

export class ImageTaskEventBus {
  private readonly callbacks = new Set<ImageTaskEventCallback>()

  subscribe(callback: ImageTaskEventCallback): () => void {
    if (typeof callback !== 'function') {
      throw new TypeError('Image task event callback must be a function.')
    }
    this.callbacks.add(callback)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      this.callbacks.delete(callback)
    }
  }

  emit(event: ImageTaskEvent): void {
    if (!event || typeof event !== 'object' || !validEventTypes.has(event.type)) {
      throw new TypeError('Image task event type is invalid.')
    }
    const task = sanitizeImageTask(event.task)
    if (!task) {
      throw new TypeError('Image task event task is invalid.')
    }
    if (event.type === 'preview' && task.status !== 'running') throw new TypeError('Only running image tasks may preview.')
    const safeEvent: ImageTaskEvent = { type: event.type, task, ...(event.type === 'preview' ? { preview: sanitizeImageTaskStreamPreview(event.preview) } : {}) }
    for (const callback of this.callbacks) {
      try {
        callback(structuredClone(safeEvent))
      } catch {
        // Subscriber isolation is intentional. Event/error data must not be logged here.
      }
    }
  }
}
