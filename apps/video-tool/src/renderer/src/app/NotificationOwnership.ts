import { LatestNotificationChannel } from './LatestNotificationChannel'

export type NotificationSource =
  | Readonly<{ kind: 'app' }>
  | Readonly<{ kind: 'canvas' | 'workspace'; itemId: string; sessionId: string }>
  | Readonly<{ kind: 'modal'; instanceId: string }>

export type OwnedNotification = Readonly<{
  id: string
  source: NotificationSource
  operationId: string
  message: string
  error: boolean
  kind: 'info' | 'success' | 'error'
}>

export const appNotificationSource: NotificationSource = Object.freeze({ kind: 'app' })

export function notificationSourceKey(source: NotificationSource): string {
  if (source.kind === 'app') return 'app'
  if (source.kind === 'modal') return JSON.stringify(['modal', source.instanceId])
  return JSON.stringify([source.kind, source.itemId, source.sessionId])
}

export type NotificationCallbacks = Readonly<{
  showToast(message: string, eventId?: string, kind?: 'info' | 'success'): void
  showError(message: string, eventId?: string): void
  /** Capture before starting work. Its success cannot dismiss a later failure. */
  captureErrorDismissal(resolvedMessages?: readonly string[]): () => void
}>

type Channel = {
  value: OwnedNotification | undefined
  pending: OwnedNotification | undefined
  channel: LatestNotificationChannel
}

/** The existing timer/deduplication channel remains authoritative per owner.
 * Separate owners cannot replace, dismiss, or revive each other's feedback. */
export class OwnedNotificationChannels {
  private readonly identity = crypto.randomUUID()
  private readonly channels = new Map<string, Channel>()
  private readonly listeners = new Set<() => void>()
  private snapshot: readonly OwnedNotification[] = []
  private sequence = 0

  getSnapshot = (): readonly OwnedNotification[] => this.snapshot
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  bind(source: NotificationSource, operationId?: string): NotificationCallbacks {
    const ownedSource = Object.freeze({ ...source })
    return {
      showToast: (message, eventId, kind) => this.show(ownedSource, false, message, operationId, eventId, kind),
      showError: (message, eventId) => this.show(ownedSource, true, message, operationId, eventId),
      captureErrorDismissal: (resolvedMessages) => {
        const value = this.channels.get(this.key(ownedSource, true))?.value
        return () => {
          if (value && (!resolvedMessages || resolvedMessages.includes(value.message))) this.dismiss(value)
        }
      },
    }
  }

  dismiss(value: OwnedNotification): void {
    const entry = this.channels.get(this.key(value.source, value.error))
    if (entry?.value?.id === value.id) entry.channel.dismiss()
  }

  dispose(): void {
    for (const entry of this.channels.values()) entry.channel.dispose()
  }

  private key(source: NotificationSource, error: boolean): string {
    return `${notificationSourceKey(source)}:${error ? 'error' : 'toast'}`
  }

  private show(
    source: NotificationSource,
    error: boolean,
    message: string,
    operationId?: string,
    eventId?: string,
    kind?: 'info' | 'success',
  ): void {
    const key = this.key(source, error)
    let entry = this.channels.get(key)
    if (!entry) {
      const created: Channel = {
        value: undefined,
        pending: undefined,
        channel: new LatestNotificationChannel((text) => {
          created.value = text ? created.pending : undefined
          this.publish()
        }),
      }
      entry = created
      this.channels.set(key, entry)
    }
    const id = `notification-${this.identity}-${++this.sequence}`
    entry.pending = { id, source, operationId: operationId ?? eventId ?? id, message, error, kind: error ? 'error' : kind ?? 'info' }
    entry.channel.show(message, 0, eventId)
  }

  private publish(): void {
    this.snapshot = [...this.channels.values()].flatMap((entry) => (entry.value ? [entry.value] : []))
    for (const listener of [...this.listeners]) listener()
  }
}
