import type { CreativeConversationEvent, CreativeMessage, CreativeQueuedInput } from '../../../../shared/creative/contracts'
import { orderCreativeMessagesByTurn } from '../../../../shared/creative/conversationOrder'

export type CreativeVisibleMessage = CreativeMessage & { readonly turnId?: string }

/** Public Main events may precede readiness polling. Once Main has begun or
 * settled an exact turn, a stale queue snapshot must not put it back in the
 * editable queue. No text or timestamp inference establishes execution. */
export function projectCreativePendingInputs(queue: readonly CreativeQueuedInput[], messages: readonly CreativeMessage[], events: readonly CreativeConversationEvent[], sessionId: string, projectId: string): readonly CreativeQueuedInput[] {
  const begun = new Set(messages.filter(message => message.turnId && (message.role === 'assistant' || message.status && message.status !== 'queued')).map(message => message.turnId!))
  for (const event of events) {
    if (event.sessionId !== sessionId || event.projectId !== projectId) continue
    if (event.type === 'assistant_text' || event.type === 'tool_position' || event.type === 'tool_summary' || event.type === 'status' && event.state && event.state !== 'queued') begun.add(event.turnId)
  }
  return queue.filter(input => input.sessionId === sessionId && input.state === 'queued' && !begun.has(input.operationId))
}

/** Pending inputs belong to the queue above the composer. Main's durable
 * transcript is retained; the same user row returns when that exact input
 * starts. Never collapse identical text or a different chat's operation. */
export function projectCreativeTranscriptMessages(messages: readonly CreativeMessage[], queue: readonly CreativeQueuedInput[], sessionId: string): readonly CreativeMessage[] {
  const pendingTurns = new Set(queue.filter(input => input.sessionId === sessionId && input.state === 'queued').map(input => input.operationId))
  return messages.filter(message => message.role !== 'user' || !message.turnId || !pendingTurns.has(message.turnId))
}

/** A recent Main page owns overlapping durable records. Keep the original ID
 * anchor while replacing its value, then use the same order as Main paging. */
export function mergeCreativeMessagePages(older: readonly CreativeMessage[], recent: readonly CreativeMessage[]): readonly CreativeMessage[] {
  const messages = new Map(older.map(message => [message.id, message]))
  for (const message of recent) messages.set(message.id, message)
  return orderCreativeMessagesByTurn([...messages.values()])
}

/** Persisted bodies and turn ownership are authoritative. Stream updates use
 * their first sequence for placement; a late final updates the same row rather
 * than moving it after a later body or another turn's queued input. */
export function projectCreativeMessages(messages: readonly CreativeMessage[], events: readonly CreativeConversationEvent[], sessionId: string): readonly CreativeVisibleMessage[] {
  const persisted = new Map(messages.map(message => [message.id, message]))
  const projected = new Map<string, { event: CreativeConversationEvent; firstSequence: number }>()
  const scoped = events.filter(event => event.sessionId === sessionId)
  const indexed = indexCreativeAnswerEvents(scoped)
  for (const event of [...scoped].sort((a, b) => a.sequence - b.sequence)) {
    if (event.type !== 'assistant_text' || !event.messageId) continue
    const durable = persisted.get(event.messageId), previous = projected.get(event.messageId)
    if (durable && (durable.role !== 'assistant' || durable.turnId && durable.turnId !== event.turnId)) continue
    if (previous && previous.event.turnId !== event.turnId) continue
    if (!previous) projected.set(event.messageId, { event, firstSequence: event.sequence })
    else if ((!event.partId && !!previous.event.partId) || (!!event.partId === !!previous.event.partId && (!previous.event.final || event.final))) {
      projected.set(event.messageId, { ...previous, event })
    }
  }
  const durable = [...persisted.values()].map(message => {
    const event = projected.get(message.id)?.event
    return !message.turnId && event ? { ...message, turnId: event.turnId } : message
  })
  const live = [...projected.values()].filter(({ event }) => !persisted.has(event.messageId!) && event.messageWindow !== 'history')
    .sort((a, b) => a.firstSequence - b.firstSequence)
    .map(({ event }) => {
      const row = { id: event.messageId!, role: 'assistant' as const, text: event.partId ? '' : event.text ?? '', createdAt: '', turnId: event.turnId }
      return { ...row, text: projectCreativeAnswer(row, indexed.get(answerKey(event.turnId, row.id)) ?? [], new Map()).text }
    })
  const ordered = [...orderCreativeMessagesByTurn([...durable, ...live])]
  const positions = new Map<string, { indexes: number[]; messages: CreativeVisibleMessage[] }>()
  for (const [index, message] of ordered.entries()) {
    if (message.role !== 'assistant' || !message.turnId || !projected.has(message.id)) continue
    const turn = positions.get(message.turnId) ?? { indexes: [], messages: [] }
    turn.indexes.push(index); turn.messages.push(message); positions.set(message.turnId, turn)
  }
  // Only sequence-backed bodies exchange their existing slots. An old durable
  // body with no sequence proof keeps its place; timestamps and IDs are not an
  // ordering contract. This also spans the partial durable handoff of a turn.
  for (const { indexes, messages } of positions.values()) {
    messages.sort((a, b) => projected.get(a.id)!.firstSequence - projected.get(b.id)!.firstSequence)
    for (const [index, message] of messages.entries()) ordered[indexes[index]!] = message
  }
  return ordered
}

