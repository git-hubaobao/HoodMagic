import { canvasCommandFingerprint as fingerprint } from './canvasCommandFingerprint'
import { rejectCanvasCommand } from './canvasCommandOutcome'
import { existsSync } from 'node:fs'
import {
  assertCanvasNodeIdentityAssignments,
  assertCanvasCommandEnvelope,
  type CanvasCommandEnvelope,
  type CanvasCommandResult,
  MAX_CANVAS_COMMAND_BYTES,
  reduceCanvasOperations,
  type WorkflowDocument,
} from '@hoodmagic/video-core'

import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import { assignMainCanvasNodeIdentities, type MainAssignedCanvasCommand } from './CanvasNodeIdentityPersistence'
import { StaleWorkflowRevisionError, WorkflowNotFoundError } from './workflowRepositoryErrors'
import { normalizeWorkflowForPersistence } from './workflowRepositorySupport'
import { preserveServerOwnedSelectionState } from './workflowSelectionPersistence'
import { preserveMainTextDocumentGuards } from './workflowTextDocumentGuard'
import { validateCanvasReferenceChanges } from './CanvasReferenceValidation'
import { retainChangedCanvasAssetReferences } from './CanvasRetainedAssetReferences'
import { prepareCanvasSequenceOutputCommand } from './CanvasSequenceOutputCommand'
import { validateCanvasSequenceChanges } from './CanvasSequenceValidation'
import {
  validateCanvasFrameInputChanges,
  type CanvasFrameInputValidationDependencies,
  type PreparedCanvasImportReferences,
} from './CanvasFrameInputValidation'

export type {
  MarkWorkflowSelectionMissingRequest,
  SaveWorkflowRequest,
  SelectWorkflowRunRequest,
  WorkflowProjectExistenceAssertion,
  WorkflowRepositoryOptions,
} from './workflowRepositoryContracts'

const MAX_APPLIED_CANVAS_COMMANDS = 256

export type CanvasCommandPersistence = Readonly<{
  workflowPath: string
  beforeMutation?: (workflow: WorkflowDocument, activeCommandId?: string) => Promise<void>
  /** Trusted Main publication hooks; never supplied by a Renderer command. */
  preparePublication?: () => Promise<void>
  finishPublication?: (workflow: WorkflowDocument) => Promise<void>
  preparedImportReferences?: PreparedCanvasImportReferences
  now: () => string
  readWorkflow: () => Promise<WorkflowDocument>
  assertValidWorkflow: (workflow: WorkflowDocument) => void
  frameInputValidation?: CanvasFrameInputValidationDependencies | undefined
  /**
   * Main supplies the durable reservation sources; allocation remains inside
   * this serialized persistence boundary so provisional Renderer IDs cannot
   * become durable graph identities.
   */
  nodeIdentityLedger?: Readonly<{
    preparedImportNodeIds?: readonly string[]
    workflowsDirectory: string
    listHistoricalNodeIds: (workflowId: string) => Promise<readonly string[]>
  }>
  assignNodeIdentities?: (
    current: WorkflowDocument,
    command: CanvasCommandEnvelope,
  ) => Promise<MainAssignedCanvasCommand>
}>

const assignCanvasCommandNodeIdentities = (
  current: WorkflowDocument,
  command: CanvasCommandEnvelope,
  persistence: CanvasCommandPersistence,
): Promise<MainAssignedCanvasCommand> => {
  if (persistence.assignNodeIdentities) return persistence.assignNodeIdentities(current, command)
  if (persistence.nodeIdentityLedger) {
    return assignMainCanvasNodeIdentities(command, current, persistence.nodeIdentityLedger)
  }
  return Promise.resolve({ command, nodeIdentityAssignments: [], persistReservation: async () => undefined })
}

const assertCanvasCommandPersistenceInput = (command: CanvasCommandEnvelope): void => {
  try {
    assertCanvasCommandEnvelope(command)
  } catch (error) {
    rejectCanvasCommand('canvas_request_invalid', 'request_validation', error)
  }
  if (Buffer.byteLength(JSON.stringify(command), 'utf8') > MAX_CANVAS_COMMAND_BYTES) {
    rejectCanvasCommand('canvas_request_invalid', 'request_validation')
  }
}

const addNodeIds = (command: CanvasCommandEnvelope): readonly string[] =>
  command.operations.flatMap((operation) =>
    operation.type === 'add_nodes' ? operation.nodes.map((node) => node.id) : [],
  )

