import {
  assertCanvasCommandEnvelope,
  type CanvasCommandEnvelope,
  type CanvasOperation,
  createCanvasPrimaryWorkflow,
  sanitizeEditSequenceCommandPatches, sanitizeEditSequenceOutputIntent,
  sanitizeWorkflowGroup,
  validateWorkflowArchiveDocument,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowEvent,
  type WorkflowGroup,
  type WorkflowNode,
  type WorkflowNodeRun,
  type WorkflowPosition,
} from '@hoodmagic/video-core'

import { createHash } from 'node:crypto'
import type { LogRecordInput } from '../observability/StructuredLogRecord'
import { CanvasCommandRejectedError, rejectCanvasCommand } from './canvasCommandOutcome'
import { CANVAS_COMMAND_IPC_CHANNEL } from '../../shared/ipc/canvasCommands'
import {
  type CancelWorkflowRunRequest,
  type RetryWorkflowRunRequest,
  type RunWorkflowNodeRequest,
  type SaveWorkflowRequest,
  type SelectWorkflowRunRequest,
  WORKFLOW_IPC_CHANNELS,
} from '../../shared/video'
import type { CanvasModelConfigMigrationAwareRepository } from './CanvasGenerationModelConfigMigrationService'
import type { CreateCanvasGenerationNodeFromMaterial } from './CreateCanvasGenerationNodeFromMaterial'
import { StaleWorkflowRevisionError, type WorkflowRepository } from './workflowRepository'
import type { WorkflowRunner } from './workflowRunner'

export { WORKFLOW_IPC_CHANNELS } from '../../shared/video'

export type WorkflowIpcHandler = (_event: unknown, ...args: unknown[]) => unknown

export type WorkflowIpcRegistrar = {
  handle: (channel: string, handler: WorkflowIpcHandler) => void
}

export type WorkflowIpcDependencies = {
  repository: Pick<
    WorkflowRepository,
    'applyCanvasCommand' | 'getPrimaryWorkflow' | 'saveWorkflow' | 'listRuns' | 'selectRun'
  > &
    Partial<Pick<CanvasModelConfigMigrationAwareRepository, 'getPrimaryWorkflowWithModelConfigMigration'>> & Partial<Pick<WorkflowRepository, 'getWorkflow'>>
  runner: Pick<WorkflowRunner, 'runNode' | 'retryRun' | 'cancelRun'>
  getCanvasWorkflowOwner: (itemId: string) => Promise<string>
  getLegacyPrimaryWorkflowOwner: (projectId: string) => Promise<string>
  legacyVideoWritesEnabled?: boolean
  createCanvasGenerationNodeFromMaterial?: Pick<CreateCanvasGenerationNodeFromMaterial, 'create'>
  applyTextDocumentCommand?: (
    command: CanvasCommandEnvelope,
  ) => Promise<import('@hoodmagic/video-core').CanvasCommandResult>
  validateInsertedImageArtifacts?: (command: CanvasCommandEnvelope) => Promise<void>
  writeDiagnostic?: (record: LogRecordInput) => Promise<unknown>
  publish: (event: WorkflowEvent) => void
}

export class WorkflowIpcValidationError extends TypeError {
  constructor(message: string) {
    super(`Invalid workflow IPC request: ${message}`)
    this.name = 'WorkflowIpcValidationError'
  }
}

type RequestRecord = Record<string, unknown>

const assertRequestRecord = (
  value: unknown,
  requiredKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): RequestRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowIpcValidationError('request must be an object.')
  }

  const record = value as RequestRecord
  const allowedKeys = new Set([...requiredKeys, ...optionalKeys])
  const unexpectedKey = Object.keys(record).find((key) => !allowedKeys.has(key))
  if (unexpectedKey) {
    throw new WorkflowIpcValidationError(`unexpected field "${unexpectedKey}".`)
  }
  const missingKey = requiredKeys.find((key) => !Object.hasOwn(record, key))
  if (missingKey) {
    throw new WorkflowIpcValidationError(`missing field "${missingKey}".`)
  }
  return record
}

const assertIdentifier = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) {
    throw new WorkflowIpcValidationError(`${field} must be between 1 and 200 characters.`)
  }
  return value.trim()
}