/** A tool operation changes state on one card. Replay or completion must not
 * create another card, and a part ID may be reused in a different turn. */
export function projectCreativeToolSummaries(events: readonly CreativeConversationEvent[], sessionId: string): readonly CreativeConversationEvent[] {
  const projected = new Map<string, CreativeConversationEvent>()
  for (const event of events) {
    if (event.sessionId !== sessionId || event.type !== 'tool_summary') continue
    const id = creativeToolKey(event)
    if ((projected.get(id)?.sequence ?? -1) < event.sequence) projected.set(id, event)
  }
  return [...projected.values()].sort((a, b) => a.sequence - b.sequence)
}


export const answerKey = (turnId: string, messageId: string) => JSON.stringify([turnId, messageId])
export const creativeToolKey = (event: CreativeConversationEvent) => JSON.stringify([event.projectId, event.sessionId, event.turnId, event.partId ?? event.sequence])

export function indexCreativeAnswerEvents(events: readonly CreativeConversationEvent[]) {
  const grouped = new Map<string, CreativeConversationEvent[]>()
  for (const event of events) {
    if (!event.messageId || (event.type !== 'assistant_text' && event.type !== 'tool_position')) continue
    const key = answerKey(event.turnId, event.messageId), entries = grouped.get(key) ?? []
    entries.push(event); grouped.set(key, entries)
  }
  return grouped
}

type AnswerSlot = { type: 'text'; position: number; id: string; text: string } | { type: 'tools'; position: number; id: string; tools: CreativeConversationEvent[] }

/** Snapshot text validates completeness, but only observed stream positions
 * may place text/tool slots. A receipt cannot move its existing disclosure. */
export function projectCreativeAnswer(message: CreativeMessage, events: readonly CreativeConversationEvent[], receipts: ReadonlyMap<string, CreativeConversationEvent>) {
  const textParts = new Map<string, { latest: CreativeConversationEvent; position?: number }>()
  const toolPositions = new Map<string, CreativeConversationEvent>()
  let aggregate: CreativeConversationEvent | undefined
  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    if (event.turnId !== message.turnId || event.messageId !== message.id) continue
    if (event.type === 'tool_position' && event.partId) {
      const key = creativeToolKey(event)
      if (!toolPositions.has(key)) toolPositions.set(key, event)
    } else if (event.type === 'assistant_text' && event.text !== undefined) {
      if (!event.partId) {
        if (!aggregate?.final || event.final) aggregate = event
        continue
      }
      const previous = textParts.get(event.partId)
      textParts.set(event.partId, {
        latest: previous?.latest.final && !event.final ? previous.latest : event,
        ...((previous?.position ?? (event.ordered ? event.sequence : undefined)) !== undefined
          ? { position: previous?.position ?? event.sequence } : {}),
      })
    }
  }
  const parts = [...textParts.entries()].sort((a, b) => (a[1].position ?? a[1].latest.sequence) - (b[1].position ?? b[1].latest.sequence))
  const joined = parts.map(([, part]) => part.latest.text ?? '').join('\n')
  const text = message.createdAt ? message.text : aggregate?.text ?? (parts.length ? joined : message.text)
  const slots: AnswerSlot[] = []
  if (!parts.length || parts.some(([, part]) => part.position === undefined) || joined !== text) return { text, slots, positioned: new Set<string>() }
  const ordered: ({ type: 'text'; position: number; id: string; text: string } | { type: 'tool'; position: number; id: string; event: CreativeConversationEvent })[] = []
  for (const [id, part] of parts) ordered.push({ type: 'text', position: part.position!, id, text: part.latest.text ?? '' })
  for (const [id, event] of toolPositions) ordered.push({ type: 'tool', position: event.sequence, id, event: receipts.get(id) ?? event })
  for (const item of ordered.sort((a, b) => a.position - b.position)) {
    if (item.type === 'text') slots.push(item)
    else {
      const previous = slots.at(-1)
      if (previous?.type === 'tools') previous.tools.push(item.event)
      else slots.push({ type: 'tools', position: item.position, id: item.id, tools: [item.event] })
    }
  }
  return { text, slots, positioned: new Set(toolPositions.keys()) }
}
