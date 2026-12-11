import type {
  CanvasCommandEnvelope,
  CanvasCommandResult,
  CanvasNodeIdentityAssignment,
  CanvasOperation,
  WorkflowDocument,
} from '@hoodmagic/video-core'
import {
  assertCanvasNodeIdentityAssignments,
  validateWorkflowArchiveDocument,
  reduceCanvasOperations,
  remapCanvasOperationNodeIdentities,
  remapCanvasWorkflowNodeIdentities,
  sanitizeEditSequenceOutputIntent,
} from '@hoodmagic/video-core'

import type { CanvasCommandIpcResponse, CanvasCommandRejection } from '../../../../../shared/ipc/canvasCommands'
import type { VideoToolApi } from '../../../../../shared/video'
import {
  deriveCanvasOperations,
  sameCanvasGraph as sameGraph,
  sameCanvasValue as sameValue,
} from './canvasOperationDerivation'

import { resolvedSequenceOutputPatch } from './resolvedSequenceOutputPatch'
import type { SequencePatch } from './sequenceEditorModel'

export { deriveCanvasOperations } from './canvasOperationDerivation'

type CanvasCommandApi = Pick<VideoToolApi, 'applyCanvasCommand'> & Partial<Pick<VideoToolApi, 'getWorkflowForCanvasItem'>>

type PlannedCanvasOperations = Readonly<{
  operationBase: WorkflowDocument
  operations: readonly CanvasOperation[]
  workflow: WorkflowDocument
}>

type RetryCanvasCommand = Readonly<{
  envelope: CanvasCommandEnvelope
  target: WorkflowDocument
}>

export type CanvasWorkflowAcknowledgement = Readonly<{
  workflow: WorkflowDocument
  nodeIdentityAssignments: readonly CanvasNodeIdentityAssignment[]
  sequenceOutputPatch?: SequencePatch
}>

type CompletedCanvasCommand = Readonly<{
  graphRevision: number
  workflowId: string
  acknowledgement: CanvasWorkflowAcknowledgement
}>

export class CanvasGraphRevisionConflictError extends Error {
  readonly latestWorkflow: WorkflowDocument

  constructor(expectedRevision: number, latestWorkflow: WorkflowDocument) {
    super(`Workflow revision is stale: expected ${expectedRevision}, current ${latestWorkflow.revision}.`)
    this.name = 'StaleWorkflowRevisionError'
    this.latestWorkflow = latestWorkflow
  }
}

export class CanvasCommandRejectedError extends Error {
  constructor(readonly rejection: CanvasCommandRejection) {
    super(rejection.code)
    this.name = 'CanvasCommandRejectedError'
  }
}

export class CanvasCommandOutcomeUnknownError extends Error {
  constructor() {
    super('canvas_outcome_unknown')
    this.name = 'CanvasCommandOutcomeUnknownError'
  }
}

export class CanvasCommandClient {
  private acknowledged: WorkflowDocument
  private compatibilityFallbackPending = false
  private readonly completedCommands = new Map<string, CompletedCanvasCommand>()
  private inFlightEnvelope: CanvasCommandEnvelope | undefined
  private inFlightCommandId: string | undefined
  private inFlightTarget: WorkflowDocument | undefined
  private planned: PlannedCanvasOperations | undefined
  private retryCommand: RetryCanvasCommand | undefined
  private nextCommandId: string | undefined

  constructor(
    private readonly api: CanvasCommandApi,
    initialWorkflow: WorkflowDocument,
    private readonly createCommandId: () => string = () => crypto.randomUUID(),
  ) {
    this.acknowledged = structuredClone(initialWorkflow)
  }

  readonly save = async (workflow: WorkflowDocument, expectedRevision: number): Promise<WorkflowDocument> =>
    structuredClone((await this.saveAcknowledgement(workflow, expectedRevision)).workflow)

