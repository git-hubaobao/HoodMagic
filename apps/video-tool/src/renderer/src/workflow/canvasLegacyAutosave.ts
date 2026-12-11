import type { CanvasNodeIdentityAssignment, CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import {
  rebaseCanvasOperations,
  reduceCanvasOperations,
  remapCanvasWorkflowNodeIdentities,
} from '@hoodmagic/video-core'

import { CanvasCommandRejectedError, type CanvasWorkflowAcknowledgement } from '../features/canvas/application/CanvasCommandClient'
import { rendererError } from '../i18n'
import { cloneCanvasModelValue, hasSameWorkflowPersistedContent } from './canvasModelInternals'

export { CanvasCommandClient } from '../features/canvas/application/CanvasCommandClient'

export type WorkflowAutosaveStatus = 'idle' | 'dirty' | 'saving' | 'error' | 'offline' | 'conflict'

export type WorkflowAutosaveSnapshot = Readonly<{
  status: WorkflowAutosaveStatus
  acknowledgedRevision: number
  errorMessage?: string
  rejection?: import('../../../shared/ipc/canvasCommands').CanvasCommandRejection
}>

export type { CanvasWorkflowAcknowledgement } from '../features/canvas/application/CanvasCommandClient'

export type WorkflowSaveOperation = (
  workflow: WorkflowDocument,
  expectedRevision: number,
) => Promise<WorkflowDocument | CanvasWorkflowAcknowledgement>

export type WorkflowAutosaveOptions = Readonly<{
  hasPendingCommand?: () => boolean
  isOfflineError?: (error: unknown) => boolean
  onAcknowledged?: (acknowledgement: CanvasWorkflowAcknowledgement) => void
  onSnapshotChange?: (snapshot: WorkflowAutosaveSnapshot) => void
}>

const OFFLINE_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENETDOWN',
  'ENETUNREACH',
  'ENOTFOUND',
  'ERR_INTERNET_DISCONNECTED',
  'ERR_NETWORK',
  'ETIMEDOUT',
])

export const isOfflinePersistenceError = (error: unknown): boolean => {
  const candidate = error as Readonly<{ code?: unknown; name?: unknown; message?: unknown }> | undefined
  const code = typeof candidate?.code === 'string' ? candidate.code.toUpperCase() : ''
  if (OFFLINE_ERROR_CODES.has(code)) return true
  if (candidate?.name === 'NetworkError') return true
  const message = typeof candidate?.message === 'string' ? candidate.message : String(error)
  return /\b(EAI_AGAIN|ECONNREFUSED|ECONNRESET|ENETDOWN|ENETUNREACH|ENOTFOUND|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|ETIMEDOUT)\b/i.test(
    message,
  )
}

const toCanvasWorkflowAcknowledgement = (
  value: WorkflowDocument | CanvasWorkflowAcknowledgement,
): CanvasWorkflowAcknowledgement => {
  if (
    typeof value === 'object' &&
    value !== null &&
    'workflow' in value &&
    value.workflow !== undefined &&
    typeof value.workflow === 'object' &&
    value.workflow !== null
  ) {
    return {
      workflow: cloneCanvasModelValue(value.workflow),
      nodeIdentityAssignments: structuredClone(value.nodeIdentityAssignments ?? []),
      ...(value.sequenceOutputPatch ? { sequenceOutputPatch: structuredClone(value.sequenceOutputPatch) } : {}),
    }
  }
  return {
    workflow: cloneCanvasModelValue(value as WorkflowDocument),
    nodeIdentityAssignments: [],
  }
}

const sameNodeIdentityAssignments = (
  left: readonly CanvasNodeIdentityAssignment[],
  right: readonly CanvasNodeIdentityAssignment[],
): boolean =>
  left.length === right.length &&
  left.every(
    (assignment, index) =>
      assignment.draftNodeId === right[index]?.draftNodeId &&
      assignment.permanentNodeId === right[index]?.permanentNodeId,
  )

