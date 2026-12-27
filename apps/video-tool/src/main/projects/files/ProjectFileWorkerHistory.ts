import type { CreativeRecord } from '../../../shared/creative/contracts'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { creativeFingerprint } from '../../creative/CreativeStore'
import type { ProjectIdentityMap } from '../../workbench/projects/PortableProjectIdentityMap'
import { projectWorker, workerInvalid, workerProse, workerReasons } from './ProjectFileWorkerHistoryCapture'

export const workerHistory = 'canvas_worker_history'
export type WorkerHistoryValue = Readonly<{
  documentKind: typeof workerHistory; version: 1; foreignHistory: true; replayable: false
  workItemId: string; sessionId: string; parentId: string; parentKind: 'canvas' | 'conversation'; messageId?: string
  workspaceItemId: string; workflowId: string; workflowRevision: number
  objective: string; state: 'succeeded' | 'failed' | 'cancelled'; answer?: string; reason?: typeof workerReasons[number]
  startedAt?: string; finishedAt?: string
  result?: {
    operationId: string; graphRevision: number
    nodes: readonly { kind: 'canvas_node'; parentId: string; id: string }[]; edges: readonly { id: string }[]
    // Tombstones are historical identities, never live Canvas references.
    rollback?: { operationId: string; graphRevision: number; removedNodes: readonly { id: string }[]; removedEdges: readonly { id: string }[] }
  }
}>

type Scope = Pick<CreativeArchivePayload, 'project' | 'sessions' | 'tasks' | 'documents'> & Partial<Pick<CreativeArchivePayload, 'workHistory'>>
const id = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 300 && v === v.trim() && !/[\u0000-\u001f]/u.test(v) && !Object.hasOwn(Object.prototype, v)
const revision = (n: number) => Number.isSafeInteger(n) && n >= 0
const exact = (v: object, keys: string[]) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => keys.includes(k))
const date = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v

function validateValue(v: WorkerHistoryValue) {
  if (!exact(v, ['documentKind','version','foreignHistory','replayable','workItemId','sessionId','parentId','parentKind','messageId',
    'workspaceItemId','workflowId','workflowRevision','objective','state','answer','reason','startedAt','finishedAt','result']) ||
    v.documentKind !== workerHistory || v.version !== 1 || v.foreignHistory !== true || v.replayable !== false ||
    ![v.workItemId, v.sessionId, v.parentId, v.workspaceItemId, v.workflowId].every(id) || !revision(v.workflowRevision) ||
    (v.parentKind === 'conversation' ? !id(v.messageId) : v.parentKind !== 'canvas' || v.messageId !== undefined) ||
    typeof v.objective !== 'string' || !v.objective.trim() || v.objective.length > 8000 || workerProse(v.objective) !== v.objective ||
    (v.reason !== undefined && (v.state === 'succeeded' || !workerReasons.includes(v.reason))) ||
    (v.answer !== undefined && (typeof v.answer !== 'string' || !v.answer.trim() || v.answer.length > 16000 || workerProse(v.answer) !== v.answer)) ||
    (v.startedAt !== undefined && !date(v.startedAt)) || (v.finishedAt !== undefined && !date(v.finishedAt)) ||
    !['succeeded','failed','cancelled'].includes(v.state) || (v.state === 'succeeded' && (!v.result || !v.finishedAt))) throw workerInvalid()
  const r = v.result
  if (r === undefined) return
  const undo = r.rollback
  const refs = (items: readonly { id: string }[]) => Array.isArray(items) && items.every(e => exact(e, ['id']) && id(e.id))
  if (undo !== undefined && (!exact(undo, ['operationId','graphRevision','removedNodes','removedEdges']) || v.state !== 'succeeded' ||
      !id(undo.operationId) || undo.operationId === r.operationId || !revision(undo.graphRevision) || undo.graphRevision !== r.graphRevision + 1 ||
      !refs(undo.removedNodes) || !refs(undo.removedEdges))) throw workerInvalid()
  if (!exact(r, ['operationId','graphRevision','nodes','edges','rollback']) || !id(r.operationId) || !revision(r.graphRevision) || r.graphRevision !== v.workflowRevision + 1 ||
      !Array.isArray(r.nodes) || !refs(r.edges) || r.nodes.some(n => !exact(n, ['kind','parentId','id']) || n.kind !== 'canvas_node' || n.parentId !== v.workflowId || !id(n.id))) throw workerInvalid()
  const nodes = [...r.nodes, ...(undo?.removedNodes ?? [])], edges = [...r.edges, ...(undo?.removedEdges ?? [])]
  if (!(nodes.length + edges.length) || new Set(nodes.map(n => n.id)).size !== nodes.length || new Set(edges.map(e => e.id)).size !== edges.length ||
      (undo?.removedNodes.length && !(
        (nodes.length === 1 && !edges.length) ||
        // Three videos, optionally with the explicitly attached storyboard source.
        ((nodes.length === 3 || nodes.length === 4) && undo.removedNodes.length === nodes.length && edges.length >= 3 && edges.length <= 123 && !r.edges.length)
      ))) throw workerInvalid()
}