  readonly saveAcknowledgement = async (
    workflow: WorkflowDocument,
    expectedRevision: number,
  ): Promise<CanvasWorkflowAcknowledgement> => {
    const retry = this.retryCommand
    if (retry) {
      this.inFlightTarget = structuredClone(retry.target)
      this.inFlightCommandId = retry.envelope.commandId
      this.inFlightEnvelope = structuredClone(retry.envelope)
      let acknowledgement: CanvasWorkflowAcknowledgement
      try {
        const receipt = await this.queryPendingReceipt(retry)
        if (!receipt && retry.envelope.operations.some(operation => operation.type === 'sequence_patch')) {
          throw new CanvasCommandOutcomeUnknownError()
        }
        const response = receipt ?? await this.api.applyCanvasCommand(retry.envelope)
        this.assertResponse(response, retry.envelope)
        this.retryCommand = undefined
        acknowledgement = this.accept(response.result)
      } catch (error) {
        // A receipt for our old command does not authorize overwriting a newer
        // graph, even if its original event has already been observed locally.
        if (error instanceof CanvasGraphRevisionConflictError) {
          this.retryCommand = undefined
          this.planned = undefined
          this.compatibilityFallbackPending = false
          throw error
        }
        const completed = this.completedCommands.get(retry.envelope.commandId)
        if (!completed) {
          if (error instanceof CanvasCommandRejectedError || error instanceof CanvasGraphRevisionConflictError) {
            this.retryCommand = undefined
            this.planned = undefined
            this.compatibilityFallbackPending = false
          }
          throw error
        }
        this.retryCommand = undefined
        acknowledgement = structuredClone(completed.acknowledgement)
      } finally {
        if (this.inFlightCommandId === retry.envelope.commandId) {
          this.inFlightEnvelope = undefined
          this.inFlightCommandId = undefined
          this.inFlightTarget = undefined
        }
      }
      // The old command is fully settled before a newer one starts. In particular,
      // its catch must never reinterpret a failure of the following save as success.
      const remappedWorkflow = remapCanvasWorkflowNodeIdentities(workflow, acknowledgement.nodeIdentityAssignments)
      const remappedRetryTarget = remapCanvasWorkflowNodeIdentities(
        retry.target,
        acknowledgement.nodeIdentityAssignments,
      )
      if (sameGraph(remappedRetryTarget, remappedWorkflow)) return acknowledgement
      const next = await this.saveAcknowledgement(remappedWorkflow, this.acknowledged.revision)
      return {
        workflow: next.workflow,
        nodeIdentityAssignments: [...acknowledgement.nodeIdentityAssignments, ...next.nodeIdentityAssignments],
      }
    }
    const planned = this.planned
    const usePlanned = Boolean(!this.compatibilityFallbackPending && planned && sameGraph(planned.workflow, workflow))
    const operations = usePlanned && planned ? planned.operations : deriveCanvasOperations(this.acknowledged, workflow)
    if (!usePlanned && operations.some(operation => operation.type === 'replace_nodes' && operation.nodes.some(node => {
      const previous = this.acknowledged.nodes.find(candidate => candidate.id === node.id)
      if (node.type !== 'edit_sequence') return previous?.type === 'edit_sequence'
      return previous?.type !== 'edit_sequence' || !sameValue(previous.data.sequence, node.data.sequence)
    }))) throw new CanvasGraphRevisionConflictError(expectedRevision, structuredClone(this.acknowledged))
    this.planned = undefined
    this.compatibilityFallbackPending = false
    if (operations.length === 0) {
      return {
        workflow: structuredClone(this.acknowledged),
        nodeIdentityAssignments: [],
      }
    }
    const envelope = {
      commandId: this.nextCommandId ?? this.createCommandId(),
      workflowId: workflow.id,
      expectedGraphRevision: expectedRevision,
      operations,
    } satisfies CanvasCommandEnvelope
    this.nextCommandId = undefined
    this.inFlightTarget = structuredClone(workflow)
    this.inFlightCommandId = envelope.commandId
    this.inFlightEnvelope = structuredClone(envelope)
    try {
      const response = await this.api.applyCanvasCommand(envelope)
      this.assertResponse(response, envelope)
      return this.accept(response.result)
    } catch (error) {
      if (error instanceof CanvasGraphRevisionConflictError) {
        this.retryCommand = undefined
        this.planned = undefined
        this.compatibilityFallbackPending = false
        throw error
      }
      const completed = this.completedCommands.get(envelope.commandId)
      if (completed) {
        this.retryCommand = undefined
        return structuredClone(completed.acknowledgement)
      }
      if (error instanceof CanvasGraphRevisionConflictError || error instanceof CanvasCommandRejectedError) {
        this.retryCommand = undefined
        this.planned = undefined
        this.compatibilityFallbackPending = false
      } else {
        this.retryCommand = {
          envelope: structuredClone(envelope),
          target: structuredClone(workflow),
        }
      }
      throw error
    } finally {
      if (this.inFlightCommandId === envelope.commandId) {
        this.inFlightEnvelope = undefined
        this.inFlightCommandId = undefined
        this.inFlightTarget = undefined
      }
    }
  }

