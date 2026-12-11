import { createHash } from 'node:crypto'
import type { GenerationArtifact, JsonObject } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type {
  CanvasCommandEnvelope,
  CanvasCommandResult,
  CanvasOperation,
  WorkflowDocument,
  WorkflowNode,
} from '@hoodmagic/video-core'
import type {
  AddChatResultToCanvasRequest,
  ChatResultCanvasReceipt,
  ChatResultCanvasTargetOption,
  ChatResultCanvasTransferredEvent,
  ChatResultSource,
  ConvertChatResultCanvasNodeRequest,
} from '../../../shared/ipc/chatResultCanvasTransfer'
import { ChatResultCanvasTransferError } from '../../../shared/ipc/chatResultCanvasTransfer'
import {
  parseAddChatResultToCanvasRequest,
  parseConvertChatResultCanvasNodeRequest,
  parseLegacyChatResultTarget,
  transferIdentity,
} from '../../../shared/ipc/chatResultCanvasTransferValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'

export type PreparedChatResult = Readonly<{
  mediaKind: 'image' | 'video' | 'audio'
  title: string
  sourceCreatedAt: string
  node: WorkflowNode
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  artifact: Pick<GenerationArtifact, 'locator' | 'contentIdentity' | 'metadata'>
  contentIds: readonly string[]
}>
type Intent = Readonly<{
  version: 1
  request: AddChatResultToCanvasRequest
  targetWorkspaceItemId: string
  conversion?: ConvertChatResultCanvasNodeRequest
  /** Assistant writes keep an exact captured target revision; ordinary UI additions may merge. */
  strictTargetRevision?: number
  resolved?: unknown
  prepared?: PreparedChatResult
  targetEstablished?: true
  beforeWorkflow?: WorkflowDocument
  publishedWorkflow?: WorkflowDocument
  draftNode?: WorkflowNode
  nodeId?: string
}>
export type ChatResultCanvasTransferDependencies = Readonly<{
  store: WorkbenchStorePort
  readData(): Promise<VideoToolData>
  transactData(update: (data: VideoToolData) => VideoToolData): Promise<unknown>
  /** Native workflow ownership can differ from the visible Canvas task ID. */
  getCanvas(workflowOwnerId: string): Promise<WorkflowDocument>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  resolve(source: ChatResultSource): Promise<unknown>
  /** Resolves only a frozen Main record. It must retain both output and original inputs. */
  prepare(frozenSource: unknown, operationId: string, workspaceItemId: string): Promise<PreparedChatResult>
  verifyPrepared(prepared: PreparedChatResult): Promise<void>
  applyCommand(command: CanvasCommandEnvelope): Promise<CanvasCommandResult>
  registerVersion(input: {
    commandId: string
    workspaceItemId: string
    workflowId: string
    nodeId: string
    expectedWorkflowRevision: number
    source: ChatResultSource
    prepared: PreparedChatResult
  }): Promise<{ runId: string; artifactId: string }>
  legacySource(workflow: WorkflowDocument, nodeId: string): Promise<ChatResultSource | undefined>
  publish(event: ChatResultCanvasTransferredEvent): void
  now?(): string
  reportFailure?(code: string): void
  /** Fault injection is Main-only and used by integration tests, never by IPC. */
  checkpoint?(stage: 'claimed' | 'resolved' | 'prepared' | 'target' | 'graph' | 'version' | 'published'): Promise<void>
}>

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const chatResultTransferOperationId = (id: string) => `chat-result-transfer:${digest(id)}`
const fail = (code: string, retryable = true): never => {
  throw new ChatResultCanvasTransferError(code, retryable)
}
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const clone = <T>(value: T): T => structuredClone(value)
// These are definitive identity/original rejections from the pure source
// resolver. Only a still-unresolved operation can be certified unpublished.
// File preparation, graph/V1 writes and unknown failures remain recoverable.
const rejectedSourceCodes = new Set([
  'transfer_source_owner_missing',
  'transfer_source_missing',
  'transfer_source_invalid',
  'transfer_source_ambiguous',
  'transfer_original_missing',
  'transfer_original_changed',
  'transfer_recipe_unavailable',
  'chat_result_source_invalid',
  'chat_result_owner_missing',
  'chat_result_owner_invalid',
  'chat_result_source_ambiguous',
  'chat_result_artifact_unavailable',
  'chat_result_original_missing',
  'chat_result_original_mismatch',
  'chat_result_media_invalid',
  'chat_result_recipe_invalid',
  'chat_result_dependency_mismatch',
])

