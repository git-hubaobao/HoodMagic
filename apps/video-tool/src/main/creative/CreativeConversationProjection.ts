import { createHash } from 'node:crypto'
import type { RuntimeEvent, RuntimeMessage } from './runtime/contracts'
import { isInternalRuntimeMessage } from './runtime/contracts'

type Identity = { runtimeSessionId: string; messageId: string }
type VisibleText = Identity & { kind: 'text'; partId?: string; text: string; final: boolean; ordered?: true }
type ToolPosition = Identity & { kind: 'tool'; callId: string; tool: string }
type PublicPart = VisibleText | ToolPosition
type TextState = { text: string; final: boolean; ordered?: true; timestamp?: number }
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const id = (value: unknown): string | undefined => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/u.test(value) ? value : undefined
const textLimit = 200000

export function runtimeConversationToolId(projectId: string, { runtimeSessionId, messageId, callId }: Identity & { callId: string }): string {
  return `tool-${createHash('sha256').update(`${projectId}:${runtimeSessionId}:${messageId}:${callId}`).digest('hex')}`
}

function snapshotTextParts(message: RuntimeMessage): { partId?: string; text: string }[] {
  return message.parts.flatMap(raw => {
    const part = object(raw)
    const partId = id(part.id)
    return part.type === 'text' && typeof part.text === 'string' ? [{ ...(partId ? { partId } : {}), text: part.text }] : []
  })
}

/** Main observes public text and tool positions. Tool states and receipts are
 * published separately by the actual execution boundary. */
export class CreativeConversationProjection {
  private roles = new Map<string, string>()
  private internal = new Set<string>()
  private early = new Map<string, RuntimeEvent[]>()
  private parts = new Map<string, Map<string, TextState>>()
  private nextParts = new Set<string>()
  private tools = new Set<string>()
  private finalized = new Set<string>()
  private calibrated = new Set<string>()
  private seen = new Set<string>()
  private published = new Map<string, string>()
  private dirty = new Map<string, VisibleText>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private pending: Promise<void> = Promise.resolve()

  constructor(private publish: (part: PublicPart) => Promise<void>, private delay = 80) {}

  async accept(event: RuntimeEvent, liveOrder = true): Promise<void> {
    const payload = object(event.payload), p = object(payload.properties), info = object(p.info), part = object(p.part)
    const nextText = event.type.startsWith('session.next.text.')
    const nextTool = event.type === 'session.next.tool.input.started' || event.type === 'session.next.tool.called'
    const identity = event.type === 'message.updated'
    const legacy = event.type === 'message.part.updated' || event.type === 'message.part.delta'
    if (!identity && !nextText && !nextTool && !legacy) return
    const messageId = id(identity ? info.id : nextText || nextTool ? p.assistantMessageID : p.messageID ?? part.messageID)
    const runtimeSessionId = id(event.sessionId ?? p.sessionID ?? part.sessionID ?? info.sessionID)
    if (!messageId) return
    if (identity) {
      if (isInternalRuntimeMessage(info)) { this.suppress(messageId); return }
      if (this.internal.has(messageId) || typeof info.role !== 'string') return
      this.roles.set(messageId, info.role)
      const early = this.early.get(messageId) ?? []
      if (info.role === 'assistant') while (early.length) {
        await this.accept(early[0]!, liveOrder)
        early.shift()
      }
      this.early.delete(messageId)
      return
    }
    if (!runtimeSessionId || this.internal.has(messageId) || this.finalized.has(messageId)) return
    const role = this.roles.get(messageId)
    if (role !== 'assistant') {
      if (!role && liveOrder && (nextText || nextTool || part.type === 'text' || part.type === 'tool')) {
        if (!this.early.has(messageId) && this.early.size >= 128) this.early.delete(this.early.keys().next().value!)
        const early = this.early.get(messageId) ?? []
        if (early.length < 2048) early.push(event)
        this.early.set(messageId, early)
      }
      return
    }
    const durable = object(payload.durable)
    const dedupeId = typeof durable.seq === 'number' ? `${durable.aggregateID}:${durable.seq}` : id(payload.id)
    if (dedupeId && this.seen.has(dedupeId)) return
    const remember = () => {
      if (!dedupeId) return
      this.seen.add(dedupeId)
      if (this.seen.size > 16384) this.seen.delete(this.seen.values().next().value!)
    }
    if (nextTool || event.type === 'message.part.updated' && part.type === 'tool') {
      const callId = id(nextTool ? p.callID : part.callID), tool = nextTool ? p.name ?? p.tool : part.tool
      if (!liveOrder || !callId || typeof tool !== 'string' || !/^[a-z][a-z0-9_]{0,99}$/u.test(tool)) return
      const key = `${runtimeSessionId}:${messageId}:${callId}`
      if (this.tools.has(key)) return
      await this.flush()
      await this.publish({ kind: 'tool', runtimeSessionId, messageId, callId, tool })
      this.tools.add(key)
      remember()
      return
    }
    const partId = id(nextText ? p.textID : p.partID ?? part.id)
    if (!partId) return
    const key = `${messageId}:${partId}`
    const parts = this.parts.get(messageId) ?? new Map<string, TextState>()
    const previous = parts.get(partId)
    const timestamp = typeof p.timestamp === 'number' ? p.timestamp : undefined
    const append = nextText ? event.type === 'session.next.text.delta' : event.type === 'message.part.delta' && p.field === 'text'
    const final = event.type === 'session.next.text.ended'
    if (previous?.final || timestamp !== undefined && timestamp < (previous?.timestamp ?? -Infinity)) return
    if (append && (!liveOrder || this.calibrated.has(key) || !nextText && this.nextParts.has(key))) return
    const value = append ? p.delta : final ? p.text : !nextText && part.type === 'text' ? part.text : undefined
    if (typeof value !== 'string' || !liveOrder && !previous) return
    if (nextText) this.nextParts.add(key)
    const ordered = previous?.ordered ?? (liveOrder && !previous && !this.calibrated.has(key) ? true : undefined)
    const text = ((append ? previous?.text ?? '' : '') + value).slice(0, textLimit)
    const updatedAt = timestamp ?? previous?.timestamp
    parts.set(partId, { text, final, ...(ordered ? { ordered } : {}), ...(updatedAt === undefined ? {} : { timestamp: updatedAt }) })
    this.parts.set(messageId, parts)
    this.stage({ kind: 'text', runtimeSessionId, messageId, partId, text, final, ...(ordered ? { ordered } : {}) })
    remember()
    if (final) await this.flush()
  }

