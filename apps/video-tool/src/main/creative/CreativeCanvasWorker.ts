import { shotSources, type FrozenShotBatch } from './CanvasShotDelegation'
import {workerDeliveries, type WorkerDeliveryReader} from './CanvasWorkerDelivery'
import type { CanvasCommandEnvelope, CanvasCommandResult, CanvasOperation, WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasDelegatedWork, CanvasWorkerBatch, CanvasWorkerRequest, CanvasWorkerResult, CanvasWorkerScope, CanvasWorkerSummary } from '../../shared/creative/canvasWorker'
import type { CanvasProductionJob } from '../workflows/CanvasProductionPlan'
import type { CreativeInputReference } from '../../shared/creative/assistant'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { WorkerHistoryValue } from '../projects/files/ProjectFileWorkerHistory'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import type { CreativeBusinessPorts } from './tools/CreativeBusinessTools'
import { resolveCanvasIntentScope, selectCanvasIntentScope } from '../workflows/CanvasIntentScope'
import type { CreativeProjectService } from './CreativeProjectService'
import { pluginProjections, selectedBindings, selectedShotText, type PluginReaders } from './PluginProjection'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import type { HarnessWork } from './runtime/HarnessScheduler'
import { projectNativeChatCanvasResult } from './tools/NativeChatCanvasResultSchemas'
import { assertCreativeCanvasNodeData } from './tools/CreativeCanvasToolContract'

type WorkerInvocation = { toolName: string; inputId?: string; args: unknown }
type CanvasRollback = Extract<CanvasWorkerRequest, { action: 'rollback' }>
export type CanvasDelegation = Extract<CanvasWorkerRequest, { action: 'delegate' }>
export type CanvasGrant = CanvasWorkerScope & Readonly<{
  parentRuntimeId: string; rootTurnId: string; workItemId: string; runtimeKey: string
  workflowId: string; workflowRevision: number; writable: readonly string[]; upstream: readonly string[]
  shots?: FrozenShotBatch
  shotTextHash?: string; pluginBindingHash?: string; insertAt?: { x: number; y: number }; expiresAt: number; manualReview: boolean
  budget: { batches: 1; media: 0; render: 0 }; allowedActions: readonly string[]
}>
export function denyCanvasWorker(): never {
  throw new KnownToolRejectionError('canvas_worker_scope_invalid', '画板工作授权无效或已过期，请核对父会话、选区和画板版本。 Canvas worker scope is no longer valid.')
}
const id = (v: unknown): v is string => typeof v === 'string' && !!v && v.trim() === v && v.length <= 300 && !/[\u0000-\u001f]/.test(v)
const revision = (v: number) => Number.isSafeInteger(v) && v >= 0
const exact = (v: object, names: string[]) => Object.keys(v).every(key => names.includes(key))
export function validateCanvasWorker(input: CanvasWorkerRequest) {
  if (!input || input.type !== 'canvasWorker' || !['delegate', 'list', 'takeover', 'release', 'rollback', 'stop'].includes(input.action) ||
      ![input.projectId, input.sessionId, input.boardId].every(id) || !revision(input.selectionRevision)) denyCanvasWorker()
  const fields = ['type', 'action', 'projectId', 'sessionId', 'boardId', 'selectionRevision']
  if (input.action==='list' && input.lookupWork!==undefined) {
    const w=input.lookupWork
    if (!w || !exact(w,['action','workItemId','operationId']) || !['stop','rollback'].includes(w.action) ||
      !id(w.workItemId) || !id(w.operationId) || input.lookupOperationId!==undefined) denyCanvasWorker()
    fields.push('lookupWork')
  }
  if (input.action === 'list' && input.lookupOperationId !== undefined) {
    fields.push('lookupOperationId')
    if (!id(input.lookupOperationId)) denyCanvasWorker()
  }
  if (input.action !== 'list') {
    fields.push('operationId')
    if (!id(input.operationId)) denyCanvasWorker()
  }
  if (input.action === 'stop') {
    fields.push('workItemId')
    if (!id(input.workItemId)) denyCanvasWorker()
  }
  if (input.action === 'rollback') {
    fields.push('workItemId', 'sourceOperationId', 'expectedWorkflowRevision')
    if (!id(input.workItemId) || !id(input.sourceOperationId) || input.operationId === input.sourceOperationId ||
        !revision(input.expectedWorkflowRevision)) denyCanvasWorker()
  }
  if (input.action === 'delegate') {
    fields.push('objective', 'expectedWorkflowRevision', 'selectedNodeIds','reviewChanges','includeShotText')
    if (input.includeShotText!==undefined && (input.includeShotText!==true || !input.reviewChanges)) denyCanvasWorker()
    if (input.reviewChanges!==undefined && input.reviewChanges!==true) denyCanvasWorker()
    const nodes = input.selectedNodeIds === undefined ? [] : input.selectedNodeIds
    if (!revision(input.expectedWorkflowRevision) || typeof input.objective !== 'string' || !input.objective.trim() || input.objective.length > 8000 ||
        !Array.isArray(nodes) || nodes.length > 64 || new Set(nodes).size !== nodes.length || !Array.from(nodes).every(id)) denyCanvasWorker()
  }
  if (!exact(input, fields)) denyCanvasWorker()
}
function scopeOf({ projectId, sessionId, boardId, selectionRevision }: CanvasWorkerScope): CanvasWorkerScope {
  return { projectId, sessionId, boardId, selectionRevision }
}
// A reply is visible and usable as context, never a verified task delivery.
function replyOnly(work: HarnessWork, owner: CreativeRecord['value']) {
  return work.state === 'failed' && work.error === 'delivery_check_failed' && !work.reviewRequired &&
    work.deliveries?.length === 0 && !owner.canvasBatch && !owner.stopRequested && owner.canvasReplyOnly === true &&
    owner.phase === 'completed' && owner.inputId === work.inputId && !!owner.canvasAnswer &&
    work.canvasGrant?.rootTurnId === 'canvas-turn:' + work.id && !work.parentWorkItemId && !work.canvasGrant.shots
}
export const isCanvasWork = (work: HarnessWork) => work.role === 'canvas' || !!work.canvasGrant
export const canvasTools = (work: HarnessWork) => isCanvasWork(work) ? work.canvasGrant?.shots ? ['canvas_bind_shots'] : work.canvasGrant ? ['canvas_read', 'canvas_apply'] : [] : undefined

