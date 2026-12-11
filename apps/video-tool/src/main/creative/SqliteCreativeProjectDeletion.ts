import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CreativeEntityKind } from '../../shared/creative/contracts'
import type { CreativeProjectDeletionBlocker, CreativeProjectDeletionImpact, CreativeProjectDeletionReceipt, CreativeProjectDeletionRequest } from '../../shared/creative/projectDeletion'
import { CreativeConflictError, creativeFingerprint, SqliteCreativeStore } from './CreativeStore'

type Row = Record<string, unknown>
type Entity = { kind: CreativeEntityKind; id: string; revision: number; value: Record<string, unknown> }
const scopedKinds = ['workspace', 'session', 'task', 'link', 'document', 'work', 'operation', 'settings', 'lease', 'extension', 'continuation', 'observation'] as const
const terminalWork = ['succeeded', 'failed', 'cancelled']
const terminalOperation = ['completed', 'succeeded', 'failed', 'failed_before_submit', 'cancelled', 'rejected', 'not_submitted']
const nativeTerminal = ['completed', 'succeeded', 'failed', 'cancelled', 'rejected', 'not_submitted', 'ready', 'materialized', 'published', 'exported', 'imported']
const objectKind = (kind: unknown) => kind === 'storyboard_book' ? 'storyboard' : kind === 'scene' ? 'director_scene' : String(kind)
const sameRetainedObject = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => objectKind(a.objectKind) === objectKind(b.objectKind) && a.objectId === b.objectId && (!['canvas_node', 'chat_message'].includes(objectKind(a.objectKind)) || typeof a.parentId !== 'string' || typeof b.parentId !== 'string' || a.parentId === b.parentId)
const hasIdentity = (value: unknown, ids: ReadonlySet<string>): boolean => typeof value === 'string' ? ids.has(value) : Array.isArray(value) ? value.some(item => hasIdentity(item, ids)) : !!value && typeof value === 'object' && Object.values(value).some(item => hasIdentity(item, ids))
const parse = (value: unknown): Record<string, unknown> => JSON.parse(String(value)) as Record<string, unknown>

/** The serialized SQLite worker owns BEGIN IMMEDIATE / COMMIT, including every
 * impact read and delete below. This class never starts a nested transaction. */