/** Places the standard media node in visible world coordinates without covering existing nodes. */
export function chatResultCanvasPosition(workflow: WorkflowDocument): { x: number; y: number } {
  const zoom = Math.max(0.1, Math.min(4, workflow.viewport.zoom || 1))
  const origin = {
    x: Math.round((120 - workflow.viewport.x) / zoom),
    y: Math.round((100 - workflow.viewport.y) / zoom),
  }
  const occupied = workflow.nodes.map((node) => ({ x: node.position.x, y: node.position.y, width: 352, height: 320 }))
  for (let ring = 0; ring <= occupied.length + 1; ring++) {
    for (let step = 0; step <= ring; step++) {
      const x = origin.x + step * 376,
        y = origin.y + (ring - step) * 360
      if (
        !occupied.some(
          (box) => x < box.x + box.width + 24 && x + 344 > box.x && y < box.y + box.height + 24 && y + 320 > box.y,
        )
      )
        return { x, y }
    }
  }
  return { x: origin.x + (occupied.length + 1) * 376, y: origin.y }
}

/**
 * A durable cross-store outbox, not a supplier generation command. Files, graph,
 * V1 and receipt each have their own publication point; every resume uses the
 * original operation and frozen history rather than the current Chat draft.
 */
export class ChatResultCanvasTransferService {
  private readonly gates = new Map<string, Promise<unknown>>()
  private stopped = false
  constructor(readonly dependencies: ChatResultCanvasTransferDependencies) {}

  async targets(): Promise<readonly ChatResultCanvasTargetOption[]> {
    this.assertOpen()
    const data = await this.dependencies.readData()
    return Promise.all(
      data.workspaceItems
        .filter((item) => item.kind === 'canvas')
        .map(async (item) => {
          const workflow = await this.dependencies.getCanvas(item.workflowOwnerId)
          if (workflow.projectId !== item.workflowOwnerId) return fail('transfer_target_invalid', false)
          const folderTitle = data.folders.find((folder) => folder.id === item.folderId)?.name
          return {
            workspaceItemId: item.id,
            workflowId: workflow.id,
            title: item.title,
            graphRevision: workflow.revision,
            ...(folderTitle ? { folderTitle } : {}),
          }
        }),
    )
  }

  add(input: AddChatResultToCanvasRequest, options: { requireExactTargetRevision?: boolean } = {}): Promise<ChatResultCanvasReceipt> {
    const request = parseAddChatResultToCanvasRequest(input)
    const strictTargetRevision = options.requireExactTargetRevision && request.target.kind === 'existing' ? request.target.expectedGraphRevision : undefined
    return this.exclusive(request.operationId, async () => this.publishOrReject(await this.begin(request, undefined, strictTargetRevision)))
  }

  async receipt(operationId: string): Promise<ChatResultCanvasReceipt | undefined> {
    const id = transferIdentity(operationId)
    this.assertOpen()
    const operation = await this.dependencies.store.workbench({
      type: 'getOperation',
      input: { id: chatResultTransferOperationId(id) },
    })
    if (!operation) return undefined
    this.intent(operation)
    // Undefined also certifies a terminal, definitely unpublished operation.
    // It never means a timeout or an unresolved cross-store publication.
    if (['rejected', 'target_deleted'].includes(operation.state)) return undefined
    if (operation.state === 'published') return this.finishPublication(operation)
    // Query is also the recovery action after an unknown IPC outcome. It never
    // allocates a new command or resolves another current result.
    return this.exclusive(id, () => this.publishOrReject(operation))
  }