export class WorkflowSelectionAutosaveGate {
  private active = false
  private deferred:
    | Readonly<{
        workflow: WorkflowDocument
        operations?: readonly CanvasOperation[]
        operationBase?: WorkflowDocument
      }>
    | undefined

  begin(): void {
    this.active = true
    this.deferred = undefined
  }

  defer(
    workflow: WorkflowDocument,
    operations?: readonly CanvasOperation[],
    operationBase?: WorkflowDocument,
  ): boolean {
    if (!this.active) {
      return false
    }
    const nextWorkflow = cloneCanvasModelValue(workflow)
    if (operations && operationBase) {
      const deferred = this.deferred
      const semanticBase = deferred?.operationBase ?? operationBase
      const semanticOperations =
        deferred?.operations && deferred.operationBase
          ? [...deferred.operations, ...cloneCanvasModelValue(operations)]
          : cloneCanvasModelValue(operations)
      const reduced = reduceCanvasOperations(semanticBase, semanticOperations).workflow
      if (!hasSameWorkflowPersistedContent(reduced, nextWorkflow)) {
        throw new Error('Deferred Canvas semantic operations do not reproduce the latest workflow.')
      }
      this.deferred = {
        workflow: nextWorkflow,
        operations: semanticOperations,
        operationBase: cloneCanvasModelValue(semanticBase),
      }
      return true
    }
    this.deferred = { workflow: nextWorkflow }
    return true
  }

  rebase(operationBase: WorkflowDocument, workflow: WorkflowDocument): boolean {
    const deferred = this.deferred
    if (!deferred) return false
    if (!deferred.operations || !deferred.operationBase) {
      throw new Error('Deferred Canvas save is missing semantic operation metadata.')
    }
    this.deferred = {
      operationBase: cloneCanvasModelValue(operationBase),
      operations: rebaseCanvasOperations(operationBase, workflow, deferred.operations),
      workflow: cloneCanvasModelValue(workflow),
    }
    return true
  }

  finish(
    schedule: (
      workflow: WorkflowDocument,
      operations?: readonly CanvasOperation[],
      operationBase?: WorkflowDocument,
    ) => void,
  ): void {
    this.active = false
    const deferred = this.deferred
    this.deferred = undefined
    if (deferred) {
      schedule(deferred.workflow, deferred.operations, deferred.operationBase)
    }
  }
}

export const isWorkflowRevisionConflict = (error: unknown): boolean => {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : String(error)
  return (
    name === 'StaleWorkflowRevisionError' ||
    name === 'CanvasHistoryIdentityConflictError' ||
    /^canvas_generation_error:(?:workflow_)?revision_conflict$/u.test(message) ||
    /revision\s+is\s+stale|stale\s+workflow\s+revision|canvas\s+history\s+identity\s+conflict/i.test(message)
  )
}

export class WorkflowAutosaveQueue {
  private acknowledged: WorkflowDocument
  private pending: WorkflowDocument | undefined
  private drainPromise: Promise<void> | undefined
  private paused = false
  private lastError: unknown
  private lastAcknowledgement: CanvasWorkflowAcknowledgement
  private snapshot: WorkflowAutosaveSnapshot
  private remoteEpoch = 0

  constructor(
    initialWorkflow: WorkflowDocument,
    private readonly save: WorkflowSaveOperation,
    private readonly options: WorkflowAutosaveOptions = {},
  ) {
    this.acknowledged = cloneCanvasModelValue(initialWorkflow)
    this.lastAcknowledgement = {
      workflow: cloneCanvasModelValue(initialWorkflow),
      nodeIdentityAssignments: [],
    }
    this.snapshot = {
      status: 'idle',
      acknowledgedRevision: initialWorkflow.revision,
    }
  }

