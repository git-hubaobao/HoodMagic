export class LatestNotificationChannel {
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly deliveredEvents = new Set<string>()

  constructor(private readonly publish: (message: string) => void) {}

  show(message: string, timeoutMs = 0, eventId?: string): void {
    if (eventId && this.deliveredEvents.has(eventId)) return
    if (eventId) {
      this.deliveredEvents.add(eventId)
      if (this.deliveredEvents.size > 128) {
        const oldest = this.deliveredEvents.values().next().value
        if (oldest !== undefined) this.deliveredEvents.delete(oldest)
      }
    }
    this.dispose()
    const generation = this.generation
    this.publish(message)
    if (!message || timeoutMs <= 0) return
    this.timer = setTimeout(() => {
      if (generation !== this.generation) return
      this.timer = undefined
      this.publish('')
    }, timeoutMs)
  }

  dismiss(): void {
    this.dispose()
    this.publish('')
  }

  /** Invalidates even a timer callback already queued before clearTimeout. */
  dispose(): void {
    this.generation += 1
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }
}