export class SqliteCreativeProjectDeletion {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}

  impact(projectId: string): CreativeProjectDeletionImpact { return this.capture(projectId).impact }

  delete(request: CreativeProjectDeletionRequest): CreativeProjectDeletionReceipt {
    if (!request.operationId?.trim() || request.operationId.length > 300 || request.confirmation !== 'PERMANENTLY_DELETE_PROJECT' || !Number.isSafeInteger(request.expectedProjectRevision) || !/^[a-f0-9]{64}$/u.test(request.impactFingerprint)) throw new CreativeConflictError('project_deletion_confirmation_required', 'Permanent deletion requires the exact reviewed impact and explicit human confirmation.')
    const fingerprint = creativeFingerprint({ type: 'deleteProject', ...request })
    const prior = new SqliteCreativeStore(this.db, this.now).receipt({ operationId: request.operationId, fingerprint })
    if (prior) return prior.result as CreativeProjectDeletionReceipt
    const { impact, scoped, receiptIds, extensions } = this.capture(request.projectId)
    if (impact.projectRevision !== request.expectedProjectRevision) throw new CreativeConflictError('project_deletion_revision_conflict', 'The project changed. Review its current deletion impact.')
    if (impact.impactFingerprint !== request.impactFingerprint) throw new CreativeConflictError('project_deletion_impact_conflict', 'The deletion impact changed. Review the updated impact before confirming again.')
    if (!impact.canDelete) throw new CreativeConflictError('project_deletion_blocked', 'Permanent deletion is blocked by references or unreviewed execution.')
    const at = this.now()
    // Preserve relation and native task identities while making them standalone.
    for (const task of scoped.filter(record => record.kind === 'task')) this.db.prepare('UPDATE creative_task SET project_id=NULL,revision=revision+1,updated_at=? WHERE id=? AND project_id=?').run(at, task.id, request.projectId)
    for (const kind of scopedKinds) if (kind !== 'task' && this.hasTable(`creative_${kind}`)) this.db.prepare(`DELETE FROM creative_${kind} WHERE project_id=?`).run(request.projectId)
    for (const extension of extensions) this.db.prepare('UPDATE creative_extension SET value_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify({ ...extension.value, projectIds: (extension.value.projectIds as unknown[]).filter(id => id !== request.projectId) }), at, extension.id)
    this.db.prepare('DELETE FROM creative_events WHERE project_id=?').run(request.projectId)
    for (const id of receiptIds) this.db.prepare('DELETE FROM creative_receipts WHERE operation_id=?').run(id)
    this.db.prepare('DELETE FROM creative_project WHERE id=? AND revision=?').run(request.projectId, request.expectedProjectRevision)
    const receipt: CreativeProjectDeletionReceipt = { operationId: request.operationId, projectId: request.projectId, deleted: true, deletedAt: at, projectRevision: impact.projectRevision, impactFingerprint: impact.impactFingerprint, counts: impact.counts, detachedTaskIds: impact.detachedTasks.map(task => task.taskId), retainedObjectIds: impact.retainedObjects.map(object => object.id) }
    this.db.prepare('INSERT INTO creative_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(request.operationId, fingerprint, JSON.stringify(receipt), at)
    return receipt
  }

  private capture(projectId: string) {
    if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 300) throw new Error('Invalid creative project identity.')
    const project = this.db.prepare('SELECT * FROM creative_project WHERE id=?').get(projectId)
    if (!project) throw new CreativeConflictError('creative_project_missing', 'The creative project no longer exists.')
    const value = parse(project.value_json), scoped: Entity[] = []
    for (const kind of scopedKinds) if (this.hasTable(`creative_${kind}`)) for (const row of this.db.prepare(`SELECT id,revision,value_json FROM creative_${kind} WHERE project_id=? ORDER BY id`).all(projectId)) scoped.push({ kind, id: String(row.id), revision: Number(row.revision), value: parse(row.value_json) })
    const records = (kind: CreativeEntityKind) => scoped.filter(record => record.kind === kind)
    const events = this.db.prepare('SELECT * FROM creative_events WHERE project_id=? ORDER BY sequence').all(projectId)
    const blockers: CreativeProjectDeletionBlocker[] = []
    const block = (code: string, kind: string, id: string, detail: string) => blockers.push({ code, kind, id, detail })
    if (value.lifecycle !== 'trashed') block('project_not_trashed', 'project', projectId, 'Move this project to trash before permanent deletion.')
    for (const task of records('task')) if (!['committed', 'deleted'].includes(String(task.value.phase))) block('task_creation_unreviewed', 'task', task.id, 'Task ownership creation has not completed.')
    for (const work of records('work')) if (!terminalWork.includes(String(work.value.state)) || work.value.reviewRequired === true) block('agent_work_unreviewed', 'work', work.id, 'An Agent work item is active, paused, waiting or requires reconciliation.')
    for (const lease of records('lease')) if (lease.value.active === true) block('manual_lease_active', 'lease', lease.id, 'Release the manual takeover before permanent deletion.')
    for (const document of records('document')) if (document.value.kind === 'decision' && (document.value.status !== 'answered' || document.value.reviewRequired === true)) block('human_decision_unreviewed', 'document', document.id, 'A human decision or its changed result requires review.')
    for (const continuation of records('continuation')) if (!['completed', 'cancelled'].includes(String(continuation.value.state))) block('continuation_unreviewed', 'continuation', continuation.id, 'A native follow-up is pending, paused or requires reconciliation; explicitly settle it before permanent deletion.')
    for (const operation of records('operation')) {
      const op = operation.value
      if(op.receipt&&typeof op.receipt==='object'&&(op.receipt as Record<string,unknown>).phase==='outcome_unknown')block('operation_unreviewed','operation',operation.id,'The original operation acknowledgement still has an unknown outcome.')
      if (op.kind === 'effect_reconciliation_gate') {
        if (op.active === true || Array.isArray(op.unknownEffects) && op.unknownEffects.length > 0) block('effect_gate_unreviewed', 'operation', operation.id, 'Unknown effects must be checked and explicitly resolved.')
      } else if (op.kind === 'tool_approval') {
        // A closed review proves only the human decision. Execution is checked
        // independently by its journal, native work, reservations and gates.
        const scope=op.scope as Record<string,unknown>|undefined
        const valid=!!scope&&typeof scope==='object'&&!Array.isArray(scope)&&Object.keys(scope).every(key=>['projectId','sessionId','operationId','workItemId'].includes(key))&&scope.projectId===projectId&&typeof scope.sessionId==='string'&&records('session').some(session=>session.id===scope.sessionId)&&typeof scope.operationId==='string'&&!!scope.operationId&&scope.operationId.length<=500&&(scope.workItemId===undefined||typeof scope.workItemId==='string'&&records('work').some(work=>work.id===scope.workItemId&&work.value.sessionId===scope.sessionId))&&operation.id===`tool-approval-${createHash('sha256').update(JSON.stringify([projectId,scope.sessionId,scope.operationId])).digest('hex')}`&&typeof op.fingerprint==='string'&&/^[a-f0-9]{64}$/u.test(op.fingerprint)&&typeof op.toolName==='string'&&/^[a-z][a-z0-9_]{0,79}$/u.test(op.toolName)&&['approved','rejected','interrupted'].includes(String(op.status))&&typeof op.resolvedAt==='string'&&Number.isFinite(Date.parse(op.resolvedAt))
        if(!valid)block('operation_unreviewed','operation',operation.id,'The human tool review is pending or its exact identity is invalid.')
      } else if (op.snapshot && typeof op.snapshot === 'object') {
        const snapshot = op.snapshot as Record<string, unknown>
        const works = Array.isArray(snapshot.works) ? snapshot.works as Record<string, unknown>[] : []
        const budgets = snapshot.budgets && typeof snapshot.budgets === 'object' ? Object.values(snapshot.budgets) as Record<string, unknown>[] : []
        if (works.some(work => !terminalWork.includes(String(work.state)) || work.reviewRequired === true) || budgets.some(budget => Array.isArray(budget.reservations) && budget.reservations.length > 0) || Array.isArray(snapshot.takenOverTargets) && snapshot.takenOverTargets.length > 0) block('scheduler_unreviewed', 'operation', operation.id, 'Scheduler work, budget reservations or manual takeover remain unresolved.')
      } else if (!terminalOperation.includes(String(op.phase))) block('operation_unreviewed', 'operation', operation.id, 'An operation has no verified terminal receipt.')
    }
    const detachedTasks = records('task').map(task => ({ taskId: task.id, workspaceItemId: String(task.value.workspaceItemId), kind: String(task.value.taskKind), revision: task.revision }))
    const retainedObjects = records('link').filter(link=>!link.value.unlinkedAt).map(link => ({ kind: String(link.value.objectKind), id: String(link.value.objectId), ...(typeof link.value.parentId === 'string' ? { parentId: link.value.parentId } : {}), relation: String(link.value.relation ?? 'reference') }))
    const owned = records('link').filter(link => !link.value.unlinkedAt&&link.value.relation === 'owned')
    const foreignLinks = this.db.prepare('SELECT id,project_id,revision,value_json FROM creative_link WHERE project_id IS NOT NULL AND project_id<>? ORDER BY id').all(projectId).filter(row => { const link = parse(row.value_json); return !link.unlinkedAt&&owned.some(ownedLink=>sameRetainedObject(ownedLink.value,link)) })
    for (const link of foreignLinks) block('owned_object_referenced', 'link', String(link.id), `Another project references an owned object (${String(link.project_id)}).`)
    const nativeIds = new Set(detachedTasks.map(task => task.workspaceItemId)), objectIds = new Set(retainedObjects.filter(object=>!['canvas_node','chat_message'].includes(object.kind)).map(object => object.id))
    const relatedIds = new Set([projectId, ...nativeIds, ...objectIds, ...retainedObjects.filter(object=>object.kind==='canvas_node'&&object.parentId).map(object=>object.parentId!), ...scoped.map(record => record.id)])
    const nativeState: Row[] = []
    if (this.hasTable('generation_runs')) {
      const scopes = this.hasTable('generation_execution_scopes') ? this.db.prepare('SELECT id,workspace_item_id,book_id FROM generation_execution_scopes').all().filter(row => nativeIds.has(String(row.workspace_item_id)) || objectIds.has(String(row.book_id))).map(row => String(row.id)) : []
      const workflows = new Set([...scopes, ...[...nativeIds].map(id => `workflow-${id}-primary`)])
      for (const run of this.db.prepare('SELECT id,workflow_id,status,revision,owner_json,error_json FROM generation_runs ORDER BY id').all()) {
        if (!workflows.has(String(run.workflow_id)) && !(run.owner_json && hasIdentity(parse(run.owner_json), relatedIds))) continue
        nativeState.push({ type: 'generation', ...run })
        const unknown = run.error_json && /submission_unknown|cancel(?:lation)?_unknown/u.test(String(run.error_json))
        if (!terminalWork.includes(String(run.status)) || unknown) block('generation_unreviewed', 'generation', String(run.id), `Native generation state is ${String(run.status)}.`)
      }
    }
    if (this.hasTable('animation_renders')) for (const render of this.db.prepare('SELECT id,animation_id,record_json FROM animation_renders ORDER BY id').all()) if (objectIds.has(String(render.animation_id))) {
      nativeState.push({ type: 'animation', ...render })
      if (!terminalWork.includes(String(parse(render.record_json).state))) block('animation_render_unreviewed', 'animation_render', String(render.id), 'An animation render is active or interrupted.')
    }
    if (this.hasTable('storyboard_generation_requests')) for (const request of this.db.prepare('SELECT command_id,book_id,state,updated_at FROM storyboard_generation_requests ORDER BY command_id').all()) if (objectIds.has(String(request.book_id))) {
      nativeState.push({ type: 'storyboard', ...request })
      if (!nativeTerminal.includes(String(request.state))) block('storyboard_generation_unreviewed', 'storyboard_generation', String(request.command_id), `Storyboard generation state is ${String(request.state)}.`)
    }
    if (this.hasTable('workbench_operations')) for (const op of this.db.prepare('SELECT id,kind,state,revision,private_json,result_json FROM workbench_operations ORDER BY id').all()) if (hasIdentity(parse(op.private_json), relatedIds) || hasIdentity(parse(op.result_json), relatedIds)) {
      nativeState.push({ type: 'workbench', ...op })
      if (!nativeTerminal.includes(String(op.state))) block('native_operation_unreviewed', String(op.kind), String(op.id), `Native operation state is ${String(op.state)}.`)
    }
    const operationIds = new Set([...records('operation').map(record => record.id), ...records('task').map(record => String(record.value.operationId)), ...events.filter(event => event.operation_id).map(event => String(event.operation_id))])
    // Retained domain/native IDs may also occur in another domain's receipt.
    // Only deleted collaboration identities and its recorded operations own
    // receipt cleanup; native/domain receipts and histories remain untouched.
    const contextIds = new Set([projectId, ...scoped.map(record => record.id)])
    const receiptRows = this.db.prepare('SELECT operation_id,fingerprint,result_json FROM creative_receipts ORDER BY operation_id').all().filter(row => operationIds.has(String(row.operation_id)) || hasIdentity(JSON.parse(String(row.result_json)), contextIds))
    const extensions = this.db.prepare('SELECT id,revision,value_json FROM creative_extension WHERE project_id IS NULL ORDER BY id').all().map(row => ({ id: String(row.id), revision: Number(row.revision), value: parse(row.value_json) })).filter(extension => Array.isArray(extension.value.projectIds) && extension.value.projectIds.includes(projectId))
    const count = (kind: CreativeEntityKind) => records(kind).length
    const counts = { workspaces: count('workspace'), sessions: count('session'), documents: count('document'), workItems: count('work'), links: count('link'), operations: count('operation'), leases: count('lease'), settings: count('settings'), continuations: count('continuation'), observations: count('observation'), events: events.length, receipts: receiptRows.length, revokedExtensionScopes: extensions.length }
    const impactFingerprint = creativeFingerprint({ project: { revision: project.revision, value }, scoped, events, receiptRows, foreignLinks, nativeState, extensions })
    const impact: CreativeProjectDeletionImpact = { projectId, title: String(value.title), projectRevision: Number(project.revision), impactFingerprint, canDelete: blockers.length === 0, counts, detachedTasks, retainedObjects, blockers }
    return { impact, scoped, receiptIds: receiptRows.map(row => String(row.operation_id)), extensions }
  }

  private hasTable(name: string): boolean { return !!this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name) }
}