  enqueue(workflow: WorkflowDocument): void {
    if (workflow.id !== this.acknowledged.id) {
      throw rendererError('autosaveDifferentWorkflow')
    }
    if (this.paused) {
      return
    }
    if (!this.pending && !this.drainPromise && !this.options.hasPendingCommand?.() && hasSameWorkflowPersistedContent(workflow, this.acknowledged)) {
      this.publish('idle')
      return
    }

    this.pending = cloneCanvasModelValue(workflow)
    this.publish('saving')
    void this.ensureDrain()
  }

  async flush(workflow?: WorkflowDocument): Promise<WorkflowDocument> {
    if (this.paused) {
      throw this.lastError instanceof Error ? this.lastError : rendererError('autosavePaused')
    }
    if (workflow) {
      this.enqueue(workflow)
    }

    while (
      (this.pending || this.drainPromise) &&
      this.snapshot.status !== 'error' &&
      this.snapshot.status !== 'offline' &&
      this.snapshot.status !== 'conflict'
    ) {
      const drain = this.drainPromise ?? this.ensureDrain()
      await drain
    }

    if (
      this.paused ||
      this.snapshot.status === 'error' ||
      this.snapshot.status === 'offline' ||
      this.snapshot.status === 'conflict'
    ) {
      throw this.lastError instanceof Error ? this.lastError : rendererError('saveFailed')
    }
    return cloneCanvasModelValue(this.acknowledged)
  }

  reset(workflow: WorkflowDocument): void {
    this.remoteEpoch += 1
    this.acknowledged = cloneCanvasModelValue(workflow)
    this.lastAcknowledgement = {
      workflow: cloneCanvasModelValue(workflow),
      nodeIdentityAssignments: [],
    }
    this.pending = undefined
    this.paused = false
    this.lastError = undefined
    this.publish('idle')
  }

  acceptAcknowledgement(acknowledgement: CanvasWorkflowAcknowledgement): boolean {
    const next = toCanvasWorkflowAcknowledgement(acknowledgement)
    if (next.workflow.id !== this.acknowledged.id) {
      throw rendererError('autosaveDifferentWorkflow')
    }
    if (next.workflow.revision < this.acknowledged.revision) return false
    if (
      next.workflow.revision === this.acknowledged.revision &&
      sameNodeIdentityAssignments(next.nodeIdentityAssignments, this.lastAcknowledgement.nodeIdentityAssignments)
    ) {
      return false
    }
    if (next.workflow.revision === this.acknowledged.revision && next.nodeIdentityAssignments.length === 0) {
      return false
    }
    this.remoteEpoch += 1
    const previous = this.acknowledged
    this.acknowledged = next.workflow
    this.lastAcknowledgement = {
      workflow: cloneCanvasModelValue(next.workflow),
      nodeIdentityAssignments: structuredClone(next.nodeIdentityAssignments),
    }
    // An unresolved timeline intent queued the unchanged base as its save target.
    this.pending = this.pending && !(next.sequenceOutputPatch &&
      this.pending.revision < next.workflow.revision &&
      hasSameWorkflowPersistedContent(this.pending, previous))
      ? remapCanvasWorkflowNodeIdentities(this.pending, next.nodeIdentityAssignments)
      : undefined
    this.paused = false
    this.lastError = undefined
    this.options.onAcknowledged?.({
      ...next,
      workflow: cloneCanvasModelValue(this.acknowledged),
      nodeIdentityAssignments: structuredClone(next.nodeIdentityAssignments),
    })
    this.publish(this.pending ? 'dirty' : 'idle')
    return true
  }

  acceptRemote(workflow: WorkflowDocument): boolean {
    if (workflow.id !== this.acknowledged.id) {
      throw rendererError('autosaveDifferentWorkflow')
    }
    if (workflow.revision <= this.acknowledged.revision) return false
    this.remoteEpoch += 1
    this.acknowledged = cloneCanvasModelValue(workflow)
    this.lastAcknowledgement = {
      workflow: cloneCanvasModelValue(workflow),
      nodeIdentityAssignments: [],
    }
    this.pending = undefined
    this.paused = false
    this.lastError = undefined
    this.publish('idle')
    return true
  }