const assertArgumentCount = (args: unknown[], minimum: number, maximum = minimum): void => {
  if (args.length < minimum || args.length > maximum) {
    throw new WorkflowIpcValidationError(
      `expected ${minimum === maximum ? minimum : `${minimum}-${maximum}`} argument(s).`,
    )
  }
}

const assertRevision = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new WorkflowIpcValidationError('expectedRevision must be a non-negative safe integer.')
  }
  return value as number
}

const assertInsertionIndex = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new WorkflowIpcValidationError('insertAt must be a non-negative safe integer.')
  }
  return value as number
}

const assertWorkflowDocument = (value: unknown): WorkflowDocument => {
  const validation = validateWorkflowArchiveDocument(value)
  if (!validation.ok) {
    throw new WorkflowIpcValidationError(
      `workflow is invalid: ${validation.issues.map((issue) => issue.message).join(' ')}`,
    )
  }
  return value as WorkflowDocument
}

const parseSaveWorkflowRequest = (value: unknown): SaveWorkflowRequest => {
  const request = assertRequestRecord(value, ['workflow', 'expectedRevision'])
  return {
    workflow: assertWorkflowDocument(request.workflow),
    expectedRevision: assertRevision(request.expectedRevision),
  }
}

const assertRecordArray = (value: unknown, field: string): RequestRecord[] => {
  if (
    !Array.isArray(value) ||
    value.length > 1_000 ||
    !value.every((candidate) => candidate && typeof candidate === 'object' && !Array.isArray(candidate))
  ) {
    throw new WorkflowIpcValidationError(`${field} must be an array of at most 1000 objects.`)
  }
  return value as RequestRecord[]
}

const parseCanvasPositions = (value: unknown): Readonly<Record<string, WorkflowPosition>> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowIpcValidationError('positions must be an object.')
  }
  const entries = Object.entries(value)
  if (entries.length > 1_000) {
    throw new WorkflowIpcValidationError('positions exceeds the 1000 node budget.')
  }
  return Object.fromEntries(
    entries.map(([nodeId, candidate]) => {
      assertIdentifier(nodeId, 'nodeId')
      const position = assertRequestRecord(candidate, ['x', 'y'])
      if (
        typeof position.x !== 'number' ||
        typeof position.y !== 'number' ||
        !Number.isFinite(position.x) ||
        !Number.isFinite(position.y)
      ) {
        throw new WorkflowIpcValidationError('position coordinates must be finite numbers.')
      }
      return [nodeId, { x: position.x, y: position.y }]
    }),
  )
}

const parseCanvasGroups = (value: unknown): readonly WorkflowGroup[] =>
  assertRecordArray(value, 'groups').map((candidate) => {
    const group = assertRequestRecord(candidate, ['id', 'name'], ['color'])
    if (typeof group.id !== 'string' || typeof group.name !== 'string') {
      throw new WorkflowIpcValidationError('group id and name must be strings.')
    }
    const sanitized = sanitizeWorkflowGroup(group)
    if (!sanitized || sanitized.id !== group.id || sanitized.name !== group.name) {
      throw new WorkflowIpcValidationError('group must use canonical id and name values.')
    }
    return sanitized
  })

