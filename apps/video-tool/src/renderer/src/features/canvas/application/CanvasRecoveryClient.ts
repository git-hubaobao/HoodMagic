import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasRecoveryTemplateDraft, CanvasPendingCommand, CanvasRecoveryApi, CanvasRecoveryCheckpoint, CanvasRecoveryReceipt } from '../../../../../shared/ipc/canvasRecovery'

type Write = {
  request: CanvasRecoveryCheckpoint
  promise: Promise<CanvasRecoveryReceipt | undefined>
  resolve(value: CanvasRecoveryReceipt | undefined): void
  reject(error: unknown): void
}

/** At most one write plus the latest pending snapshot, even during continuous dragging. */
export class CanvasRecoveryClient {
  private revision = 0
  private inFlight = false
  private pending: Write | undefined
  private lastKey = ''
  private lastWrite: Promise<CanvasRecoveryReceipt | undefined> | undefined
  constructor(private readonly api: Pick<CanvasRecoveryApi, 'checkpointCanvasRecovery' | 'confirmCanvasRecovery'>, private readonly sessionId: string = crypto.randomUUID(), initialRevision = 0) { this.revision = initialRevision }

  checkpoint(workflow: WorkflowDocument, baseRevision: number, pendingCommand?: CanvasPendingCommand, templateDraft?: CanvasRecoveryTemplateDraft): Promise<CanvasRecoveryReceipt | undefined> {
    const key = JSON.stringify([baseRevision, workflow, pendingCommand, templateDraft])
    if (key === this.lastKey && this.lastWrite) return this.lastWrite
    this.lastKey = key
    const request = { sessionId: this.sessionId, draftRevision: ++this.revision, baseRevision, workflow: structuredClone(workflow), ...(pendingCommand ? { pendingCommand: structuredClone(pendingCommand) } : {}), ...(templateDraft ? { templateDraft: structuredClone(templateDraft) } : {}) }
    let resolve!: Write['resolve']
    let reject!: Write['reject']
    const promise = new Promise<CanvasRecoveryReceipt | undefined>((yes, no) => { resolve = yes; reject = no })
    // A superseded pending copy was not written; never fabricate a receipt for it.
    this.pending?.resolve(undefined)
    this.pending = { request, promise, resolve, reject }
    this.lastWrite = promise
    void promise.catch(() => { if (this.lastWrite === promise) { this.lastKey = ''; this.lastWrite = undefined } })
    this.drain()
    return promise
  }

  async confirm(receipt: CanvasRecoveryReceipt, acknowledgedRevision: number): Promise<void> {
    if (receipt.draftRevision !== this.revision) return
    const confirmed = await this.api.confirmCanvasRecovery({ ...receipt, acknowledgedRevision })
    if (confirmed && receipt.draftRevision === this.revision) { this.lastKey = ''; this.lastWrite = undefined }
  }

  /** Use a fresh revision so all earlier queued checkpoints settle before Main's decision. */
  async leaveCheckpoint(workflow: WorkflowDocument, baseRevision: number, pendingCommand?: CanvasPendingCommand, templateDraft?: CanvasRecoveryTemplateDraft): Promise<CanvasRecoveryCheckpoint> {
    await this.checkpoint(workflow, baseRevision, pendingCommand, templateDraft).catch(() => {})
    return { sessionId: this.sessionId, draftRevision: ++this.revision, baseRevision, workflow: structuredClone(workflow), ...(pendingCommand ? { pendingCommand: structuredClone(pendingCommand) } : {}), ...(templateDraft ? { templateDraft: structuredClone(templateDraft) } : {}) }
  }

  private drain(): void {
    if (this.inFlight || !this.pending) return
    const write = this.pending
    this.pending = undefined
    this.inFlight = true
    void Promise.resolve().then(() => this.api.checkpointCanvasRecovery(write.request)).then((receipt) => {
      if (!receipt || receipt.workflowId !== write.request.workflow.id || receipt.draftRevision !== write.request.draftRevision) {
        throw new Error('canvas_recovery_receipt_mismatch')
      }
      write.resolve(receipt)
    }).catch(write.reject).finally(() => {
      this.inFlight = false
      this.drain()
    })
  }
}
