import { useEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeConversationEvent, CreativeMessage } from '../../../../shared/creative/contracts'

type ConversationApi = CreativeApi & { onCreativeConversation?: (listener: (event: { sessionId: string }) => void) => () => void }

/** Subscribe before cursor catch-up. Sequence belongs to Main, so duplicate,
 * stale and other-session events cannot append or replace a visible answer. */
export function mergeCreativeConversationEvents(previous: readonly CreativeConversationEvent[], incoming: readonly CreativeConversationEvent[], sessionId: string): readonly CreativeConversationEvent[] {
  const values = new Map(previous.filter(value => value.sessionId === sessionId).map(value => [value.sequence, value]))
  for (const value of incoming) if (value.sessionId === sessionId) values.set(value.sequence, value)
  const ordered = [...values.values()].sort((a, b) => a.sequence - b.sequence)
  if (ordered.length <= 2000) return ordered
  const retained = new Map(ordered.slice(-2000).map(event => [event.sequence, event]))
  const first = new Set<string>()
  const latest = new Map<string, CreativeConversationEvent>(), finals = new Map<string, CreativeConversationEvent>()
  for (const event of ordered) {
    const key = JSON.stringify([event.projectId, event.turnId, event.type, event.messageId, event.partId])
    if ((event.type === 'assistant_text' && (!event.partId || event.ordered)) || event.type === 'tool_position') {
      if (!first.has(key)) { first.add(key); retained.set(event.sequence, event) }
    }
    if (event.type === 'status' || event.type === 'assistant_text' || event.type === 'tool_summary' && event.partId) latest.set(key, event)
    if (event.type === 'assistant_text' && event.final) finals.set(key, event)
  }
  for (const event of [...latest.values(), ...finals.values()]) retained.set(event.sequence, event)
  return [...retained.values()].sort((a, b) => a.sequence - b.sequence)
}

/** Retire saved rows as live candidates, but retain ordered part proof for history paging. */
export function retainCreativeTransientEvents(events: readonly CreativeConversationEvent[], messages: readonly CreativeMessage[]): readonly CreativeConversationEvent[] {
  const recentIds = new Set(messages.map(message => message.id)), retiredIds = new Set(recentIds)
  for (const event of events) if (event.type === 'assistant_text' && event.messageWindow === 'history' && event.messageId) retiredIds.add(event.messageId)
  const liveTurns = new Set(events.filter(event => event.type === 'assistant_text' && !retiredIds.has(event.messageId ?? '')).map(event => event.turnId))
  const positions = new Map<string, CreativeConversationEvent>(), live: CreativeConversationEvent[] = []
  for (const event of events) {
    if (event.type !== 'assistant_text' || !retiredIds.has(event.messageId ?? '')) { live.push(event); continue }
    if (event.partId) { live.push(event.messageWindow === 'history' ? event : { ...event, messageWindow: 'history' }); continue }
    if (!event.messageId || !recentIds.has(event.messageId) && !liveTurns.has(event.turnId)) continue
    const previous = positions.get(event.messageId)
    if (!previous || event.sequence < previous.sequence) positions.set(event.messageId, { projectId: event.projectId, sessionId: event.sessionId, turnId: event.turnId, sequence: event.sequence, type: 'assistant_text', messageId: event.messageId, messageWindow: 'history' })
  }
  return [...live, ...positions.values()].sort((a, b) => a.sequence - b.sequence)
}

export function useCreativeConversationEvents(api: ConversationApi, sessionId: string | undefined, onSettled: () => void, messages: readonly CreativeMessage[] = [], projectId?: string, onOtherSessionChanged?: () => void, deletedSessions?: ReadonlySet<string>) {
  const scope = sessionId ? JSON.stringify([projectId, sessionId]) : undefined
  const history = useRef(new Map<string, readonly CreativeConversationEvent[]>())
  const cursors = useRef(new Map<string, number>())
  useEffect(() => {
    if (!deletedSessions?.size) return
    for (const key of new Set([...history.current.keys(), ...cursors.current.keys()])) {
      const [, id] = JSON.parse(key) as [string | null, string]
      if (deletedSessions.has(id)) { history.current.delete(key); cursors.current.delete(key) }
    }
  })
  const persisted = useRef({ scope, messages }); persisted.current = { scope, messages }
  const [projection, setProjection] = useState<{ scope?: string; events: readonly CreativeConversationEvent[] }>({ events: [] })
  const settled = useRef(onSettled); settled.current = onSettled
  const otherChanged = useRef(onOtherSessionChanged); otherChanged.current = onOtherSessionChanged
  useEffect(() => {
    if (!scope || sessionId && deletedSessions?.has(sessionId)) return
    const previous = history.current.get(scope) ?? [], events = retainCreativeTransientEvents(previous, messages)
    if (events.length === previous.length && events.every((event, index) => event === previous[index])) return
    history.current.set(scope, events)
    setProjection({ scope, events })
  }, [scope, messages, sessionId, deletedSessions])
  useEffect(() => {
    setProjection({ ...(scope ? { scope } : {}), events: scope ? history.current.get(scope) ?? [] : [] })
    if (!sessionId || !scope || deletedSessions?.has(sessionId)) return
    let otherTimer: ReturnType<typeof setTimeout> | undefined
    let live = true, cursor = cursors.current.get(scope) ?? 0, reading = false, pending = false
    const ingest = (values: readonly CreativeConversationEvent[]) => {
      if (!live || deletedSessions?.has(sessionId)) return
      const relevant = values.filter(event => event.sessionId === sessionId && (projectId === undefined || event.projectId === projectId))
      if (!relevant.length) return
      const events = retainCreativeTransientEvents(mergeCreativeConversationEvents(history.current.get(scope) ?? [], relevant, sessionId), persisted.current.scope === scope ? persisted.current.messages : [])
      history.current.set(scope, events)
      setProjection({ scope, events })
      if (relevant.some(event => event.final || event.type === 'status' && event.state)) settled.current()
    }
    const read = async () => {
      if (!live || deletedSessions?.has(sessionId)) return
      if (reading) { pending = true; return }
      reading = true
      try {
        let more = true
        while (live && more) {
          const response = await api.creative({ type: 'conversationEvents', sessionId, afterSequence: cursor, limit: 200 })
          const page = response.result as { events: readonly CreativeConversationEvent[]; lastSequence: number }
          if (!live || deletedSessions?.has(sessionId) || !Array.isArray(page?.events) || !Number.isSafeInteger(page.lastSequence) || page.lastSequence < cursor) return
          const before = cursor
          ingest(page.events)
          cursor = page.lastSequence
          cursors.current.set(scope, cursor)
          // Main may filter an entire raw page. Only a stationary raw cursor means EOF.
          more = cursor > before
        }
      } catch { /* Cursor polling resumes after a transient IPC disconnect. */ }
      finally { reading = false; if (pending) { pending = false; void read() } }
    }
    const unsubscribe = api.onCreativeConversation?.(event => {
      if (event.sessionId === sessionId) { void read(); return }
      if (!otherTimer && otherChanged.current) otherTimer = setTimeout(() => { otherTimer = undefined; otherChanged.current?.() }, 400)
    })
    void read()
    const timer = setInterval(() => { void read() }, unsubscribe ? 4000 : 650)
    return () => { live = false; clearInterval(timer); if (otherTimer) clearTimeout(otherTimer); unsubscribe?.() }
  }, [api, projectId, scope, sessionId, deletedSessions])
  return retainCreativeTransientEvents(projection.scope === scope ? projection.events : scope ? history.current.get(scope) ?? [] : [], messages)
}
