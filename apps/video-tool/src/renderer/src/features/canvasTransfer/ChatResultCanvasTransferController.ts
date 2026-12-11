import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  ChatResultCanvasTransferError,
  type AddChatResultToCanvasRequest,
  type ChatResultCanvasReceipt,
  type ChatResultCanvasTargetOption,
  type ChatResultCanvasTransferApi,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import { parseChatResultSource } from '../../../../shared/ipc/chatResultCanvasTransferValidation'
import { readCanvasTransferFailure, type CanvasTransferFailure, type ChatResultCanvasTransferIntent } from './canvasTransferTypes'
import { canvasTransferTargetLabels } from './canvasTransferTargetLabels'
import type { CanvasTransferEventJournal } from './CanvasTransferEventJournal'

export type PendingCanvasTransfer = Readonly<{
  request: AddChatResultToCanvasRequest
  intent: ChatResultCanvasTransferIntent
  failure?: CanvasTransferFailure
  targetTitle?: string
}>
export type PendingCanvasTransferStore = Readonly<{
  load(): PendingCanvasTransfer | undefined
  save(value: PendingCanvasTransfer): void
  clear(): void
  recent(): string | undefined
  remember(workspaceItemId: string): void
}>
export type CanvasTransferUiApi = Pick<ChatResultCanvasTransferApi,
  'listChatResultCanvasTargets' | 'addChatResultToCanvas' |
  'getChatResultCanvasTransferReceipt' | 'onChatResultCanvasTransferred'>
export type CanvasTransferState = Readonly<{
  open: boolean
  intent: ChatResultCanvasTransferIntent | undefined
  targets: readonly ChatResultCanvasTargetOption[]
  targetsStatus: 'idle' | 'loading' | 'ready' | 'failed'
  targetMode: 'existing' | 'new'
  selectedId: string
  newTitle: string
  targetTitle: string | undefined
  status: 'idle' | 'submitting' | 'recovering' | 'uncertain' | 'failed' | 'published'
  error: CanvasTransferFailure | undefined
  request: AddChatResultToCanvasRequest | undefined
  receipt: ChatResultCanvasReceipt | undefined
}>
const emptyState = (): CanvasTransferState => ({
  open: false, intent: undefined, targets: [], targetsStatus: 'idle', targetMode: 'existing',
  selectedId: '', newTitle: '', targetTitle: undefined, status: 'idle', error: undefined, request: undefined, receipt: undefined,
})
const busy = (state: CanvasTransferState) => state.status === 'submitting' || state.status === 'recovering'
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/u.test(value)
// Neither retryable nor a business code proves that publication never happened.
// These rejections may release a request only when Main returns an absent operation.
const absentOperationRejections = new Set([
  'transfer_request_invalid', 'transfer_source_owner_missing', 'transfer_source_missing',
  'transfer_source_invalid', 'transfer_source_ambiguous', 'transfer_original_missing', 'transfer_original_changed',
  'transfer_recipe_unavailable', 'transfer_target_invalid', 'transfer_target_missing', 'transfer_target_changed',
])