  async legacySource(input: { workflowId: string; nodeId: string }): Promise<ChatResultSource | undefined> {
    const target = parseLegacyChatResultTarget(input)
    const workflow = await this.dependencies.getWorkflow(target.workflowId)
    await this.workspaceItemIdForWorkflow(workflow)
    return this.dependencies.legacySource(workflow, target.nodeId)
  }

  convert(input: ConvertChatResultCanvasNodeRequest): Promise<ChatResultCanvasReceipt> {
    const conversion = parseConvertChatResultCanvasNodeRequest(input)
    return this.exclusive(conversion.operationId, async () => {
      const id = chatResultTransferOperationId(conversion.operationId)
      const previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id } })
      if (previous) {
        const intent = this.intent(previous)
        if (!intent.conversion || workbenchFingerprint(intent.conversion) !== workbenchFingerprint(conversion))
          return fail('transfer_operation_conflict', false)
        return this.publishOrReject(previous)
      }
      const workflow = await this.dependencies.getWorkflow(conversion.workflowId)
      if (workflow.revision !== conversion.expectedGraphRevision) return fail('canvas_revision_conflict')
      const workspaceItemId = await this.workspaceItemIdForWorkflow(workflow)
      const source = await this.dependencies.legacySource(workflow, conversion.nodeId)
      if (!source) return fail('transfer_legacy_source_unavailable', false)
      const request: AddChatResultToCanvasRequest = {
        operationId: conversion.operationId,
        source,
        target: { kind: 'existing', workspaceItemId, expectedGraphRevision: workflow.revision },
      }
      return this.publishOrReject(await this.begin(request, conversion))
    })
  }

  async recover(): Promise<void> {
    this.assertOpen()
    let cursor: { updatedAt: string; id: string } | undefined
    do {
      const operations = await this.dependencies.store.workbench({
        type: 'listOperations',
        input: { kinds: ['chat_result_canvas_transfer'], limit: 500, ...(cursor ? { cursor } : {}) },
      })
      const last = operations.at(-1)
      cursor = operations.length === 500 && last ? { updatedAt: last.updatedAt, id: last.id } : undefined
      for (const operation of operations.filter((item) => !['target_deleted', 'rejected'].includes(item.state))) {
        try {
          await this.exclusive(operation.id, () =>
            operation.state === 'published'
              ? this.finishPublication(operation, false)
              : this.publishOrReject(operation),
          )
        } catch {
          this.dependencies.reportFailure?.('chat_result_transfer_recovery_pending')
        }
      }
    } while (cursor)
  }

  async dispose(): Promise<void> {
    this.stopped = true
    await Promise.allSettled([...this.gates.values()])
  }

  private async begin(
    request: AddChatResultToCanvasRequest,
    conversion?: ConvertChatResultCanvasNodeRequest,
    strictTargetRevision?: number,
  ): Promise<WorkbenchOperation> {
    const id = chatResultTransferOperationId(request.operationId)
    const fingerprint = workbenchFingerprint({ request, ...(conversion ? { conversion } : {}), ...(strictTargetRevision !== undefined ? { strictTargetRevision } : {}) })
    const previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id } })
    if (previous) {
      if (previous.kind !== 'chat_result_canvas_transfer' || previous.fingerprint !== fingerprint)
        return fail('transfer_operation_conflict', false)
      return previous
    }
    const data = await this.dependencies.readData()
    if (!data.workspaceItems.some((item) => item.id === request.source.workspaceItemId && item.kind === 'chat'))
      return fail('transfer_source_owner_missing', false)
    if (request.target.kind === 'existing') {
      const target = await this.existingTarget(request.target.workspaceItemId)
      if (strictTargetRevision !== undefined && target.revision !== strictTargetRevision) return fail('canvas_revision_conflict')
    }
    else {
      const folderId = request.target.folderId
      if (folderId && !data.folders.some((folder) => folder.id === folderId))
        return fail('transfer_target_invalid', false)
    }
    const targetWorkspaceItemId =
      request.target.kind === 'existing' ? request.target.workspaceItemId : `canvas-transfer-${digest(id).slice(0, 32)}`
    const operation = await this.dependencies.store.workbench({
      type: 'beginOperation',
      input: {
        id,
        kind: 'chat_result_canvas_transfer',
        fingerprint,
        state: 'claimed',
        privateData: {
          version: 1,
          request,
          targetWorkspaceItemId,
          ...(conversion ? { conversion } : {}),
          ...(strictTargetRevision !== undefined ? { strictTargetRevision } : {}),
        } satisfies Intent,
        publicResult: {},
      },
    })
    await this.dependencies.checkpoint?.('claimed')
    return operation
  }

  private async publish(initial: WorkbenchOperation): Promise<ChatResultCanvasReceipt> {
    const d = this.dependencies
    let operation = await d.store.workbench({ type: 'getOperation', input: { id: initial.id } })
    if (!operation) return fail('transfer_receipt_invalid', false)
    let intent = this.intent(operation)
    if (operation.state === 'published') return this.finishPublication(operation)
    if (operation.state === 'rejected') {
      const code = record(operation.publicResult) ? operation.publicResult.code : undefined
      return fail(typeof code === 'string' && rejectedSourceCodes.has(code) ? code : 'transfer_receipt_invalid', false)
    }
    if (operation.state === 'target_deleted') return fail('transfer_target_missing', false)
    if (intent.resolved === undefined) {
      const resolved = await d.resolve(intent.request.source)
      // Freeze before any file or graph work. Subsequent restarts do not reread
      // mutable message summaries, defaults, or the latest attempt.
      intent = { ...intent, resolved: clone(resolved) }
      operation = await this.update(operation, 'resolved', intent)
      await d.checkpoint?.('resolved')
    }
    if (!intent.prepared) {
      const prepared = await d.prepare(intent.resolved, operation.id, intent.targetWorkspaceItemId)
      if (
        !['image', 'video', 'audio'].includes(prepared.mediaKind) ||
        prepared.node.type !== `${prepared.mediaKind}_generation` ||
        prepared.artifact.locator.kind !== 'controlled_local'
      )
        return fail('transfer_prepared_invalid', false)
      await d.verifyPrepared(prepared)
      intent = { ...intent, prepared: clone(prepared) }
      operation = await this.update(operation, 'prepared', intent)
      await d.checkpoint?.('prepared')
    }
    const prepared = intent.prepared!
    await d.verifyPrepared(prepared)
    if (
      (intent.targetEstablished || intent.beforeWorkflow) &&
      !(await d.readData()).workspaceItems.some(
        (item) => item.id === intent.targetWorkspaceItemId && item.kind === 'canvas',
      )
    ) {
      await d.store.workbench({
        type: 'updateOperation',
        input: {
          id: operation.id,
          expectedRevision: operation.revision,
          state: 'target_deleted',
          privateData: intent,
          publicResult: {},
        },
      })
      await d.store.workbench({
        type: 'replaceRoots',
        input: { ownerKind: 'operation', ownerId: operation.id, roots: [] },
      })
      return fail('transfer_target_missing', false)
    }
    await this.ensureTarget(intent, operation.createdAt)
    intent = { ...intent, targetEstablished: true }
    operation = await this.update(operation, 'target', intent)
    await d.checkpoint?.('target')
    const commandId = `chat-result-canvas:${digest(operation.id)}`
    let workflow = await this.existingTarget(intent.targetWorkspaceItemId)
    let applied = workflow.appliedCanvasCommands?.find((command) => command.commandId === commandId)
    if (!applied) {
      if (intent.strictTargetRevision !== undefined && workflow.revision !== intent.strictTargetRevision)
        return fail('canvas_revision_conflict')
      if (intent.conversion && workflow.revision !== intent.conversion.expectedGraphRevision)
        return fail('canvas_revision_conflict')
      const oldNode = intent.conversion
        ? workflow.nodes.find((node) => node.id === intent.conversion!.nodeId)
        : undefined
      if (intent.conversion && (!oldNode || !['image_result', 'imported_result'].includes(oldNode.type)))
        return fail('transfer_legacy_source_unavailable', false)
      const draftNode: WorkflowNode = {
        ...clone(prepared.node),
        id: oldNode?.id ?? `chat-result-draft-${digest(operation.id).slice(0, 40)}`,
        position: oldNode ? clone(oldNode.position) : chatResultCanvasPosition(workflow),
        ...(oldNode?.groupId ? { groupId: oldNode.groupId } : {}),
        ...(oldNode
          ? {
              data: {
                ...prepared.node.data,
                label:
                  ('label' in oldNode.data
                    ? oldNode.data.label
                    : 'name' in oldNode.data
                      ? oldNode.data.name
                      : undefined) ?? prepared.title,
                labelMode: 'custom',
              },
            }
          : {}),
      } as WorkflowNode
      intent = { ...intent, beforeWorkflow: clone(workflow), draftNode }
      operation = await this.update(operation, 'publishing', intent)
      const operations: CanvasOperation[] = [
        { type: intent.conversion ? 'replace_nodes' : 'add_nodes', nodes: [draftNode] },
      ]
      if (oldNode) {
        // Persisted graph handles are media identities; the ReactFlow
        // reference-out handle is only a UI projection. Imported snapshot
        // bindings must become a real generation selection binding.
        const edges = workflow.edges
          .filter((edge) => edge.sourceNodeId === oldNode.id)
          .map((edge) => ({
            ...edge,
            sourceHandle: prepared.mediaKind,
            binding: { mode: 'follow_active' as const, sourceNodeId: oldNode.id },
          }))
        if (edges.length) operations.push({ type: 'replace_edges', edges })
      }
      try {
        const result = await d.applyCommand({
          commandId,
          workflowId: workflow.id,
          expectedGraphRevision: workflow.revision,
          operations,
        })
        workflow = result.workflow
      } catch (error) {
        // A definite revision conflict is recoverable as the same pure addition.
        // Never overwrite the latest graph. Conversion remains pinned to its
        // original revision because it changes an existing node.
        if (/stale|revision/iu.test(String((error as Error)?.message))) return fail('canvas_revision_conflict')
        throw error
      }
      applied = workflow.appliedCanvasCommands?.find((command) => command.commandId === commandId)
    }
    const assigned = applied?.nodeIdentityAssignments?.find(
      (assignment) => assignment.draftNodeId === intent.draftNode?.id,
    )?.permanentNodeId
    const nodeId = intent.nodeId ?? intent.conversion?.nodeId ?? assigned ?? applied?.changedNodeIds[0]
    if (
      !nodeId ||
      !workflow.nodes.some((node) => node.id === nodeId && node.type === `${prepared.mediaKind}_generation`)
    )
      return fail('transfer_identity_unconfirmed')
    intent = { ...intent, nodeId }
    operation = await this.update(operation, 'graph', intent)
    await d.checkpoint?.('graph')
    const version = await d.registerVersion({
      commandId: `${commandId}:v1`,
      workspaceItemId: intent.targetWorkspaceItemId,
      workflowId: workflow.id,
      nodeId,
      expectedWorkflowRevision: workflow.revision,
      source: intent.request.source,
      prepared,
    })
    operation = await this.update(operation, 'version', intent)
    await d.checkpoint?.('version')
    // Project and recovery roots survive Chat deletion and one undo/redo cycle.
    // Never replace all project roots: another node/import can own other content.
    for (const contentId of prepared.contentIds) {
      await d.store.workbench({
        type: 'retainContentRoot',
        input: {
          ownerKind: 'project',
          ownerId: intent.targetWorkspaceItemId,
          referenceId: `${nodeId}:${contentId}`,
          contentId,
        },
      })
    }
    workflow = await this.existingTarget(intent.targetWorkspaceItemId)
    if (!workflow.nodes.some((node) => node.id === nodeId)) return fail('transfer_target_changed')
    const data = await d.readData()
    const targetTitle = data.workspaceItems.find((item) => item.id === intent.targetWorkspaceItemId)?.title
    if (!targetTitle) return fail('transfer_target_missing', false)
    const receipt: ChatResultCanvasReceipt = {
      operationId: intent.request.operationId,
      state: 'published',
      targetWorkspaceItemId: intent.targetWorkspaceItemId,
      targetTitle,
      workflowId: workflow.id,
      nodeId,
      runId: version.runId,
      artifactId: version.artifactId,
      graphRevision: workflow.revision,
      ...(intent.conversion ? { conversion: true } : {}),
    }
    // The semantic event must survive a lost IPC reply or an absent Canvas.
    // Freeze the actual publication graph with the receipt, not a later graph
    // fetched during recovery; Renderer merges only this operation's delta.
    intent = { ...intent, publishedWorkflow: clone(workflow) }
    operation = await d.store.workbench({
      type: 'updateOperation',
      input: {
        id: operation.id,
        expectedRevision: operation.revision,
        state: 'published',
        privateData: intent,
        publicResult: receipt,
      },
    })
    await d.checkpoint?.('published')
    return this.finishPublication(operation)
  }

  private async publishOrReject(operation: WorkbenchOperation): Promise<ChatResultCanvasReceipt> {
    try {
      return await this.publish(operation)
    } catch (error) {
      const code = (error as { code?: unknown })?.code
      if (typeof code === 'string' && rejectedSourceCodes.has(code)) {
        const current = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: operation.id } })
        if (current?.state === 'claimed' && this.intent(current).resolved === undefined) {
          // Resolver has no mutations. Persisting this terminal outcome lets
          // the UI release its journal only after an authoritative query,
          // without ever turning an unknown outcome into a second insertion.
          await this.dependencies.store.workbench({
            type: 'updateOperation',
            input: {
              id: current.id,
              expectedRevision: current.revision,
              state: 'rejected',
              privateData: current.privateData,
              publicResult: { code },
            },
          })
        }
      }
      throw error
    }
  }

  private async ensureTarget(intent: Intent, createdAt: string): Promise<void> {
    if (intent.request.target.kind === 'existing') {
      await this.existingTarget(intent.targetWorkspaceItemId)
      return
    }
    const target = intent.request.target
    await this.dependencies.transactData((data) => {
      const found = data.workspaceItems.find((item) => item.id === intent.targetWorkspaceItemId)
      if (found) {
        if (found.kind !== 'canvas') return fail('transfer_target_invalid', false)
        return data
      }
      if (target.folderId && !data.folders.some((folder) => folder.id === target.folderId))
        return fail('transfer_target_invalid', false)
      return {
        ...data,
        workspaceItems: [
          ...data.workspaceItems,
          {
            id: intent.targetWorkspaceItemId,
            kind: 'canvas' as const,
            workflowOwnerId: intent.targetWorkspaceItemId,
            title: target.title,
            ...(target.folderId ? { folderId: target.folderId } : {}),
            createdAt,
            updatedAt: createdAt,
            sortOrder: data.workspaceItems.filter((item) => item.folderId === target.folderId).length,
          },
        ],
      }
    })
    // The deterministic operation-owned item is not activated; original Chat and
    // its unsent composer draft remain unchanged throughout publication.
    await this.existingTarget(intent.targetWorkspaceItemId)
  }
  private async existingTarget(workspaceItemId: string): Promise<WorkflowDocument> {
    const data = await this.dependencies.readData()
    const item = data.workspaceItems.find((item) => item.id === workspaceItemId && item.kind === 'canvas')
    if (!item || item.kind !== 'canvas')
      return fail('transfer_target_missing', false)
    const workflow = await this.dependencies.getCanvas(item.workflowOwnerId)
    if (workflow.projectId !== item.workflowOwnerId) return fail('transfer_target_invalid', false)
    return workflow
  }
  private async workspaceItemIdForWorkflow(workflow: WorkflowDocument): Promise<string> {
    const data = await this.dependencies.readData()
    const items = data.workspaceItems.filter(item => item.kind === 'canvas' && item.workflowOwnerId === workflow.projectId)
    if (!items.length) return fail('transfer_target_missing', false)
    if (items.length !== 1) return fail('transfer_target_invalid', false)
    const item = items[0]!, current = await this.existingTarget(item.id)
    if (current.id !== workflow.id) return fail('transfer_target_invalid', false)
    return item.id
  }
  private intent(operation: WorkbenchOperation): Intent {
    if (
      operation.kind !== 'chat_result_canvas_transfer' ||
      !record(operation.privateData) ||
      operation.privateData.version !== 1
    )
      return fail('transfer_receipt_invalid', false)
    const intent = operation.privateData as unknown as Intent
    const request = parseAddChatResultToCanvasRequest(intent.request)
    const conversion = intent.conversion ? parseConvertChatResultCanvasNodeRequest(intent.conversion) : undefined
    const strictTargetRevision = intent.strictTargetRevision
    if (strictTargetRevision !== undefined && (request.target.kind !== 'existing' || !Number.isSafeInteger(strictTargetRevision) || strictTargetRevision !== request.target.expectedGraphRevision)) return fail('transfer_receipt_invalid', false)
    if (
      operation.id !== chatResultTransferOperationId(request.operationId) ||
      operation.fingerprint !== workbenchFingerprint({ request, ...(conversion ? { conversion } : {}), ...(strictTargetRevision !== undefined ? { strictTargetRevision } : {}) })
    )
      return fail('transfer_receipt_invalid', false)
    return intent
  }
  private readReceipt(operation: WorkbenchOperation): ChatResultCanvasReceipt {
    const result = operation.publicResult
    if (
      !record(result) ||
      result.state !== 'published' ||
      typeof result.nodeId !== 'string' ||
      typeof result.runId !== 'string' ||
      typeof result.artifactId !== 'string'
    )
      return fail('transfer_receipt_invalid', false)
    return clone(result) as ChatResultCanvasReceipt
  }
  private async finishPublication(operation: WorkbenchOperation, notify = true): Promise<ChatResultCanvasReceipt> {
    const receipt = this.readReceipt(operation)
    const intent = this.intent(operation)
    // A crash between the durable receipt and temporary-root release must not
    // strand a permanent operation root after its destination is later deleted.
    // Project roots already own every required original before publication.
    try {
      await this.dependencies.store.workbench({
        type: 'replaceRoots',
        input: { ownerKind: 'operation', ownerId: operation.id, roots: [] },
      })
    } catch {
      this.dependencies.reportFailure?.('chat_result_transfer_root_release_pending')
    }
    // Older published operations may not have a frozen graph. Never invent an
    // undo baseline by substituting the current graph for their lost event.
    if (notify && intent.beforeWorkflow && intent.publishedWorkflow) {
      try {
        this.dependencies.publish({
          receipt: clone(receipt),
          beforeWorkflow: clone(intent.beforeWorkflow),
          workflow: clone(intent.publishedWorkflow),
        })
      } catch {
        // Publication is already durable. A window delivery failure must not
        // turn success into a second insertion; querying the same ID retries it.
        this.dependencies.reportFailure?.('chat_result_transfer_notification_pending')
      }
    }
    return receipt
  }
  private update(operation: WorkbenchOperation, state: string, intent: Intent) {
    return this.dependencies.store.workbench({
      type: 'updateOperation',
      input: { id: operation.id, expectedRevision: operation.revision, state, privateData: intent, publicResult: {} },
    })
  }
  private exclusive<T>(id: string, action: () => Promise<T>): Promise<T> {
    const key = id.startsWith('chat-result-transfer:') ? id : chatResultTransferOperationId(id)
    const task = (this.gates.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        this.assertOpen()
        return action()
      })
    this.gates.set(key, task)
    void task
      .finally(() => {
        if (this.gates.get(key) === task) this.gates.delete(key)
      })
      .catch(() => {})
    return task
  }
  private assertOpen(): void {
    if (this.stopped) fail('runtime_closing')
  }
}
