import type { VideoTaskEvent, VideoTaskEventCallback } from '@hoodmagic/video-core'

import { redactSensitiveValue } from './observability/ObservabilityRedaction'

export class TaskEventBus {
  private readonly subscribers = new Set<VideoTaskEventCallback>()

  subscribe(callback: VideoTaskEventCallback): () => void {
    this.subscribers.add(callback)
    return () => {
      this.subscribers.delete(callback)
    }
  }

  emit(event: VideoTaskEvent): void {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event)
      } catch (error) {
        console.error('[video-tool main] task event subscriber failed', redactSensitiveValue(error))
      }
    }
  }
}
