import type {
  SubscribeWorkflowEventsResponse,
  WorkflowRuntimeIpcApi,
  WorkflowRuntimeSnapshotDto,
} from '../../../shared/ipc/workflowRuntime'
import { WORKFLOW_RUNTIME_LIMITS, type WorkflowEventBatchDto } from '../../../shared/ipc/workflowRuntime'
import {
  applyWorkflowRuntimeBatch,
  applyWorkflowRuntimeSnapshot,
  createWorkflowRuntimeState,
  markWorkflowRuntimeError,
  markWorkflowRuntimeStatus,
  type WorkflowRuntimeState,
} from './workflowRuntimeState'

export type WorkflowRuntimeControllerDiagnostic = Readonly<{
  code: 'snapshot_failed' | 'subscribe_failed' | 'unsubscribe_failed'
  workflowId: string
}>

export type WorkflowRuntimeControllerOptions = Readonly<{
  workflowId: string
  api: WorkflowRuntimeIpcApi
  batchLimit?: number
  maxBatchBytes?: number
  onDiagnostic?: (diagnostic: WorkflowRuntimeControllerDiagnostic) => void
}>

const boundedInteger = (value: number, minimum: number, maximum: number, label: string): number => {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${label} must be a safe integer between ${minimum} and ${maximum}.`)
  }
  return value
}

const safeErrorMessage = (code: WorkflowRuntimeControllerDiagnostic['code']): string => {
  if (code === 'snapshot_failed') return 'Workflow runtime snapshot could not be loaded.'
  if (code === 'subscribe_failed') return 'Workflow runtime event subscription could not be established.'
  return 'Workflow runtime event subscription could not be released.'
}

export class WorkflowRuntimeController {
  private readonly workflowId: string
  private readonly api: WorkflowRuntimeIpcApi
  private readonly batchLimit: number
  private readonly maxBatchBytes: number
  private readonly onDiagnostic: (diagnostic: WorkflowRuntimeControllerDiagnostic) => void
  private readonly listeners = new Set<() => void>()
  private readonly pendingBatches: WorkflowEventBatchDto[] = []
  private state: WorkflowRuntimeState
  private subscriptionToken: string | undefined
  private removeBatchListener: (() => void) | undefined
  private synchronization: Promise<void> | undefined
  private active = false
  private generation = 0
  private pendingOverflow = false
  private resyncRequested = false

  constructor(options: WorkflowRuntimeControllerOptions) {
    this.workflowId = options.workflowId
    this.api = options.api
    this.batchLimit = boundedInteger(
      options.batchLimit ?? WORKFLOW_RUNTIME_LIMITS.batchEvents,
      1,
      WORKFLOW_RUNTIME_LIMITS.batchEvents,
      'batchLimit',
    )
    this.maxBatchBytes = boundedInteger(
      options.maxBatchBytes ?? WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
      WORKFLOW_RUNTIME_LIMITS.batchBytesMinimum,
      WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
      'maxBatchBytes',
    )
    this.onDiagnostic = options.onDiagnostic ?? (() => undefined)
    this.state = createWorkflowRuntimeState(options.workflowId)
  }

  readonly getSnapshot = (): WorkflowRuntimeState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    let subscribed = true
    return () => {
      if (!subscribed) return
      subscribed = false
      this.listeners.delete(listener)
    }
  }

  start(): Promise<void> {
    if (this.active) return this.synchronization ?? Promise.resolve()
    this.active = true
    this.removeBatchListener = this.api.onWorkflowEventBatch((batch) => this.receiveBatch(batch))
    if (this.synchronization) {
      return this.synchronization.then(() => (this.active ? this.synchronize('initial') : undefined))
    }
    return this.synchronize('initial')
  }

  async reconnect(): Promise<void> {
    if (!this.active) return Promise.reject(new Error('Workflow runtime controller is not active.'))
    if (this.synchronization) {
      this.resyncRequested = true
      await this.synchronization
      if (this.synchronization) await this.synchronization
      return
    }
    await this.synchronize('resync')
  }

  async stop(): Promise<void> {
    if (!this.active && !this.removeBatchListener && !this.subscriptionToken) return
    this.active = false
    this.generation += 1
    this.removeBatchListener?.()
    this.removeBatchListener = undefined
    this.pendingBatches.length = 0
    this.pendingOverflow = false
    this.resyncRequested = false
    const token = this.subscriptionToken
    this.subscriptionToken = undefined
    if (token) await this.releaseSubscription(token)
  }

  private synchronize(mode: 'initial' | 'resync'): Promise<void> {
    if (this.synchronization) {
      if (mode === 'resync') this.resyncRequested = true
      return this.synchronization
    }
    const operation = this.synchronizeInternal(mode)
    const tracked = operation.finally(() => {
      if (this.synchronization !== tracked) return
      this.synchronization = undefined
      if (this.resyncRequested && this.active) {
        this.resyncRequested = false
        void this.synchronize('resync')
      }
    })
    this.synchronization = tracked
    return tracked
  }

  private async synchronizeInternal(mode: 'initial' | 'resync'): Promise<void> {
    const generation = ++this.generation
    const previousToken = this.subscriptionToken
    this.subscriptionToken = undefined
    this.pendingBatches.length = 0
    this.pendingOverflow = false
    this.setState(markWorkflowRuntimeStatus(this.state, mode === 'initial' ? 'loading' : 'resyncing'))
    if (previousToken) await this.releaseSubscription(previousToken)

    let snapshot: WorkflowRuntimeSnapshotDto
    try {
      snapshot = await this.api.getWorkflowRuntimeSnapshot({ workflowId: this.workflowId })
    } catch {
      if (this.isCurrent(generation)) this.fail('snapshot_failed')
      return
    }
    if (!this.isCurrent(generation)) return
    try {
      this.setState(applyWorkflowRuntimeSnapshot(this.state, snapshot, mode === 'initial' ? 'loading' : 'resyncing'))
    } catch {
      this.fail('snapshot_failed')
      return
    }

    let response: SubscribeWorkflowEventsResponse
    try {
      response = await this.api.subscribeWorkflowEvents({
        workflowId: this.workflowId,
        afterSequence: snapshot.lastSequence,
        batchLimit: this.batchLimit,
        maxBatchBytes: this.maxBatchBytes,
      })
    } catch {
      if (this.isCurrent(generation)) this.fail('subscribe_failed')
      return
    }
    if (!this.isCurrent(generation)) {
      await this.releaseSubscription(response.subscriptionToken)
      return
    }
    if (
      response.workflowId !== this.workflowId ||
      response.afterSequence !== snapshot.lastSequence ||
      response.batchLimit !== this.batchLimit ||
      response.maxBatchBytes !== this.maxBatchBytes
    ) {
      await this.releaseSubscription(response.subscriptionToken)
      this.fail('subscribe_failed')
      return
    }
    this.subscriptionToken = response.subscriptionToken
    this.setState(markWorkflowRuntimeStatus(this.state, 'ready'))
    const pending = this.pendingBatches.splice(0)
    const overflow = this.pendingOverflow
    this.pendingOverflow = false
    for (const batch of pending) {
      if (batch.subscriptionToken === response.subscriptionToken) this.applyBatch(batch)
    }
    if (overflow) this.requestResync()
  }

  private receiveBatch(batch: WorkflowEventBatchDto): void {
    if (!this.active || batch.workflowId !== this.workflowId) return
    if (!this.subscriptionToken) {
      if (this.pendingBatches.length >= 16) {
        this.pendingOverflow = true
        this.pendingBatches.shift()
      }
      this.pendingBatches.push(batch)
      return
    }
    if (batch.subscriptionToken !== this.subscriptionToken) return
    this.applyBatch(batch)
  }

  private applyBatch(batch: WorkflowEventBatchDto): void {
    const result = applyWorkflowRuntimeBatch(this.state, batch)
    if (result.state !== this.state) this.setState(result.state)
    if (result.resyncRequired) this.requestResync()
  }

  private requestResync(): void {
    if (this.synchronization) {
      this.resyncRequested = true
      return
    }
    void this.synchronize('resync')
  }

  private async releaseSubscription(subscriptionToken: string): Promise<void> {
    try {
      await this.api.unsubscribeWorkflowEvents({ subscriptionToken })
    } catch {
      this.reportDiagnostic('unsubscribe_failed')
    }
  }

  private fail(
    code: Extract<WorkflowRuntimeControllerDiagnostic['code'], 'snapshot_failed' | 'subscribe_failed'>,
  ): void {
    this.setState(markWorkflowRuntimeError(this.state, code, safeErrorMessage(code)))
    this.reportDiagnostic(code)
  }

  private reportDiagnostic(code: WorkflowRuntimeControllerDiagnostic['code']): void {
    try {
      this.onDiagnostic({ code, workflowId: this.workflowId })
    } catch {
      console.error('[workflow runtime] diagnostic observer failed')
    }
  }

  private isCurrent(generation: number): boolean {
    return this.active && generation === this.generation
  }

  private setState(state: WorkflowRuntimeState): void {
    if (state === this.state) return
    this.state = state
    for (const listener of this.listeners) listener()
  }
}