/** Only NEW live rows become documents. Leave previously imported documents in
 * payload.documents untouched. Never feed either kind back into the scheduler. */
export function captureWorkerHistory(projectId: string, work: readonly CreativeRecord[], operations: readonly CreativeRecord[]): CreativeRecord<WorkerHistoryValue>[] {
  const byId = new Map(operations.map(op => [op.id, op]))
  const works = new Map(work.map(row => [row.id, row]))
  if (works.size !== work.length || byId.size !== operations.length) throw workerInvalid()
  const scoped = new Map<string, CreativeRecord[]>()
  for (const op of operations) {
    const v = op.value
    if (op.kind !== 'operation' || op.projectId !== projectId) throw workerInvalid()
    // Scheduler snapshots are never serialized. A dangling entry must not
    // bypass the project work collection through a lost or stale projection.
    if (op.id === `scheduler-${projectId}` || op.id.startsWith(`scheduler-${projectId}:`)) {
      const snapshot = v.snapshot as { works?: { id: string; state: string; inputId: string }[] } | undefined
      if (!Array.isArray(snapshot?.works)) throw workerInvalid()
      for (const item of snapshot.works) {
        const current = works.get(item.id)?.value
        if (!current || current.inputId !== item.inputId || current.state !== item.state) throw workerInvalid()
      }
    }
    if (v.kind === 'canvas_worker' || v.kind === 'canvas_parent_request') {
      if (!id(v.workItemId) || !works.has(v.workItemId) || op.id !== `${v.kind === 'canvas_worker' ? 'delegate-turn' : 'canvas-turn'}:${v.workItemId}`) throw workerInvalid()
    }
    if (v.tool === 'harness_delegate' && v.phase !== 'rejected' && !works.has(op.id)) throw workerInvalid()
    if (work.length && v.kind === 'effect_reconciliation_gate' && v.active !== false &&
        (v.level === 'project' || works.has(String(v.targetId)) || work.some(w => w.value.sessionId === v.targetId))) throw workerInvalid()
    const owner = (v.scope as { workItemId?: string } | undefined)?.workItemId
    if (owner && works.has(owner)) {
      const entries = scoped.get(owner) ?? []
      entries.push(op); scoped.set(owner, entries)
    }
  }
  return work.map(row => {
    const value = { documentKind: workerHistory, version: 1, foreignHistory: true, replayable: false,
      ...projectWorker(projectId, row, byId, scoped.get(row.id) ?? []) } as const
    validateValue(value)
    return { kind: 'document', id: `worker-${creativeFingerprint(row.id)}`, projectId, revision: row.revision,
      createdAt: row.createdAt, updatedAt: row.updatedAt, value }
  })
}