/** Owns only intent, target selection, and recovery. Main owns every mutation and recipe. */
export class ChatResultCanvasTransferController {
  private state: CanvasTransferState = emptyState()
  private readonly listeners = new Set<() => void>()
  private loadingSequence = 0
  private selectionTouched = false
  private inFlight: Promise<void> | undefined
  private readonly timeoutMs: number
  constructor(private readonly dependencies: Readonly<{
    api: CanvasTransferUiApi | undefined
    store?: PendingCanvasTransferStore
    operationId?: () => string
    timeoutMs?: number
    eventJournal?: Pick<CanvasTransferEventJournal, 'record'>
  }>) {
    this.timeoutMs = dependencies.timeoutMs ?? 30_000
    const pending = dependencies.store?.load()
    if (pending) this.state = {
      ...this.state, request: pending.request, intent: pending.intent, targetTitle: pending.targetTitle, status: 'uncertain',
      error: pending.failure,
      targetMode: pending.request.target.kind,
      selectedId: pending.request.target.kind === 'existing' ? pending.request.target.workspaceItemId : '',
      newTitle: pending.request.target.kind === 'new' ? pending.request.target.title : '',
    }
  }
  readonly snapshot = (): CanvasTransferState => this.state
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  connect(): () => void {
    return this.dependencies.api?.onChatResultCanvasTransferred?.((event) => {
      this.dependencies.eventJournal?.record(event)
      const { receipt } = event
      if (this.state.request?.operationId === receipt.operationId) this.acceptReceipt(receipt)
    }) ?? (() => undefined)
  }
  async open(intent: ChatResultCanvasTransferIntent): Promise<void> {
    // An unconfirmed publication must not be retargeted by another result menu.
    if (this.state.request) { this.update({ open: true }); return }
    if (this.state.open || busy(this.state)) return
    this.selectionTouched = false
    try {
      this.state = { ...emptyState(), open: true, intent: Object.freeze({ ...intent, source: Object.freeze(parseChatResultSource(intent.source)) }) }
    } catch {
      this.state = { ...emptyState(), open: true, intent, status: 'failed', error: { code: 'transfer_source_invalid', retryable: false } }
      this.emit()
      return
    }
    this.emit()
    await this.reloadTargets()
  }
  reopen(): void { if (this.state.request) this.update({ open: true }) }
  close(): void {
    if (busy(this.state)) return
    this.loadingSequence += 1
    this.update({ open: false })
  }
  dismissNotice(): void {
    // Unconfirmed operations stay recoverable, including after a renderer restart.
    if (!this.state.request) this.update({ receipt: undefined, status: 'idle', error: undefined })
  }
  async reloadTargets(preserveError = false): Promise<void> {
    if (this.state.request || busy(this.state)) return
    const sequence = ++this.loadingSequence
    this.update({ targetsStatus: 'loading', error: preserveError ? this.state.error : undefined })
    try {
      if (!this.dependencies.api?.listChatResultCanvasTargets) throw new ChatResultCanvasTransferError('transfer_bridge_unavailable', false)
      const targets = await this.deadline(this.dependencies.api.listChatResultCanvasTargets())
      if (sequence !== this.loadingSequence) return
      const selectedStillExists = targets.some((target) => target.workspaceItemId === this.state.selectedId)
      const recent = this.dependencies.store?.recent()
      const recentTarget = targets.find((target) => target.workspaceItemId === recent)
      const selectedId = selectedStillExists ? this.state.selectedId : this.selectionTouched ? '' :
        recentTarget?.workspaceItemId ?? (targets.length === 1 ? targets[0]!.workspaceItemId : '')
      this.update({
        targets, targetsStatus: 'ready', selectedId,
        targetMode: targets.length === 0 ? 'new' : this.state.targetMode,
      })
    } catch {
      if (sequence === this.loadingSequence) this.update({ targetsStatus: 'failed', error: { code: 'transfer_targets_unavailable', retryable: true } })
    }
  }
  selectExisting(workspaceItemId: string): void {
    if (this.state.request || busy(this.state)) return
    this.selectionTouched = true
    this.update({ targetMode: 'existing', selectedId: workspaceItemId, error: undefined })
  }
  chooseNew(): void {
    if (this.state.request || busy(this.state)) return
    this.selectionTouched = true
    this.update({ targetMode: 'new', error: undefined })
  }
  setNewTitle(newTitle: string): void {
    if (this.state.request || busy(this.state)) return
    this.update({ newTitle, error: undefined })
  }
  submit(language: InterfaceLanguage = 'en'): Promise<void> {
    if (this.inFlight) return this.inFlight
    if (this.state.receipt || !this.state.intent) return Promise.resolve()
    if (this.state.request) return this.recover()
    if (this.state.targetsStatus !== 'ready') return Promise.resolve()
    const selected = this.state.targets.find((target) => target.workspaceItemId === this.state.selectedId)
    const title = this.state.newTitle.trim()
    const code = this.state.targetMode === 'existing' ? (!selected ? 'transfer_target_required' : undefined) :
      !title ? 'transfer_title_required' : title.length > 120 || /[\u0000-\u001f\u007f]/u.test(title) ? 'transfer_title_invalid' : undefined
    if (code) { this.update({ error: { code, retryable: false } }); return Promise.resolve() }
    const request: AddChatResultToCanvasRequest = Object.freeze({
      operationId: this.dependencies.operationId?.() ?? crypto.randomUUID(),
      source: this.state.intent.source,
      target: Object.freeze(this.state.targetMode === 'existing' ?
        { kind: 'existing' as const, workspaceItemId: selected!.workspaceItemId, expectedGraphRevision: selected!.graphRevision } :
        { kind: 'new' as const, title }),
    })
    const targetTitle = selected && request.target.kind === 'existing' ?
      canvasTransferTargetLabels(this.state.targets, language).get(selected.workspaceItemId) ?? selected.title : title
    this.dependencies.store?.save({ request, intent: this.state.intent, targetTitle })
    this.update({ request, targetTitle, status: 'submitting', error: undefined })
    return this.track(this.publish(request))
  }
  recover(): Promise<void> {
    if (this.inFlight) return this.inFlight
    const request = this.state.request
    if (!request || this.state.receipt) return Promise.resolve()
    const priorFailure = this.state.error
    this.update({ status: 'recovering', error: undefined })
    return this.track((async () => {
      try {
        const receipt = await this.lookup(request.operationId)
        if (this.acceptReceipt(receipt)) return
        if (!this.owns(request.operationId)) return
        if (receipt !== undefined) {
          this.markUncertain(request, { code: 'transfer_reply_invalid', retryable: false })
          return
        }
        if (priorFailure && absentOperationRejections.has(priorFailure.code)) {
          await this.releaseRejectedRequest(request, priorFailure)
          return
        }
        // Only an explicit user recovery action resends, and always the exact same request.
        if (priorFailure?.retryable === false) {
          this.update({ status: 'uncertain', error: priorFailure })
          return
        }
        await this.publish(request)
      } catch (error) {
        // A transient query failure cannot upgrade a check-only rejection to a
        // retryable publication or erase the evidence of a known rejection.
        const failure = priorFailure && (priorFailure.retryable === false || absentOperationRejections.has(priorFailure.code))
          ? priorFailure : readCanvasTransferFailure(error)
        if (this.owns(request.operationId)) this.markUncertain(request, failure)
      }
    })())
  }
  private async publish(request: AddChatResultToCanvasRequest): Promise<void> {
    try {
      if (!this.dependencies.api?.addChatResultToCanvas) throw new ChatResultCanvasTransferError('transfer_bridge_unavailable', false)
      // A late response is still useful after the deadline; it cannot become a second operation.
      const publication = this.dependencies.api.addChatResultToCanvas(request).then((receipt) => {
        if (!this.acceptReceipt(receipt)) throw new ChatResultCanvasTransferError('transfer_reply_invalid')
        return receipt
      })
      await this.deadline(publication)
    } catch (error) {
      if (!this.owns(request.operationId)) return
      const failure = readCanvasTransferFailure(error)
      try {
        const receipt = await this.lookup(request.operationId)
        if (this.acceptReceipt(receipt)) return
        if (!this.owns(request.operationId)) return
        if (receipt !== undefined) {
          this.markUncertain(request, { code: 'transfer_reply_invalid', retryable: false })
          return
        }
        // Main has confirmed that it does not own this rejected operation.
        // Unknown/timeout/query failure and malformed receipts never unlock it.
        if (absentOperationRejections.has(failure.code)) {
          await this.releaseRejectedRequest(request, failure)
          return
        }
      } catch { /* Preserve the original operation when lookup itself is unavailable. */ }
      if (this.owns(request.operationId)) this.markUncertain(request, failure)
    }
  }
  private lookup(operationId: string): Promise<ChatResultCanvasReceipt | undefined> {
    if (!this.dependencies.api?.getChatResultCanvasTransferReceipt) return Promise.reject(new ChatResultCanvasTransferError('transfer_bridge_unavailable'))
    return this.deadline(this.dependencies.api.getChatResultCanvasTransferReceipt(operationId))
  }
  private acceptReceipt(receipt: ChatResultCanvasReceipt | undefined): boolean {
    if (!receipt) return false
    if (this.state.receipt?.operationId === receipt.operationId) return true
    const request = this.state.request
    if (!request || receipt.operationId !== request.operationId || receipt.state !== 'published' ||
      ![receipt.targetWorkspaceItemId, receipt.workflowId, receipt.nodeId, receipt.runId, receipt.artifactId].every(validId) ||
      typeof receipt.targetTitle !== 'string' || !receipt.targetTitle.trim() ||
      !Number.isSafeInteger(receipt.graphRevision) || receipt.graphRevision < 0 ||
      (request.target.kind === 'existing' && receipt.targetWorkspaceItemId !== request.target.workspaceItemId)) return false
    if (this.clearPendingOperation(request.operationId)) this.dependencies.store?.remember(receipt.targetWorkspaceItemId)
    this.inFlight = undefined
    this.update({ receipt: Object.freeze({ ...receipt }), request: undefined, open: false, status: 'published', error: undefined })
    return true
  }
  private track(promise: Promise<void>): Promise<void> {
    const tracked = promise.finally(() => { if (this.inFlight === tracked) this.inFlight = undefined })
    if (!this.state.receipt) this.inFlight = tracked
    return tracked
  }
  private owns(operationId: string): boolean { return this.state.request?.operationId === operationId }
  private async releaseRejectedRequest(request: AddChatResultToCanvasRequest, failure: CanvasTransferFailure): Promise<void> {
    if (!this.owns(request.operationId)) return
    this.clearPendingOperation(request.operationId)
    this.inFlight = undefined
    this.selectionTouched = true
    this.update({
      request: undefined, status: 'failed', error: failure, targetTitle: undefined,
      ...(failure.code.startsWith('transfer_target_') ? { selectedId: '' } : {}),
    })
    // Refresh revisions and remove unavailable targets without silently picking
    // another Canvas. A user's next submission allocates a fresh operationId.
    await this.reloadTargets(true)
  }
  private clearPendingOperation(operationId: string): boolean {
    const store = this.dependencies.store
    // A recreated controller may already own a newer journal. Late responses
    // from the old instance must not clear it or replace the recent preference.
    if (!store || store.load()?.request.operationId !== operationId) return false
    store.clear()
    return true
  }
  private markUncertain(request: AddChatResultToCanvasRequest, failure: CanvasTransferFailure): void {
    if (this.state.intent && this.dependencies.store?.load()?.request.operationId === request.operationId)
      this.dependencies.store.save({ request, intent: this.state.intent, failure, ...(this.state.targetTitle ? { targetTitle: this.state.targetTitle } : {}) })
    this.update({ status: 'uncertain', error: failure })
  }
  private async deadline<T>(promise: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([promise, new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new ChatResultCanvasTransferError('transfer_outcome_unknown')), this.timeoutMs)
      })])
    } finally { if (timer) clearTimeout(timer) }
  }
  private update(patch: Partial<CanvasTransferState>): void { this.state = { ...this.state, ...patch }; this.emit() }
  private emit(): void { for (const listener of this.listeners) listener() }
}
