import type { ChatResultCanvasTransferredEvent } from '../../../../shared/ipc/chatResultCanvasTransfer'

const storageKey = 'hoodmagic.chat-result-canvas.events.v1'
type JournalStorage = Pick<Storage, 'getItem' | 'setItem'>
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))
const identity = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/u.test(value)
const document = (value: unknown): value is ChatResultCanvasTransferredEvent['workflow'] =>
  record(value) && identity(value.id) && identity(value.projectId) &&
  Number.isSafeInteger(value.revision) && Number(value.revision) >= 0 &&
  Array.isArray(value.nodes) && Array.isArray(value.edges) && record(value.viewport)

/** Main owns the safe graph projection; check journal corruption/ownership without rewriting it. */
export function isCanvasTransferEvent(value: unknown): value is ChatResultCanvasTransferredEvent {
  if (!record(value) || !record(value.receipt) || !document(value.beforeWorkflow) || !document(value.workflow)) return false
  const { receipt, beforeWorkflow, workflow } = value
  return receipt.state === 'published' &&
    [receipt.operationId, receipt.targetWorkspaceItemId, receipt.workflowId, receipt.nodeId, receipt.runId, receipt.artifactId].every(identity) &&
    receipt.workflowId === workflow.id && beforeWorkflow.id === workflow.id &&
    receipt.targetWorkspaceItemId === workflow.projectId && beforeWorkflow.projectId === workflow.projectId &&
    Number.isSafeInteger(receipt.graphRevision) && Number(receipt.graphRevision) >= 0 &&
    receipt.graphRevision === workflow.revision && beforeWorkflow.revision <= workflow.revision &&
    workflow.nodes.some((node) => record(node) && node.id === receipt.nodeId)
}

/**
 * A profile-local inbox/tombstone journal, not a second History system.
 * Only unconsumed Main events retain graphs. Consumed operation IDs survive
 * remount/restart so receipt replay cannot turn an undo into another addition.
 */
export class CanvasTransferEventJournal {
  private readonly events = new Map<string, ChatResultCanvasTransferredEvent>()
  private readonly consumed = new Set<string>()
  private readonly listeners = new Set<() => void>()
  constructor(private readonly storage?: JournalStorage) {
    try {
      const text = storage?.getItem(storageKey)
      if (!text || text.length > 8_000_000) return
      const value: unknown = JSON.parse(text)
      if (!record(value) || !Array.isArray(value.pending) || !Array.isArray(value.consumed)) return
      for (const id of value.consumed) if (identity(id)) this.consumed.add(id)
      for (const event of value.pending) {
        if (isCanvasTransferEvent(event) && !this.consumed.has(event.receipt.operationId))
          this.events.set(event.receipt.operationId, structuredClone(event))
      }
    } catch { /* A damaged or unavailable extra journal must not alter a Canvas graph. */ }
  }
  record(event: ChatResultCanvasTransferredEvent): boolean {
    if (!isCanvasTransferEvent(event)) return false
    const id = event.receipt.operationId
    if (this.consumed.has(id) || this.events.has(id)) return false
    this.events.set(id, structuredClone(event))
    this.persist()
    this.emit()
    return true
  }
  hasConsumed(operationId: string): boolean { return this.consumed.has(operationId) }
  pending(workflowId: string): readonly ChatResultCanvasTransferredEvent[] {
    return [...this.events.values()].filter((event) => event.workflow.id === workflowId)
      .sort((left, right) => left.workflow.revision - right.workflow.revision)
      .map((event) => structuredClone(event))
  }
  consume(operationIds: readonly string[]): void {
    let changed = false
    for (const id of operationIds) {
      if (!this.events.has(id)) continue
      this.events.delete(id)
      this.consumed.add(id)
      changed = true
    }
    if (changed) { this.persist(); this.emit() }
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private persist(): void {
    try {
      this.storage?.setItem(storageKey, JSON.stringify({ pending: [...this.events.values()], consumed: [...this.consumed] }))
    } catch { /* Retain the live inbox if profile storage is denied/full. Main receipt replay remains authoritative. */ }
  }
  private emit(): void {
    for (const listener of this.listeners) {
      try { listener() } catch { /* A failed consumer must not interrupt root receipt handling or erase the inbox. */ }
    }
  }
}

let profileJournal: CanvasTransferEventJournal | undefined
export function getCanvasTransferEventJournal(): CanvasTransferEventJournal {
  if (!profileJournal) {
    let storage: JournalStorage | undefined
    try { if (typeof window !== 'undefined') storage = window.localStorage } catch { /* Use the process-local inbox. */ }
    profileJournal = new CanvasTransferEventJournal(storage)
  }
  return profileJournal
}