  /** A user delivery retains its id across remounts/retries; Main journals it atomically. */
  private async queryPendingReceipt(retry: RetryCanvasCommand): Promise<CanvasCommandIpcResponse | undefined> {
    if (!this.api.getWorkflowForCanvasItem) return undefined
    const workflow = await this.api.getWorkflowForCanvasItem(retry.target.projectId)
    if (workflow.id !== retry.envelope.workflowId) throw new CanvasCommandOutcomeUnknownError()
    const receipt = workflow.appliedCanvasCommands?.find(record => record.commandId === retry.envelope.commandId)
    if (!receipt) return undefined
    return { ok: true, result: { ...receipt, workflow, nodeIdentityAssignments: receipt.nodeIdentityAssignments ?? [], duplicate: true } }
  }

  identifyNextCommand(commandId: string | undefined): void {
    this.nextCommandId = commandId
  }

  stage(operationBase: WorkflowDocument, workflow: WorkflowDocument, operations: readonly CanvasOperation[]): boolean {
    if (operations.length === 0) throw new Error('Canvas semantic operation batch cannot be empty.')
    if (
      this.planned &&
      sameGraph(this.planned.operationBase, operationBase) &&
      sameGraph(this.planned.workflow, workflow) &&
      sameValue(this.planned.operations, operations)
    ) {
      return true
    }
    const expectedBase = this.planned?.workflow ?? this.inFlightTarget ?? this.acknowledged
    if (workflow.id !== expectedBase.id || operationBase.id !== expectedBase.id) {
      throw new Error('Canvas semantic operation cannot change workflow identity.')
    }
    if (this.compatibilityFallbackPending || !sameGraph(expectedBase, operationBase)) {
      this.planned = undefined
      this.compatibilityFallbackPending = true
      return false
    }
    const reduced = reduceCanvasOperations(operationBase, operations).workflow
    if (!sameGraph(reduced, workflow)) {
      throw new Error('Canvas semantic operations do not produce the staged workflow graph.')
    }
    this.planned = {
      operationBase: structuredClone(this.planned?.operationBase ?? operationBase),
      workflow: structuredClone(workflow),
      operations: [...(this.planned?.operations ?? []), ...structuredClone(operations)],
    }
    return true
  }

  stageSequenceOutput(base: WorkflowDocument, patch: SequencePatch): void {
    if (this.planned || this.inFlightEnvelope || this.retryCommand || !sameGraph(this.acknowledged, base) ||
      this.acknowledged.revision !== base.revision || !sanitizeEditSequenceOutputIntent(patch.edits)) {
      throw new CanvasGraphRevisionConflictError(base.revision, structuredClone(this.acknowledged))
    }
    this.compatibilityFallbackPending = false
    this.planned = { operationBase: structuredClone(base), workflow: structuredClone(base), operations: [structuredClone(patch)] }
  }

  hasStagedSequenceOutput(): boolean {
    const operation = this.planned?.operations[0]
    return operation?.type === 'sequence_patch' && Boolean(sanitizeEditSequenceOutputIntent(operation.edits))
  }

  getPlannedOperationEnvelope(): PlannedCanvasOperations | undefined {
    if (this.planned && !this.compatibilityFallbackPending) return structuredClone(this.planned)
    if (!this.retryCommand) return undefined
    return {
      operationBase: structuredClone(this.acknowledged),
      operations: structuredClone(this.retryCommand.envelope.operations),
      workflow: structuredClone(this.retryCommand.target),
    }
  }

  discardStagedOperations(): void {
    this.planned = undefined
    this.compatibilityFallbackPending = true
  }

  accept(result: CanvasCommandResult): CanvasWorkflowAcknowledgement {
    return this.acceptAcknowledgement({
      commandId: result.commandId,
      graphRevision: result.graphRevision,
      workflow: result.workflow,
      nodeIdentityAssignments: result.nodeIdentityAssignments ?? [],
    })
  }