const assertAcceptedNodeIdentityAssignments = (
  originalCommand: CanvasCommandEnvelope,
  assigned: MainAssignedCanvasCommand,
  saved: WorkflowDocument,
): void => {
  const requestedDraftNodeIds = addNodeIds(originalCommand)
  const acceptedAddedNodeIds = new Set(addNodeIds(assigned.command))
  const persistedNodeIds = new Set(saved.nodes.map((node) => node.id))
  assertCanvasNodeIdentityAssignments(assigned.nodeIdentityAssignments)
  if (assigned.nodeIdentityAssignments.length !== requestedDraftNodeIds.length) {
    throw new Error('Canvas command assignment count must equal its accepted add_nodes count.')
  }
  const requestedDrafts = new Set(requestedDraftNodeIds)
  if (
    assigned.nodeIdentityAssignments.some(
      (assignment) =>
        !requestedDrafts.has(assignment.draftNodeId) ||
        !acceptedAddedNodeIds.has(assignment.permanentNodeId) ||
        !persistedNodeIds.has(assignment.permanentNodeId),
    )
  ) {
    throw new Error('Canvas command assignment does not match the accepted final Workflow nodes.')
  }
}

export const persistCanvasCommand = (
  command: CanvasCommandEnvelope,
  persistence: CanvasCommandPersistence,
): Promise<CanvasCommandResult> => {
  assertCanvasCommandPersistenceInput(command)
  return serializeJsonPathOperation(persistence.workflowPath, async () => {
    if (!existsSync(persistence.workflowPath)) {
      throw new WorkflowNotFoundError(command.workflowId)
    }
    // Without the authoritative journal, a previous attempt may already have committed.
    const current = await persistence.readWorkflow()
    await persistence.beforeMutation?.(current, command.commandId)
    const duplicate = current.appliedCanvasCommands?.find((record) => record.commandId === command.commandId)
    if (duplicate) {
      // Old records cannot prove payload equality. Never treat those as permission to replay.
      if (!duplicate.payloadFingerprint) throw new Error('Canvas command receipt predates payload verification.')
      if (duplicate.payloadFingerprint !== fingerprint(command))
        rejectCanvasCommand('canvas_command_identity_conflict', 'identity')
      await persistence.finishPublication?.(current)
      return {
        commandId: command.commandId,
        workflow: current,
        graphRevision: duplicate.graphRevision,
        changedNodeIds: duplicate.changedNodeIds,
        changedEdgeIds: duplicate.changedEdgeIds,
        nodeIdentityAssignments: duplicate.nodeIdentityAssignments ?? [],
        duplicate: true,
      }
    }
    if (current.revision !== command.expectedGraphRevision) {
      throw new StaleWorkflowRevisionError(command.expectedGraphRevision, current)
    }
    let committed = false
    let stage: 'graph_validation' | 'frame_validation' | 'persistence' = 'graph_validation'
    try {
      const prepared = await prepareCanvasSequenceOutputCommand(current, command, persistence.frameInputValidation)
      const assigned = await assignCanvasCommandNodeIdentities(current, prepared, persistence)
      stage = 'persistence'
      await assigned.persistReservation()
      stage = 'graph_validation'
      const reduced = reduceCanvasOperations(current, assigned.command.operations)
      persistence.assertValidWorkflow(reduced.workflow)
      await validateCanvasSequenceChanges(current, reduced.workflow, persistence.frameInputValidation)
      stage = 'persistence'
      await persistence.preparePublication?.()
      stage = 'graph_validation'
      const appliedAt = persistence.now()
      const record = {
        commandId: command.commandId,
        payloadFingerprint: fingerprint(command),
        graphRevision: current.revision + 1,
        changedNodeIds: [...reduced.changedNodeIds],
        changedEdgeIds: [...reduced.changedEdgeIds],
        appliedAt,
        nodeIdentityAssignments: [...assigned.nodeIdentityAssignments],
      }
      stage = 'persistence'
      const retainedReferences = await retainChangedCanvasAssetReferences(
        persistence.workflowPath, current, reduced.workflow, persistence.frameInputValidation,
      )
      stage = 'frame_validation'
      await validateCanvasReferenceChanges(current, reduced.workflow, persistence.frameInputValidation, persistence.preparedImportReferences, retainedReferences)
      const saved = normalizeWorkflowForPersistence(
        await validateCanvasFrameInputChanges(
          current,
          {
            ...preserveMainTextDocumentGuards(current, preserveServerOwnedSelectionState(current, reduced.workflow), assigned.command.operations),
            revision: record.graphRevision,
            createdAt: current.createdAt,
            updatedAt: appliedAt,
            appliedCanvasCommands: [...(current.appliedCanvasCommands ?? []), record].slice(
              -MAX_APPLIED_CANVAS_COMMANDS,
            ),
          },
          persistence.frameInputValidation,
          persistence.preparedImportReferences,
        ),
      )
      stage = 'graph_validation'
      assertAcceptedNodeIdentityAssignments(command, assigned, saved)
      persistence.assertValidWorkflow(saved)
      stage = 'persistence'
      await atomicWriteJson(persistence.workflowPath, saved)
      committed = true
      await persistence.finishPublication?.(saved)
      return {
        commandId: command.commandId,
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: record.changedNodeIds,
        changedEdgeIds: record.changedEdgeIds,
        nodeIdentityAssignments: record.nodeIdentityAssignments,
        duplicate: false,
      }
    } catch (error) {
      // A cross-store publication may fail after the graph was written. Preserve
      // that unknown outcome; a retry resumes finishPublication from the receipt.
      if (committed) throw error
      // atomicWriteJson has no fallible operation after the successful rename.
      rejectCanvasCommand(
        stage === 'persistence'
          ? 'canvas_persistence_failed'
          : stage === 'frame_validation'
            ? 'canvas_frame_dependency_invalid'
            : 'canvas_graph_invalid',
        stage,
        error,
      )
    }
  })
}