  private suppress(messageId: string): void {
    this.internal.add(messageId)
    this.roles.delete(messageId)
    this.early.delete(messageId)
    this.parts.delete(messageId)
  }

  private stage(part: VisibleText): void {
    this.dirty.set(this.key(part), part)
    if (!this.timer) this.timer = setTimeout(() => { this.timer = undefined; void this.flush().catch(() => undefined) }, this.delay)
  }

  /** A GET has no stream cursor. It may revise known slots, or supply the
   * complete body as fallback, but it cannot establish an interleaved order. */
  async reconcile(runtimeSessionId: string, messages: readonly RuntimeMessage[]): Promise<void> {
    await this.flush()
    for (const message of messages) {
      if (isInternalRuntimeMessage(message)) { this.suppress(message.id); continue }
      if (message.role !== 'assistant' || !id(message.id) || this.internal.has(message.id) || this.finalized.has(message.id)) continue
      this.roles.set(message.id, 'assistant')
      this.early.delete(message.id)
      this.applySnapshot(runtimeSessionId, message)
    }
    await this.flush()
  }

  async final(runtimeSessionId: string, message: RuntimeMessage): Promise<void> {
    await this.flush()
    if (message.role !== 'assistant' || this.internal.has(message.id) || isInternalRuntimeMessage(message)) return
    this.roles.set(message.id, 'assistant')
    this.applySnapshot(runtimeSessionId, { ...message, completed: true })
    await this.flush()
  }

  private applySnapshot(runtimeSessionId: string, message: RuntimeMessage): void {
    const body = snapshotTextParts(message), final = message.completed === true, messageId = message.id
    if (final) this.finalized.add(messageId)
    if (!body.length) return
    const positions = this.parts.get(messageId)
    const observed = [...positions ?? []].filter(([, value]) => value.ordered)
    const matches = observed.length === body.length && body.every((part, index) => part.partId === observed[index]?.[0])
    // Stage an aggregate as a non-positioned completeness check. A snapshot
    // from a new process can match already persisted positions by part ID.
    this.stage({ kind: 'text', runtimeSessionId, messageId, text: body.map(part => part.text).join('\n').slice(0, textLimit), final })
    for (const { partId, text: raw } of body) {
      if (!partId) continue
      this.calibrated.add(`${messageId}:${partId}`)
      const previous = positions?.get(partId)
      const text = raw.slice(0, textLimit)
      if (!final && previous && (previous.final || text.length < previous.text.length)) continue
      if (previous) positions!.set(partId, { ...previous, text, final })
      this.stage({ kind: 'text', runtimeSessionId, messageId, partId, text, final, ...(matches ? { ordered: true } : {}) })
    }
  }

  private key(part: VisibleText): string { return `${part.runtimeSessionId}:${part.messageId}:${part.partId ?? ''}` }

  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined }
    const changes = [...this.dirty.values()]
    this.dirty.clear()
    this.pending = this.pending.catch(() => undefined).then(async () => {
      for (const [index, change] of changes.entries()) {
        if (this.internal.has(change.messageId) || this.roles.get(change.messageId) !== 'assistant') continue
        const key = this.key(change), version = JSON.stringify([change.text, change.final, change.ordered])
        if (this.published.get(key) === version) continue
        try { await this.publish(change) }
        catch (error) {
          for (const pending of changes.slice(index)) if (!this.dirty.has(this.key(pending))) this.dirty.set(this.key(pending), pending)
          throw error
        }
        this.published.set(key, version)
      }
    })
    await this.pending
  }
}