  reportConflict(error: unknown): void {
    if (!isWorkflowRevisionConflict(error)) {
      throw rendererError('conflictOnlyStale')
    }
    this.paused = true
    this.lastError = error
    this.publish('conflict', error)
  }

  getSnapshot(): WorkflowAutosaveSnapshot {
    return { ...this.snapshot }
  }

  /** A leave decision must not race a write that started before a remote conflict. */
  async settleInFlight(): Promise<void> {
    while (this.drainPromise) await this.drainPromise
  }

  getAcknowledgedWorkflow(): WorkflowDocument {
    return cloneCanvasModelValue(this.acknowledged)
  }

  getLastAcknowledgement(): CanvasWorkflowAcknowledgement {
    return {
      workflow: cloneCanvasModelValue(this.lastAcknowledgement.workflow),
      nodeIdentityAssignments: structuredClone(this.lastAcknowledgement.nodeIdentityAssignments),
    }
  }

  private ensureDrain(): Promise<void> {
    if (this.drainPromise) {
      return this.drainPromise
    }

    const drain = this.drain()
    this.drainPromise = drain
    void drain.then(
      () => {
        if (this.drainPromise === drain) {
          this.drainPromise = undefined
        }
      },
      () => {
        if (this.drainPromise === drain) {
          this.drainPromise = undefined
        }
      },
    )
    return drain
  }

  private async drain(): Promise<void> {
    while (this.pending && !this.paused) {
      const queued = this.pending
      this.pending = undefined
      const operationEpoch = this.remoteEpoch
      const expectedRevision = this.acknowledged.revision
      const workflow: WorkflowDocument = {
        ...cloneCanvasModelValue(queued),
        revision: expectedRevision,
        createdAt: this.acknowledged.createdAt,
      }
      this.publish('saving')

      try {
        const acknowledgement = toCanvasWorkflowAcknowledgement(await this.save(workflow, expectedRevision))
        if (operationEpoch !== this.remoteEpoch) continue
        this.acceptAcknowledgement(acknowledgement)
      } catch (error) {
        if (operationEpoch !== this.remoteEpoch) {
          this.lastError = undefined
          continue
        }
        // An edit made while a rejected request was in flight is a new intent.
        // Dispatch it from the confirmed baseline rather than requiring another click.
        if (error instanceof CanvasCommandRejectedError && this.pending && !hasSameWorkflowPersistedContent(this.pending, queued)) {
          this.lastError = undefined
          continue
        }
        this.pending ??= queued
        this.lastError = error
        if (isWorkflowRevisionConflict(error)) {
          this.paused = true
          this.publish('conflict', error)
        } else if (this.options.isOfflineError?.(error)) {
          this.publish('offline', error)
        } else {
          this.publish('error', error)
        }
        return
      }
    }

    if (!this.paused) {
      this.publish(this.pending ? 'dirty' : 'idle')
    }
  }

  private publish(status: WorkflowAutosaveStatus, error?: unknown): void {
    this.snapshot = {
      status,
      acknowledgedRevision: this.acknowledged.revision,
      ...(error === undefined
        ? {}
        : {
            errorMessage: error instanceof Error ? error.message : String(error),
          }),
      ...(error instanceof CanvasCommandRejectedError ? { rejection: error.rejection } : {}),
    }
    this.options.onSnapshotChange?.({ ...this.snapshot })
  }
}

export const flushWorkflowOnDispose = (
  queue: WorkflowAutosaveQueue,
  getWorkflow: () => WorkflowDocument,
  barrier?: Promise<unknown>,
): Promise<WorkflowDocument> => {
  const settled = barrier ? Promise.allSettled([barrier]) : Promise.resolve()
  return settled.then(() =>
    queue.getSnapshot().status === 'conflict' ? queue.getAcknowledgedWorkflow() : queue.flush(getWorkflow()),
  )
}
