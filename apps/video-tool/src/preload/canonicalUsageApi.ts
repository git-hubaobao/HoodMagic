import { CANONICAL_USAGE_IPC_CHANNELS, CanonicalUsageClientError, type CanonicalUsageReply } from '../shared/ipc/canonicalUsage'
import type { CanonicalTaskDetails } from '../shared/usage/canonicalTaskDetails'
import type { CanonicalUsageApi, CanonicalUsagePage, CanonicalUsageSource } from '../shared/usage/canonicalUsageTypes'

type Ipc = Readonly<{
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (...args: unknown[]) => void): unknown
  removeListener(channel: string, listener: (...args: unknown[]) => void): unknown
}>
export function createCanonicalUsageApi(ipc: Ipc): CanonicalUsageApi {
  const invoke = async <T>(channel: string, value: unknown): Promise<T> => {
    const response = await ipc.invoke(channel, value) as CanonicalUsageReply<T>
    if (!response || typeof response !== 'object' || typeof response.ok !== 'boolean') throw new CanonicalUsageClientError('usage_reply_invalid', 'Invalid usage service response.')
    if (!response.ok) throw new CanonicalUsageClientError(response.error.code, response.error.message)
    return response.value
  }
  return Object.freeze({
    readGenerationTaskDetails: (target) => invoke<CanonicalTaskDetails>(CANONICAL_USAGE_IPC_CHANNELS.taskDetails, target),
    queryGenerationHistory: (query) => invoke<CanonicalUsagePage>(CANONICAL_USAGE_IPC_CHANNELS.query, query),
    locateGenerationSource: (attemptId) => invoke<CanonicalUsageSource>(CANONICAL_USAGE_IPC_CHANNELS.locate, attemptId),
    onCanonicalUsageChanged: (listener) => {
      if (typeof listener !== 'function') throw new TypeError('A usage listener is required.')
      let live = true
      const receive = () => { if (live) listener() }
      ipc.on(CANONICAL_USAGE_IPC_CHANNELS.changed, receive)
      return () => { if (!live) return; live = false; ipc.removeListener(CANONICAL_USAGE_IPC_CHANNELS.changed, receive) }
    },
  })
}