const parseCanvasOperation = (value: unknown): CanvasOperation => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new WorkflowIpcValidationError('operation must be an object.')
  }
  const discriminator = value as RequestRecord
  if (typeof discriminator.type !== 'string') {
    throw new WorkflowIpcValidationError('operation type must be a string.')
  }
  if (discriminator.type === 'add_nodes' || discriminator.type === 'restore_nodes') {
    const operation = assertRequestRecord(value, ['type', 'nodes'], ['insertAt'])
    return {
      type: discriminator.type,
      nodes: assertRecordArray(operation.nodes, 'nodes') as WorkflowNode[],
      ...(Object.hasOwn(operation, 'insertAt') ? { insertAt: assertInsertionIndex(operation.insertAt) } : {}),
    }
  }
  if (discriminator.type === 'sequence_patch') {
    const operation = assertRequestRecord(value, ['type', 'nodeId', 'expectedSequenceRevision', 'edits'])
    const edits = sanitizeEditSequenceOutputIntent(operation.edits) ?? sanitizeEditSequenceCommandPatches(operation.edits)
    if (!edits) throw new WorkflowIpcValidationError('Invalid sequence clip edits.')
    return { type: 'sequence_patch', nodeId: assertIdentifier(operation.nodeId, 'nodeId'),
      expectedSequenceRevision: assertRevision(operation.expectedSequenceRevision), edits }
  }
  if (discriminator.type === 'edit_text_document') {
    const operation = assertRequestRecord(value, ['type', 'nodeId', 'documentText'], ['selection', 'importedSelection'])
    if (typeof operation.documentText !== 'string' || operation.documentText.length > 200_000)
      throw new WorkflowIpcValidationError('Invalid document text.')
    const selection =
      operation.selection === undefined
        ? undefined
        : assertRequestRecord(operation.selection, ['revision'], ['runId', 'artifactId'])
    const imported = operation.importedSelection === undefined || operation.importedSelection === null ? operation.importedSelection : assertRequestRecord(operation.importedSelection, ['snapshotId', 'outputId', 'mode'])
    if (imported && imported.mode !== 'pinned' && imported.mode !== 'fallback') throw new WorkflowIpcValidationError('Invalid historical text selection mode.')
    return {
      type: 'edit_text_document',
      ...(imported === undefined ? {} : { importedSelection: imported === null ? null : { snapshotId: assertIdentifier(imported.snapshotId, 'snapshotId'), outputId: assertIdentifier(imported.outputId, 'outputId'), mode: imported.mode as 'pinned' | 'fallback' } }),
      nodeId: assertIdentifier(operation.nodeId, 'nodeId'),
      documentText: operation.documentText,
      ...(selection
        ? {
            selection: {
              revision: assertRevision(selection.revision),
              ...(selection.runId === undefined ? {} : { runId: assertIdentifier(selection.runId, 'runId') }),
              ...(selection.artifactId === undefined
                ? {}
                : { artifactId: assertIdentifier(selection.artifactId, 'artifactId') }),
            },
          }
        : {}),
    }
  }
  if (discriminator.type === 'replace_nodes') {
    const operation = assertRequestRecord(value, ['type', 'nodes'])
    return {
      type: 'replace_nodes',
      nodes: assertRecordArray(operation.nodes, 'nodes') as WorkflowNode[],
    }
  }
  if (discriminator.type === 'remove_nodes') {
    const operation = assertRequestRecord(value, ['type', 'nodeIds'])
    if (!Array.isArray(operation.nodeIds)) {
      throw new WorkflowIpcValidationError('nodeIds must be an array.')
    }
    return {
      type: 'remove_nodes',
      nodeIds: operation.nodeIds.map((id) => assertIdentifier(id, 'nodeId')),
    }
  }
  if (discriminator.type === 'move_nodes') {
    const operation = assertRequestRecord(value, ['type', 'positions'])
    return { type: 'move_nodes', positions: parseCanvasPositions(operation.positions) }
  }
  if (discriminator.type === 'connect_edges') {
    const operation = assertRequestRecord(value, ['type', 'edges'], ['insertAt'])
    return {
      type: 'connect_edges',
      edges: assertRecordArray(operation.edges, 'edges') as WorkflowEdge[],
      ...(Object.hasOwn(operation, 'insertAt') ? { insertAt: assertInsertionIndex(operation.insertAt) } : {}),
    }
  }
  if (discriminator.type === 'replace_edges' || discriminator.type === 'replace_archived_edges') {
    const operation = assertRequestRecord(value, ['type', 'edges'])
    return {
      type: discriminator.type,
      edges: assertRecordArray(operation.edges, 'edges') as WorkflowEdge[],
    }
  }
  if (discriminator.type === 'replace_groups') {
    const operation = assertRequestRecord(value, ['type', 'groups'])
    return { type: 'replace_groups', groups: parseCanvasGroups(operation.groups) }
  }
  if (discriminator.type === 'disconnect_edges') {
    const operation = assertRequestRecord(value, ['type', 'edgeIds'])
    if (!Array.isArray(operation.edgeIds)) {
      throw new WorkflowIpcValidationError('edgeIds must be an array.')
    }
    return {
      type: 'disconnect_edges',
      edgeIds: operation.edgeIds.map((id) => assertIdentifier(id, 'edgeId')),
    }
  }
  throw new WorkflowIpcValidationError(`unsupported canvas operation "${discriminator.type}".`)
}