// A partial preview is never a base for a full-field replacement.
const textLimit = 2000
function editableText(node: WorkflowDocument['nodes'][number]) {
  if (node.type === 'prompt' && node.data.text.length <= textLimit) return { label: node.data.label, text: node.data.text }
  if (node.type === 'text_generation' && !node.importedSelection && typeof node.data.documentText === 'string' &&
      node.data.documentText.length <= textLimit) return { documentText: node.data.documentText }
  return undefined
}

/** Never give a worker raw workflow data, history, other nodes, original files or parent chat. */
function projection(graph: WorkflowDocument, grant: CanvasGrant) {
  const downstream = graph.edges.filter(e=>grant.writable.includes(e.sourceNodeId) && !grant.writable.includes(e.targetNodeId)).map(e=>e.targetNodeId).slice(0,64)
  const visible = new Set([...grant.writable, ...grant.upstream,...downstream])
  return { workflowId: graph.id, revision: graph.revision, writable: grant.writable, insertAt: grant.insertAt,
    viewport:graph.viewport, ...(grant.manualReview?{newGroupId:workerGroupId(grant)}:{}), upstream:grant.upstream, downstream, allowedActions: grant.allowedActions,
    nodes: graph.nodes.filter(n => visible.has(n.id)).map(n => ({ id: n.id, type: n.type, position: { x: n.position.x, y: n.position.y },
      ...(grant.writable.includes(n.id) ? editableText(n) : {}),
      ...(n.groupId ? {groupId:n.groupId}:{}),
      ...('assetId' in n.data ? {material:{status:n.data.status,width:n.data.width,height:n.data.height}}:{}) })),
    edges: graph.edges.filter(e => visible.has(e.sourceNodeId) && visible.has(e.targetNodeId)).map(e => ({
      id:e.id, sourceNodeId: e.sourceNodeId, sourceHandle: e.sourceHandle.startsWith('shot:') ? 'shot' : e.sourceHandle, targetNodeId: e.targetNodeId, targetHandle: e.targetHandle,
    })) }
}
function workerGroupId(grant:CanvasGrant) { return 'group-'+creativeFingerprint(grant.workItemId).slice(0,16) }
function validateBatch(args: Record<string, unknown>, grant: CanvasGrant, graph: WorkflowDocument) {
  if (!exact(args, ['workflowId', 'expectedGraphRevision', 'operations']) || args.expectedGraphRevision !== grant.workflowRevision ||
      !Array.isArray(args.operations) || !args.operations.length || args.operations.length > 16) denyCanvasWorker()
  assertCreativeCanvasNodeData(args.operations)
  if (grant.shots) {
    if (!(grant.shots.expiresAt > Date.now()) || creativeFingerprint(args) !== grant.shots.hash) denyCanvasWorker()
    return
  }
  const writable = (node: string) => grant.writable.includes(node)
  for (const op of args.operations as CanvasOperation[]) {
    if (!grant.allowedActions.includes(op.type)) denyCanvasWorker()
    switch (op.type) {
      case 'remove_nodes':
        if (!grant.manualReview || !exact(op,['type','nodeIds']) || !op.nodeIds.length || !op.nodeIds.every(writable) ||
          graph.edges.some(e=>(op.nodeIds.includes(e.sourceNodeId)||op.nodeIds.includes(e.targetNodeId)) &&
            (!writable(e.sourceNodeId)||!writable(e.targetNodeId)))) denyCanvasWorker()
        break
      case 'disconnect_edges':
        if (!grant.manualReview || !exact(op,['type','edgeIds']) || !op.edgeIds.length ||
          !op.edgeIds.every(edgeId=>graph.edges.some(e=>e.id===edgeId && writable(e.sourceNodeId) && writable(e.targetNodeId)))) denyCanvasWorker()
        break
      case 'move_nodes':
        if (!exact(op, ['type', 'positions']) || !Object.keys(op.positions).length || !Object.keys(op.positions).every(writable)) denyCanvasWorker()
        break
      case 'edit_text_document': {
        const before = graph.nodes.find(n => n.id === op.nodeId)
        if (!exact(op, ['type', 'nodeId', 'documentText']) || !writable(op.nodeId) || before?.type !== 'text_generation' ||
            !editableText(before) || op.documentText.length > textLimit) denyCanvasWorker()
        break
      }
      case 'replace_nodes':
        if (!exact(op, ['type', 'nodes']) || !op.nodes.length || op.nodes.length > grant.writable.length) denyCanvasWorker()
        for (const node of op.nodes) {
          const before = graph.nodes.find(n => n.id === node.id)
          if (!writable(node.id) || before?.type !== 'prompt' || node.type !== 'prompt' || !editableText(before) || node.data.text.length > textLimit ||
              creativeFingerprint(node) !== creativeFingerprint({ ...before, ...(grant.manualReview && node.groupId===workerGroupId(grant) ? {groupId:node.groupId}:{}), data: { ...before.data, text: node.data.text } })) denyCanvasWorker()
        }
        break
      case 'connect_edges':
        if (!exact(op, ['type', 'edges']) || !op.edges.length || op.edges.length > 64 || op.edges.some(edge =>
          edge.binding?.mode === 'storyboard_row' || edge.sourceHandle.startsWith('shot:') ||
          !writable(edge.sourceNodeId) || !writable(edge.targetNodeId) || graph.edges.some(e => e.id === edge.id))) denyCanvasWorker()
        break
      case 'add_nodes': {
        const node = op.nodes[0]
        if (!grant.insertAt || args.operations.length !== 1 || !exact(op, ['type', 'nodes']) || op.nodes.length !== 1 || !node ||
            node.type !== 'prompt' || !exact(node, ['id', 'type', 'position', 'data']) || !exact(node.data, ['label', 'text']) ||
            node.data.text.length>textLimit || node.position.x !== grant.insertAt.x || node.position.y !== grant.insertAt.y || graph.nodes.some(n => n.id === node.id)) denyCanvasWorker()
        break
      }
      default: denyCanvasWorker()
    }
  }
}