  /**
   * Electron can deliver Main's document_updated either before or after the
   * matching IPC reply. A matching journal record for the command currently
   * in flight or just acknowledged is authoritative even when Main replaces a
   * Renderer draft node ID while atomically allocating its durable identity.
   */
  acceptInFlightCommandDocumentEvent(
    workflow: WorkflowDocument,
    includePreceding = false,
  ): CanvasWorkflowAcknowledgement | undefined {
    const record =
      workflow.appliedCanvasCommands?.find(
        (candidate) =>
          (candidate.commandId === this.inFlightCommandId || candidate.commandId === this.retryCommand?.envelope.commandId) &&
          (includePreceding || candidate.graphRevision === workflow.revision),
      ) ??
      workflow.appliedCanvasCommands?.find((candidate) => {
        if (candidate.graphRevision !== workflow.revision) return false
        const completed = this.completedCommands.get(candidate.commandId)
        return completed?.workflowId === workflow.id && completed.graphRevision === workflow.revision
      })
    if (workflow.id !== this.acknowledged.id || !record) {
      return undefined
    }
    const acknowledgement = this.acceptAcknowledgement({
      commandId: record.commandId,
      graphRevision: record.graphRevision,
      workflow,
      nodeIdentityAssignments: record.nodeIdentityAssignments ?? [],
    })
    if (acknowledgement.sequenceOutputPatch && record.commandId === this.retryCommand?.envelope.commandId &&
      record.commandId !== this.inFlightCommandId) this.retryCommand = undefined
    return acknowledgement
  }

  reset(workflow: WorkflowDocument): void {
    this.acknowledged = structuredClone(workflow)
    this.compatibilityFallbackPending = false
    this.completedCommands.clear()
    this.inFlightEnvelope = undefined
    this.inFlightCommandId = undefined
    this.inFlightTarget = undefined
    this.planned = undefined
    this.retryCommand = undefined
    this.nextCommandId = undefined
  }

  private acceptAcknowledgement(
    acknowledgement: Readonly<{
      commandId: string
      graphRevision: number
      workflow: WorkflowDocument
      nodeIdentityAssignments: readonly CanvasNodeIdentityAssignment[]
    }>,
  ): CanvasWorkflowAcknowledgement {
    const existing = this.completedCommands.get(acknowledgement.commandId)
    if (
      existing?.workflowId === acknowledgement.workflow.id &&
      existing.graphRevision === acknowledgement.graphRevision
    ) {
      return structuredClone(existing.acknowledgement)
    }
    const pending = this.inFlightCommandId === acknowledgement.commandId && this.inFlightEnvelope && this.inFlightTarget
      ? { envelope: this.inFlightEnvelope, target: this.inFlightTarget }
      : this.retryCommand?.envelope.commandId === acknowledgement.commandId ? this.retryCommand : undefined
    const sequenceOutputPatch = pending && resolvedSequenceOutputPatch(pending.target, acknowledgement.workflow, pending.envelope.operations)
    const completedAcknowledgement: CanvasWorkflowAcknowledgement = {
      workflow: structuredClone(acknowledgement.workflow),
      nodeIdentityAssignments: structuredClone(acknowledgement.nodeIdentityAssignments),
      ...(sequenceOutputPatch ? { sequenceOutputPatch } : {}),
    }
    if (acknowledgement.graphRevision < this.acknowledged.revision) {
      return structuredClone(completedAcknowledgement)
    }
    this.acknowledged = structuredClone(completedAcknowledgement.workflow)
    this.remapPendingState(completedAcknowledgement.nodeIdentityAssignments)
    this.rememberCompletedCommand({
      commandId: acknowledgement.commandId,
      graphRevision: acknowledgement.graphRevision,
      workflow: completedAcknowledgement.workflow,
      nodeIdentityAssignments: completedAcknowledgement.nodeIdentityAssignments,
      changedNodeIds: [],
      changedEdgeIds: [],
      duplicate: false,
    }, completedAcknowledgement)
    return structuredClone(completedAcknowledgement)
  }

  private remapPendingState(assignments: readonly CanvasNodeIdentityAssignment[]): void {
    if (assignments.length === 0) return
    this.inFlightTarget = this.inFlightTarget
      ? remapCanvasWorkflowNodeIdentities(this.inFlightTarget, assignments)
      : undefined
    if (this.planned) {
      const operationBase = remapCanvasWorkflowNodeIdentities(this.planned.operationBase, assignments)
      this.planned = {
        operationBase: sameGraph(operationBase, this.acknowledged) ? structuredClone(this.acknowledged) : operationBase,
        operations: remapCanvasOperationNodeIdentities(this.planned.operations, assignments),
        workflow: remapCanvasWorkflowNodeIdentities(this.planned.workflow, assignments),
      }
    }
    // A pending request is immutable: remapping it would reuse its id for another payload.
  }