export const persistCanvasMutationAdapter = (
  command: CanvasCommandEnvelope,
  persistence: CanvasCommandPersistence,
): Promise<CanvasCommandResult> => {
  assertCanvasCommandPersistenceInput(command)
  return serializeJsonPathOperation(persistence.workflowPath, async () => {
    if (!existsSync(persistence.workflowPath)) {
      throw new WorkflowNotFoundError(command.workflowId)
    }
    // Without the authoritative journal, a previous attempt may already have committed.
    const current = await persistence.readWorkflow()
    await persistence.beforeMutation?.(current, command.commandId)
    if (current.revision !== command.expectedGraphRevision) {
      throw new StaleWorkflowRevisionError(command.expectedGraphRevision, current)
    }
    let stage: 'graph_validation' | 'frame_validation' | 'persistence' = 'graph_validation'
    try {
      const assigned = await assignCanvasCommandNodeIdentities(current, command, persistence)
      stage = 'persistence'
      await assigned.persistReservation()
      stage = 'graph_validation'
      const reduced = reduceCanvasOperations(current, assigned.command.operations)
      persistence.assertValidWorkflow(reduced.workflow)
      await validateCanvasSequenceChanges(current, reduced.workflow, persistence.frameInputValidation)
      const appliedAt = persistence.now()
      stage = 'persistence'
      const retainedReferences = await retainChangedCanvasAssetReferences(
        persistence.workflowPath, current, reduced.workflow, persistence.frameInputValidation,
      )
      stage = 'frame_validation'
      await validateCanvasReferenceChanges(current, reduced.workflow, persistence.frameInputValidation, undefined, retainedReferences)
      const saved = normalizeWorkflowForPersistence(
        await validateCanvasFrameInputChanges(
          current,
          {
            ...preserveMainTextDocumentGuards(current, preserveServerOwnedSelectionState(current, reduced.workflow), assigned.command.operations),
            revision: current.revision + 1,
            createdAt: current.createdAt,
            updatedAt: appliedAt,
            ...(current.appliedCanvasCommands ? { appliedCanvasCommands: current.appliedCanvasCommands } : {}),
          },
          persistence.frameInputValidation,
        ),
      )
      stage = 'graph_validation'
      assertAcceptedNodeIdentityAssignments(command, assigned, saved)
      persistence.assertValidWorkflow(saved)
      stage = 'persistence'
      await atomicWriteJson(persistence.workflowPath, saved)
      return {
        commandId: command.commandId,
        workflow: saved,
        graphRevision: saved.revision,
        changedNodeIds: [...reduced.changedNodeIds],
        changedEdgeIds: [...reduced.changedEdgeIds],
        nodeIdentityAssignments: assigned.nodeIdentityAssignments,
        duplicate: false,
      }
    } catch (error) {
      // atomicWriteJson has no fallible operation after the successful rename.
      rejectCanvasCommand(
        stage === 'persistence'
          ? 'canvas_persistence_failed'
          : stage === 'frame_validation'
            ? 'canvas_frame_dependency_invalid'
            : 'canvas_graph_invalid',
        stage,
        error,
      )
    }
  })
}
