import { SolidDiagnostic } from './SolidFiles'
import { DIRECTOR_CHANGED, DIRECTOR_IPC, type DirectorReply, type DirectorIpcMethod } from '../../../shared/ipc/director'
import type { DirectorApi } from '../../../shared/workbench/director'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../workflows/WorkflowRuntimeSenderTrust'
import type { DirectorRuntime } from './DirectorRuntime'

type TrustedEvent = Parameters<WorkflowRuntimeSenderTrustPolicy>[0]
type Event = Omit<TrustedEvent, 'senderFrame'> & { senderFrame?: TrustedEvent['senderFrame'] | null }
type Sender = Event['sender'] & { send(channel: string, value: string): void; isDestroyed(): boolean }
export type DirectorIpcRegistrar = Readonly<{ handle(channel: string, listener: (event: Event, value: unknown, ...extra: unknown[]) => Promise<unknown>): void; removeHandler(channel: string): void }>
const libraryErrors = new Set(['content_missing', 'content_integrity_failed', 'source_changed', 'unsafe_export_target', 'export_target_changed', 'operation_conflict', 'canvas_revision_conflict', 'chat_video_draft_conflict'])
export function directorWireError(error: unknown): { code: string; retryable: boolean; detail?: string } {
  if (error instanceof SolidDiagnostic) return { code: 'director_model_invalid', retryable: false, detail: error.message.slice(0, 1000) }
  const candidate = (error as { code?: unknown } | null)?.code
  const code = typeof candidate === 'string' && (/^director_[a-z0-9_]{1,70}$/u.test(candidate) || libraryErrors.has(candidate)) ? candidate : error instanceof TypeError ? 'director_input_invalid' : 'director_operation_failed'
  return { code, retryable: !/(?:invalid|conflict|missing|unavailable|required|outside|changed|unsupported)$/u.test(code) }
}
export function registerDirectorIpc(registrar: DirectorIpcRegistrar, getRuntime: () => DirectorRuntime, trusted: WorkflowRuntimeSenderTrustPolicy): Readonly<{ dispose(): void }> {
  const senders = new Map<number, Sender>()
  let source: DirectorRuntime | undefined, unsubscribe: (() => void) | undefined
  const observe = (runtime: DirectorRuntime, event: Event) => {
    const sender = event.sender as Sender
    for (const [id, previous] of senders) if (previous.isDestroyed()) senders.delete(id)
    senders.set(sender.id, sender)
    if (source === runtime) return
    unsubscribe?.(); source = runtime
    unsubscribe = runtime.subscribe((sceneId) => {
      for (const [id, target] of senders) { if (target.isDestroyed()) { senders.delete(id); continue } try { target.send(DIRECTOR_CHANGED, sceneId) } catch { senders.delete(id) } }
    })
  }
  for (const method of Object.keys(DIRECTOR_IPC) as DirectorIpcMethod[]) {
    registrar.handle(DIRECTOR_IPC[method], async (event, value, ...extra): Promise<DirectorReply<unknown>> => {
      if (event.senderFrame === null || !trusted({ sender: event.sender, ...(event.senderFrame ? { senderFrame: event.senderFrame } : {}) })) throw new Error('Untrusted director sender.')
      if (extra.length || value === undefined) return { ok: false, error: { code: 'director_input_invalid', retryable: false } }
      try {
        const runtime = getRuntime(); observe(runtime, event)
        // This table is compile-time exhaustive and contains no dynamic channel,
        // private render-packet operation or filesystem argument.
        const action = runtime.api[method] as (input: unknown) => Promise<unknown>
        return { ok: true, value: await action(method === 'listDirectorExports' && value === null ? undefined : value) }
      } catch (error) { return { ok: false, error: directorWireError(error) } }
    })
  }
  return { dispose() { unsubscribe?.(); source = undefined; unsubscribe = undefined; senders.clear(); for (const channel of Object.values(DIRECTOR_IPC)) registrar.removeHandler(channel) } }
}