// The file importer validates the complete history. Project only display fields here;
// never use a document as a scheduler entry, runtime owner or rollback receipt.
function historicalSummary(row: CreativeRecord, scope: CanvasWorkerScope, workflowId: string): CanvasWorkerSummary | undefined {
  const v = row.value as WorkerHistoryValue
  if (row.kind !== 'document' || row.projectId !== scope.projectId || v?.documentKind !== 'canvas_worker_history' ||
      v.version !== 1 || v.foreignHistory !== true || v.replayable !== false || v.sessionId !== scope.sessionId ||
      v.workspaceItemId !== scope.boardId || v.workflowId !== workflowId || !id(v.workItemId) || !id(v.parentId) ||
      (v.parentKind === 'conversation' ? !id(v.messageId) : v.parentKind !== 'canvas') || !revision(v.workflowRevision) ||
      !['succeeded', 'failed', 'cancelled'].includes(v.state) || typeof v.objective !== 'string' || !v.objective.trim() ||
      (v.answer !== undefined && typeof v.answer !== 'string')) return
  const summary = { historical:true, workItemId: v.workItemId, objective: v.objective, state: v.state, ...(v.answer ? { answer: v.answer } : {}) }
  const batch = v.result
  if (batch === undefined) return v.state === 'succeeded' ? undefined : summary
  if (!id(batch?.operationId) || !revision(batch.graphRevision) || batch.graphRevision !== v.workflowRevision + 1 ||
      !Array.isArray(batch.nodes) || batch.nodes.some(n => n?.kind !== 'canvas_node' || n.parentId !== workflowId || !id(n.id))) return
  const undo = batch.rollback
  if (undo !== undefined && (v.state !== 'succeeded' || !id(undo?.operationId) || undo.operationId === batch.operationId ||
      !revision(undo.graphRevision) || undo.graphRevision !== batch.graphRevision + 1 ||
      !Array.isArray(undo.removedNodes) || undo.removedNodes.some(n => !id(n?.id)))) return
  return { ...summary, batch: { operationId: batch.operationId, workflowRevision: batch.graphRevision,
    changedNodeIds: [...batch.nodes, ...(undo?.removedNodes ?? [])].map(n => n.id), canRollback: false, rolledBack: !!undo } }
}