  exportPendingCommand(): RetryCanvasCommand | undefined {
    const value =
      this.retryCommand ??
      (this.inFlightEnvelope && this.inFlightTarget
        ? { envelope: this.inFlightEnvelope, target: this.inFlightTarget }
        : undefined)
    return value ? structuredClone(value) : undefined
  }

  restorePendingCommand(value: RetryCanvasCommand | undefined): void {
    if (value && (value.envelope.workflowId !== this.acknowledged.id || value.target.id !== this.acknowledged.id))
      throw new Error('Canvas pending command identity mismatch.')
    this.retryCommand = value ? structuredClone(value) : undefined
  }

  private assertResponse(
    response: CanvasCommandIpcResponse,
    envelope: CanvasCommandEnvelope,
  ): asserts response is Extract<CanvasCommandIpcResponse, { ok: true }> {
    if (!response || typeof response !== 'object') throw new CanvasCommandOutcomeUnknownError()
    if (response.ok === true) {
      const result = response.result
      if (
        !result ||
        result.commandId !== envelope.commandId ||
        result.workflow?.id !== envelope.workflowId ||
        !Number.isSafeInteger(result.graphRevision) ||
        result.graphRevision <= envelope.expectedGraphRevision ||
        !Array.isArray(result.workflow.nodes) ||
        !Array.isArray(result.workflow.edges)
      )
        throw new CanvasCommandOutcomeUnknownError()
      try {
        assertCanvasNodeIdentityAssignments(result.nodeIdentityAssignments ?? [])
        if (!validateWorkflowArchiveDocument(result.workflow).ok || result.workflow.revision < result.graphRevision)
          throw new Error('Invalid acknowledgement')
      } catch {
        throw new CanvasCommandOutcomeUnknownError()
      }
      // Main replays the command's historical receipt alongside the current
      // authoritative graph. A later revision belongs to another transaction;
      // adopting it as our local base would turn subsequent full-draft diffs
      // into silent overwrites of that transaction's edits.
      if (result.workflow.revision > result.graphRevision)
        throw new CanvasGraphRevisionConflictError(result.graphRevision, structuredClone(result.workflow))
      return
    }
    if (response.ok !== false) throw new CanvasCommandOutcomeUnknownError()
    if ('rejected' in response && response.rejected) {
      const rejection = response.rejected
      // Validate the wire contract, not exception messages or inferred commit facts.
      if (
        [
          'canvas_request_invalid',
          'canvas_graph_invalid',
          'canvas_frame_dependency_invalid',
          'canvas_reference_invalid',
          'canvas_persistence_failed',
          'canvas_command_identity_conflict',
        ].includes(rejection.code) &&
        ['request_validation', 'graph_validation', 'frame_validation', 'reference_validation', 'persistence', 'identity'].includes(
          rejection.stage,
        ) &&
        typeof rejection.retryable === 'boolean'
      ) {
        throw new CanvasCommandRejectedError(rejection)
      }
    }
    if ('conflict' in response && response.conflict?.latestWorkflow) {
      const conflict = response.conflict
      if (
        conflict.code === 'graph_revision_conflict' &&
        conflict.latestWorkflow.id === envelope.workflowId &&
        conflict.expectedGraphRevision === envelope.expectedGraphRevision &&
        conflict.currentGraphRevision === conflict.latestWorkflow.revision &&
        validateWorkflowArchiveDocument(conflict.latestWorkflow).ok
      ) {
        throw new CanvasGraphRevisionConflictError(envelope.expectedGraphRevision, conflict.latestWorkflow)
      }
    }
    throw new CanvasCommandOutcomeUnknownError()
  }

  private rememberCompletedCommand(result: CanvasCommandResult, acknowledgement: CanvasWorkflowAcknowledgement): void {
    this.completedCommands.set(result.commandId, {
      graphRevision: result.graphRevision,
      workflowId: result.workflow.id,
      acknowledgement: structuredClone(acknowledgement),
    })
    while (this.completedCommands.size > 32) {
      const oldestCommandId = this.completedCommands.keys().next().value
      if (!oldestCommandId) return
      this.completedCommands.delete(oldestCommandId)
    }
  }
}
