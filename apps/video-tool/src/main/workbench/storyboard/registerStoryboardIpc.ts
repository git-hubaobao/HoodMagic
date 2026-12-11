import { isStoryboardErrorCode, storyboardErrorDto, type StoryboardErrorDto } from '../../../shared/workbench/storyboardErrors'
import { STORYBOARD_IPC, STORYBOARD_CHANGED, STORYBOARD_GENERATION_CHANGED, type StoryboardIpcMethod, type StoryboardReply } from '../../../shared/ipc/storyboard'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import type { StoryboardRuntime } from './StoryboardRuntime'
type TrustedEvent = Parameters<WorkflowRuntimeSenderTrustPolicy>[0]
type Event = Omit<TrustedEvent, 'senderFrame'> & { senderFrame?: TrustedEvent['senderFrame'] | null }
type Sender = Event['sender'] & { send(channel: string, value: unknown): void; isDestroyed(): boolean }
export type StoryboardIpcRegistrar = Readonly<{ handle(channel: string, listener: (event: Event, value: unknown, ...extra: unknown[]) => Promise<unknown>): void; removeHandler(channel: string): void }>
export function storyboardWireError(error: unknown): StoryboardErrorDto {
  const candidate = (error as { code?: unknown } | null)?.code
  const code = isStoryboardErrorCode(candidate) ? candidate : error instanceof TypeError ? 'storyboard_input_invalid' : 'storyboard_operation_failed'
  return storyboardErrorDto({ ...(error && typeof error === 'object' ? error : {}), code, retryable: !/(?:invalid|conflict|missing|deleted|unavailable|required|changed|unsupported|empty)$/u.test(code) })!
}
export function registerStoryboardIpc(registrar: StoryboardIpcRegistrar, getRuntime: () => StoryboardRuntime, trusted: WorkflowRuntimeSenderTrustPolicy): Readonly<{ dispose(): void }> {
  const senders = new Map<number, Sender>()
  let source: StoryboardRuntime | undefined, unsubscribe: (() => void)[] = []
  const broadcast = (channel: string, value: unknown) => {
    for (const [id, sender] of senders) {
      if (sender.isDestroyed() || !trusted({ sender, ...(sender.mainFrame ? { senderFrame: sender.mainFrame } : {}) })) { senders.delete(id); continue }
      try { sender.send(channel, value) } catch { senders.delete(id) }
    }
  }
  for (const method of Object.keys(STORYBOARD_IPC) as StoryboardIpcMethod[]) registrar.handle(STORYBOARD_IPC[method], async (event, value, ...extra): Promise<StoryboardReply<unknown>> => {
    if (event.senderFrame === null || !trusted({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) })) throw new Error('Untrusted storyboard sender.')
    if (extra.length || value === undefined) return { ok: false, error: { code: 'storyboard_input_invalid', retryable: false } }
    try {
      const runtime = getRuntime()
      senders.set(event.sender.id, event.sender as Sender)
      if (source !== runtime) {
        for (const stop of unsubscribe) stop()
        source = runtime
        unsubscribe = [runtime.api.onStoryboardChanged(e => broadcast(STORYBOARD_CHANGED, e)), runtime.api.onStoryboardGenerationChanged(e => broadcast(STORYBOARD_GENERATION_CHANGED, e))]
      }
      await runtime.initialize()
      const action = runtime.api[method] as (input: unknown) => Promise<unknown>
      return { ok: true, value: await action(value) }
    } catch (error) { return { ok: false, error: storyboardWireError(error) } }
  })
  return { dispose() { for (const stop of unsubscribe) stop(); unsubscribe = []; source = undefined; senders.clear(); for (const channel of Object.values(STORYBOARD_IPC)) registrar.removeHandler(channel) } }
}