export class CreativeCanvasWorker {
  constructor(private readonly projects: CreativeProjectService, private readonly repository: { getWorkflow(id: string): Promise<WorkflowDocument> },
    private readonly shotQueries?: import('../plugins/StoryboardShotPlan').StoryboardShotPlanPorts['host']['queries']) {}
  resolve(scope: CanvasWorkerScope) { return resolveCanvasIntentScope(this.projects, this.repository, scope) }
  async takenOver(scope: CanvasWorkerScope, workflowId: string, targets: readonly string[] = []) {
    return (await this.projects.list('lease', scope.projectId)).some(l => l.value.active &&
      (l.value.targetId === scope.boardId || l.value.targetId === workflowId || targets.includes(String(l.value.targetId))))
  }
  /** The batch claim precedes native dispatch. Neither it nor a worker reply proves publication. */
  private async published(scope: CreativeToolScope, graph: WorkflowDocument, boardId: string, sourceOperationId?: string) {
    const record = await this.projects.get('operation', `canvas-history-${creativeFingerprint(scope.operationId)}`)
    const history = record?.value, result = history?.result as CanvasCommandResult | undefined
    const command = history?.command as CanvasCommandEnvelope | undefined
    if (record?.projectId !== scope.projectId || history?.kind !== 'canvas_semantic_history' || history.phase !== 'canvas_applied' ||
        history.action !== (sourceOperationId ? 'undo' : 'apply') || history.sourceOperationId !== sourceOperationId ||
        history.canvasWorkItemId !== boardId || creativeFingerprint(history.scope ?? null) !== creativeFingerprint(scope) ||
        !Array.isArray(history.inverse) || !history.inverse.length || command?.commandId !== scope.operationId || command.workflowId !== graph.id ||
        history.payloadFingerprint !== canvasCommandFingerprint(command) || result?.commandId !== scope.operationId ||
        result.workflow.id !== graph.id || result.workflow.projectId !== graph.projectId || result.workflow.revision !== result.graphRevision ||
        result.graphRevision !== command.expectedGraphRevision + 1) return
    const proof = result.workflow.appliedCanvasCommands?.find(r => r.commandId === scope.operationId)
    if (proof?.payloadFingerprint !== history.payloadFingerprint || proof?.graphRevision !== result.graphRevision ||
        creativeFingerprint(proof.changedNodeIds) !== creativeFingerprint(result.changedNodeIds)) return
    return result
  }
  private async batch(scope: CanvasWorkerScope, graph: WorkflowDocument, work: HarnessWork, owner: CreativeRecord,
    blocked: boolean): Promise<CanvasWorkerBatch | undefined> {
    const grant = work.canvasGrant, { projectId, sessionId, boardId } = scope
    const { canvasBatch: operationId, canvasRollback } = owner.value
    if (!id(operationId) || !grant || work.role !== 'canvas' || work.parentWorkItemId || work.projectId !== projectId || work.sessionId !== sessionId ||
        grant.projectId !== projectId || grant.sessionId !== sessionId || grant.boardId !== boardId || grant.workflowId !== graph.id ||
        grant.workItemId !== work.id || owner.projectId !== projectId || owner.value.kind !== 'canvas_worker' || owner.value.workItemId !== work.id ||
        owner.value.sessionId !== sessionId || owner.value.turnId !== grant.rootTurnId ||
        owner.value.grantHash !== creativeFingerprint({ grant, objective: work.objective })) return
    const actor = { projectId, sessionId, workItemId: work.id, operationId }
    const journal = await this.projects.get('operation', operationId), receipt = journal?.value.receipt as CreativeToolReceipt | undefined
    if (journal?.projectId !== projectId || journal.value.tool !== 'canvas_apply' || journal.value.phase !== 'completed' ||
        creativeFingerprint(journal.value.scope ?? null) !== creativeFingerprint(actor) || receipt?.tool !== 'canvas_apply' ||
        receipt.phase !== 'completed' || receipt.effect !== 'committed' || receipt.execution !== 'succeeded' ||
        receipt.operationId !== operationId || receipt.projectId !== projectId || receipt.sessionId !== sessionId || receipt.workItemId !== work.id) return
    const result = await this.published(actor, graph, boardId)
    const accepted = receipt.result as CanvasCommandResult | undefined
    if (!result || result.graphRevision !== grant.workflowRevision + 1 || accepted?.commandId !== operationId ||
        accepted.graphRevision !== result.graphRevision) return
    const undo = id(canvasRollback) && await this.published({ ...actor, operationId: canvasRollback }, graph, boardId, operationId)
    const canRollback = !blocked && !canvasRollback && grant.selectionRevision === scope.selectionRevision &&
      work.state === 'succeeded' && work.deliveries.some(d => d.operationId === operationId && d.state === 'completed') &&
      !work.reviewRequired && !owner.value.stopRequested && owner.value.phase === 'completed' && owner.value.inputId === work.inputId &&
      owner.value.runtimeKey === grant.runtimeKey && owner.value.runtimeSessionId === work.runtimeSessionId &&
      graph.revision === result.graphRevision && creativeFingerprint(graph) === creativeFingerprint(result.workflow)
    const videoIds = grant.shots && result.changedNodeIds.filter(id=>result.workflow.nodes.some(n=>n.id===id && n.type==='video_generation'))
    return { operationId, workflowRevision: result.graphRevision, changedNodeIds: result.changedNodeIds, canRollback,
      ...(videoIds?.length === 3 && canRollback ? {storyboardGroup: {
        operationId,workflowId:graph.id,boardId,graphRevision:result.graphRevision,nodeIds:videoIds,
        edgeIds:result.changedEdgeIds,duplicate:false,current:true,
      }} : {}),
      rolledBack: !!undo && undo.graphRevision === result.graphRevision + 1 }
  }
  private async delegatedWork(scope: CanvasWorkerScope, workflowId: string, rows: readonly CreativeRecord[]) {
    const delegated: CanvasDelegatedWork[] = []
    const parents = new Set<string>()
    const scoped = rows.filter(row => row.projectId === scope.projectId && row.value.projectId === scope.projectId &&
      row.value.sessionId === scope.sessionId && row.id === row.value.id && !row.value.canvasGrant)
    // Only the saved scheduler identities and job bindings establish ownership.
    // Some plugin children target a document, not the workflow itself.
    for (const child of [false, true]) {
      for (const row of scoped) {
        const work = row.value as HarnessWork
        if (child ? !work.parentWorkItemId || !parents.has(work.parentWorkItemId)
          : work.role !== 'canvas_production' || work.parentWorkItemId || work.targetRefs?.length !== 1 ||
            ![scope.boardId, workflowId].includes(work.targetRefs[0]!)) continue
        const owner = await this.projects.get('operation', 'delegate-turn:' + row.id)
        if (owner?.projectId !== scope.projectId || owner.value.sessionId !== scope.sessionId || owner.value.workItemId !== row.id) continue
        if (child) {
          const job = owner.value.productionJob as CanvasProductionJob | undefined
          if (job?.boardId !== scope.boardId || job.workflowId !== workflowId || job.workItemId !== work.parentWorkItemId ||
            job.workId !== row.id || job.role !== work.role) continue
        } else parents.add(row.id)
        delegated.push({ workItemId: row.id, role: work.role, objective: work.objective, state: work.state,
          ...(typeof row.value.agentReply === 'string' ? { answer: row.value.agentReply } : {}) })
      }
    }
    return delegated
  }
  async result(scope: CanvasWorkerScope, workItemId?: string): Promise<CanvasWorkerResult> {
    const graph = await this.resolve(scope), workers: CanvasWorkerSummary[] = []
    const takenOver = await this.takenOver(scope, graph.id), paused = (await this.projects.session(scope.sessionId)).value.paused
    const [live, documents] = await Promise.all([this.projects.list('work', scope.projectId), this.projects.list('document', scope.projectId)])
    const seen = new Set(live.map(row => row.id))
    for (const row of documents) {
      const history = historicalSummary(row, scope, graph.id)
      if (!history || seen.has(history.workItemId)) continue
      seen.add(history.workItemId)
      workers.push(history)
    }
    for (const row of live) {
      const work = row.value as HarnessWork, grant = work.canvasGrant
      if (!grant || grant.projectId !== scope.projectId || grant.sessionId !== scope.sessionId || work.sessionId !== scope.sessionId ||
          grant.boardId !== scope.boardId || grant.workflowId !== graph.id || grant.workItemId !== row.id || work.id !== row.id) continue
      const owner = await this.projects.get('operation', `delegate-turn:${row.id}`)
      if (owner?.projectId !== scope.projectId || owner.value.sessionId !== scope.sessionId || owner.value.workItemId !== row.id) continue
      const answer = owner.value.inputId === work.inputId && owner.value.phase === 'completed' ? owner.value.canvasAnswer : undefined
      const batch = await this.batch(scope, graph, work, owner, takenOver || !!paused)
      workers.push({ workItemId: row.id,
        ...(grant.shots && grant.rootTurnId===owner.value.turnId && grant.selectionRevision===scope.selectionRevision ? {shotParentTurnId:grant.rootTurnId}:{}),
        objective: work.objective, state: replyOnly(work, owner.value) ? 'answered' : work.state, ...(typeof answer === 'string' ? { answer } : {}), ...(batch ? { batch } : {}) })
    }
    const delegated = await this.delegatedWork(scope, graph.id, live)
    return { ...scopeOf(scope), workflowRevision: graph.revision, takenOver, workers, ...(delegated.length ? { delegated } : {}), ...(workItemId ? { workItemId } : {}) }
  }
  async confirmedControl(scope:CanvasWorkerScope, worker:CanvasWorkerSummary, lookup:{action:'stop'|'rollback';operationId:string}) {
    const workItemId=worker.workItemId
    if (worker.historical) return false
    if (lookup.action==='stop') {
      if(!['cancelled','succeeded','failed','reconciliation_required'].includes(worker.state)) return false
      const operationId='canvas-stop-'+creativeFingerprint(lookup.operationId)
      return !!await this.projects.replay(operationId,{type:'control',scope:'work',action:'stop',projectId:scope.projectId,
        sessionId:scope.sessionId,workItemId,operationId})
    }
    const owner=await this.projects.get('operation','delegate-turn:'+workItemId)
    return !!worker.batch?.rolledBack && owner?.projectId===scope.projectId && owner.value.sessionId===scope.sessionId &&
      owner.value.canvasRollback==='canvas-rollback-'+creativeFingerprint(lookup.operationId)
  }
  /** Explicit human action only. Never let ordinary semantic undo rebase onto a later graph. */
  async rollback(input: CanvasRollback, undo: CreativeBusinessPorts['undoCanvasCommand'], admit: (scope: CreativeToolScope, workflowId: string) => Promise<void>) {
    if (!undo) denyCanvasWorker()
    const { projectId, sessionId, workItemId, sourceOperationId, expectedWorkflowRevision } = input
    const commandId = `canvas-rollback-${creativeFingerprint(input.operationId)}`, scope = { projectId, sessionId, workItemId, operationId: commandId }
    const check = async (replay: boolean) => {
      const [graph, session, row, owner] = await Promise.all([this.resolve(input), this.projects.session(sessionId),
        this.projects.get('work', workItemId), this.projects.get('operation', `delegate-turn:${workItemId}`)])
      if (row?.projectId !== projectId || row.value.id !== workItemId || !owner || owner.value.canvasBatch !== sourceOperationId) denyCanvasWorker()
      const batch = await this.batch(input, graph, row.value as HarnessWork, owner, !!session.value.paused || await this.takenOver(input, graph.id))
      if (!batch || batch.workflowRevision !== expectedWorkflowRevision ||
          (replay ? !batch.rolledBack || owner.value.canvasRollback !== commandId : !batch.canRollback)) denyCanvasWorker()
      if (!replay && (row.value as HarnessWork).canvasGrant?.shots) {
        if (!this.shotQueries || !batch.storyboardGroup) denyCanvasWorker()
        for (const node of batch.changedNodeIds) {
          if ((await this.shotQueries.listNodeRuns(graph.id, node)).items.length || await this.shotQueries.getSelection(graph.id, node)) denyCanvasWorker()
        }
      }
      return { graph, session, row, owner }
    }
    const replay = await this.projects.replay(commandId, input)
    const { graph } = await check(!!replay)
    if (!replay) {
      await admit(scope, graph.id)
      await undo({ scope, commandId, sourceOperationId, workflowId: graph.id, expectedGraphRevision: expectedWorkflowRevision }, async () => {
        // Claim only at native dispatch. An uncertain attempt can never acquire another inverse.
        const checks = await this.projects.readChecks(projectId, ['lease', 'settings', 'task'])
        await admit(scope, graph.id)
        const { session, row, owner } = await check(false)
        await this.projects.commit(commandId, input, [{ kind: 'operation', id: owner.id, projectId, expectedRevision: owner.revision,
          value: { ...owner.value, canvasRollback: commandId } }], null, undefined, [...checks,
          { kind: 'session', id: session.id, projectId, expectedRevision: session.revision },
          { kind: 'work', id: row.id, projectId, expectedRevision: row.revision }])
      })
    }
    return this.result(input, workItemId)
  }
  /** The model cannot nominate nodes. Only the parent's frozen, explicit node attachments grant write access. */
  async fromParent(projectId: string, sessionId: string, turnId: string, runtimeKey: string, runtimeId: string,
    inputId: string | undefined, operationId: string, args: Record<string, unknown>): Promise<CanvasDelegation> {
    const parent = await this.projects.get('operation', turnId)
    if (!parent || parent.projectId !== projectId || parent.value.sessionId !== sessionId || parent.value.workItemId || !parent.value.frozenInput ||
        parent.value.phase !== 'running' || !inputId || parent.value.inputId !== inputId || parent.value.runtimeSessionId !== runtimeId ||
        parent.value.runtimeKey !== runtimeKey || !Array.isArray(args.targetRefs) || args.targetRefs.length !== 1 ||
        (args.dependsOn !== undefined && (!Array.isArray(args.dependsOn) || args.dependsOn.length))) denyCanvasWorker()
    const selected = await selectCanvasIntentScope(this.projects, this.repository, { type: 'canvasIntent', action: 'selection', projectId, sessionId })
    const boardId = selected.target?.boardId
    if (!boardId || boardId !== args.targetRefs[0]) denyCanvasWorker()
    const scope = { projectId, sessionId, boardId, selectionRevision: selected.selectionRevision }
    const graph = await this.resolve(scope)
    const frozen = parent.value.shotBatch as FrozenShotBatch | undefined
    if (frozen) {
      if (frozen.projectId !== projectId || frozen.sessionId !== sessionId || frozen.boardId !== boardId ||
          frozen.selectionRevision !== selected.selectionRevision || frozen.command.expectedGraphRevision !== graph.revision ||
          !(frozen.expiresAt > Date.now()) || await this.projects.get('operation', `shot-child:${turnId}`)) denyCanvasWorker()
      return { ...scope, type:'canvasWorker', action:'delegate', operationId, objective:args.objective as string,
        selectedNodeIds:shotSources(frozen.command), expectedWorkflowRevision:graph.revision }
    }
    const selectedNodeIds = ((parent.value.context ?? []) as CreativeInputReference[]).flatMap(ref => {
      if (ref.kind !== 'canvas_selection') return []
      if (ref.projectId !== projectId || ref.sessionId !== sessionId || ref.workItemId !== boardId || ref.workflowId !== graph.id ||
          ref.sourceGraphRevision !== graph.revision || ref.target.type !== 'node') denyCanvasWorker()
      return [ref.nodeId]
    })
    if (!selectedNodeIds.length) denyCanvasWorker()
    return { ...scope, type: 'canvasWorker', action: 'delegate', operationId, objective: args.objective as string, selectedNodeIds, expectedWorkflowRevision: graph.revision }
  }
  async issue(input: CanvasDelegation, binding: Pick<CanvasGrant, 'workItemId' | 'rootTurnId' | 'runtimeKey' | 'parentRuntimeId' | 'manualReview'>): Promise<CanvasGrant> {
    validateCanvasWorker(input)
    const graph = await this.resolve(input), writable = input.selectedNodeIds ?? []
    const bindings = selectedBindings(graph, writable)
    if (graph.revision !== input.expectedWorkflowRevision || writable.some(node => !graph.nodes.some(n => n.id === node)) ||
        await this.takenOver(input, graph.id, [...writable, ...bindings.map(b => b.id)])) denyCanvasWorker()
    const shots = (await this.projects.get('operation', binding.rootTurnId))?.value.shotBatch as FrozenShotBatch | undefined
    if (shots && (await this.takenOver(input,graph.id,[shots.command.bookId]) || shots.projectId !== input.projectId || shots.sessionId !== input.sessionId || shots.boardId !== input.boardId ||
        shots.selectionRevision !== input.selectionRevision || shots.command.expectedGraphRevision !== graph.revision ||
        creativeFingerprint(writable) !== creativeFingerprint(shotSources(shots.command)))) denyCanvasWorker()
    const shotText = input.includeShotText && await selectedShotText(this.projects,input.projectId,graph,writable)
    if(shotText && !shotText.length) denyCanvasWorker()
    const upstream = shots ? [] : [...new Set(graph.edges.filter(e => writable.includes(e.targetNodeId) && !writable.includes(e.sourceNodeId)).map(e => e.sourceNodeId))].slice(0, 64)
    return { ...scopeOf(input), ...binding, workflowId: graph.id, workflowRevision: graph.revision, writable, upstream,
      ...(shotText ? {shotTextHash:creativeFingerprint(shotText)}:{}),
      ...(bindings.length ? { pluginBindingHash: creativeFingerprint(bindings) } : {}),
      ...(!writable.length || input.reviewChanges ? { insertAt: { x: graph.nodes.reduce((x, n) => Math.max(x, n.position.x + 1200), 0), y: 0 } } : {}),
      ...(shots ? {shots} : {}),
      allowedActions: shots ? ['canvas_bind_shots'] : writable.length ? ['move_nodes', 'connect_edges', 'replace_nodes', 'edit_text_document', ...(input.reviewChanges && binding.manualReview ? ['add_nodes','remove_nodes','disconnect_edges']:[])] : ['add_nodes'],
      expiresAt: Date.now() + 30 * 60_000, budget: { batches: 1, media: 0, render: 0 } }
  }
  private async verified(work: HarnessWork, runtimeKey: string, invocation?: WorkerInvocation) {
    const grant = work.canvasGrant
    if (!grant || work.role !== 'canvas' || work.parentWorkItemId || work.dependsOn.length || work.state !== 'running' || work.reviewRequired ||
        work.projectId !== grant.projectId || work.sessionId !== grant.sessionId || work.id !== grant.workItemId || grant.runtimeKey !== runtimeKey ||
        !work.runtimeSessionId || work.runtimeSessionId === grant.parentRuntimeId || !(grant.expiresAt > Date.now()) ||
        work.targetRefs.length !== 1 || work.targetRefs[0] !== grant.boardId || work.readVersions[grant.workflowId] !== grant.workflowRevision) denyCanvasWorker()
    const [owner, current, session, graph] = await Promise.all([this.projects.get('operation', `delegate-turn:${work.id}`),
      this.projects.get('work', work.id), this.projects.session(work.sessionId), this.resolve(grant)])
    if (!owner || owner.projectId !== grant.projectId || owner.value.sessionId !== grant.sessionId || owner.value.workItemId !== work.id ||
        owner.value.kind !== 'canvas_worker' || owner.value.turnId !== grant.rootTurnId || owner.value.grantHash !== creativeFingerprint({ grant, objective: work.objective }) ||
        !current || current.projectId !== grant.projectId || current.value.state !== 'running' || current.value.role !== 'canvas' || current.value.reviewRequired ||
        current.value.sessionId !== grant.sessionId || creativeFingerprint(current.value.canvasGrant ?? null) !== creativeFingerprint(grant) ||
        current.value.runtimeSessionId !== work.runtimeSessionId || current.value.inputId !== work.inputId || session.value.paused ||
        graph.id !== grant.workflowId || graph.revision !== grant.workflowRevision ||
        grant.writable.some(id => graph.nodes.filter(n => n.id === id).length !== 1)) denyCanvasWorker()
    const bindings = selectedBindings(graph, grant.writable)
    if(grant.shotTextHash && creativeFingerprint(await selectedShotText(this.projects,grant.projectId,graph,grant.writable))!==grant.shotTextHash)
      denyCanvasWorker()
    if (grant.pluginBindingHash !== (bindings.length ? creativeFingerprint(bindings) : undefined) ||
        await this.takenOver(grant, graph.id, [...grant.writable, ...bindings.map(b => b.id), ...(grant.shots ? [grant.shots.command.bookId] : [])])) denyCanvasWorker()
    if (invocation) {
      if (owner.value.phase !== 'running' || owner.value.stopRequested || owner.value.runtimeKey !== runtimeKey || owner.value.runtimeSessionId !== work.runtimeSessionId ||
          owner.value.inputId !== work.inputId || invocation.inputId !== work.inputId || (grant.shots ? invocation.toolName !== 'canvas_apply' : !canvasTools(work)?.includes(invocation.toolName))) denyCanvasWorker()
      const args = invocation.args as Record<string, unknown>
      if (!args || args.workflowId !== graph.id) denyCanvasWorker()
      if (invocation.toolName === 'canvas_read') { if (!exact(args, ['workflowId'])) denyCanvasWorker() }
      else {
        if (owner.value.canvasBatch) denyCanvasWorker()
        validateBatch(args, grant, graph)
        // canvas_apply receipts include the full workflow. Don't commit a
        // batch that the installed native receipt codec cannot acknowledge.
        try { projectNativeChatCanvasResult('canvas_read', graph) }
        catch { throw new KnownToolRejectionError('canvas_worker_unsupported_graph', 'This board can only be read by the worker with the current Canvas receipt format.') }
      }
    }
    return { owner, grant, graph }
  }
  async check(work: HarnessWork, runtimeKey: string, invocation?: WorkerInvocation) {
    const { owner, grant, graph } = await this.verified(work, runtimeKey, invocation)
    return { owner, grant, view: projection(graph, grant) }
  }
  /** Prior dialogue is untrusted text. Never replay grants, tool calls, imported history or parent chat. */
  async conversationHistory(current: CanvasGrant, startedAt: string | undefined): Promise<string> {
    const { projectId, sessionId, boardId, workflowId } = current
    if (!startedAt || current.shots || current.rootTurnId !== `canvas-turn:${current.workItemId}`) return ''
    const session = await this.projects.session(sessionId)
    if (session.projectId !== projectId || session.value.lifecycle === 'archived' || session.value.role !== 'primary') return ''
    const binding = session.value.agentWork
    if (binding) {
      if (binding.kind !== 'canvas' || binding.id !== boardId) return ''
    } else {
      if (!sessionId.startsWith('home-board-session-')) return ''
      const workflowOwnerId = await this.projects.canvasWorkflowOwnerId(boardId)
      if (sessionId !== 'home-board-session-' + creativeFingerprint({ boardId, workflowOwnerId })) return ''
    }
    const candidates = (await this.projects.list('work', projectId)).flatMap(row => {
      const prior = row.value as HarnessWork, grant = prior.canvasGrant
      if (row.projectId !== projectId || prior.projectId !== projectId || prior.sessionId !== sessionId ||
          prior.id !== row.id || prior.id === current.workItemId || prior.role !== 'canvas' || prior.parentWorkItemId ||
          (prior.state !== 'succeeded' && !(prior.state === 'failed' && prior.error === 'delivery_check_failed' && prior.deliveries?.length === 0)) || prior.reviewRequired || !prior.finishedAt || prior.finishedAt > startedAt ||
          !prior.runtimeSessionId || !prior.inputId || typeof prior.objective !== 'string' ||
          !grant || grant.shots || grant.projectId !== projectId || grant.sessionId !== sessionId ||
          grant.boardId !== boardId || grant.workflowId !== workflowId || grant.workItemId !== prior.id ||
          grant.rootTurnId !== `canvas-turn:${prior.id}`) return []
      return [{ prior, grant, finishedAt: prior.finishedAt }]
    }).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
    const turns: { user: string; assistant: string }[] = []
    // Bound owner lookups as well as the serialized prompt, including JSON escaping.
    for (const { prior, grant } of candidates.slice(0, 8)) {
      const record = await this.projects.get('operation', 'delegate-turn:' + prior.id)
      const owner = record?.value
      if (record?.projectId !== projectId || owner?.kind !== 'canvas_worker' || owner.phase !== 'completed' ||
          owner.sessionId !== sessionId || owner.workItemId !== prior.id || owner.turnId !== grant.rootTurnId ||
          owner.inputId !== prior.inputId || owner.runtimeKey !== grant.runtimeKey || owner.runtimeSessionId !== prior.runtimeSessionId ||
          (prior.state !== 'succeeded' && !replyOnly(prior, owner)) ||
          owner.stopRequested || owner.canvasRollback || owner.grantHash !== creativeFingerprint({ grant, objective: prior.objective }) ||
          typeof owner.canvasAnswer !== 'string' || !owner.canvasAnswer.trim()) continue
      const turn = { user: prior.objective.slice(0, 600), assistant: owner.canvasAnswer.slice(0, 1800) }
      if (JSON.stringify([turn, ...turns]).length > 8192) break
      turns.unshift(turn)
      if (turns.length === 4) break
    }
    return turns.length ? JSON.stringify(turns) : ''
  }
  /** Only the admitted canvas_read call loads native sources, never input preparation or canvas_apply. */
  async read(work: HarnessWork, runtimeKey: string, invocation: WorkerInvocation, readers: PluginReaders & {workerDeliveryReader?: WorkerDeliveryReader}) {
    if (invocation.toolName !== 'canvas_read') denyCanvasWorker()
    const { graph, grant } = await this.verified(work, runtimeKey, invocation)
    const reader = readers.workerDeliveryReader
    if (!grant.pluginBindingHash && !reader) return projection(graph, grant)
    try {
      const plugins = grant.pluginBindingHash ? await pluginProjections(this.projects, grant.projectId, graph, grant.writable, readers) : undefined
      const shotText=grant.shotTextHash && await selectedShotText(this.projects,grant.projectId,graph,grant.writable)
      if(shotText && creativeFingerprint(shotText)!==grant.shotTextHash) denyCanvasWorker()
      const deliveries = reader && await workerDeliveries(this.projects, graph, grant, reader)
      // Re-resolve selection, grant/owner, stop requests and human leases after asynchronous native reads.
      const latest = await this.check(work, runtimeKey, invocation)
      return { ...latest.view, ...(shotText?{shotText}:{}), nodes: latest.view.nodes.map(node => ({...node,
        ...(plugins?.has(node.id) ? {plugin:plugins.get(node.id)} : {}),
        ...(deliveries?.has(node.id) ? {delivery:deliveries.get(node.id)} : {}),
      })) }
    } catch { return denyCanvasWorker() }
  }
  // Recursive reference discovery includes every dependency in the returned
  // workflow. None of these was created or delivered by a layout operation.
  // Use the same allowlist for auto-linking and the durable delivery receipt.
  async artifacts(scope: CreativeToolScope, refs: readonly CreativeObjectRef[], result: unknown) {
    if (!scope.workItemId) return refs
    const owner = await this.projects.get('operation', `delegate-turn:${scope.workItemId}`)
    if (owner?.value.kind !== 'canvas_worker') return refs
    const batch = result as CanvasCommandResult, workflowId = batch.workflow?.id
    if (owner.projectId !== scope.projectId || owner.value.sessionId !== scope.sessionId || owner.value.workItemId !== scope.workItemId ||
        owner.value.canvasBatch !== scope.operationId || batch.commandId !== scope.operationId || !workflowId) denyCanvasWorker()
    const changed = new Set(batch.changedNodeIds)
    return refs.filter(ref => ref.revision === batch.graphRevision && (ref.kind === 'workflow' && ref.id === workflowId ||
      ref.kind === 'canvas_node' && ref.parentId === workflowId && changed.has(ref.id)))
  }
  /** A durable claim before native dispatch: retries and concurrent calls cannot spend the batch twice. */
  async claimBatch(work: HarnessWork, runtimeKey: string, invocation: WorkerInvocation, operationId: string) {
    const checks = await this.projects.readChecks(work.projectId, ['lease', 'settings', 'task'])
    const { owner, grant } = await this.verified(work, runtimeKey, invocation)
    const current = await this.projects.get('work', work.id)
    if (!current || current.value.inputId !== work.inputId || current.value.state !== 'running' || current.value.reviewRequired) denyCanvasWorker()
    await this.projects.commit(`${operationId}:canvas-batch`, { operationId, inputId: work.inputId }, [{
      kind: 'operation', id: owner.id, projectId: grant.projectId, expectedRevision: owner.revision,
      value: { ...owner.value, canvasBatch: operationId },
    }], null, undefined, [...checks, { kind: 'work', id: work.id, projectId: grant.projectId, expectedRevision: current.revision }])
  }
}
