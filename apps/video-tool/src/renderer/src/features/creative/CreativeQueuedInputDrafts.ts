import type { CreativeInputReference, CreativeQueuedInput, CreativeRequest } from '../../../../shared/creative/contracts'

export type CreativeQueueChange = Extract<CreativeRequest, { type: 'updateQueuedInput' }>
export type CreativeQueuedInputDraft = Readonly<{
  sessionId: string; operationId: string; baseRevision: number; baseText: string; text: string
  origin?: CreativeQueuedInput['origin']
  context: readonly CreativeInputReference[]; pending?: CreativeQueueChange; notRecorded?: boolean
}>
const storageKey = 'creative-queued-input-drafts-v1'
const identity = (sessionId: string, operationId: string) => JSON.stringify([sessionId, operationId])

/** Renderer edit drafts are distinct from Main's admitted immutable input
 * identity. Persist before admitting a change; an unacknowledged mutation keeps
 * its exact command across navigation/restart and is never replayed by a read. */
export class CreativeQueuedInputDrafts {
  private entries = new Map<string, CreativeQueuedInputDraft>()
  private listeners = new Set<() => void>()
  private version = 0
  private persistenceError: unknown
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'>) {
    try {
      const values: unknown = JSON.parse(storage.getItem(storageKey) ?? '[]')
      if (Array.isArray(values)) for (const value of values) {
        if (!value || typeof value !== 'object') continue
        const entry = value as CreativeQueuedInputDraft
        if (typeof entry.sessionId !== 'string' || typeof entry.operationId !== 'string' || !Number.isSafeInteger(entry.baseRevision) || entry.baseRevision < 1 || typeof entry.baseText !== 'string' || typeof entry.text !== 'string' || !Array.isArray(entry.context)) continue
        if (entry.origin !== undefined && !['goal_repair', 'answer_only', 'decision_followup'].includes(entry.origin)) continue
        if (entry.pending && (entry.pending.type !== 'updateQueuedInput' || entry.pending.sessionId !== entry.sessionId || entry.pending.inputOperationId !== entry.operationId || typeof entry.pending.operationId !== 'string' || entry.pending.expectedRevision !== entry.baseRevision)) continue
        this.entries.set(identity(entry.sessionId, entry.operationId), entry)
      }
    } catch { /* A damaged browser cache cannot authorize a business mutation. */ }
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  snapshot = () => this.version
  get(sessionId: string, operationId: string) { return this.entries.get(identity(sessionId, operationId)) }
  list(sessionId: string) { return [...this.entries.values()].filter(entry => entry.sessionId === sessionId) }
  flush() {
    try { this.storage.setItem(storageKey, JSON.stringify([...this.entries.values()])); this.persistenceError = undefined }
    catch (error) { this.persistenceError = error; throw error }
  }
  private changed() {
    try { this.flush() } catch { /* Keep the edit in memory; the leave barrier must retry persistence. */ }
    this.version++; for (const listener of this.listeners) listener()
  }
  begin(input: CreativeQueuedInput): CreativeQueuedInputDraft {
    const existing = this.get(input.sessionId, input.operationId)
    if (existing) {
      if (input.origin && existing.origin !== input.origin) {
        const retained = { ...existing, origin: input.origin }
        this.entries.set(identity(input.sessionId, input.operationId), retained); this.changed(); return retained
      }
      return existing
    }
    const entry = { sessionId: input.sessionId, operationId: input.operationId, baseRevision: input.revision, baseText: input.text, text: input.text, context: input.context, ...(input.origin ? { origin: input.origin } : {}) }
    this.entries.set(identity(input.sessionId, input.operationId), entry); this.changed(); return entry
  }
  edit(sessionId: string, operationId: string, text: string) {
    const entry = this.get(sessionId, operationId)
    if (!entry || entry.pending || entry.origin) return
    this.entries.set(identity(sessionId, operationId), { ...entry, text }); this.changed()
  }
  rebase(input: CreativeQueuedInput) {
    const entry = this.get(input.sessionId, input.operationId)
    if (!entry || input.origin || entry.origin || entry.pending && !entry.notRecorded) return
    const { pending: _pending, notRecorded: _notRecorded, ...current } = entry
    this.entries.set(identity(input.sessionId, input.operationId), { ...current, baseRevision: input.revision, baseText: input.text, context: input.context }); this.changed()
  }
  discard(sessionId: string, operationId: string) {
    const entry = this.get(sessionId, operationId)
    if (entry?.pending && !entry.notRecorded) return
    this.entries.delete(identity(sessionId, operationId)); this.changed()
  }
  prepare(input: CreativeQueuedInput, remove: boolean): CreativeQueueChange {
    if (input.origin && !remove) throw new Error(`creative_queue_${input.origin}_read_only`)
    const entry = this.begin(input)
    if (entry.origin && (!remove || entry.pending && !entry.pending.remove)) throw new Error(`creative_queue_${entry.origin}_read_only`)
    if (entry.pending) {
      this.entries.set(identity(input.sessionId, input.operationId), { ...entry, notRecorded: false }); this.changed()
      if (this.persistenceError) throw this.persistenceError
      return entry.pending
    }
    if (entry.baseRevision !== input.revision) throw new Error('creative_queue_edit_revision_changed')
    const pending: CreativeQueueChange = { type: 'updateQueuedInput', operationId: crypto.randomUUID(), sessionId: input.sessionId, inputOperationId: input.operationId, expectedRevision: entry.baseRevision, ...(remove ? { remove: true } : { text: entry.text }) }
    this.entries.set(identity(input.sessionId, input.operationId), { ...entry, pending }); this.changed()
    // Do not cross Main if browser persistence failed. The local draft remains
    // available and the user can retry after storage becomes writable.
    if (this.persistenceError) throw this.persistenceError
    return pending
  }
  acknowledge(request: CreativeQueueChange) {
    const entry = this.get(request.sessionId, request.inputOperationId)
    if (!entry?.pending || JSON.stringify(entry.pending) !== JSON.stringify(request)) return
    if (request.remove && entry.text !== entry.baseText && !entry.origin) {
      const { pending: _pending, notRecorded: _notRecorded, ...draft } = entry
      this.entries.set(identity(entry.sessionId, entry.operationId), draft)
    } else this.entries.delete(identity(entry.sessionId, entry.operationId))
    this.changed()
  }
  /** The exact command survives a not-recorded read until another explicit
   * attempt or a deliberate review of a different current revision. */
  notRecorded(sessionId: string, operationId: string) {
    const entry = this.get(sessionId, operationId)
    if (!entry) return
    this.entries.set(identity(sessionId, operationId), { ...entry, notRecorded: true }); this.changed()
  }
}

let browserDrafts: CreativeQueuedInputDrafts | undefined
export const creativeQueuedInputDrafts = () => browserDrafts ??= new CreativeQueuedInputDrafts(localStorage)
