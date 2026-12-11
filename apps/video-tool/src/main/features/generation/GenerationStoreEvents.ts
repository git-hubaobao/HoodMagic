import type { PersistedGenerationRunEvent } from '@hoodmagic/generation-core'

import { redactSensitiveValue } from '../../observability/ObservabilityRedaction'

export type PersistedGenerationEventListener = (event: PersistedGenerationRunEvent) => void

const listeners = new Set<PersistedGenerationEventListener>()

export const subscribePersistedGenerationEvents = (listener: PersistedGenerationEventListener): (() => void) => {
  listeners.add(listener)
  let subscribed = true
  return () => {
    if (!subscribed) return
    subscribed = false
    listeners.delete(listener)
  }
}

export const publishPersistedGenerationEvents = (events: readonly PersistedGenerationRunEvent[]): void => {
  for (const event of events) {
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (error) {
        console.error('[generation store] persisted event observer failed', redactSensitiveValue(error))
      }
    }
  }
}
