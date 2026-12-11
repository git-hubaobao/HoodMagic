import { createHash } from 'node:crypto'
import { validateWorkflowDocument, type CanvasCommandEnvelope, type WorkflowDocument, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import type { CreateStoryboardOnCanvasRequest, StoryboardCanvasCreationReceipt } from '../../../../shared/workbench/canvasStoryboardCreationContracts'
import { storyboardIdentity, storyboardRecord, storyboardText } from '../../../../shared/workbench/storyboardValidation'
import type { WorkbenchOperation, WorkbenchStorePort } from '../../../workbench/WorkbenchStoreContracts'
import type { StoryboardDocumentService } from '../../../workbench/storyboard/StoryboardDocumentService'
import { canvasCommandFingerprint } from '../../../workflows/canvasCommandFingerprint'
import { StaleWorkflowRevisionError, type WorkflowRepository } from '../../../workflows/workflowRepository'
import { withStoryboardBookMutation } from '../../../workbench/storyboard/StoryboardBookMutationGate'
import type { CanvasStoryboardWorkspace } from './CanvasStoryboardInputService'

type Intent = Readonly<{
  schemaVersion: 1
  request: CreateStoryboardOnCanvasRequest
  workflowId: string
  draftNodeId: string
  bookId?: string
  attempt: number
  command?: CanvasCommandEnvelope
}>
type Dependencies = Readonly<{
  store: WorkbenchStorePort
  documents: Pick<StoryboardDocumentService, 'create' | 'get'>
  workflows: Pick<WorkflowRepository, 'getWorkflow' | 'applyCanvasCommand' | 'recoverCanvasPublications'>
  resolveCanvasWorkspace(workspaceItemId: string): Promise<CanvasStoryboardWorkspace>
}>
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const operationIdFor = (commandId: string) => 'storyboard-canvas-' + digest(commandId)
const fail = (code: string, cause?: unknown): never => {
  throw Object.assign(new Error(code, cause === undefined ? undefined : { cause }), { code })
}

/** A durable parent operation joins SQLite book creation to the existing Canvas journal.
 * Recovery inside the graph lock proves publication before another mutation can evict its receipt.
 */
export class CanvasStoryboardCreationService {
  private readonly active = new Map<string, { fingerprint: string; promise: Promise<StoryboardCanvasCreationReceipt> }>()
  constructor(private readonly d: Dependencies) {}

  readonly create = async (value: CreateStoryboardOnCanvasRequest): Promise<StoryboardCanvasCreationReceipt> => {
    const request = this.validate(value), fingerprint = digest(JSON.stringify(request)), id = operationIdFor(request.commandId)
    const running = this.active.get(id)
    if (running) {
      if (running.fingerprint !== fingerprint) return fail('storyboard_canvas_command_conflict')
      return running.promise
    }
    const promise = this.beginAndPublish(request, id, fingerprint)
    this.active.set(id, { fingerprint, promise })
    try { return await promise } finally { if (this.active.get(id)?.promise === promise) this.active.delete(id) }
  }

  private validate(value: CreateStoryboardOnCanvasRequest): CreateStoryboardOnCanvasRequest {
    storyboardRecord(value, ['commandId', 'workspaceItemId', 'expectedGraphRevision', 'position', 'title'])
    storyboardRecord(value.position, ['x', 'y'])
    const commandId = storyboardIdentity(value.commandId), workspaceItemId = storyboardIdentity(value.workspaceItemId)
    if (commandId.length > 128 || !Number.isSafeInteger(value.expectedGraphRevision) || value.expectedGraphRevision < 0 ||
      !Number.isFinite(value.position.x) || !Number.isFinite(value.position.y) ||
      Math.abs(value.position.x) > 10_000_000 || Math.abs(value.position.y) > 10_000_000)
      return fail('storyboard_canvas_request_invalid')
    const title = storyboardText(value.title, 256)
    if (!title.trim()) return fail('storyboard_canvas_request_invalid')
    return { commandId, workspaceItemId, expectedGraphRevision: value.expectedGraphRevision, position: { x: value.position.x, y: value.position.y }, title }
  }

  private async beginAndPublish(request: CreateStoryboardOnCanvasRequest, id: string, fingerprint: string) {
    let operation = await this.d.store.workbench({ type: 'getOperation', input: { id } })
    if (operation) {
      if (operation.kind !== 'storyboard_canvas_create' || operation.fingerprint !== fingerprint)
        return fail('storyboard_canvas_command_conflict')
      if (operation.state === 'completed') return this.receipt(operation)
    } else {
      const owner = await this.d.resolveCanvasWorkspace(request.workspaceItemId)
      const workflow = await this.d.workflows.getWorkflow(owner.workflowId)
      if (owner.workspaceItemId !== request.workspaceItemId || workflow.id !== owner.workflowId || workflow.projectId !== owner.workflowOwnerId)
        return fail('storyboard_canvas_owner_mismatch')
      const capacity = validateWorkflowDocument({ ...workflow, nodes: [...workflow.nodes, {
        id: 'storyboard-source-' + digest(id), type: 'storyboard_source', position: request.position,
        data: { bookId: 'storyboard-book-' + digest(id), rowScope: { kind: 'all' } },
      }] })
      if (!capacity.ok) return fail(capacity.issues.some(issue => issue.code === 'too_many_nodes') ? 'storyboard_canvas_capacity_exceeded' : 'storyboard_canvas_request_invalid')
      operation = await this.d.store.workbench({
        type: 'beginOperation', input: { id, kind: 'storyboard_canvas_create', fingerprint, state: 'prepared',
          privateData: { schemaVersion: 1, request, workflowId: workflow.id, draftNodeId: 'storyboard-source-' + digest(id), attempt: 0 } satisfies Intent,
          publicResult: null },
      })
    }
    return this.publish(operation)
  }

  private async publish(initial: WorkbenchOperation): Promise<StoryboardCanvasCreationReceipt> {
    let operation = initial, intent = this.intent(operation)
    if (operation.state === 'completed') return this.receipt(operation)
    const owner = await this.d.resolveCanvasWorkspace(intent.request.workspaceItemId)
    if (owner.workflowId !== intent.workflowId || owner.workspaceItemId !== intent.request.workspaceItemId)
      return fail('storyboard_canvas_owner_mismatch')
    if (!intent.bookId) {
      // The SQLite create receipt survives a lost reply before the parent records bookId.
      const document = await this.d.documents.create({ commandId: 'storyboard-book-' + digest(operation.id), title: intent.request.title })
      intent = { ...intent, bookId: document.book.bookId }
      operation = await this.update(operation, 'book_ready', intent)
    }
    return withStoryboardBookMutation(intent.bookId!,()=>this.publishReady(operation,owner))
  }
  private async publishReady(initial: WorkbenchOperation, owner: CanvasStoryboardWorkspace): Promise<StoryboardCanvasCreationReceipt> {
    let operation=initial,intent=this.intent(initial)
    for (let retry = 0; retry < 3; retry++) {
      // This runs under the same lock as all subsequent graph commands and legacy saves.
      await this.d.workflows.recoverCanvasPublications(intent.workflowId)
      operation = (await this.d.store.workbench({ type: 'getOperation', input: { id: operation.id } }))!
      if (operation.state === 'completed') return this.receipt(operation)
      intent = this.intent(operation)
      const workflow = await this.d.workflows.getWorkflow(intent.workflowId)
      if (workflow.id !== owner.workflowId || workflow.projectId !== owner.workflowOwnerId) return fail('storyboard_canvas_owner_mismatch')
      const document = await this.d.documents.get(intent.bookId!)
      if (document.book.deletedAt) return fail('storyboard_canvas_source_deleted')
      const source: WorkflowStoryboardSourceNode = {
        id: intent.draftNodeId, type: 'storyboard_source', position: intent.request.position,
        data: { bookId: intent.bookId!, rowScope: { kind: 'all' } },
      }
      // A new attempt is permitted only after the locked recovery established no graph commit.
      const attempt = intent.attempt + 1
      const command: CanvasCommandEnvelope = {
        commandId: 'storyboard-publish-' + digest(operation.id + ':' + attempt),
        workflowId: workflow.id, expectedGraphRevision: workflow.revision,
        operations: [{ type: 'add_nodes', nodes: [source] }],
      }
      intent = { ...intent, attempt, command }
      operation = await this.update(operation, 'publishing', intent)
      try {
        await this.d.workflows.applyCanvasCommand(command, {
          notify: true,
          finishPublication: current => this.finish(operation.id, command.commandId, current).then(() => undefined),
        })
        return this.receipt((await this.d.store.workbench({ type: 'getOperation', input: { id: operation.id } }))!)
      } catch (error) {
        // Never infer an uncommitted outcome from a missing node or a transport exception.
        // The graph-lock recovery either saves the exact receipt or records a proven non-commit.
        try { await this.d.workflows.recoverCanvasPublications(intent.workflowId) }
        catch (recoveryError) { return fail('storyboard_canvas_publication_unknown', recoveryError) }
        operation = (await this.d.store.workbench({ type: 'getOperation', input: { id: operation.id } }))!
        if (operation.state === 'completed') return this.receipt(operation)
        if (error instanceof StaleWorkflowRevisionError && retry < 2) continue
        return fail(error instanceof StaleWorkflowRevisionError ? 'storyboard_canvas_revision_conflict' : 'storyboard_canvas_creation_not_committed', error)
      }
    }
    return fail('storyboard_canvas_revision_conflict')
  }

  /** Called while the workflow file is locked. It does not re-enter graph persistence. */
  readonly recoverBeforeMutation = async (workflow: WorkflowDocument, activeCommandId?: string): Promise<void> => {
    const pending = await this.listPending('publishing')
    for (const candidate of pending) {
      const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: candidate.id } })
      if (!operation || operation.state !== 'publishing') continue
      const intent = this.intent(operation)
      if (intent.workflowId !== workflow.id || intent.command?.commandId === activeCommandId) continue
      const receipt = workflow.appliedCanvasCommands?.find(item => item.commandId === intent.command?.commandId)
      if (receipt) await this.finish(operation.id, receipt.commandId, workflow)
      else await this.update(operation, 'not_committed', intent)
    }
  }

  /** Startup resumes original intent with stable IDs; completed operations never recreate removed nodes. */
  readonly initialize = async (): Promise<void> => {
    for (const operation of await this.listPending()) {
      if (!['prepared', 'book_ready', 'publishing', 'not_committed'].includes(operation.state)) continue
      const intent = this.intent(operation)
      try { await this.create(intent.request) }
      catch { /* The original operation remains queryable/retryable; other canvases can still open. */ }
    }
  }

  private async finish(id: string, commandId: string, workflow: WorkflowDocument): Promise<StoryboardCanvasCreationReceipt> {
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id } })
    if (!operation) return fail('storyboard_canvas_operation_missing')
    if (operation.state === 'completed') return this.receipt(operation)
    const intent = this.intent(operation), command = intent.command
    const record = workflow.appliedCanvasCommands?.find(item => item.commandId === commandId)
    if (!command || command.commandId !== commandId || !record ||
      workflow.id !== intent.workflowId || record.payloadFingerprint !== canvasCommandFingerprint(command))
      return fail('storyboard_canvas_publication_unknown')
    const nodeId = record.nodeIdentityAssignments?.find(item => item.draftNodeId === intent.draftNodeId)?.permanentNodeId
    if (!nodeId || !intent.bookId) return fail('storyboard_canvas_publication_unknown')
    const receipt: StoryboardCanvasCreationReceipt = {
      operationId: operation.id, bookId: intent.bookId, nodeId, workflowId: workflow.id,
      workspaceItemId: intent.request.workspaceItemId, graphRevision: record.graphRevision,
    }
    await this.d.store.workbench({ type: 'updateOperation', input: {
      id: operation.id, expectedRevision: operation.revision, state: 'completed', privateData: intent, publicResult: receipt,
    } })
    return receipt
  }

  private intent(operation: WorkbenchOperation): Intent {
    const intent = operation.privateData as Intent
    if (operation.kind !== 'storyboard_canvas_create' || intent?.schemaVersion !== 1 ||
      !intent.request || !intent.workflowId || !intent.draftNodeId || !Number.isSafeInteger(intent.attempt))
      return fail('storyboard_canvas_operation_invalid')
    return intent
  }
  private receipt(operation: WorkbenchOperation): StoryboardCanvasCreationReceipt {
    const receipt = operation.publicResult as StoryboardCanvasCreationReceipt
    if (operation.state !== 'completed' || receipt?.operationId !== operation.id || !receipt.nodeId || !receipt.bookId)
      return fail('storyboard_canvas_publication_unknown')
    return receipt
  }
  private update(operation: WorkbenchOperation, state: string, privateData: Intent) {
    return this.d.store.workbench({ type: 'updateOperation', input: {
      id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult: operation.publicResult,
    } })
  }
  private async listPending(state?: string): Promise<readonly WorkbenchOperation[]> {
    const result: WorkbenchOperation[] = []
    let cursor: { updatedAt: string; id: string } | undefined
    do {
      const page = await this.d.store.workbench({ type: 'listOperations', input: {
        kinds: ['storyboard_canvas_create'], limit: 500, ...(state ? { state } : {}), ...(cursor ? { cursor } : {}),
      } })
      result.push(...page.filter(item => item.state !== 'completed'))
      const last = page.at(-1)
      cursor = page.length === 500 && last ? { updatedAt: last.updatedAt, id: last.id } : undefined
    } while (cursor)
    return result
  }
}
