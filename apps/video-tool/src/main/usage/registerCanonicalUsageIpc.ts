import { generationOwnerIdentity } from '@hoodmagic/generation-core'
import { CANONICAL_USAGE_IPC_CHANNELS, type CanonicalUsageReply } from '../../shared/ipc/canonicalUsage'
import { parseCanonicalTaskTarget } from '../../shared/usage/canonicalTaskDetails'
import { CanonicalUsageError, parseCanonicalUsageQuery } from '../../shared/usage/canonicalUsage'
import type { WorkflowRuntimeSenderTrustPolicy } from '../workflows/WorkflowRuntimeSenderTrust'
import type { CanonicalUsageService } from './CanonicalUsageService'

type Sender = Readonly<{ id: number; mainFrame?: unknown; send?: (channel: string) => void; isDestroyed?: () => boolean }>
type Event = Readonly<{ sender: Sender; senderFrame?: unknown }>
export type CanonicalUsageIpcRegistrar = Readonly<{ handle(channel: string, listener: (event: Event, ...args: unknown[]) => Promise<unknown>): void; removeHandler?(channel: string): void }>
type Service = Pick<CanonicalUsageService, 'query' | 'locate' | 'subscribe' | 'readTaskDetails'>

/** Only query and source-locate operations cross IPC. Receipt/alias/import mutations stay Main-only. */
export function registerCanonicalUsageIpc(registrar: CanonicalUsageIpcRegistrar, getService: () => Service, trusted: WorkflowRuntimeSenderTrustPolicy): Readonly<{ dispose(): void }> {
  const senders = new Map<number, Sender>()
  let subscribed: Service | undefined, unsubscribe: (() => void) | undefined
  const subscribe = (service: Service, sender: Sender) => {
    for (const [id, previous] of senders) if (previous.isDestroyed?.()) senders.delete(id)
    senders.set(sender.id, sender)
    if (subscribed === service) return
    unsubscribe?.(); subscribed = service
    unsubscribe = service.subscribe(() => {
      for (const [id, target] of senders) {
        if (target.isDestroyed?.()) { senders.delete(id); continue }
        try { target.send?.(CANONICAL_USAGE_IPC_CHANNELS.changed) } catch { senders.delete(id) }
      }
    })
  }
  const register = (channel: string, operation: (service: Service, value: unknown) => Promise<unknown>) => {
    registrar.handle(channel, async (event, ...args): Promise<CanonicalUsageReply<unknown>> => {
      if (!trusted(event as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) throw new Error('Usage IPC sender is not trusted.')
      if (args.length !== 1) throw new TypeError('Usage queries require exactly one argument.')
      try {
        const service = getService(); subscribe(service, event.sender)
        return { ok: true, value: await operation(service, args[0]) }
      } catch (error) {
        if (error instanceof CanonicalUsageError) return { ok: false, error: { code: error.code, message: error.message } }
        return { ok: false, error: { code: 'usage_query_failed', message: 'Usage data could not be read. The existing history has not been cleared.' } }
      }
    })
  }
  register(CANONICAL_USAGE_IPC_CHANNELS.query, (service, value) => service.query(parseCanonicalUsageQuery(value)))
  register(CANONICAL_USAGE_IPC_CHANNELS.locate, (service, value) => service.locate(generationOwnerIdentity(value, 'attemptId')))
  register(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, (service, value) => service.readTaskDetails(parseCanonicalTaskTarget(value)))
  return { dispose() {
    unsubscribe?.(); unsubscribe = undefined; subscribed = undefined; senders.clear()
    for (const channel of [CANONICAL_USAGE_IPC_CHANNELS.query, CANONICAL_USAGE_IPC_CHANNELS.locate, CANONICAL_USAGE_IPC_CHANNELS.taskDetails]) registrar.removeHandler?.(channel)
  } }
}
