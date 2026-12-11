import type { DatabaseSync } from 'node:sqlite'
import type { CreativeEntityKind } from '../../shared/creative/contracts'
import type { CreativeSessionDeletionBlocker, CreativeSessionDeletionImpact, CreativeSessionDeletionReceipt, CreativeSessionDeletionRequest } from '../../shared/creative/sessionDeletion'
import { creativeSessionOwners } from './CreativeSessionOwnership'
import { CreativeConflictError, creativeFingerprint, SqliteCreativeStore } from './CreativeStore'

type Json = Record<string, unknown>
type Kind = Exclude<CreativeEntityKind, 'project' | 'workspace' | 'session'>
type Row = { id: string; projectId: string | null; revision: number; value: Json; kind: Kind }
const kinds = ['work', 'operation', 'continuation', 'observation', 'lease', 'document', 'task', 'link', 'settings', 'extension'] as const
const parse = (value: unknown): Json => JSON.parse(String(value)) as Json
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const objects = (value: unknown): Json[] => Array.isArray(value) ? value.map(object) : []
const terminalWork = ['succeeded', 'failed', 'cancelled']
const terminalOperation = ['completed', 'succeeded', 'failed', 'failed_before_submit', 'cancelled', 'rejected', 'not_submitted', 'withdrawn']
const sessionFields = ['sessionId', 'ownerSessionId', 'sourceSessionId', 'createdBySessionId']
const workFields = ['workItemId', 'sourceWorkItemId', 'createdByWorkItemId']
// A foreign reference is a typed identity, never an arbitrary value equal to an ID.
function hasReference(value: unknown, fields: readonly string[], ids: ReadonlySet<unknown>): boolean {
  if (Array.isArray(value)) return value.some(item => hasReference(item, fields, ids))
  return Object.entries(object(value)).some(([field, item]) => fields.includes(field) && ids.has(item) || hasReference(item, fields, ids))
}
export type SessionDeletionCleanup = Readonly<{ sessionId: string; projectId: string; runtimeKeys: readonly string[]; turnIds: readonly string[] }>
export function validateSessionDeletionTarget(projectId: unknown, sessionId: unknown): asserts projectId is string {
  const valid = (id: unknown) => typeof id === 'string' && !!id.trim() && id.trim() === id && id.length <= 200
  if (!valid(projectId) || !valid(sessionId)) throw new CreativeConflictError('session_deletion_invalid_target', 'Select an exact project and conversation.')
}
export function validateSessionDeletionRequest(request: CreativeSessionDeletionRequest): void {
  validateSessionDeletionTarget(request.projectId, request.sessionId)
  if (typeof request.operationId !== 'string' || !request.operationId.trim() || request.operationId.length > 300 || request.confirmation !== 'PERMANENTLY_DELETE_SESSION' || !Number.isSafeInteger(request.expectedSessionRevision) || request.expectedSessionRevision < 1 || typeof request.impactFingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(request.impactFingerprint)) throw new CreativeConflictError('session_deletion_confirmation_required', 'Permanent deletion requires explicit confirmation of the current impact.')
}
export const sessionDeletionFingerprint = (request: CreativeSessionDeletionRequest) => creativeFingerprint({ type: 'deleteSession', ...request })