/** Run on the full, reassembled transcript (not the bounded UI snapshot). */
export function validateWorkerHistory(payload: Scope, boards?: ReadonlyMap<string, PortableProjectBundle>) {
  if (payload.workHistory?.length) throw workerInvalid()
  const seen = new Set<string>(), deliveries = new Set<string>()
  for (const row of payload.documents) {
    if ((row.value.documentKind ?? row.value.kind) !== workerHistory) continue
    const v = row.value as WorkerHistoryValue
    validateValue(v)
    if (!id(row.id) || row.kind !== 'document' || row.projectId !== payload.project.sourceId || seen.has(v.workItemId) ||
        !exact(row, ['id','kind','projectId','revision','value','createdAt','updatedAt']) || !date(row.createdAt) || !date(row.updatedAt) || !revision(row.revision)) throw workerInvalid()
    seen.add(v.workItemId)
    const session = payload.sessions.find(s => s.id === v.sessionId)
    if (!session || session.kind !== 'session' || session.value.role !== 'primary' || session.projectId !== row.projectId ||
        (v.messageId && !session.value.messages.some(m => m.role === 'user' && m.id === v.messageId)) ||
        !payload.tasks.some(t => t.kind === 'canvas' && t.workspaceItemId === v.workspaceItemId && t.sourceWorkflowId === v.workflowId)) throw workerInvalid()
    if (!v.result) continue
    for (const operationId of [v.result.operationId, v.result.rollback?.operationId]) if (operationId !== undefined) {
      if (deliveries.has(operationId)) throw workerInvalid()
      deliveries.add(operationId)
    }
    if (boards) {
      const board = boards.get(v.workspaceItemId)?.canvas
      if (!board || v.result.rollback?.removedNodes.some(ref => board.nodes.some(n => n.id === ref.id)) ||
          v.result.rollback?.removedEdges.some(ref => [...board.edges, ...(board.archivedEdges ?? [])].some(e => e.id === ref.id)) ||
          v.result.nodes.some(ref => !board.nodes.some(node => node.id === ref.id)) ||
          v.result.edges.some(ref => ![...board.edges, ...(board.archivedEdges ?? [])].some(edge => edge.id === ref.id))) throw workerInvalid()
    }
  }
}

/** scopeNodeReferences handles canvas_node. Resolve edge IDs by workflow too,
 * before the generic creative remapper sees the (possibly shared) old ID. */
export function scopeWorkerHistoryEdges(documents: readonly CreativeRecord[], workflows: ReadonlyMap<string, ProjectIdentityMap>): CreativeRecord[] {
  return documents.map(row => {
    if (row.value.documentKind !== workerHistory) return row
    const v = row.value as WorkerHistoryValue
    if (!v.result || (!v.result.edges.length && !v.result.rollback)) return row
    const board = workflows.get(v.workflowId)
    if (!board) throw workerInvalid()
    const edges = v.result.edges.map(({ id }) => {
      if (!Object.hasOwn(board.edges, id)) throw workerInvalid()
      return { id: board.edges[id]! }
    })
    // A removed ID has no entry in the live board map. Give it a scoped
    // historical identity even if a different board still owns the old ID.
    const undo = v.result.rollback
    const tombstone = (kind: string, id: string) => ({ id: `removed-${creativeFingerprint([board.workflowId, v.workItemId, kind, id])}` })
    const rollback = undo && { ...undo, removedNodes: undo.removedNodes.map(n => tombstone('node', n.id)),
      removedEdges: undo.removedEdges.map(e => tombstone('edge', e.id)) }
    return { ...row, value: { ...v, result: { ...v.result, edges, ...(rollback ? { rollback } : {}) } } }
  })
}

/** linkResults creates a write link before the human can undo a new prompt.
 * Keep its object identity in the inert rollback, not as a dangling live grant.
 * Only accept freshly verified workers here, never imported history documents. */
export function projectWorkerHistoryLinks(links: readonly CreativeRecord[], captured: readonly CreativeRecord<WorkerHistoryValue>[]): CreativeRecord[] {
  const removed = new Set<string>()
  for (const { projectId, value } of captured) {
    for (const node of value.result?.rollback?.removedNodes ?? []) {
      const key = JSON.stringify([projectId, value.workflowId, node.id, value.workItemId, value.sessionId, value.result!.graphRevision])
      if (removed.has(key)) throw workerInvalid()
      removed.add(key)
    }
  }
  return links.filter(link => {
    const v = link.value
    if (link.kind !== 'link' || v.objectKind !== 'canvas_node') return true
    const key = JSON.stringify([link.projectId, v.parentId, v.objectId, v.createdByWorkItemId, v.createdBySessionId, v.revision])
    if (!removed.has(key)) return true
    if (link.id !== `link-${creativeFingerprint({ projectId: link.projectId, kind: v.objectKind, id: v.objectId, parentId: v.parentId })}` ||
        v.relation !== 'owned' || v.access !== 'write' || !exact(v, ['objectKind','objectId','parentId','relation','access','revision','createdBySessionId','createdByWorkItemId'])) throw workerInvalid()
    removed.delete(key)
    return false
  })
}
