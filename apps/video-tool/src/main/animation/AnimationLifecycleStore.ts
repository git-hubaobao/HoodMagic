import type { DatabaseSync } from 'node:sqlite'
import type { AnimationBlockerTarget, AnimationCatalogItem, AnimationCatalogQuery, AnimationCatalogPage, AnimationDeletionImpact, AnimationDocument, AnimationEditorLease, AnimationLifecycleBlocker, AnimationPurgeReceipt, AnimationPurgeRequest, AnimationRender, AnimationRevisionRequest } from '../../shared/animation/contracts'
import { animationIdentity, AnimationError, parseAnimationContent } from '../../shared/animation/model'
import { markAuthoritativeCasRefusal } from '../persistence/AuthoritativeCasRefusal'
import { markAuthoritativePreflightRefusal } from '../persistence/AuthoritativePreflightRefusal'
import { canonicalWorkbenchJson, workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { creativeFingerprint } from '../creative/CreativeStore'
import { animationAssistantBlockerTarget } from './AnimationBlockerTargets'

const terminal = new Set(['succeeded', 'failed', 'cancelled'])
const terminalOperation = new Set(['completed', 'succeeded', 'failed', 'failed_before_submit', 'cancelled', 'rejected', 'not_submitted'])
const uncertainOperation = new Set(['reconciliation_required', 'submission_unknown', 'outcome_unknown', 'cancel_outcome_unknown'])
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const parse = (value: unknown): Record<string, unknown> => JSON.parse(String(value)) as Record<string, unknown>
const contains = (value: unknown, id: string): boolean => value === id || Array.isArray(value) && value.some(item => contains(item, id)) || !!value && typeof value === 'object' && Object.values(value).some(item => contains(item, id))
// Completed receipt targets in this input's Main v2 dispatch snapshot are
// historical read facts, not an active source claim. Keep admission/frozen
// references, nonterminal progress and every other field in the scan. The
// original work/operation/lease rows are checked independently below.
const operationContains = (value: Record<string, unknown>, operationId: unknown, id: string): boolean => {
  const envelope = record(value.contextEnvelope), dispatch = record(envelope.dispatch), progress = record(dispatch.progress)
  if (envelope.version !== 2 || envelope.authority !== 'Main' || envelope.phase !== 'dispatch' || record(envelope.identity).turnId !== operationId || !Array.isArray(progress.items)) return contains(value, id)
  const items = progress.items.map(item => {
    const fact = record(item)
    if (!(fact.kind === 'operation' && terminalOperation.has(String(fact.state)) || fact.kind === 'work' && terminal.has(String(fact.state)))) return item
    const { targetRefs: _historicalReceiptTargets, ...remaining } = fact
    return remaining
  })
  return contains({ ...value, contextEnvelope: { ...envelope, dispatch: { ...dispatch, progress: { ...progress, items } } } }, id)
}
// A frozen render reference is a media reference, not a demand for live source.
const editableReference = (value: unknown, id: string): boolean => {
  if (!value || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(item => editableReference(item, id))
  const record = value as Record<string, unknown>
  if ((record.animationId === id || record.kind === 'animation' && record.id === id || record.objectKind === 'animation' && record.objectId === id) && !record.renderId && !record.contentId && record.sourceRequired !== false) return true
  return Object.values(record).some(item => editableReference(item, id))
}

/** All calls execute inside the generation worker transaction. No file or
 * managed original is deleted here; accepted render snapshots outlive source. */
export class AnimationLifecycleStore {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  private has(name: string): boolean { return !!this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name) }
  document(id: string): AnimationDocument {
    const row = this.db.prepare('SELECT * FROM animation_documents WHERE id=?').get(animationIdentity(id))
    if (!row) throw new AnimationError('animation_missing', 'The animation is unavailable.')
    return { id: String(row.id), revision: Number(row.revision), content: parseAnimationContent(parse(row.content_json)), createdAt: String(row.created_at), updatedAt: String(row.updated_at), ...(row.deleted_at ? { deletedAt: String(row.deleted_at) } : {}) }
  }
  expected(doc: AnimationDocument, revision: number): void { if (!Number.isSafeInteger(revision) || revision !== doc.revision) throw markAuthoritativeCasRefusal(new AnimationError('animation_revision_conflict', 'The animation changed. Re-read its current revision.'), 'animation') }
  assertEditorAllowed(animationId: string, editorId?: string): void {
    if (!this.has('animation_editor_leases')) return
    const lease = this.db.prepare('SELECT editor_id FROM animation_editor_leases WHERE animation_id=? AND expires_at>?').get(animationId, this.now())
    if (lease && lease.editor_id !== editorId) throw markAuthoritativePreflightRefusal(new AnimationError('animation_manual_lease_active', 'This animation is open for manual editing. Save and close its editor first.'))
  }
  assertNotPurged(animationId: string): void { if (this.has('animation_source_tombstones') && this.db.prepare('SELECT animation_id FROM animation_source_tombstones WHERE animation_id=?').get(animationId)) throw new AnimationError('animation_purged', 'This animation source was permanently deleted; retained exports remain available.') }
  setProjects(input: AnimationRevisionRequest & { projectIds: readonly string[] }): AnimationDocument {
    if (!Array.isArray(input.projectIds) || input.projectIds.length > 100 || new Set(input.projectIds).size !== input.projectIds.length) throw new AnimationError('animation_projects_invalid', 'Choose valid project associations.')
    return this.receipt(input.operationId, { action: 'setProjects', input }, () => {
      const doc = this.document(input.animationId); this.expected(doc, input.expectedRevision)
      this.assertEditorAllowed(doc.id)
      const ids = input.projectIds.map(animationIdentity), at = this.now()
      const old = this.db.prepare("SELECT id,project_id,value_json FROM creative_link WHERE json_extract(value_json,'$.unlinkedAt') IS NULL AND json_extract(value_json,'$.objectKind')='animation' AND json_extract(value_json,'$.objectId')=? ORDER BY id").all(doc.id)
      for (const id of ids) {
        const project = this.db.prepare('SELECT value_json FROM creative_project WHERE id=?').get(id)
        const existing = old.some(link => link.project_id === id)
        if (!project || !existing && (doc.deletedAt || parse(project.value_json).lifecycle !== 'active')) throw new AnimationError('animation_project_unavailable', 'Choose an active project and an animation outside trash.')
      }
      for (const link of old) if (!ids.includes(String(link.project_id))) this.db.prepare('DELETE FROM creative_link WHERE id=?').run(String(link.id))
      const owner = old.find(link => ids.includes(String(link.project_id)) && parse(link.value_json).relation === 'owned')?.project_id ?? ids[0]
      for (const projectId of ids) {
        const id = `link-${creativeFingerprint({ projectId, kind: 'animation', id: doc.id })}`
        this.db.prepare('INSERT INTO creative_link(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,1,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=revision+1,value_json=excluded.value_json,updated_at=excluded.updated_at').run(id, projectId, canonicalWorkbenchJson({ objectId: doc.id, objectKind: 'animation', relation: projectId === owner ? 'owned' : 'reference', access: projectId === owner ? 'write' : 'read' }), at, at)
      }
      this.db.prepare('UPDATE animation_documents SET revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(at, doc.id, doc.revision)
      this.db.prepare('INSERT INTO animation_versions(animation_id,revision,content_json,created_at) VALUES(?,?,?,?)').run(doc.id, doc.revision + 1, canonicalWorkbenchJson(doc.content), at)
      return this.document(doc.id)
    })
  }
  lease(input: AnimationEditorLease): void {
    const id = animationIdentity(input.animationId), editor = animationIdentity(input.editorId)
    if (!['acquire', 'release'].includes(input.action)) throw new AnimationError('animation_lease_invalid', 'Choose a valid editor action.')
    if (input.action === 'release') { this.db.prepare('DELETE FROM animation_editor_leases WHERE animation_id=? AND editor_id=?').run(id, editor); return }
    const doc = this.document(id); if (doc.deletedAt) throw new AnimationError('animation_trashed', 'Restore this animation before editing.')
    this.assertEditorAllowed(id, editor)
    const expires = new Date(Date.parse(this.now()) + 45000).toISOString()
    this.db.prepare('INSERT INTO animation_editor_leases(animation_id,editor_id,expires_at) VALUES(?,?,?) ON CONFLICT(animation_id) DO UPDATE SET editor_id=excluded.editor_id,expires_at=excluded.expires_at').run(id, editor, expires)
  }
  catalog(input: AnimationCatalogQuery): AnimationCatalogPage {
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !['search', 'trash', 'projectId', 'sort', 'limit', 'cursor'].includes(key))) throw new AnimationError('animation_catalog_invalid', 'Choose valid animation filters.')
    const search = String(input.search ?? '').trim().slice(0, 240), sort = input.sort ?? 'updated', limit = input.limit ?? 36
    if (!['updated', 'title'].includes(sort) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || input.projectId !== undefined && typeof input.projectId !== 'string') throw new AnimationError('animation_catalog_invalid', 'Choose valid animation filters.')
    const scope = workbenchFingerprint({ search, sort, trash: !!input.trash, projectId: input.projectId ?? 'all' }), key = sort === 'title' ? "lower(json_extract(d.content_json,'$.title'))" : 'd.updated_at', direction = sort === 'title' ? 'ASC' : 'DESC'
    const where = [`d.deleted_at IS ${input.trash ? 'NOT ' : ''}NULL`], params: (string | number)[] = []
    if (search) { where.push("instr(lower(json_extract(d.content_json,'$.title')),lower(?))>0"); params.push(search) }
    if (input.projectId && input.projectId !== 'all') {
      if (!this.has('creative_link')) { if (input.projectId !== 'independent') where.push('0') }
      else { where.push(`${input.projectId === 'independent' ? 'NOT ' : ''}EXISTS(SELECT 1 FROM creative_link l WHERE json_extract(l.value_json,'$.unlinkedAt') IS NULL AND json_extract(l.value_json,'$.objectKind')='animation' AND json_extract(l.value_json,'$.objectId')=d.id${input.projectId === 'independent' ? '' : ' AND l.project_id=?'})`); if (input.projectId !== 'independent') params.push(animationIdentity(input.projectId)) }
    }
    const total = Number(this.db.prepare(`SELECT count(*) AS n FROM animation_documents d WHERE ${where.join(' AND ')}`).get(...params)?.n ?? 0)
    if (input.cursor) {
      let cursor: { scope: string; key: string; id: string }
      try { cursor = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as typeof cursor } catch { throw new AnimationError('animation_cursor_invalid', 'Refresh the animation list before loading more.') }
      if (cursor.scope !== scope || typeof cursor.key !== 'string' || typeof cursor.id !== 'string') throw new AnimationError('animation_cursor_invalid', 'Refresh the animation list before loading more.')
      where.push(`(${key}${sort === 'title' ? '>' : '<'}? OR (${key}=? AND d.id>?))`); params.push(cursor.key, cursor.key, cursor.id)
    }
    const rows = this.db.prepare(`SELECT d.id,d.revision,d.updated_at,d.deleted_at,${key} AS sort_key,json_extract(d.content_json,'$.title') AS title,json_extract(d.content_json,'$.width') AS width,json_extract(d.content_json,'$.height') AS height,json_extract(d.content_json,'$.fps') AS fps,json_extract(d.content_json,'$.frameCount') AS frames FROM animation_documents d WHERE ${where.join(' AND ')} ORDER BY ${key} ${direction},d.id ASC LIMIT ?`).all(...params, limit + 1)
    const more = rows.length > limit, selected = rows.slice(0, limit), last = selected.at(-1)
    const items: AnimationCatalogItem[] = selected.map(row => {
      const id = String(row.id), projects = this.has('creative_link') ? [...new Set(this.db.prepare("SELECT project_id FROM creative_link WHERE json_extract(value_json,'$.unlinkedAt') IS NULL AND json_extract(value_json,'$.objectKind')='animation' AND json_extract(value_json,'$.objectId')=? ORDER BY CASE WHEN json_extract(value_json,'$.relation')='owned' THEN 0 ELSE 1 END,project_id").all(id).map(link => String(link.project_id)))] : []
      const render = this.db.prepare("SELECT json_extract(record_json,'$.previewUrl') AS url FROM animation_renders WHERE animation_id=? AND json_extract(record_json,'$.state')='succeeded' ORDER BY updated_at DESC,id LIMIT 1").get(id)
      return { id, revision: Number(row.revision), title: String(row.title), width: Number(row.width), height: Number(row.height), fps: Number(row.fps), frameCount: Number(row.frames), updatedAt: String(row.updated_at), projectIds: projects, ...(row.deleted_at ? { deletedAt: String(row.deleted_at) } : {}), ...(render?.url ? { previewUrl: String(render.url) } : {}) }
    })
    return { items, total, ...(more && last ? { nextCursor: Buffer.from(JSON.stringify({ scope, key: last.sort_key, id: last.id })).toString('base64url') } : {}) }
  }
  /** Reconciliation permits future actions without rewriting an unknown receipt.
   * Only the exact human release commit, matching its project and owner scope,
   * may retire that operation as a deletion blocker. Inactive gate JSON alone
   * is not proof; the durable receipt and audit event must both agree. */
  private humanReviewedOperation(row: Record<string, unknown>, value: Record<string, unknown>): unknown {
    if (!uncertainOperation.has(String(value.phase ?? value.state)) || typeof row.id !== 'string' || typeof row.project_id !== 'string' || !this.has('creative_receipts') || !this.has('creative_events')) return undefined
    const operationId = row.id, projectId = row.project_id, scope = record(value.scope), sessionId = value.sessionId ?? scope.sessionId, workItemId = value.workItemId ?? scope.workItemId
    if (scope.projectId !== undefined && scope.projectId !== projectId || scope.operationId !== undefined && scope.operationId !== row.id || value.sessionId !== undefined && scope.sessionId !== undefined && value.sessionId !== scope.sessionId || value.workItemId !== undefined && scope.workItemId !== undefined && value.workItemId !== scope.workItemId) return undefined
    if (typeof sessionId !== 'string' || !this.db.prepare('SELECT id FROM creative_session WHERE id=? AND project_id=?').get(sessionId, projectId)) return undefined
    if (workItemId !== undefined) {
      if (typeof workItemId !== 'string') return undefined
      const work = this.db.prepare('SELECT value_json FROM creative_work WHERE id=? AND project_id=?').get(workItemId, projectId)
      if (!work || parse(work.value_json).sessionId !== sessionId) return undefined
    }
    const covered = (value: Record<string, unknown>) => value.level === 'project' && value.targetId === projectId || value.level === 'session' && value.targetId === sessionId || value.level === 'work' && typeof workItemId === 'string' && value.targetId === workItemId
    const gates = this.db.prepare("SELECT id,revision,value_json FROM creative_operation WHERE project_id=? AND json_extract(value_json,'$.kind')='effect_reconciliation_gate' ORDER BY id").all(projectId).map(gate => ({ gate, value: parse(gate.value_json) })).filter(({ value }) => covered(value))
    if (gates.some(({ value }) => value.active === true)) return undefined
    for (const { gate, value } of gates) {
      const gateId = String(gate.id), release = record(value.lastRelease)
      if (value.active !== false || !Array.isArray(value.unknownEffects) || value.unknownEffects.length || !Array.isArray(release.effectOperationIds) || !release.effectOperationIds.every(id => typeof id === 'string') || typeof release.operationId !== 'string' || typeof release.reason !== 'string' || !release.reason.trim()) continue
      const receipt = this.db.prepare('SELECT fingerprint,result_json FROM creative_receipts WHERE operation_id=?').get(release.operationId)
      if (!receipt || !/^[a-f0-9]{64}$/u.test(String(receipt.fingerprint))) continue
      const result = parse(receipt.result_json)
      if (result.gateId !== gate.id || result.revision !== Number(gate.revision) || result.resumedByHuman !== true) continue
      const event = this.db.prepare("SELECT data_json FROM creative_events WHERE project_id=? AND operation_id=? AND type='effect_reconciliation_released_by_human' ORDER BY sequence DESC LIMIT 1").get(projectId, release.operationId)
      if (!event) continue
      const data = parse(event.data_json)
      if (data.gateId !== gate.id || data.level !== value.level || data.targetId !== value.targetId || !Array.isArray(data.effectOperationIds) || creativeFingerprint(data.effectOperationIds) !== creativeFingerprint(release.effectOperationIds)) continue
      if (release.effectOperationIds.includes(operationId)) return { operation: row, gate, receipt, event }
      // A later unknown effect reuses this same gate. Its lastRelease replaces
      // the previous one, while the earlier human receipt and event stay valid.
      for (const earlier of this.db.prepare("SELECT operation_id,data_json FROM creative_events WHERE project_id=? AND type='effect_reconciliation_released_by_human' AND json_extract(data_json,'$.gateId')=? ORDER BY sequence DESC").all(projectId, gateId)) {
        const priorData = parse(earlier.data_json)
        if (priorData.level !== value.level || priorData.targetId !== value.targetId || !Array.isArray(priorData.effectOperationIds) || !priorData.effectOperationIds.includes(operationId)) continue
        const priorReceipt = this.db.prepare('SELECT fingerprint,result_json FROM creative_receipts WHERE operation_id=?').get(String(earlier.operation_id))
        if (!priorReceipt || !/^[a-f0-9]{64}$/u.test(String(priorReceipt.fingerprint))) continue
        const priorResult = parse(priorReceipt.result_json)
        if (priorResult.gateId === gate.id && Number.isSafeInteger(priorResult.revision) && Number(priorResult.revision) > 0 && Number(priorResult.revision) < Number(gate.revision) && priorResult.resumedByHuman === true) return { operation: row, gate, receipt: priorReceipt, event: earlier, latestRelease: { receipt, event } }
      }
    }
    return undefined
  }
  impact(animationId: string): AnimationDeletionImpact {
    const doc = this.document(animationId), blockers: AnimationLifecycleBlocker[] = [], nativeFacts: unknown[] = []
    const block = (code: string, kind: string, id: string, detail: string, target?: AnimationBlockerTarget) => blockers.push({ code, kind, id, detail, ...(target ? { target } : {}) })
    const renders = this.db.prepare('SELECT record_json FROM animation_renders WHERE animation_id=? ORDER BY id').all(doc.id).map(row => parse(row.record_json) as unknown as AnimationRender)
    for (const render of renders) if (!terminal.has(render.state)) block('animation_render_unreviewed', 'render', render.id, `Render state: ${render.state}. Cancel or review it before deleting source.`, { kind: 'animation', id: doc.id })
    const leases = this.has('animation_editor_leases') ? this.db.prepare('SELECT * FROM animation_editor_leases WHERE animation_id=? AND expires_at>? ORDER BY editor_id').all(doc.id, this.now()) : []
    for (const lease of leases) block('animation_manual_lease_active', 'editor', String(lease.editor_id), 'Save and close the manual editor before moving this animation to trash.', { kind: 'animation', id: doc.id })
    const links = this.has('creative_link') ? this.db.prepare("SELECT id,project_id,revision,value_json FROM creative_link WHERE json_extract(value_json,'$.unlinkedAt') IS NULL AND json_extract(value_json,'$.objectKind')='animation' AND json_extract(value_json,'$.objectId')=? ORDER BY id").all(doc.id) : []
    const projectIds = new Set(links.map(link => String(link.project_id)))
    for (const kind of ['work', 'operation', 'lease']) {
      if (!this.has(`creative_${kind}`)) continue
      for (const row of this.db.prepare(`SELECT id,project_id,revision,value_json FROM creative_${kind} ORDER BY id`).all()) {
        const value = parse(row.value_json), direct = kind === 'operation' ? operationContains(value, row.id, doc.id) : contains(value, doc.id), linked = projectIds.has(String(row.project_id))
        const reviewed = kind === 'operation' && direct ? this.humanReviewedOperation(row, value) : undefined
        if (reviewed) nativeFacts.push({ humanReviewedOperation: reviewed })
        const active = kind === 'lease' ? value.active === true && direct : kind === 'work' ? !terminal.has(String(value.state)) && direct : value.kind === 'effect_reconciliation_gate' ? value.active === true && (direct || linked) : !terminalOperation.has(String(value.phase ?? value.state)) && direct && !reviewed
        if (active) { nativeFacts.push(row); block(kind === 'lease' ? 'animation_manual_lease_active' : kind === 'work' ? 'animation_agent_write_active' : 'animation_operation_unreviewed', kind, String(row.id), 'An active or unreviewed operation references this animation.', animationAssistantBlockerTarget(this.db, row.project_id, value)) }
      }
    }
    // Native editable references are checked separately from immutable adopted media.
    for (const [table, columns] of [['storyboard_cells', ['value_json', 'draft_json']], ['director_scenes', ['content_json']], ['creative_document', ['value_json']]] as const) {
      if (!this.has(table)) continue
      for (const row of this.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()) if (columns.some(column => editableReference(parse(row[column]), doc.id))) {
        nativeFacts.push(row)
        const target: AnimationBlockerTarget | undefined = table === 'director_scenes' ? { kind: 'director', id: String(row.id) } : table === 'storyboard_cells' && typeof row.book_id === 'string' ? { kind: 'storyboard', id: row.book_id, ...(typeof row.row_id === 'string' ? { rowId: row.row_id } : {}) } : table === 'creative_document' ? animationAssistantBlockerTarget(this.db, row.project_id, parse(row.value_json), String(row.id)) : undefined
        block('animation_source_referenced', table, String(row.id), 'This native object still needs the editable animation source.', target)
      }
    }
    const versions = this.db.prepare('SELECT content_json FROM animation_versions WHERE animation_id=? ORDER BY revision').all(doc.id).map(row => parseAnimationContent(parse(row.content_json)))
    const retainedContentIds = [...new Set([...renders.flatMap(render => [render.contentId, ...render.snapshot.assets.map(asset => asset.contentId)]), ...versions.flatMap(version => version.assets.map(asset => asset.contentId))].filter((id): id is string => !!id))].sort()
    const versionCount = Number(this.db.prepare('SELECT count(*) AS n FROM animation_versions WHERE animation_id=?').get(doc.id)?.n ?? 0)
    const sourceBlockers = links.map(link => ({ code: 'animation_project_reference', kind: 'project', id: String(link.project_id), detail: 'Remove this explicit project association before permanently deleting its editable source.' }))
    return { animationId: doc.id, title: doc.content.title, revision: doc.revision, ...(doc.deletedAt ? { deletedAt: doc.deletedAt } : {}), impactFingerprint: workbenchFingerprint({ doc, renders, leases, links, nativeFacts, versionCount }), canTrash: blockers.length === 0, canPurge: !!doc.deletedAt && blockers.length === 0 && links.length === 0, blockers: [...blockers, ...sourceBlockers], projectLinks: links.map(link => ({ id: String(link.id), projectId: String(link.project_id) })), retainedRenders: renders.map(render => ({ id: render.id, state: render.state, ...(render.contentId ? { contentId: render.contentId } : {}), ...(render.entryId ? { entryId: render.entryId } : {}) })), retainedContentIds, versionCount }
  }
  lifecycle(action: 'trash' | 'restoreTrashed', input: AnimationRevisionRequest): AnimationDocument {
    return this.receipt(input.operationId, { action, input }, () => {
      const doc = this.document(input.animationId); this.expected(doc, input.expectedRevision)
      if (action === 'trash') { if (doc.deletedAt) throw new AnimationError('animation_already_trashed', 'This animation is already in trash.'); if (!this.impact(doc.id).canTrash) throw markAuthoritativePreflightRefusal(new AnimationError('animation_deletion_blocked', 'An active render, edit or unreviewed write prevents moving this animation to trash.'), 'animation') }
      else if (!doc.deletedAt) throw new AnimationError('animation_not_trashed', 'This animation is not in trash.')
      const at = this.now()
      // Lifecycle revisions are CAS versions too; preserve source version history.
      this.db.prepare('UPDATE animation_documents SET revision=revision+1,deleted_at=?,updated_at=? WHERE id=? AND revision=?').run(action === 'trash' ? at : null, at, doc.id, doc.revision)
      this.db.prepare('INSERT INTO animation_versions(animation_id,revision,content_json,created_at) VALUES(?,?,?,?)').run(doc.id, doc.revision + 1, canonicalWorkbenchJson(doc.content), at)
      for (const asset of doc.content.assets) this.db.prepare("INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('project',?,?,?) ON CONFLICT DO NOTHING").run(`animation:${doc.id}:${doc.revision + 1}`, asset.id, asset.contentId)
      return this.document(doc.id)
    })
  }
  purge(input: AnimationPurgeRequest): AnimationPurgeReceipt {
    if (input.confirmation !== 'PERMANENTLY_DELETE_ANIMATION' || !/^[a-f0-9]{64}$/u.test(input.impactFingerprint)) throw new AnimationError('animation_confirmation_required', 'Review the deletion impact and confirm permanent deletion.')
    return this.receipt(input.operationId, { action: 'purge', input }, () => {
      const impact = this.impact(input.animationId), doc = this.document(input.animationId); this.expected(doc, input.expectedRevision)
      if (impact.impactFingerprint !== input.impactFingerprint) throw new AnimationError('animation_impact_changed', 'The deletion impact changed. Review the current impact again.')
      if (!impact.canPurge) throw markAuthoritativePreflightRefusal(new AnimationError('animation_deletion_blocked', 'Only a trashed animation without active edits, renders or editable references can be permanently deleted.'), 'animation')
      const at = this.now()
      this.db.prepare('INSERT INTO animation_render_archives(id,animation_id,request_fingerprint,record_json,updated_at) SELECT id,animation_id,request_fingerprint,record_json,updated_at FROM animation_renders WHERE animation_id=?').run(doc.id)
      this.db.prepare('DELETE FROM animation_renders WHERE animation_id=?').run(doc.id)
      this.db.prepare('DELETE FROM animation_versions WHERE animation_id=?').run(doc.id)
      this.db.prepare('DELETE FROM animation_editor_leases WHERE animation_id=?').run(doc.id)
      this.db.prepare("DELETE FROM workbench_content_roots WHERE owner_kind='project' AND substr(owner_id,1,?)=?").run(`animation:${doc.id}:`.length, `animation:${doc.id}:`)
      this.db.prepare('DELETE FROM animation_documents WHERE id=? AND revision=?').run(doc.id, doc.revision)
      this.db.prepare('INSERT INTO animation_source_tombstones(animation_id,purged_at) VALUES(?,?)').run(doc.id, at)
      return { operationId: input.operationId, animationId: doc.id, revision: doc.revision, purgedAt: at, impactFingerprint: impact.impactFingerprint, retainedRenderIds: impact.retainedRenders.map(render => render.id), retainedContentIds: impact.retainedContentIds }
    })
  }
  receipt<T>(operationId: string, input: unknown, apply: () => T): T {
    animationIdentity(operationId)
    const fingerprint = workbenchFingerprint(input), existing = this.db.prepare('SELECT fingerprint,result_json FROM animation_receipts WHERE operation_id=?').get(operationId)
    if (existing) { if (existing.fingerprint !== fingerprint) throw new AnimationError('animation_operation_conflict', 'This operation identity has different input.'); const result = JSON.parse(String(existing.result_json)) as T; if (result && typeof result === 'object' && 'id' in result && 'content' in result && typeof result.id === 'string') this.assertNotPurged(result.id); return result }
    const result = apply(); this.db.prepare('INSERT INTO animation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(operationId, fingerprint, canonicalWorkbenchJson(result), this.now()); return result
  }
}