/** The generation worker owns the transaction. No native domain or content table is written here. */
export class SqliteCreativeSessionDeletion {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}

  impact(projectId: string, sessionId: string) { return this.capture(projectId, sessionId).impact }

  pending(): readonly SessionDeletionCleanup[] {
    return this.db.prepare('SELECT cleanup_json FROM creative_session_tombstones WHERE cleanup_json IS NOT NULL ORDER BY session_id').all().map(row => JSON.parse(String(row.cleanup_json)) as SessionDeletionCleanup)
  }

  finishCleanup(input: { projectId: string; sessionId: string }) {
    this.db.prepare(`UPDATE creative_session_tombstones SET cleanup_json=NULL WHERE session_id=? AND json_extract(result_json,'$.projectId')=?`).run(input.sessionId, input.projectId)
  }

  delete(request: CreativeSessionDeletionRequest): CreativeSessionDeletionReceipt {
    validateSessionDeletionRequest(request)
    const fingerprint = sessionDeletionFingerprint(request)
    const prior = new SqliteCreativeStore(this.db, this.now).receipt({ operationId: request.operationId, fingerprint })
    if (prior) return prior.result as CreativeSessionDeletionReceipt
    const { impact, owned, unlink, events, receiptIds, runtimeKeys } = this.capture(request.projectId, request.sessionId)
    if (request.expectedSessionRevision !== impact.sessionRevision) throw new CreativeConflictError('session_deletion_revision_conflict', 'The conversation changed. Review its current deletion impact again.')
    if (request.impactFingerprint !== impact.impactFingerprint) throw new CreativeConflictError('session_deletion_impact_conflict', 'The deletion impact changed. Review the current impact again.')
    if (!impact.canDelete) throw new CreativeConflictError('session_deletion_blocked', 'This conversation cannot be deleted until its blockers are resolved.')
    const at = this.now()
    for (const row of owned) this.db.prepare(`DELETE FROM creative_${row.kind} WHERE id=? AND project_id=? AND revision=?`).run(row.id, request.projectId, row.revision)
    for (const { row, value } of unlink) this.db.prepare(`UPDATE creative_${row.kind} SET value_json=?,revision=revision+1,updated_at=? WHERE id=? AND project_id=? AND revision=?`).run(JSON.stringify(value), at, row.id, request.projectId, row.revision)
    for (const event of events) {
      // The project-wide creation event must survive; only its original session pointer is removed.
      if (event.type === 'project_created') this.db.prepare(`UPDATE creative_events SET session_id=NULL,data_json=json_remove(data_json,'$.sessionId') WHERE sequence=?`).run(Number(event.sequence))
      else this.db.prepare('DELETE FROM creative_events WHERE sequence=?').run(Number(event.sequence))
    }
    for (const id of receiptIds) this.db.prepare('DELETE FROM creative_receipts WHERE operation_id=?').run(id)
    this.db.prepare('DELETE FROM creative_session WHERE id=? AND project_id=? AND revision=?').run(request.sessionId, request.projectId, request.expectedSessionRevision)
    const receipt: CreativeSessionDeletionReceipt = { operationId: request.operationId, projectId: request.projectId, sessionId: request.sessionId, deleted: true, deletedAt: at, counts: impact.counts }
    const cleanup: SessionDeletionCleanup = { sessionId: request.sessionId, projectId: request.projectId, runtimeKeys, turnIds: owned.filter(row => row.kind === 'operation').map(row => row.id) }
    this.db.prepare('INSERT INTO creative_session_tombstones(session_id,operation_id,fingerprint,result_json,cleanup_json) VALUES(?,?,?,?,?)').run(request.sessionId, request.operationId, fingerprint, JSON.stringify(receipt), JSON.stringify(cleanup))
    return receipt
  }

  private capture(projectId: string, sessionId: string) {
    validateSessionDeletionTarget(projectId, sessionId)
    const store = new SqliteCreativeStore(this.db, this.now)
    const project = store.get({ kind: 'project', id: projectId })
    const session = store.get({ kind: 'session', id: sessionId })
    if (!project || !session || session.projectId !== projectId) throw new CreativeConflictError('session_deletion_owner_mismatch', 'This conversation does not exist in the specified project.')
    const blockers: CreativeSessionDeletionBlocker[] = []
    const block = (code: string, message: string) => { if (!blockers.some(value => value.code === code)) blockers.push({ code, message }) }
    if (session.value.role !== 'primary' || session.value.lifecycle !== 'archived') block('session_not_archived', 'Only an archived primary conversation can be permanently deleted.')
    if (!['active', 'archived'].includes(String(project.value.lifecycle))) block('session_project_in_trash', 'Manage a recycled project from the recycle bin.')
    if (session.value.queueStopPending) block('session_queue_stop_pending', 'Wait for stopping and queue withdrawal to settle.')
    const rows: Row[] = kinds.flatMap(kind => this.db.prepare(`SELECT id,project_id,revision,value_json FROM creative_${kind} ORDER BY id`).all().map(row => ({ kind, id: String(row.id), projectId: row.project_id === null ? null : String(row.project_id), revision: Number(row.revision), value: parse(row.value_json) })))
    const direct = (row: Row) => {
      const owners = creativeSessionOwners(row.value)
      return owners.length > 0 && owners.every(owner => owner === sessionId) && [object(row.value.scope).projectId, object(row.value.authority).projectId].every(id => id === undefined || id === projectId)
    }
    const workIds = new Set(rows.filter(row => row.kind === 'work' && row.projectId === projectId && direct(row)).map(row => row.id))
    const owned: Row[] = [], unlink: { row: Row; value: Json }[] = [], unresolved: Row[] = []
    const sessionIds = new Set([sessionId])
    for (const row of rows) {
      const v = row.value, directOwner = direct(row), workOwner = workIds.has(String(v.workItemId ?? object(v.scope).workItemId)) && creativeSessionOwners(v).length === 0
      if (row.projectId === projectId) {
        if (row.kind === 'task' && v.sessionId === sessionId && directOwner) {
          if (v.phase !== 'committed' && v.phase !== 'deleted') block('session_task_unreviewed', 'A native task association is still being written.')
          else { const { sessionId: _owner, ...value } = v; unlink.push({ row, value }) }
          continue
        }
        if ((row.kind === 'link' || row.kind === 'document' && v.kind !== 'decision') && !directOwner && (v.sourceSessionId === sessionId || v.createdBySessionId === sessionId)) {
          const value = { ...v }
          for (const field of ['sourceSessionId', 'createdBySessionId']) if (value[field] === sessionId) delete value[field]
          for (const field of ['sourceWorkItemId', 'createdByWorkItemId']) if (workIds.has(String(value[field]))) delete value[field]
          unlink.push({ row, value }); continue
        }
        const gateOwner = v.kind === 'effect_reconciliation_gate' && (v.level === 'session' && v.targetId === sessionId || v.level === 'work' && workIds.has(String(v.targetId)))
        if (row.kind === 'lease' && (directOwner || v.targetId === sessionId || workIds.has(String(v.targetId))) ||
            (['work', 'operation', 'continuation', 'observation'].includes(row.kind) || row.kind === 'document' && v.kind === 'decision') && (directOwner || workOwner || gateOwner)) {
          owned.push(row); continue
        }
      }
      if (hasReference(v, sessionFields, sessionIds) || hasReference(v, workFields, workIds)) unresolved.push(row)
    }
    const treatments = new Set([...owned, ...unlink.map(item => item.row)])
    const scopedOpIds = new Set(owned.filter(row => row.kind === 'operation').map(row => row.id))
    const referencedOperationFields = ['sourceOperationId', 'inputOperationId', 'rootTurnId', 'sourceTurnId', 'turnId', 'workItemId', 'continuationId', 'operationId']
    for (const row of rows) {
      if (treatments.has(row)) continue
      const v = row.value
      if (v.kind === 'native_scheduler' && row.projectId === projectId) {
        const budgets = Object.values(object(object(v.snapshot).budgets))
        if (budgets.some(budget => Array.isArray(object(budget).reservations) && (object(budget).reservations as unknown[]).some(id => scopedOpIds.has(String(id))))) {
          block('session_reservation_unreviewed', 'A native submission for this conversation still holds a reservation.'); unresolved.push(row)
        }
      } else if (['session', 'work'].includes(String(v.level)) && (v.targetId === sessionId || workIds.has(String(v.targetId))) ||
          !['task', 'link'].includes(row.kind) && hasReference(v, referencedOperationFields, scopedOpIds)) unresolved.push(row)
    }
    // Other conversations' typed references must not be orphaned, even if they are in another project.
    const siblingRows = this.db.prepare('SELECT id,revision,value_json FROM creative_session WHERE id<>? ORDER BY id').all(sessionId)
    const otherSessions = siblingRows.filter(row => { const v = parse(row.value_json); return hasReference(v, sessionFields, sessionIds) || hasReference(v, workFields, workIds) || hasReference(v, referencedOperationFields, scopedOpIds) })
    if (unresolved.length || otherSessions.length) block('session_shared_reference', 'Another record still references this conversation or its execution and cannot be safely detached.')
    for (const { kind, value: v } of owned) {
      if (kind === 'work' && (!terminalWork.includes(String(v.state)) || v.reviewRequired === true)) block('session_work_unreviewed', 'Agent work is active or needs reconciliation.')
      if (kind === 'lease' && v.active === true) block('session_lease_active', 'Release the manual takeover before deletion.')
      if (kind === 'document' && (v.status !== 'answered' || v.reviewRequired === true)) block('session_decision_unreviewed', 'A human decision is still pending or requires review.')
      if (kind === 'continuation' && !['completed', 'cancelled'].includes(String(v.state))) block('session_continuation_unreviewed', 'A follow-up is pending or needs reconciliation.')
      if (kind !== 'operation') continue
      const snapshot = object(v.snapshot)
      if (object(v.receipt).phase === 'outcome_unknown' || v.reviewRequired === true) block('session_operation_unreviewed', 'An operation still needs reconciliation.')
      if (v.kind === 'effect_reconciliation_gate') {
        if (v.active === true || Array.isArray(v.unknownEffects) && v.unknownEffects.length) block('session_operation_unreviewed', 'Check and resolve unknown operations before deleting this conversation.')
      } else if (v.kind === 'tool_approval') {
        if (!['approved', 'rejected', 'interrupted'].includes(String(v.status))) block('session_approval_pending', 'A tool approval is still pending.')
      } else if (v.snapshot) {
        if (objects(snapshot.works).some(work => work.sessionId !== sessionId || !terminalWork.includes(String(work.state)) || work.reviewRequired === true) || Object.values(object(snapshot.budgets)).some(budget => Array.isArray(object(budget).reservations) && (object(budget).reservations as unknown[]).length) || Array.isArray(snapshot.takenOverTargets) && snapshot.takenOverTargets.length) block('session_scheduler_unreviewed', 'Scheduler work, reservations or a manual takeover are unresolved.')
      } else if (v.kind === 'canvas_semantic_history') {
        if (!['canvas_applied', 'canvas_rejected'].includes(String(v.phase)) && !(v.phase === 'canvas_prepared' && v.dispatchState === 'prepared')) block('session_operation_unreviewed', 'A Canvas write has no terminal execution evidence.')
      } else if (!['runtime_connection', 'canvas_preparation_scope'].includes(String(v.kind)) && !(v.kind === 'template_save_preparation' && v.phase === 'captured') && !terminalOperation.includes(String(v.phase))) {
        block(v.phase === 'queued' ? 'session_queue_unsettled' : 'session_operation_unreviewed', v.phase === 'queued' ? 'Withdraw queued inputs before deleting this conversation.' : 'A conversation operation is active or does not have a verified result.')
      }
    }
    // Older runtime subscriptions persisted some activity without a session column.
    // Use only the exact saved runtime identity, and only when no retained row shares it.
    const privateRuntimeIds = new Set([session.value, ...owned.map(row => row.value)].map(value => value.runtimeSessionId).filter(id => typeof id === 'string' && id))
    for (const row of rows) if (!treatments.has(row)) privateRuntimeIds.delete(row.value.runtimeSessionId)
    for (const sibling of siblingRows) privateRuntimeIds.delete(parse(sibling.value_json).runtimeSessionId)
    const events = this.db.prepare(`SELECT * FROM creative_events WHERE project_id=? ORDER BY sequence`).all(projectId).filter(event => {
      const data = object(parse(event.data_json))
      return event.session_id === sessionId || event.session_id === null && (workIds.has(String(event.work_item_id)) || scopedOpIds.has(String(event.operation_id)) || data.sessionId === sessionId || event.type === 'runtime_activity' && privateRuntimeIds.has(data.runtimeSessionId) || event.type === 'effect_reconciliation_released_by_human' && scopedOpIds.has(String(data.gateId)))
    })
    const eventIds = new Set(events.filter(event => event.type !== 'project_created').map(event => event.operation_id))
    const entityIds = new Set(owned.map(row => row.id))
    // Historical receipts with a generic `id` are only attributable when it
    // does not also identify a retained object in another Creative table.
    const ownedRows = new Set(owned)
    for (const row of rows) if (!ownedRows.has(row)) entityIds.delete(row.id)
    for (const sibling of siblingRows) entityIds.delete(String(sibling.id))
    // Legacy Canvas tool history stored the graph result under a derived, exact receipt identity.
    const canvasHistoryReceipts = new Set(owned.filter(row => row.value.kind === 'canvas_semantic_history').map(row => `${row.id}:complete`))
    const receiptRows = this.db.prepare('SELECT operation_id,fingerprint,result_json FROM creative_receipts ORDER BY operation_id').all().filter(row => {
      const result = object(parse(row.result_json))
      if (typeof result.sessionId === 'string' && result.sessionId !== sessionId || typeof result.projectId === 'string' && result.projectId !== projectId) return false
      return eventIds.has(row.operation_id) || scopedOpIds.has(String(row.operation_id)) || canvasHistoryReceipts.has(String(row.operation_id)) || result.sessionId === sessionId && !(result.projectId === projectId && typeof result.workspaceId === 'string') ||
        [...workFields, 'observationId', 'continuationId', 'inputOperationId', 'turnId', 'approvalId', 'gateId', 'documentId', 'id'].some(field => entityIds.has(String(result[field])))
    })
    const allRuntimeKeys = [session.value.runtimeBinding, ...owned.map(row => row.value.runtimeKey)]
    const runtimeKeys = [...new Set(allRuntimeKeys.filter((key): key is string => typeof key === 'string' && key.startsWith(`${projectId}:${sessionId}:`) && /^[a-f0-9]{64}$/u.test(key.slice(`${projectId}:${sessionId}:`.length))))].sort()
    const retainedObjects = [{ kind: 'project', id: projectId }, ...unlink.flatMap(({ row }) => {
      const id = row.kind === 'task' ? row.value.workspaceItemId : row.kind === 'link' ? row.value.objectId : row.id
      return typeof id === 'string' ? [{ kind: row.kind === 'task' ? String(row.value.taskKind) : row.kind === 'link' ? String(row.value.objectKind) : row.kind, id }] : []
    })]
    const count = (kind: Kind) => owned.filter(row => row.kind === kind).length
    const impact: CreativeSessionDeletionImpact = {
      projectId, sessionId, sessionTitle: String(session.value.title), sessionRevision: session.revision,
      impactFingerprint: creativeFingerprint({ projectId, projectLifecycle: project.value.lifecycle, sessionId, revision: session.revision, owned, unlink, unresolved, otherSessions, events, receiptRows, runtimeKeys }),
      canDelete: blockers.length === 0, blockers, retainedObjects,
      counts: { messages: Array.isArray(session.value.messages) ? session.value.messages.length : 0, drafts: session.value.draft || (Array.isArray(session.value.draftContext) && session.value.draftContext.length) ? 1 : 0, workItems: count('work'), operations: count('operation'), queuedInputs: owned.filter(row => row.kind === 'operation' && row.value.phase === 'queued').length, events: events.filter(event => event.type !== 'project_created').length, receipts: receiptRows.length, documents: count('document'), leases: count('lease'), continuations: count('continuation'), observations: count('observation'), detachedTasks: unlink.filter(item => item.row.kind === 'task').length, runtimeProfiles: runtimeKeys.length },
    }
    return { impact, owned, unlink, events, receiptIds: receiptRows.map(row => String(row.operation_id)), runtimeKeys }
  }
}