const parseCanvasCommand = (value: unknown): CanvasCommandEnvelope => {
  const request = assertRequestRecord(value, ['commandId', 'workflowId', 'expectedGraphRevision', 'operations'])
  if (!Array.isArray(request.operations)) {
    throw new WorkflowIpcValidationError('operations must be an array.')
  }
  const command = {
    commandId: assertIdentifier(request.commandId, 'commandId'),
    workflowId: assertIdentifier(request.workflowId, 'workflowId'),
    expectedGraphRevision: assertRevision(request.expectedGraphRevision),
    operations: request.operations.map(parseCanvasOperation),
  }
  assertCanvasCommandEnvelope(command)
  return command
}

const parseRunWorkflowNodeRequest = (value: unknown): RunWorkflowNodeRequest => {
  const request = assertRequestRecord(value, ['workflowId', 'nodeId', 'expectedRevision', 'commandId'])
  return {
    workflowId: assertIdentifier(request.workflowId, 'workflowId'),
    nodeId: assertIdentifier(request.nodeId, 'nodeId'),
    expectedRevision: assertRevision(request.expectedRevision),
    commandId: assertIdentifier(request.commandId, 'commandId'),
  }
}

const parseRetryWorkflowRunRequest = (value: unknown): RetryWorkflowRunRequest => {
  const request = assertRequestRecord(value, ['workflowId', 'runId', 'expectedRevision', 'commandId'])
  return {
    workflowId: assertIdentifier(request.workflowId, 'workflowId'),
    runId: assertIdentifier(request.runId, 'runId'),
    expectedRevision: assertRevision(request.expectedRevision),
    commandId: assertIdentifier(request.commandId, 'commandId'),
  }
}

const parseSelectWorkflowRunRequest = (value: unknown): SelectWorkflowRunRequest => {
  const request = assertRequestRecord(value, ['workflowId', 'nodeId', 'runId', 'expectedRevision'], ['outputId'])
  return {
    workflowId: assertIdentifier(request.workflowId, 'workflowId'),
    nodeId: assertIdentifier(request.nodeId, 'nodeId'),
    runId: assertIdentifier(request.runId, 'runId'),
    expectedRevision: assertRevision(request.expectedRevision),
    ...(Object.hasOwn(request, 'outputId') ? { outputId: assertIdentifier(request.outputId, 'outputId') } : {}),
  }
}

const parseCancelWorkflowRunRequest = (value: unknown): CancelWorkflowRunRequest => {
  const request = assertRequestRecord(value, ['workflowId', 'runId'])
  return {
    workflowId: assertIdentifier(request.workflowId, 'workflowId'),
    runId: assertIdentifier(request.runId, 'runId'),
  }
}

const parseCreateCanvasGenerationNodeFromMaterialRequest = (value: unknown) => {
  const request = assertRequestRecord(value, [
    'commandId',
    'workflowId',
    'expectedWorkflowRevision',
    'position',
    'material',
  ])
  const position = assertRequestRecord(request.position, ['x', 'y'])
  if (
    typeof position.x !== 'number' ||
    !Number.isFinite(position.x) ||
    typeof position.y !== 'number' ||
    !Number.isFinite(position.y)
  ) {
    throw new WorkflowIpcValidationError('position coordinates must be finite numbers.')
  }
  const material = assertRequestRecord(request.material, ['kind'], ['assetId', 'textItemId'])
  if (material.kind === 'asset') {
    const asset = assertRequestRecord(request.material, ['kind', 'assetId'])
    return {
      commandId: assertIdentifier(request.commandId, 'commandId'),
      workflowId: assertIdentifier(request.workflowId, 'workflowId'),
      expectedWorkflowRevision: assertRevision(request.expectedWorkflowRevision),
      position: { x: position.x, y: position.y },
      material: { kind: 'asset' as const, assetId: assertIdentifier(asset.assetId, 'assetId') },
    }
  }
  if (material.kind === 'text_library') {
    const text = assertRequestRecord(request.material, ['kind', 'textItemId'])
    return {
      commandId: assertIdentifier(request.commandId, 'commandId'),
      workflowId: assertIdentifier(request.workflowId, 'workflowId'),
      expectedWorkflowRevision: assertRevision(request.expectedWorkflowRevision),
      position: { x: position.x, y: position.y },
      material: { kind: 'text_library' as const, textItemId: assertIdentifier(text.textItemId, 'textItemId') },
    }
  }
  throw new WorkflowIpcValidationError('material kind must be asset or text_library.')
}

