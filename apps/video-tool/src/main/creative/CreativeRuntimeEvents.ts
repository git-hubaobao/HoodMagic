import { createHash } from 'node:crypto'
import type { Event as OpenCodeEvent } from '@opencode-ai/sdk/v2/types'
import type { CreativeRuntimeAdapter, RuntimeEvent } from './runtime/contracts'

/** Exhaustive against the fixed official SDK; a dependency schema change fails typecheck. */
export const OPENCODE_RUNTIME_EVENT_TYPES = {
  'catalog.updated': true,
  'command.executed': true,
  'file.edited': true,
  'file.watcher.updated': true,
  'global.disposed': true,
  'installation.update-available': true,
  'installation.updated': true,
  'integration.connection.updated': true,
  'integration.updated': true,
  'lsp.updated': true,
  'mcp.browser.open.failed': true,
  'mcp.tools.changed': true,
  'message.part.delta': true,
  'message.part.removed': true,
  'message.part.updated': true,
  'message.removed': true,
  'message.updated': true,
  'models-dev.refreshed': true,
  'permission.asked': true,
  'permission.replied': true,
  'permission.v2.asked': true,
  'permission.v2.replied': true,
  'plugin.added': true,
  'project.directories.updated': true,
  'project.updated': true,
  'pty.created': true,
  'pty.deleted': true,
  'pty.exited': true,
  'pty.updated': true,
  'question.asked': true,
  'question.rejected': true,
  'question.replied': true,
  'question.v2.asked': true,
  'question.v2.rejected': true,
  'question.v2.replied': true,
  'reference.updated': true,
  'server.connected': true,
  'server.heartbeat': true,
  'server.instance.disposed': true,
  'session.compacted': true,
  'session.created': true,
  'session.deleted': true,
  'session.diff': true,
  'session.error': true,
  'session.idle': true,
  'session.next.agent.switched': true,
  'session.next.compaction.delta': true,
  'session.next.compaction.ended': true,
  'session.next.compaction.started': true,
  'session.next.context.updated': true,
  'session.next.model.switched': true,
  'session.next.moved': true,
  'session.next.prompt.admitted': true,
  'session.next.prompted': true,
  'session.next.reasoning.delta': true,
  'session.next.reasoning.ended': true,
  'session.next.reasoning.started': true,
  'session.next.retried': true,
  'session.next.revert.cleared': true,
  'session.next.revert.committed': true,
  'session.next.revert.staged': true,
  'session.next.shell.ended': true,
  'session.next.shell.started': true,
  'session.next.step.ended': true,
  'session.next.step.failed': true,
  'session.next.step.started': true,
  'session.next.synthetic': true,
  'session.next.text.delta': true,
  'session.next.text.ended': true,
  'session.next.text.started': true,
  'session.next.tool.called': true,
  'session.next.tool.failed': true,
  'session.next.tool.input.delta': true,
  'session.next.tool.input.ended': true,
  'session.next.tool.input.started': true,
  'session.next.tool.progress': true,
  'session.next.tool.success': true,
  'session.status': true,
  'session.updated': true,
  'todo.updated': true,
  'tui.command.execute': true,
  'tui.prompt.append': true,
  'tui.session.select': true,
  'tui.toast.show': true,
  'vcs.branch.updated': true,
  'workspace.failed': true,
  'workspace.ready': true,
  'workspace.status': true,
  'worktree.failed': true,
  'worktree.ready': true,
} as const satisfies Record<OpenCodeEvent['type'] | 'server.heartbeat', true>
export const isKnownOpenCodeRuntimeEvent = (type: string): boolean => Object.hasOwn(OPENCODE_RUNTIME_EVENT_TYPES, type)
export type CreativeRuntimeActivity = Readonly<{
  dedupeKey: string; type: string; sessionId?: string; messageId?: string
}>
export type CreativeRuntimeEventSubscription = Readonly<{
  done: Promise<void>
  finished: boolean
  /** Abort this consumer before intentionally closing/replacing its runtime. */
  close(): Promise<void>
}>
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const identity = (value: unknown): string | undefined => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/u.test(value) ? value : undefined
const eventType = (value: unknown): string => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,120}$/u.test(value) ? value : 'runtime.invalid_event_type'
/** Project-safe metadata only: never persist text, args, credentials, paths, errors or raw event properties. */
export function creativeRuntimeActivity(event: RuntimeEvent): CreativeRuntimeActivity {
  const payload = record(event.payload), properties = record(payload.properties)
  const info = record(properties.info), part = record(properties.part)
  const type = eventType(event.type)
  const sessionId = identity(event.sessionId) ?? identity(properties.sessionID) ?? identity(info.sessionID) ?? identity(part.sessionID)
  const messageId = identity(properties.messageID) ?? identity(properties.assistantMessageID) ?? identity(part.messageID) ?? (type === 'message.updated' ? identity(info.id) : undefined)
  // Token deltas and repeated message snapshots carry no additional safe
  // metadata. Coalesce them per message instead of writing once per token.
  const id = /(?:\.delta$|^message(?:\.part)?\.updated$|^server\.heartbeat$)/u.test(type) ? undefined : identity(payload.id)
  const dedupeKey = createHash('sha256').update(JSON.stringify({ type, sessionId, messageId, id })).digest('hex')
  return { dedupeKey, type, ...(sessionId ? { sessionId } : {}), ...(messageId ? { messageId } : {}) }
}
/** Read-only observation retries are separate from prompt/tool submissions. */
export function startCreativeRuntimeEvents(options: Readonly<{
  runtime: Pick<CreativeRuntimeAdapter, 'events'>
  signal?: AbortSignal
  onActivity(activity: CreativeRuntimeActivity): Promise<void> | void
  onEvent?(event: RuntimeEvent): Promise<void> | void
  onReconnect?(signal: AbortSignal): Promise<void> | void
  calibrateOnConnect?: boolean
  onConnectionState?(state: 'reconnecting' | 'connected', attempt: number): Promise<void> | void
  reconnect?: Readonly<{ maxAttempts?: number; initialDelayMs?: number; maxDelayMs?: number }>
  onCompatibilityIssue(type: string, sessionId?: string): Promise<void> | void
}>): CreativeRuntimeEventSubscription {
  const controller = new AbortController(), seen = new Set<string>(), issues = new Set<string>()
  let finished = false
  const abort = () => controller.abort()
  options.signal?.addEventListener('abort', abort, { once: true })
  if (options.signal?.aborted) abort()
  const issue = async (type: string, sessionId?: string) => {
    if (controller.signal.aborted) return
    const key = `${type}:${sessionId ?? ''}`
    if (issues.has(key)) return
    issues.add(key)
    await options.onCompatibilityIssue(type, sessionId)
  }
  const maxAttempts = Math.max(0, Math.min(8, options.reconnect?.maxAttempts ?? 3))
  const initialDelay = Math.max(0, options.reconnect?.initialDelayMs ?? 250)
  const maxDelay = Math.max(initialDelay, options.reconnect?.maxDelayMs ?? 2000)
  const wait = (ms: number) => new Promise<void>(resolve => {
    if (controller.signal.aborted) return resolve()
    const finish = () => { clearTimeout(timer); controller.signal.removeEventListener('abort', finish); resolve() }
    const timer = setTimeout(finish, ms)
    controller.signal.addEventListener('abort', finish, { once: true })
  })
  const done = (async () => {
    try {
      if (controller.signal.aborted) return
      for (let attempt = 0; !controller.signal.aborted; attempt++) {
        if (attempt) {
          try { await options.onConnectionState?.('reconnecting', attempt) }
          catch { await issue('runtime.events.persistence_failed'); return }
          await wait(Math.min(maxDelay, initialDelay * 2 ** (attempt - 1)))
          if (controller.signal.aborted) return
        }
        let first = true
        try {
        for await (const event of options.runtime.events(controller.signal)) {
          if (controller.signal.aborted) break
          if (first) {
            first = false
            if (attempt || options.calibrateOnConnect) {
              await options.onReconnect?.(controller.signal)
              if (controller.signal.aborted) return
              await options.onConnectionState?.('connected', attempt)
            }
          }
          const activity = creativeRuntimeActivity(event)
          if(options.onEvent)await options.onEvent(event)
          if (!isKnownOpenCodeRuntimeEvent(activity.type) || event.reconciliationRequired) await issue(activity.type, activity.sessionId)
          if (seen.has(activity.dedupeKey)) continue
          // The key is also passed to Main so its durable store can deduplicate
          // the same event across consumer/process reconstruction.
          seen.add(activity.dedupeKey)
          if (seen.size > 8192) seen.delete(seen.values().next().value!)
          try { await options.onActivity(activity) }
          catch { await issue('runtime.events.persistence_failed', activity.sessionId); return }
          if (activity.type === 'global.disposed' || activity.type === 'server.instance.disposed') { await issue(activity.type, activity.sessionId); return }
        }
        } catch { /* Only the event subscription and read calibration may retry. */ }
        if (controller.signal.aborted) return
        if (attempt >= maxAttempts) { await issue('runtime.events.disconnected'); return }
      }
    } finally { finished = true; options.signal?.removeEventListener('abort', abort) }
  })()
  // The owner can await done; a late subscriber must not cause an unhandled rejection.
  void done.catch(() => undefined)
  return { done, get finished() { return finished }, close: async () => { abort(); await done } }
}
