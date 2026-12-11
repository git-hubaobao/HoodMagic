import type { WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import {
  type ChatResultCanvasReceipt,
  type ChatResultCanvasTransferApi,
  ChatResultCanvasTransferError,
  type ChatResultSource,
  type ConvertChatResultCanvasNodeRequest,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import { parseChatResultSource, transferIdentity } from '../../../../shared/ipc/chatResultCanvasTransferValidation'
import { type CanvasTransferFailure, readCanvasTransferFailure } from './canvasTransferTypes'

export type LegacyConversionApi = Partial<
  Pick<
    ChatResultCanvasTransferApi,
    | 'getChatResultCanvasLegacySource'
    | 'convertChatResultCanvasNode'
    | 'getChatResultCanvasTransferReceipt'
    | 'onChatResultCanvasTransferred'
  >
>
export type PendingLegacyConversion = Readonly<{
  request: ConvertChatResultCanvasNodeRequest
  failure?: CanvasTransferFailure
}>
export type PendingLegacyConversionStore = Readonly<{
  load(): PendingLegacyConversion | undefined
  save(value: PendingLegacyConversion): void
  clear(operationId: string): void
}>
export type LegacyConversionNodeState = Readonly<{
  sourceStatus: 'idle' | 'loading' | 'verified' | 'unavailable'
  source: ChatResultSource | undefined
  verificationKey: string
  status: 'idle' | 'preparing' | 'submitting' | 'recovering' | 'uncertain' | 'failed' | 'published'
  error: CanvasTransferFailure | undefined
  receipt: ChatResultCanvasReceipt | undefined
}>
export type LegacyConversionState = Readonly<{
  nodes: Readonly<Record<string, LegacyConversionNodeState>>
  pending: ConvertChatResultCanvasNodeRequest | undefined
  activeNodeId: string | undefined
}>
export const emptyLegacyConversionNode: LegacyConversionNodeState = Object.freeze({
  sourceStatus: 'idle',
  source: undefined,
  verificationKey: '',
  status: 'idle',
  error: undefined,
  receipt: undefined,
})
export const isLegacyConversionNode = (node: WorkflowNode | undefined): boolean =>
  node?.type === 'image_result' || node?.type === 'imported_result'
export const legacyConversionVerificationKey = (workflow: WorkflowDocument, nodeId: string): string =>
  JSON.stringify([workflow.id, workflow.revision, workflow.nodes.find((node) => node.id === nodeId)])

// These Main rejections, together with an explicit "no operation" receipt read,
// prove admission did not occur. A timeout or a failed lookup never proves it.
const admissionRejections = new Set([
  'canvas_revision_conflict',
  'transfer_request_invalid',
  'transfer_legacy_source_unavailable',
  'transfer_source_owner_missing',
  'transfer_source_missing',
  'transfer_source_invalid',
  'transfer_source_ambiguous',
  'transfer_original_missing',
  'transfer_original_changed',
  'transfer_recipe_unavailable',
  'transfer_target_invalid',
  'transfer_target_missing',
  'transfer_target_changed',
])

/** One node command at a time, owned by this Canvas context, never by the current global project. */
export class LegacyChatResultConversionController {
  private state: LegacyConversionState = { nodes: {}, pending: undefined, activeNodeId: undefined }
  private readonly listeners = new Set<() => void>()
  private readonly sourceSequences = new Map<string, number>()
  private inFlight: Promise<void> | undefined
  private alive = true
  private generation = 0
  constructor(
    private readonly d: Readonly<{
      workflowId: string
      api: LegacyConversionApi
      readWorkflow(): WorkflowDocument
      flushWorkflow(): Promise<WorkflowDocument>
      store?: PendingLegacyConversionStore
      operationId?: () => string
      timeoutMs?: number
    }>,
  ) {
    const saved = d.store?.load()
    if (saved?.request.workflowId === d.workflowId)
      this.state = {
        ...this.state,
        pending: Object.freeze({ ...saved.request }),
        nodes: { [saved.request.nodeId]: { ...emptyLegacyConversionNode, status: 'uncertain', error: saved.failure } },
      }
  }
  readonly snapshot = (): LegacyConversionState => this.state
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  connect(): () => void {
    const resuming = !this.alive
    this.alive = true
    // Child passive effects can run before their parent's effect. First
    // connection must not invalidate an eligibility lookup they just started.
    const generation = this.generation
    const disconnect = this.d.api.onChatResultCanvasTransferred?.(({ receipt }) => {
      if (this.ownsGeneration(generation)) this.acceptReceipt(receipt)
    })
    // A remounted Canvas may already contain the converted node. Reconcile its
    // saved operation by ID, even if the legacy menu no longer exists. No resend.
    if (this.state.pending) {
      // StrictMode can reconnect while the old generation's lookup is pending.
      // Wait for it, then query in this generation; never resend on reconnect.
      void (this.inFlight ?? Promise.resolve()).then(() => {
        if (this.ownsGeneration(generation) && this.state.pending) return this.checkPending(false)
      })
    }
    if (resuming) {
      for (const nodeId of Object.keys(this.state.nodes)) void this.verifySource(nodeId)
      this.emit()
    }
    return () => {
      disconnect?.()
      if (generation === this.generation) {
        this.alive = false
        ++this.generation
        const nodes = Object.fromEntries(
          Object.entries(this.state.nodes).map(([nodeId, state]) => [
            nodeId,
            {
              ...state,
              sourceStatus: 'idle' as const,
              source: undefined,
              verificationKey: '',
              status:
                state.status === 'preparing'
                  ? ('idle' as const)
                  : state.status === 'submitting' || state.status === 'recovering'
                    ? ('uncertain' as const)
                    : state.status,
            },
          ]),
        )
        this.state = { ...this.state, nodes }
      }
    }
  }
  synchronize(workflow: WorkflowDocument): void {
    if (workflow.id !== this.d.workflowId) return
    // After the authoritative event replaces a node, discard its completed UI
    // state. Undo can then verify the restored legacy node and start a new,
    // explicitly requested conversion, rather than reusing a published command.
    for (const [nodeId, state] of Object.entries(this.state.nodes)) {
      if (state.status === 'published' && !isLegacyConversionNode(workflow.nodes.find((node) => node.id === nodeId))) {
        const nodes = { ...this.state.nodes }
        delete nodes[nodeId]
        this.state = { ...this.state, nodes }
        this.emit()
      }
    }
  }
  async verifySource(nodeId: string, expectedKey?: string): Promise<void> {
    const workflow = this.currentWorkflow(nodeId)
    if (!workflow) return
    const verificationKey = legacyConversionVerificationKey(workflow, nodeId)
    if (expectedKey !== undefined && expectedKey !== verificationKey) return
    const previous = this.node(nodeId)
    if (
      previous.verificationKey === verificationKey &&
      (previous.sourceStatus === 'loading' || previous.sourceStatus === 'verified')
    )
      return
    const sequence = (this.sourceSequences.get(nodeId) ?? 0) + 1
    this.sourceSequences.set(nodeId, sequence)
    const generation = this.generation
    this.updateNode(nodeId, { sourceStatus: 'loading', source: undefined, verificationKey })
    const owns = () =>
      this.ownsGeneration(generation) &&
      sequence === this.sourceSequences.get(nodeId) &&
      this.currentWorkflow(nodeId) &&
      legacyConversionVerificationKey(this.d.readWorkflow(), nodeId) === verificationKey
    try {
      if (!this.d.api.getChatResultCanvasLegacySource)
        throw new ChatResultCanvasTransferError('transfer_bridge_unavailable', false)
      const value = await this.deadline(
        this.d.api.getChatResultCanvasLegacySource({ workflowId: this.d.workflowId, nodeId }),
      )
      // A truthy label or partial object is not positive provenance.
      const source = value === undefined ? undefined : Object.freeze(parseChatResultSource(value))
      if (owns()) this.updateNode(nodeId, { sourceStatus: source ? 'verified' : 'unavailable', source })
    } catch {
      if (owns()) this.updateNode(nodeId, { sourceStatus: 'unavailable', source: undefined })
    }
  }
  submit(nodeId: string): Promise<void> {
    if (this.inFlight) return this.inFlight
    if (this.state.activeNodeId) return Promise.resolve()
    if (this.state.pending) return this.state.pending.nodeId === nodeId ? this.recover(nodeId) : Promise.resolve()
    const workflow = this.currentWorkflow(nodeId),
      node = this.node(nodeId)
    if (
      !workflow ||
      !node.source ||
      node.sourceStatus !== 'verified' ||
      node.status === 'published' ||
      node.verificationKey !== legacyConversionVerificationKey(workflow, nodeId)
    )
      return Promise.resolve()
    const generation = this.generation
    this.state = { ...this.state, activeNodeId: nodeId }
    this.updateNode(nodeId, { status: 'preparing', error: undefined })
    return this.track(
      (async () => {
        try {
          const saved = await this.d.flushWorkflow()
          if (!this.ownsGeneration(generation)) return
          if (
            saved.id !== this.d.workflowId ||
            !this.currentWorkflow(nodeId) ||
            !isLegacyConversionNode(saved.nodes.find((item) => item.id === nodeId))
          ) {
            throw new ChatResultCanvasTransferError('transfer_target_changed', false)
          }
          const request: ConvertChatResultCanvasNodeRequest = Object.freeze({
            operationId: this.d.operationId?.() ?? crypto.randomUUID(),
            workflowId: this.d.workflowId,
            nodeId,
            expectedGraphRevision: saved.revision,
          })
          this.d.store?.save({ request })
          this.state = { ...this.state, pending: request }
          this.updateNode(nodeId, { status: 'submitting' })
          await this.publish(request, generation)
        } catch (error) {
          if (this.ownsGeneration(generation) && !this.state.pending) {
            const failure = readCanvasTransferFailure(error)
            this.updateNode(nodeId, {
              status: 'failed',
              error:
                failure.code === 'transfer_outcome_unknown'
                  ? { code: 'legacy_canvas_save_failed', retryable: true }
                  : failure,
            })
          }
        }
      })(),
    )
  }
  recover(nodeId: string): Promise<void> {
    if (this.state.pending?.nodeId !== nodeId) return Promise.resolve()
    return this.checkPending(true)
  }
  private checkPending(resend: boolean): Promise<void> {
    if (this.inFlight) return this.inFlight
    const request = this.state.pending
    if (!request || !this.alive || this.d.readWorkflow().id !== this.d.workflowId) return Promise.resolve()
    const generation = this.generation,
      failure = this.node(request.nodeId).error
    this.state = { ...this.state, activeNodeId: request.nodeId }
    this.updateNode(request.nodeId, { status: 'recovering', error: undefined })
    return this.track(
      (async () => {
        try {
          const receipt = await this.lookup(request.operationId)
          if (!this.owns(request, generation) || this.acceptReceipt(receipt)) return
          if (receipt) throw new ChatResultCanvasTransferError('transfer_reply_invalid')
          // A previous definitive rejection survives a failed receipt read or
          // remount. Only this successful absence read can release its lock.
          if (this.releaseRejected(request, failure)) return
          if (resend && failure?.retryable !== false) await this.publish(request, generation)
          else this.markUncertain(request, failure ?? { code: 'transfer_outcome_unknown', retryable: true })
        } catch (error) {
          if (this.owns(request, generation))
            this.markUncertain(request, failure?.retryable === false ? failure : readCanvasTransferFailure(error))
        }
      })(),
    )
  }
  private async publish(request: ConvertChatResultCanvasNodeRequest, generation: number): Promise<void> {
    try {
      if (!this.d.api.convertChatResultCanvasNode)
        throw new ChatResultCanvasTransferError('transfer_bridge_unavailable', false)
      const publication = this.d.api.convertChatResultCanvasNode(request).then((receipt) => {
        if (!this.owns(request, generation)) return receipt
        if (!this.acceptReceipt(receipt)) throw new ChatResultCanvasTransferError('transfer_reply_invalid')
        return receipt
      })
      await this.deadline(publication)
    } catch (error) {
      if (!this.owns(request, generation)) return
      const failure = readCanvasTransferFailure(error)
      try {
        const receipt = await this.lookup(request.operationId)
        if (!this.owns(request, generation) || this.acceptReceipt(receipt)) return
        if (!receipt && this.releaseRejected(request, failure)) return
      } catch {
        /* Failed lookup cannot release the frozen operation. */
      }
      if (this.owns(request, generation)) this.markUncertain(request, failure)
    }
  }
  /** Called only after Main successfully certifies absence/non-publication. */
  private releaseRejected(
    request: ConvertChatResultCanvasNodeRequest,
    failure: CanvasTransferFailure | undefined,
  ): boolean {
    if (!failure || !admissionRejections.has(failure.code)) return false
    this.d.store?.clear(request.operationId)
    this.state = { ...this.state, pending: undefined }
    this.updateNode(request.nodeId, {
      status: 'failed',
      error: failure,
      ...(failure.code === 'transfer_legacy_source_unavailable' || failure.code === 'transfer_recipe_unavailable'
        ? { source: undefined, sourceStatus: 'unavailable' as const }
        : {}),
    })
    return true
  }
  private acceptReceipt(receipt: ChatResultCanvasReceipt | undefined): boolean {
    const request = this.state.pending
    if (
      !request ||
      !receipt ||
      receipt.operationId !== request.operationId ||
      receipt.workflowId !== this.d.workflowId ||
      receipt.nodeId !== request.nodeId ||
      receipt.conversion !== true ||
      receipt.state !== 'published' ||
      receipt.targetWorkspaceItemId !== this.d.readWorkflow().projectId ||
      !Number.isSafeInteger(receipt.graphRevision) ||
      receipt.graphRevision <= request.expectedGraphRevision ||
      typeof receipt.targetTitle !== 'string' ||
      !receipt.targetTitle.trim()
    )
      return false
    try {
      ;[receipt.runId, receipt.artifactId, receipt.targetWorkspaceItemId].forEach(transferIdentity)
    } catch {
      return false
    }
    this.d.store?.clear(request.operationId)
    this.state = { ...this.state, pending: undefined }
    this.updateNode(request.nodeId, { status: 'published', error: undefined, source: undefined, receipt })
    return true
  }
  private lookup(operationId: string): Promise<ChatResultCanvasReceipt | undefined> {
    if (!this.d.api.getChatResultCanvasTransferReceipt)
      return Promise.reject(new ChatResultCanvasTransferError('transfer_bridge_unavailable'))
    return this.deadline(this.d.api.getChatResultCanvasTransferReceipt(operationId))
  }
  private markUncertain(request: ConvertChatResultCanvasNodeRequest, failure: CanvasTransferFailure): void {
    this.d.store?.save({ request, failure })
    this.updateNode(request.nodeId, { status: 'uncertain', error: failure })
  }
  private currentWorkflow(nodeId: string): WorkflowDocument | undefined {
    const workflow = this.d.readWorkflow()
    return this.alive &&
      workflow.id === this.d.workflowId &&
      isLegacyConversionNode(workflow.nodes.find((node) => node.id === nodeId))
      ? workflow
      : undefined
  }
  private ownsGeneration(generation: number): boolean {
    return this.alive && generation === this.generation && this.d.readWorkflow().id === this.d.workflowId
  }
  private owns(request: ConvertChatResultCanvasNodeRequest, generation: number): boolean {
    return this.ownsGeneration(generation) && this.state.pending?.operationId === request.operationId
  }
  private node(nodeId: string): LegacyConversionNodeState {
    return this.state.nodes[nodeId] ?? emptyLegacyConversionNode
  }
  private track(promise: Promise<void>): Promise<void> {
    const tracked = promise.finally(() => {
      if (this.inFlight !== tracked) return
      this.inFlight = undefined
      this.state = { ...this.state, activeNodeId: undefined }
      this.emit()
    })
    this.inFlight = tracked
    return tracked
  }
  private updateNode(nodeId: string, patch: Partial<LegacyConversionNodeState>): void {
    this.state = { ...this.state, nodes: { ...this.state.nodes, [nodeId]: { ...this.node(nodeId), ...patch } } }
    this.emit()
  }
  private emit(): void {
    for (const listener of this.listeners) listener()
  }
  private async deadline<T>(promise: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new ChatResultCanvasTransferError('transfer_outcome_unknown')),
            this.d.timeoutMs ?? 30_000,
          )
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}
