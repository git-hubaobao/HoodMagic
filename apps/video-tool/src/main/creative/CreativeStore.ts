import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CreativeCommit, CreativeEntityKind, CreativeEvent, CreativeProjectReorderRequest, CreativeProjectReorderResult, CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeProjectDeletionImpact, CreativeProjectDeletionReceipt, CreativeProjectDeletionRequest } from '../../shared/creative/projectDeletion'
import type { CreativeSessionDeletionImpact, CreativeSessionDeletionReceipt, CreativeSessionDeletionRequest } from '../../shared/creative/sessionDeletion'
import type { SessionDeletionCleanup } from './SqliteCreativeSessionDeletion'
import { creativeSessionOwners } from './CreativeSessionOwnership'
import { markAuthoritativeCasRefusal } from '../persistence/AuthoritativeCasRefusal'

const historicalKinds: readonly CreativeEntityKind[] = ['project','workspace','session','task','link','document','work','operation','extension','settings','lease']
const kinds: readonly CreativeEntityKind[] = [...historicalKinds, 'continuation', 'observation']
export const CREATIVE_SCHEMA_SQL = historicalKinds.map(kind => `CREATE TABLE creative_${kind} (
 id TEXT PRIMARY KEY, project_id TEXT, revision INTEGER NOT NULL CHECK(revision>0),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT; CREATE INDEX creative_${kind}_project_idx ON creative_${kind}(project_id, updated_at, id);`).join('\n') + `
CREATE UNIQUE INDEX creative_workspace_project_unique ON creative_workspace(project_id);
CREATE UNIQUE INDEX creative_task_owner_unique ON creative_task(json_extract(value_json,'$.workspaceItemId'));
CREATE TABLE creative_receipts(operation_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)), created_at TEXT NOT NULL) STRICT;
CREATE TABLE creative_events(sequence INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, session_id TEXT, work_item_id TEXT, operation_id TEXT, type TEXT NOT NULL, data_json TEXT NOT NULL CHECK(json_valid(data_json)), created_at TEXT NOT NULL) STRICT;
CREATE INDEX creative_events_project_sequence_idx ON creative_events(project_id,sequence);
`
export type CreativeStoreCalls = {
  creativeSessionDeletionImpact: { input: { projectId: string; sessionId: string }; result: CreativeSessionDeletionImpact }
  creativeDeleteSession: { input: { request: CreativeSessionDeletionRequest }; result: CreativeSessionDeletionReceipt }
  creativePendingSessionCleanup: { input: Record<string, never>; result: readonly SessionDeletionCleanup[] }
  creativeFinishSessionCleanup: { input: { projectId: string; sessionId: string }; result: void }
  creativeProjectDeletionImpact: { input: { projectId: string }; result: CreativeProjectDeletionImpact }
  creativeDeleteProject: { input: { request: CreativeProjectDeletionRequest }; result: CreativeProjectDeletionReceipt }
  creativeGet: { input: { kind: CreativeEntityKind; id: string }; result: CreativeRecord | undefined }
  creativeList: { input: { kind: CreativeEntityKind; projectId?: string; limit?: number; afterId?: string }; result: readonly CreativeRecord[] }
  creativeCommit: { input: CreativeCommit; result: unknown }
  creativeReorderProjects: { input: { request: CreativeProjectReorderRequest }; result: CreativeProjectReorderResult }
  creativeBoardTitles: { input: { boardId: string }; result: readonly string[] }
  creativeReceipt: { input: { operationId: string; fingerprint?: string }; result: { result: unknown } | undefined }
  creativeEvents: { input: { projectId?: string; sessionId?:string; eventType?:string; afterSequence?: number | undefined; limit?: number }; result: readonly CreativeEvent[] }
}
export function creativeFingerprint(input: unknown): string {
  const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([,value])=>value!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,canonical(value)])) : v
  return createHash('sha256').update(JSON.stringify(canonical(input))).digest('hex')
}
export class CreativeConflictError extends Error { constructor(public code: string, message: string) { super(message); this.name='CreativeConflictError' } }
export class SqliteCreativeStore {
  constructor(private db: DatabaseSync, private now: () => string) {}
  private hasSessionTombstones(): boolean { return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='creative_session_tombstones'").get() }
  private table(kind: CreativeEntityKind): string { if (!kinds.includes(kind)) throw new Error('Unknown creative entity.'); return `creative_${kind}` }
  private decode(row: Record<string, unknown> | undefined, kind: CreativeEntityKind): CreativeRecord | undefined {
    return row ? {kind,id:String(row.id),...(row.project_id ? {projectId:String(row.project_id)} : {}),revision:Number(row.revision),value:JSON.parse(String(row.value_json)),createdAt:String(row.created_at),updatedAt:String(row.updated_at)} : undefined
  }
  get(input: CreativeStoreCalls['creativeGet']['input']): CreativeRecord | undefined { return this.decode(this.db.prepare(`SELECT * FROM ${this.table(input.kind)} WHERE id=?`).get(input.id),input.kind) }
  list(input: CreativeStoreCalls['creativeList']['input']): readonly CreativeRecord[] {
    const limit=Math.max(1,Math.min(input.limit??200,1000))
    return this.db.prepare(`SELECT * FROM ${this.table(input.kind)} WHERE (? IS NULL OR project_id=?) AND id>? ORDER BY id LIMIT ?`).all(input.projectId??null,input.projectId??null,input.afterId??'',limit).map(row=>this.decode(row,input.kind)!)
  }
  // These are lookup hints only. ShotCandidates verifies the exact native
  // adoption, selection, document, graph and bytes before showing a title.
  boardTitles({boardId}: {boardId:string}): readonly string[] {
    return this.db.prepare(`SELECT operation_id FROM creative_receipts
      WHERE json_extract(result_json, '$.targetKind')='canvas'
      AND json_extract(result_json, '$.workspaceItemId')=?
      AND json_type(result_json, '$.renderId')='text'
      ORDER BY created_at DESC, operation_id DESC LIMIT 64`).all(boardId).map(row=>String(row.operation_id))
  }
  receipt(input: CreativeStoreCalls['creativeReceipt']['input']): {result:unknown}|undefined {
    const row=this.db.prepare('SELECT * FROM creative_receipts WHERE operation_id=?').get(input.operationId) ??
      (this.hasSessionTombstones() ? this.db.prepare('SELECT fingerprint,result_json FROM creative_session_tombstones WHERE operation_id=?').get(input.operationId) : undefined)
    if (!row) return undefined
    if(input.fingerprint && row.fingerprint!==input.fingerprint) throw new CreativeConflictError('operation_identity_conflict','This operation identity has different input.')
    return {result:JSON.parse(String(row.result_json))}
  }
  reorderProjects(input: CreativeProjectReorderRequest): CreativeProjectReorderResult {
    const invalid = () => new CreativeConflictError('project_order_invalid', 'Reorder the complete active project list with its current project revisions.')
    if (!input || typeof input !== 'object' || Array.isArray(input) || input.type !== 'reorderProjects' || input.scope !== 'active' || Object.keys(input).some(key => !['type', 'operationId', 'scope', 'projects'].includes(key))) throw invalid()
    if (typeof input.operationId !== 'string' || !input.operationId.trim() || input.operationId !== input.operationId.trim() || input.operationId.length > 300 || !Array.isArray(input.projects)) throw invalid()
    const identities = new Set<string>()
    for (const item of input.projects) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(key => !['projectId', 'expectedRevision'].includes(key)) || typeof item.projectId !== 'string' || !item.projectId.trim() || item.projectId !== item.projectId.trim() || item.projectId.length > 200 || !Number.isSafeInteger(item.expectedRevision) || item.expectedRevision < 1 || identities.has(item.projectId)) throw invalid()
      identities.add(item.projectId)
    }
    const fingerprint = creativeFingerprint(input), prior = this.receipt({ operationId: input.operationId, fingerprint })
    if (prior) return prior.result as CreativeProjectReorderResult
    // The worker owns BEGIN IMMEDIATE for this whole call. Check membership here,
    // after admission, so concurrent create/archive/restore cannot go unnoticed.
    const active = this.db.prepare("SELECT * FROM creative_project WHERE json_extract(value_json,'$.lifecycle')='active'").all().map(row => this.decode(row, 'project')!)
    const changed = () => markAuthoritativeCasRefusal(new CreativeConflictError('revision_conflict', 'The active project list changed. Refresh the complete project list before reordering.'), 'creative')
    if (active.length !== identities.size || active.some(project => !identities.has(project.id))) throw changed()
    const byId = new Map(active.map(project => [project.id, project]))
    for (const item of input.projects) if (byId.get(item.projectId)?.revision !== item.expectedRevision) throw changed()
    const timestamp = this.now(), result: CreativeProjectReorderResult = { scope: 'active', projects: input.projects.map((item, sortOrder) => ({ projectId: item.projectId, revision: item.expectedRevision + 1, sortOrder })) }
    const update = this.db.prepare('UPDATE creative_project SET revision=?,value_json=?,updated_at=? WHERE id=? AND revision=?')
    for (const item of result.projects) {
      const current = byId.get(item.projectId)!
      if (update.run(item.revision, JSON.stringify({ ...current.value, sortOrder: item.sortOrder }), timestamp, item.projectId, current.revision).changes !== 1) throw changed()
    }
    if (result.projects[0]) this.db.prepare('INSERT INTO creative_events(project_id,operation_id,type,data_json,created_at) VALUES(?,?,?,?,?)').run(result.projects[0].projectId, input.operationId, 'projects_reordered', JSON.stringify({ projectIds: result.projects.map(project => project.projectId) }), timestamp)
    this.db.prepare('INSERT INTO creative_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(input.operationId, fingerprint, JSON.stringify(result), timestamp)
    return result
  }
  commit(input: CreativeCommit): unknown {
    if(!input.operationId || !input.fingerprint || input.mutations.length>500) throw new Error('Invalid creative commit.')
    // The generation worker owns the transaction and serializes this entire call.
      const prior=this.receipt(input)
      if(prior) return prior.result
      if(input.readChecks){
        if(!Array.isArray(input.readChecks)||input.readChecks.length>64)throw new Error('Invalid creative read checks.')
        for(const check of input.readChecks){
          const table=this.table(check.kind)
          const changed=()=>markAuthoritativeCasRefusal(new CreativeConflictError('revision_conflict','The admission scope changed before the input was saved. Inspect the original input identity.'),'creative')
          if('expectedCollectionHash' in check){
            if(typeof check.projectId!=='string'||!check.projectId||typeof check.expectedCollectionHash!=='string'||!/^[a-f0-9]{64}$/u.test(check.expectedCollectionHash))throw new Error('Invalid creative collection check.')
            const revisions=this.db.prepare(`SELECT id,revision FROM ${table} WHERE project_id=? ORDER BY id`).all(check.projectId).map(row=>({id:String(row.id),revision:Number(row.revision)}))
            if(creativeFingerprint(revisions)!==check.expectedCollectionHash)throw changed()
          }else{
            if(typeof check.id!=='string'||!check.id||!Number.isSafeInteger(check.expectedRevision)||check.expectedRevision<0)throw new Error('Invalid creative record check.')
            const record=this.get(check)
            if((record?.revision??0)!==check.expectedRevision||record&&record.projectId!==check.projectId)throw changed()
          }
        }
      }
      // A delayed scheduler/runtime callback must not repopulate a deleted owner.
      const sessionIds = new Set(input.event?.sessionId ? [input.event.sessionId] : [])
      for (const mutation of input.mutations) {
        if (mutation.kind === 'session') sessionIds.add(mutation.id)
        for (const id of creativeSessionOwners(mutation.value)) sessionIds.add(id)
        for (const id of [mutation.value.sourceSessionId, mutation.value.createdBySessionId]) if (typeof id === 'string') sessionIds.add(id)
      }
      if (sessionIds.size && this.hasSessionTombstones()) {
        const tombstone = this.db.prepare('SELECT 1 FROM creative_session_tombstones WHERE session_id=?')
        for (const id of sessionIds) if (tombstone.get(id)) throw new CreativeConflictError('session_deleted','The archived conversation has been permanently deleted.')
      }
      if(input.event?.type==='conversation_projection'){
        const event=input.event,session=event.sessionId?this.get({kind:'session',id:event.sessionId}):undefined
        if(!this.get({kind:'project',id:event.projectId})||session?.projectId!==event.projectId)throw new CreativeConflictError('conversation_scope_missing','The projected conversation no longer exists in this project.')
      }
      const timestamp=this.now()
      for(const mutation of input.mutations) {
        const table=this.table(mutation.kind)
        if(mutation.kind==='link'&&mutation.value.objectKind==='animation'&&!mutation.value.unlinkedAt){
          const animation=this.db.prepare('SELECT deleted_at FROM animation_documents WHERE id=?').get(String(mutation.value.objectId))
          if(!animation||animation.deleted_at)throw markAuthoritativeCasRefusal(new CreativeConflictError('revision_conflict','The animation was recycled or removed before this association was saved.'),'creative')
        }
        if(!Number.isInteger(mutation.expectedRevision)||mutation.expectedRevision<0) throw new Error('Invalid revision.')
        const existing=this.get(mutation)
        if (mutation.kind === 'document' && existing?.value.documentKind === 'legacy_project_history') {
          throw new CreativeConflictError('history_read_only', 'Imported project history cannot be overwritten.')
        }
        if((existing?.revision??0)!==mutation.expectedRevision) throw markAuthoritativeCasRefusal(new CreativeConflictError('revision_conflict',`The ${mutation.kind} changed. Read the latest version before merging.`), 'creative')
        if(existing && existing.projectId!==mutation.projectId && mutation.kind!=='task') throw new Error('Project identity cannot be changed.')
        if(mutation.projectId && mutation.kind!=='project' && !this.get({kind:'project',id:mutation.projectId})) throw new Error('Creative project does not exist.')
        this.db.prepare(`INSERT INTO ${table}(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id,revision=excluded.revision,value_json=excluded.value_json,updated_at=excluded.updated_at`).run(mutation.id,mutation.projectId??null,mutation.expectedRevision+1,JSON.stringify(mutation.value),existing?.createdAt??timestamp,timestamp)
      }
      if(input.event) {const e=input.event;this.db.prepare('INSERT INTO creative_events(project_id,session_id,work_item_id,operation_id,type,data_json,created_at) VALUES(?,?,?,?,?,?,?)').run(e.projectId,e.sessionId??null,e.workItemId??null,e.operationId??input.operationId,e.type,JSON.stringify(e.data),timestamp)}
      this.db.prepare('INSERT INTO creative_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(input.operationId,input.fingerprint,JSON.stringify(input.result??null),timestamp)
      return input.result
  }
  events(input: CreativeStoreCalls['creativeEvents']['input']): readonly CreativeEvent[] {
    return this.db.prepare('SELECT * FROM creative_events WHERE (? IS NULL OR project_id=?) AND (? IS NULL OR session_id=?) AND (? IS NULL OR type=?) AND sequence>? ORDER BY sequence LIMIT ?').all(input.projectId??null,input.projectId??null,input.sessionId??null,input.sessionId??null,input.eventType??null,input.eventType??null,input.afterSequence??0,Math.max(1,Math.min(input.limit??200,1000))).map(row=>({sequence:Number(row.sequence),projectId:String(row.project_id),...(row.session_id?{sessionId:String(row.session_id)}:{}),...(row.work_item_id?{workItemId:String(row.work_item_id)}:{}),...(row.operation_id?{operationId:String(row.operation_id)}:{}),type:String(row.type),data:JSON.parse(String(row.data_json)),createdAt:String(row.created_at)}))
  }
}