export const registerWorkflowIpc = (registrar: WorkflowIpcRegistrar, dependencies: WorkflowIpcDependencies): void => {
  const { repository, runner, getCanvasWorkflowOwner, getLegacyPrimaryWorkflowOwner, publish } = dependencies

  registrar.handle(WORKFLOW_IPC_CHANNELS.getWorkflowForCanvasItem, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const workflowOwnerId = await getCanvasWorkflowOwner(assertIdentifier(args[0], 'itemId'))
    if (repository.getPrimaryWorkflowWithModelConfigMigration) {
      return repository.getPrimaryWorkflowWithModelConfigMigration(workflowOwnerId, createCanvasPrimaryWorkflow)
    }
    return repository.getPrimaryWorkflow(workflowOwnerId, createCanvasPrimaryWorkflow)
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.getPrimaryWorkflow, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const workflowOwnerId = await getLegacyPrimaryWorkflowOwner(assertIdentifier(args[0], 'projectId'))
    return repository.getPrimaryWorkflow(workflowOwnerId, createCanvasPrimaryWorkflow)
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.saveWorkflow, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const workflow = await repository.saveWorkflow(parseSaveWorkflowRequest(args[0]))
    publish({ type: 'document_updated', workflow })
    return workflow
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.createCanvasGenerationNodeFromMaterial, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    if (!dependencies.createCanvasGenerationNodeFromMaterial) {
      throw new Error('Canvas material node creation is unavailable.')
    }
    const result = await dependencies.createCanvasGenerationNodeFromMaterial.create(
      parseCreateCanvasGenerationNodeFromMaterialRequest(args[0]),
    )
    publish({ type: 'document_updated', workflow: result.workflow })
    return result
  })

  registrar.handle(CANVAS_COMMAND_IPC_CHANNEL, async (_event, ...args) => {
    let command: CanvasCommandEnvelope | undefined
    const started = Date.now()
    const diagnose = (outcome: string, stage: string, code: string, committed: boolean | null, actualRevision?: number, error?: unknown): void => {
      try {
        const cause = error instanceof Error && error.cause ? error.cause : error
        const token = (value: unknown) => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) ? value : undefined
        const rejection = error instanceof CanvasCommandRejectedError ? error.rejection : undefined
        const fields = { commandId: command?.commandId, expectedRevision: command?.expectedGraphRevision, actualRevision, outcome, stage, committed,
          // Only semantic discriminators and counts; never serialize operations,
          // which can contain prompt text, original locators or local paths.
          ...(command ? { operationTypes: [...new Set(command.operations.map(operation => operation.type))].join(','), operationCount: command.operations.length } : {}),
          ...(rejection?.nodeId ? { nodeIdHash: createHash('sha256').update(rejection.nodeId).digest('hex') } : {}),
          ...(rejection?.edgeId ? { edgeIdHash: createHash('sha256').update(rejection.edgeId).digest('hex') } : {}),
          causeName: token(cause instanceof Error ? cause.name : undefined), causeCode: token(cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined) }
        void dependencies.writeDiagnostic?.({ level: outcome === 'applied' ? 'info' : 'warn', component: 'canvas-save', event: `canvas_command_${outcome}`,
          durationMs: Math.max(0, Date.now() - started), errorCode: code,
          ...(command ? { correlationId: command.commandId, workflowIdHash: createHash('sha256').update(command.workflowId).digest('hex') } : {}), fields }).catch(() => undefined)
      } catch { /* Diagnostics cannot change a durable operation's outcome. */ }
    }
    try {
      try { assertArgumentCount(args, 1); command = parseCanvasCommand(args[0]) }
      catch (error) { rejectCanvasCommand('canvas_request_invalid', 'request_validation', error) }
      try { await dependencies.validateInsertedImageArtifacts?.(command) }
      catch (error) {
        // A dependency can disappear after the first attempt committed. Consult the
        // authoritative journal before calling this a rejection of that identity.
        const current = await repository.getWorkflow?.(command.workflowId)
        if (!current) throw error
        if (!current.appliedCanvasCommands?.some(record => record.commandId === command!.commandId)) {
          if (current.revision !== command.expectedGraphRevision) throw new StaleWorkflowRevisionError(command.expectedGraphRevision, current)
          rejectCanvasCommand('canvas_frame_dependency_invalid', 'frame_validation', error)
        }
      }
      const documentEdit = command.operations.some((operation) => operation.type === 'edit_text_document')
      const applyCommand = documentEdit ? dependencies.applyTextDocumentCommand : (input: CanvasCommandEnvelope) => repository.applyCanvasCommand(input)
      if (!applyCommand) rejectCanvasCommand('canvas_request_invalid', 'request_validation')
      const result = await applyCommand(command)
      try { publish({ type: 'document_updated', workflow: result.workflow }) }
      catch (error) { diagnose('notification_failed', 'notification', 'canvas_notification_failed', true, result.graphRevision, error) }
      diagnose('applied', 'complete', 'canvas_applied', true, result.graphRevision)
      return { ok: true, result } as const
    } catch (error) {
      if (error instanceof StaleWorkflowRevisionError) {
        diagnose('conflict', 'revision', 'graph_revision_conflict', null, error.actualRevision, error)
        return { ok: false, conflict: { code: 'graph_revision_conflict', expectedGraphRevision: error.expectedRevision,
          currentGraphRevision: error.actualRevision, latestWorkflow: error.latestWorkflow } } as const
      }
      if (error instanceof CanvasCommandRejectedError) {
        diagnose('rejected', error.rejection.stage, error.rejection.code, false, undefined, error)
        return { ok: false, rejected: error.rejection } as const
      }
      diagnose('unknown', 'unconfirmed', 'canvas_outcome_unknown', null, undefined, error)
      return { ok: false, unknown: { code: 'canvas_outcome_unknown' } } as const
    }
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.runWorkflowNode, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const run = await runner.runNode(parseRunWorkflowNodeRequest(args[0]))
    publish({ type: 'run_updated', run })
    return run
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.retryWorkflowRun, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const run = await runner.retryRun(parseRetryWorkflowRunRequest(args[0]))
    publish({ type: 'run_updated', run })
    return run
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.listWorkflowRuns, (_event, ...args) => {
    assertArgumentCount(args, 1, 2)
    return repository.listRuns(
      assertIdentifier(args[0], 'workflowId'),
      args[1] === undefined ? undefined : assertIdentifier(args[1], 'nodeId'),
    )
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.selectWorkflowRun, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const selection = parseSelectWorkflowRunRequest(args[0])
    if (dependencies.legacyVideoWritesEnabled === false) {
      const legacyRun = (await repository.listRuns(selection.workflowId, selection.nodeId)).find(
        (candidate) => candidate.id === selection.runId,
      )
      if (legacyRun?.mediaKind === 'video') {
        throw new Error('Legacy video workflow selection is read-only while video generation V2 is enabled.')
      }
    }
    const workflow = await repository.selectRun(selection)
    publish({ type: 'document_updated', workflow })
    const selectedNode = workflow.nodes.find((node) => node.id === selection.nodeId)
    if (
      (selectedNode?.type !== 'video_generation' && selectedNode?.type !== 'image_generation') ||
      !selectedNode.data.selection
    ) {
      throw new Error(`Workflow selection projection is missing: ${selection.nodeId}`)
    }
    publish({
      type: 'selection_updated',
      workflowId: selection.workflowId,
      nodeId: selection.nodeId,
      revision: workflow.revision,
      selection: selectedNode.data.selection,
      occurredAt: workflow.updatedAt,
      source: 'user',
      selectedRunId: selection.runId,
      ...(selection.outputId === undefined ? {} : { selectedOutputId: selection.outputId }),
    })
    return workflow
  })

  registrar.handle(WORKFLOW_IPC_CHANNELS.cancelWorkflowRun, async (_event, ...args) => {
    assertArgumentCount(args, 1)
    const run: WorkflowNodeRun = await runner.cancelRun(parseCancelWorkflowRunRequest(args[0]))
    publish({ type: 'run_updated', run })
    return run
  })
}
