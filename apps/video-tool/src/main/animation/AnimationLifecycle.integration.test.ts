import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AnimationCatalogPage, AnimationDeletionImpact, AnimationDocument, AnimationPurgeReceipt, AnimationRender } from '../../shared/animation/contracts'
import { createAnimationContent } from '../../shared/animation/model'
import { ANIMATION_SCHEMA_SQL, type AnimationStoreRequest } from './AnimationStore'
import { ANIMATION_LIFECYCLE_SQL } from './AnimationLifecycleSchema'
import { CREATIVE_SCHEMA_SQL } from '../creative/CreativeStore'
import { SqliteAnimationStore } from './SqliteAnimationStore'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { CreativeEffectGateService } from '../creative/CreativeEffectGate'
import { VideoToolDataStore } from '../videoToolDataStore'
import { schemaForNativeResult } from '../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../creative/tools/CreativeDomainToolContract'
import { authoritativePreflightProof } from '../persistence/AuthoritativePreflightRefusal'

const databases: DatabaseSync[] = []
const repositories: SqliteGenerationRepository[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })
afterEach(async () => { for (const repository of repositories.splice(0)) await repository.close() })
function fixture(filename = ':memory:') {
  const db = new DatabaseSync(filename); databases.push(db)
  db.exec(`PRAGMA foreign_keys=ON; CREATE TABLE workbench_managed_content(id TEXT PRIMARY KEY,content_hash TEXT,mime_type TEXT); CREATE TABLE workbench_content_roots(owner_kind TEXT,owner_id TEXT,reference_id TEXT,content_id TEXT,PRIMARY KEY(owner_kind,owner_id,reference_id)); ${CREATIVE_SCHEMA_SQL} ${ANIMATION_SCHEMA_SQL} ${ANIMATION_LIFECYCLE_SQL}`)
  let clock = '2026-11-09T00:00:00.000Z'
  const store = new SqliteAnimationStore(db, () => clock)
  const run = <T>(request: AnimationStoreRequest): T => { db.exec('BEGIN IMMEDIATE'); try { const result = store.execute(request) as T; const action=({listCatalog:'list_catalog',deletionImpact:'deletion_impact',restoreTrashed:'restore_trashed',setProjects:'set_projects'} as Record<string,string>)[request.type]??request.type;const schema=schemaForNativeResult(`animation_${action}`);if(schema&&result!==undefined)validateNativeDomainSchema(schema,result);db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } }
  const create = (id = 'animation-one', asset = false) => {
    const content = createAnimationContent(`Source ${id}`, 'title', key => `${id}-${key}`)
    if (asset) db.prepare('INSERT OR IGNORE INTO workbench_managed_content(id,content_hash,mime_type) VALUES(?,?,?)').run('shared.png', 'a'.repeat(64), 'image/png')
    return run<AnimationDocument>({ type: 'create', input: { operationId: `create-${id}`, animationId: id, content: { ...content, ...(asset ? { assets: [{ id: 'image-one', contentId: 'shared.png', sha256: 'a'.repeat(64), mimeType: 'image/png', name: 'Shared original' }] } : {}) } } })
  }
  const project = (id: string) => db.prepare('INSERT INTO creative_project(id,revision,value_json,created_at,updated_at) VALUES(?,1,?,?,?)').run(id, JSON.stringify({ title: id, lifecycle: 'active' }), clock, clock)
  const impact = (id: string) => run<AnimationDeletionImpact>({ type: 'deletionImpact', input: { animationId: id } })
  return { db, store, run, create, project, impact, tick: (at: string) => { clock = at } }
}

describe('animation catalog and source lifecycle through the SQLite authority', () => {
  it('excludes only completed Main dispatch receipt targets while retaining live input and unknown source claims', () => {
    const f = fixture(), doc = f.create('historical-progress-source'); f.project('project-a')
    const envelope = { version: 2, authority: 'Main', phase: 'dispatch', identity: { turnId: 'live-input' }, admission: { references: [] }, dispatch: { progress: { items: [{ id: 'old-create', kind: 'operation', state: 'completed', targetRefs: [{ kind: 'animation', id: doc.id }] }] } } }
    const value = { phase: 'executing', contextEnvelope: envelope }
    const put = (next: unknown) => f.db.prepare('INSERT INTO creative_operation(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,1,?,?,?) ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json').run('live-input', 'project-a', JSON.stringify(next), 'now', 'now')
    put(value)
    const before = f.db.prepare('SELECT * FROM creative_operation ORDER BY id').all()
    expect(f.impact(doc.id).canTrash).toBe(true)
    expect(f.db.prepare('SELECT * FROM creative_operation ORDER BY id').all()).toEqual(before)
    const blocked = [
      { ...value, context: [{ kind: 'object', objectKind: 'animation', id: doc.id }] },
      { ...value, frozenInput: { permissions: { context: [{ kind: 'animation', id: doc.id }] } } },
      { ...value, contextEnvelope: { ...envelope, admission: { references: [{ kind: 'animation', id: doc.id }] } } },
      { ...value, contextEnvelope: { ...envelope, authority: 'external' } },
      { ...value, contextEnvelope: { ...envelope, version: 1 } },
      { ...value, contextEnvelope: { ...envelope, identity: { turnId: 'another-input' } } },
      ...['executing', 'outcome_unknown', 'submission_unknown'].map(state => ({ ...value, contextEnvelope: { ...envelope, dispatch: { progress: { items: [{ kind: 'operation', state, targetRefs: [{ kind: 'animation', id: doc.id }] }] } } } })),
    ]
    for (const candidate of blocked) {
      put(candidate)
      expect(f.impact(doc.id).blockers).toContainEqual(expect.objectContaining({ id: 'live-input', code: 'animation_operation_unreviewed' }))
    }
    put(value)
    f.db.prepare('INSERT INTO creative_operation(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,1,?,?,?)').run('real-unknown', 'project-a', JSON.stringify({ phase: 'outcome_unknown', animationId: doc.id }), 'now', 'now')
    expect(f.impact(doc.id).blockers).toContainEqual(expect.objectContaining({ id: 'real-unknown', code: 'animation_operation_unreviewed' }))
  })
  it('proves deletion guard refusals before source, history or receipt mutation for both trash and purge', () => {
    const f = fixture(), doc = f.create('guard-source')
    f.run({ type: 'editorLease', input: { animationId: doc.id, editorId: 'human-editor', action: 'acquire' } })
    const assertRefusal = (request: AnimationStoreRequest) => {
      const before = ['animation_documents', 'animation_versions', 'animation_receipts', 'animation_editor_leases'].map(table => f.db.prepare(`SELECT * FROM ${table}`).all())
      let failure: unknown
      try { f.run(request) } catch (error) { failure = error }
      expect(authoritativePreflightProof(failure)).toEqual({ source: 'animation', code: 'animation_deletion_blocked' })
      expect(['animation_documents', 'animation_versions', 'animation_receipts', 'animation_editor_leases'].map(table => f.db.prepare(`SELECT * FROM ${table}`).all())).toEqual(before)
    }
    assertRefusal({ type: 'trash', input: { operationId: 'refused-trash', animationId: doc.id, expectedRevision: doc.revision } })
    const impact = f.impact(doc.id)
    assertRefusal({ type: 'purge', input: { operationId: 'refused-purge', animationId: doc.id, expectedRevision: doc.revision, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' } })
  })
  it('paginates beyond 500 with stable tie keys and read-only project/search filtering', () => {
    const f = fixture(); f.project('project-a')
    for (let i = 0; i < 537; i++) f.create(`animation-${String(i).padStart(4, '0')}`)
    const source = f.run<AnimationDocument>({ type: 'get', input: { animationId: 'animation-0001' } })
    f.run({ type: 'setProjects', input: { operationId: 'link-one', animationId: source.id, expectedRevision: source.revision, projectIds: ['project-a'] } })
    const before = f.db.prepare('SELECT * FROM creative_link ORDER BY id').all()
    for (const sort of ['updated', 'title'] as const) {
      let cursor: string | undefined; const ids: string[] = []
      do { const page = f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { limit: 73, sort, ...(cursor ? { cursor } : {}) } }); expect(page.total).toBe(537); expect(page.items.every(item => !('content' in item))).toBe(true); ids.push(...page.items.map(item => item.id)); cursor = page.nextCursor } while (cursor)
      expect(ids).toHaveLength(537); expect(new Set(ids).size).toBe(537)
    }
    expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { projectId: 'project-a' } }).items.map(item => item.id)).toEqual([source.id])
    expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { projectId: 'independent' } }).total).toBe(536)
    expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { search: '%' } }).total).toBe(0)
    expect(f.db.prepare('SELECT * FROM creative_link ORDER BY id').all()).toEqual(before)
    const page = f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { limit: 2 } })
    expect(() => f.run({ type: 'listCatalog', input: { search: 'changed', ...(page.nextCursor ? { cursor: page.nextCursor } : {}) } })).toThrow('Refresh')
  })
  it('uses separate receipt/CAS identities for rename, duplicate, trash, recycle restore and source version restore', () => {
    const f = fixture(), source = f.create('original', true)
    const rename = { type: 'rename' as const, input: { operationId: 'rename', animationId: source.id, expectedRevision: 1, title: 'Renamed' } }
    const renamed = f.run<AnimationDocument>(rename); expect(f.run(rename)).toEqual(renamed)
    expect(() => f.run({ ...rename, input: { ...rename.input, title: 'different' } })).toThrow('different input')
    const duplicate = { type: 'duplicate' as const, input: { operationId: 'copy', animationId: source.id, expectedRevision: renamed.revision } }
    const copied = f.run<AnimationDocument>(duplicate); expect(copied.id).not.toBe(source.id); expect(f.run(duplicate)).toEqual(copied); expect(copied.content.assets).toEqual(source.content.assets)
    expect(f.run({ type: 'renders', input: { animationId: copied.id } })).toEqual([])
    const trash = { type: 'trash' as const, input: { operationId: 'trash', animationId: source.id, expectedRevision: renamed.revision } }
    const trashed = f.run<AnimationDocument>(trash); expect(f.run(trash)).toEqual(trashed); expect(trashed.deletedAt).toBeTruthy()
    expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { trash: true } }).items.map(item => item.id)).toEqual([source.id])
    expect(() => f.run({ type: 'save', input: { operationId: 'write-to-trash', animationId: source.id, expectedRevision: trashed.revision, content: source.content } })).toThrow('unavailable')
    const restored = f.run<AnimationDocument>({ type: 'restoreTrashed', input: { operationId: 'restore-trash', animationId: source.id, expectedRevision: trashed.revision } })
    expect(restored.deletedAt).toBeUndefined(); expect(restored.content.title).toBe('Renamed')
    const oldSource = f.run<AnimationDocument>({ type: 'restore', input: { operationId: 'restore-version', animationId: source.id, expectedRevision: restored.revision, sourceRevision: 1 } })
    expect(oldSource.content).toEqual(source.content); expect(oldSource.revision).toBe(restored.revision + 1)
    expect(() => f.run({ type: 'rename', input: { ...rename.input, operationId: 'stale-human' } })).toThrow('changed')
  })
  it('restores a tombstoned association and keeps exactly one editable owner when projects change', () => {
    const f = fixture(), doc = f.create('association-source')
    for (const id of ['project-a', 'project-b', 'project-c']) f.project(id)
    const links = () => f.db.prepare("SELECT project_id,value_json FROM creative_link WHERE json_extract(value_json,'$.unlinkedAt') IS NULL AND json_extract(value_json,'$.objectId')=? ORDER BY project_id").all(doc.id).map(row => ({ projectId: String(row.project_id), ...JSON.parse(String(row.value_json)) as { relation: string; access: string } }))
    let current = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'initial-associations', animationId: doc.id, expectedRevision: 1, projectIds: ['project-b', 'project-a'] } })
    expect(links()).toMatchObject([{ projectId: 'project-a', relation: 'reference', access: 'read' }, { projectId: 'project-b', relation: 'owned', access: 'write' }])
    current = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'keep-owner', animationId: doc.id, expectedRevision: current.revision, projectIds: ['project-a', 'project-b', 'project-c'] } })
    expect(links().filter(link => link.relation === 'owned').map(link => link.projectId)).toEqual(['project-b'])
    current = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'promote-owner', animationId: doc.id, expectedRevision: current.revision, projectIds: ['project-c', 'project-a'] } })
    expect(links()).toMatchObject([{ projectId: 'project-a', relation: 'reference', access: 'read' }, { projectId: 'project-c', relation: 'owned', access: 'write' }])
    f.db.prepare("UPDATE creative_link SET value_json=json_set(value_json,'$.unlinkedAt',?) WHERE project_id=?").run('2026-11-09T00:10:00.000Z', 'project-a')
    expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { projectId: 'project-a' } }).total).toBe(0)
    current = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'relink-tombstone', animationId: doc.id, expectedRevision: current.revision, projectIds: ['project-c', 'project-a'] } })
    expect(links()).toHaveLength(2)
    expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { projectId: 'project-a' } }).items[0]?.projectIds).toEqual(['project-c', 'project-a'])
    f.run({ type: 'setProjects', input: { operationId: 'make-independent', animationId: doc.id, expectedRevision: current.revision, projectIds: [] } })
    expect(links()).toEqual([]); expect(f.run<AnimationCatalogPage>({ type: 'listCatalog', input: { projectId: 'independent' } }).items[0]?.id).toBe(doc.id)
  })
  it('blocks deletion and Agent saves during a manual lease, preserves owner saves and safely expires/restarts leases', () => {
    const f = fixture(), doc = f.create()
    f.run({ type: 'editorLease', input: { animationId: doc.id, editorId: 'manual-editor', action: 'acquire' } })
    expect(f.impact(doc.id).canTrash).toBe(false)
    expect(() => f.run({ type: 'trash', input: { operationId: 'delete-race', animationId: doc.id, expectedRevision: 1 } })).toThrow('active render, edit')
    expect(() => f.run({ type: 'save', input: { operationId: 'agent-race', animationId: doc.id, expectedRevision: 1, content: { ...doc.content, title: 'Agent' } } })).toThrow('manual editing')
    const manual = f.run<AnimationDocument>({ type: 'save', input: { operationId: 'manual-save', animationId: doc.id, expectedRevision: 1, editorId: 'manual-editor', content: { ...doc.content, title: 'Human' } } })
    expect(manual.content.title).toBe('Human')
    f.run({ type: 'editorLease', input: { animationId: doc.id, editorId: 'someone-else', action: 'release' } }); expect(f.impact(doc.id).canTrash).toBe(false)
    f.tick('2026-11-09T00:01:00.000Z'); expect(f.impact(doc.id).canTrash).toBe(true)
    f.run({ type: 'editorLease', input: { animationId: doc.id, editorId: 'manual-editor', action: 'acquire' } }); f.run({ type: 'recover', input: {} }); expect(f.impact(doc.id).canTrash).toBe(true)
  })
  it('does not block source deletion for an admitted input that failed before submission while preserving unknown-write protection', () => {
    const f = fixture(), doc = f.create('referenced-before-submit'); f.project('project-a')
    const context = [{ kind: 'object', objectKind: 'animation', id: doc.id, revision: doc.revision }]
    const value = { phase: 'failed_before_submit', sessionId: 'session-a', inputId: 'msg_before_submit', text: 'Continue the selected animation', context, frozenInput: { permissions: { projectId: 'project-a', context } } }
    f.db.prepare('INSERT INTO creative_operation(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,1,?,?,?)').run('before-submit', 'project-a', JSON.stringify(value), 'now', 'now')
    expect(f.impact(doc.id).canTrash).toBe(true)
    const trashed = f.run<AnimationDocument>({ type: 'trash', input: { operationId: 'trash-after-known-pre-submit-failure', animationId: doc.id, expectedRevision: doc.revision } })
    const reviewed = f.impact(doc.id); expect(reviewed.canPurge).toBe(true)
    const purge = { type: 'purge' as const, input: { operationId: 'purge-after-known-pre-submit-failure', animationId: doc.id, expectedRevision: trashed.revision, impactFingerprint: reviewed.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' as const } }
    for (const phase of ['submission_unknown', 'reconciliation_required', 'executing']) {
      f.db.prepare('UPDATE creative_operation SET value_json=? WHERE id=?').run(JSON.stringify({ ...value, phase }), 'before-submit')
      const blocked = f.impact(doc.id)
      expect(blocked.canPurge).toBe(false)
      expect(blocked.blockers).toContainEqual(expect.objectContaining({ code: 'animation_operation_unreviewed', id: 'before-submit' }))
      expect(() => f.run(purge)).toThrow('impact changed')
    }
    f.db.prepare('UPDATE creative_operation SET value_json=? WHERE id=?').run(JSON.stringify(value), 'before-submit')
    expect(f.impact(doc.id).canPurge).toBe(true)
    expect(f.run<AnimationPurgeReceipt>(purge).animationId).toBe(doc.id)
  })
  it('recognizes only exact durable human reconciliation and preserves unknown receipts through later gate cycles', async () => {
    const parent = resolve('../../tmp/creative-assistant-ux-2026-11-09/animation-human-reconciliation'); await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'run-')), repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); repositories.push(repository)
    const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json'))), gates = new CreativeEffectGateService(projects)
    const created = await projects.createProject({ operationId: 'review-project', title: 'Animation reconciliation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const other = await projects.createProject({ operationId: 'review-other-project', title: 'Other project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const sibling = await projects.createSession({ operationId: 'review-sibling-session', projectId: created.projectId, title: 'Other conversation' }) as { sessionId: string }
    for (const id of ['review-worker-a', 'review-worker-b']) await projects.commit(`create-${id}`, {}, [{ kind: 'work', id, projectId: created.projectId, expectedRevision: 0, value: { sessionId: created.sessionId, state: 'succeeded' } }], null)
    const run = <T>(input: AnimationStoreRequest) => repository.workbench({ type: 'animationCall', input }) as Promise<T>
    const doc = await run<AnimationDocument>({ type: 'create', input: { operationId: 'review-source-create', animationId: 'review-source', content: createAnimationContent('Review source', 'title', key => `review-${key}`) } })
    const context = [{ kind: 'object', objectKind: 'animation', id: doc.id, revision: doc.revision }], scope = { ...created, workItemId: 'review-worker-a', operationId: 'unknown-animation-write' }
    const unknownValue = { phase: 'reconciliation_required', scope, context, frozenInput: { permissions: { projectId: created.projectId, context } } }
    await projects.commit('record-unknown-animation-write', {}, [{ kind: 'operation', id: scope.operationId, projectId: created.projectId, expectedRevision: 0, value: unknownValue }], null)
    const original = await projects.get('operation', scope.operationId), impact = () => run<AnimationDeletionImpact>({ type: 'deletionImpact', input: { animationId: doc.id } })
    expect((await impact()).canTrash).toBe(false)
    await projects.commit('record-unproven-release-json', {}, [{ kind: 'operation', id: 'unproven-release-json', projectId: created.projectId, expectedRevision: 0, value: { kind: 'effect_reconciliation_gate', level: 'work', targetId: scope.workItemId, active: false, unknownEffects: [], lastRelease: { operationId: 'no-real-human-receipt', reason: 'Only JSON, no actual human release', effectOperationIds: [scope.operationId] } } }], null)
    expect((await impact()).canTrash).toBe(false)
    const release = async (owner: { projectId: string; sessionId: string; workItemId?: string }, operationId: string) => {
      await gates.recordUnknown({ scope: { ...owner, operationId: scope.operationId }, tool: 'animation_save', reason: 'response_lost' })
      const gate = (await gates.list(owner.projectId)).find(item => item.value.targetId === (owner.workItemId ?? owner.sessionId))!
      await gates.releaseFromHuman({ operationId, projectId: owner.projectId, gateId: gate.id, expectedRevision: gate.revision, reason: '  Inspected the persisted source and receipt; permit future work.  ' })
    }
    await release(other, 'human-reviewed-other-project'); expect((await impact()).canTrash).toBe(false)
    await release({ projectId: created.projectId, sessionId: sibling.sessionId }, 'human-reviewed-other-session'); expect((await impact()).canTrash).toBe(false)
    await release({ ...created, workItemId: 'review-worker-b' }, 'human-reviewed-other-worker'); expect((await impact()).canTrash).toBe(false)
    await gates.recordUnknown({ scope, tool: 'animation_save', reason: 'response_lost' })
    expect((await impact()).canTrash).toBe(false)
    const gate = (await gates.list(created.projectId)).find(item => item.value.targetId === scope.workItemId)!
    await gates.releaseFromHuman({ operationId: 'human-reviewed-exact-original', projectId: created.projectId, gateId: gate.id, expectedRevision: gate.revision, reason: '  Inspected the original animation revision and explicitly reconciled it.  ' })
    expect((await impact()).canTrash).toBe(true)
    expect(await projects.get('operation', scope.operationId)).toEqual(original)
    await gates.recordUnknown({ scope: { ...scope, operationId: 'next-unreviewed-write' }, tool: 'animation_save', reason: 'outcome_unknown' })
    expect((await impact()).canTrash).toBe(false)
    const nextGate = (await gates.list(created.projectId)).find(item => item.id === gate.id)!
    await gates.releaseFromHuman({ operationId: 'human-reviewed-next-original', projectId: created.projectId, gateId: nextGate.id, expectedRevision: nextGate.revision, reason: 'Checked the later operation too.' })
    expect((await impact()).canTrash).toBe(true)
    expect(await projects.get('operation', scope.operationId)).toEqual(original)
    const trashed = await run<AnimationDocument>({ type: 'trash', input: { operationId: 'trash-reviewed-source', animationId: doc.id, expectedRevision: doc.revision } }), checked = await impact()
    expect(checked.canPurge).toBe(true)
    expect((await run<AnimationPurgeReceipt>({ type: 'purge', input: { operationId: 'purge-reviewed-source', animationId: doc.id, expectedRevision: trashed.revision, impactFingerprint: checked.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' } })).animationId).toBe(doc.id)
    expect(await projects.get('operation', scope.operationId)).toEqual(original)
  })
  it('rechecks renders, project/native references and unknown writes and keeps accepted originals after source purge', () => {
    const f = fixture(), doc = f.create('render-source', true), shared = f.create('shared-source', true)
    f.project('project-a')
    const makeRender = (state: AnimationRender['state']): AnimationRender => ({ id: 'accepted-render', animationId: doc.id, sourceRevision: 1, sourceHash: 'hash', environment: 'fixture', format: 'mp4', snapshot: doc.content, state, completedFrames: 0, totalFrames: 90, createdAt: '2026-11-09', updatedAt: '2026-11-09', ...(state === 'succeeded' ? { contentId: 'adopted.mp4', entryId: 'library-output' } : {}) })
    f.run({ type: 'renderPut', input: { requestFingerprint: 'render', render: makeRender('queued') } }); expect(f.impact(doc.id).canTrash).toBe(false)
    f.run({ type: 'renderPut', input: { requestFingerprint: 'render', render: makeRender('succeeded') } })
    const linked = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'link', animationId: doc.id, expectedRevision: 1, projectIds: ['project-a'] } })
    const trashed = f.run<AnimationDocument>({ type: 'trash', input: { operationId: 'trash', animationId: doc.id, expectedRevision: linked.revision } })
    expect(f.impact(doc.id).canPurge).toBe(false)
    const unlinked = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'unlink', animationId: doc.id, expectedRevision: trashed.revision, projectIds: [] } })
    const checked = f.impact(doc.id); expect(checked.canPurge).toBe(true)
    f.db.prepare('INSERT INTO creative_operation(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,NULL,1,?,?,?)').run('unknown', JSON.stringify({ animationId: doc.id, phase: 'outcome_unknown' }), 'now', 'now')
    expect(() => f.run({ type: 'purge', input: { operationId: 'purge-stale', animationId: doc.id, expectedRevision: unlinked.revision, impactFingerprint: checked.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' } })).toThrow('impact changed')
    f.db.prepare('DELETE FROM creative_operation WHERE id=?').run('unknown')
    f.db.exec('CREATE TABLE storyboard_cells(id TEXT PRIMARY KEY,value_json TEXT,draft_json TEXT)')
    f.db.prepare('INSERT INTO storyboard_cells VALUES(?,?,?)').run('editable-source', JSON.stringify({ kind: 'animation', animationId: doc.id }), '{}')
    expect(f.impact(doc.id).canPurge).toBe(false)
    f.db.prepare('UPDATE storyboard_cells SET value_json=?').run(JSON.stringify({ animationId: doc.id, renderId: 'accepted-render', contentId: 'adopted.mp4' }))
    const final = f.impact(doc.id), purge = { type: 'purge' as const, input: { operationId: 'purge-final', animationId: doc.id, expectedRevision: unlinked.revision, impactFingerprint: final.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' as const } }
    const receipt = f.run<AnimationPurgeReceipt>(purge); expect(f.run(purge)).toEqual(receipt); expect(receipt.retainedRenderIds).toEqual(['accepted-render']); expect(receipt.retainedContentIds).toContain('shared.png')
    expect(f.run({ type: 'get', input: { animationId: doc.id } })).toBeUndefined()
    expect(f.run({ type: 'renderGet', input: { renderId: 'accepted-render' } })).toMatchObject({ state: 'succeeded', contentId: 'adopted.mp4', snapshot: doc.content })
    expect(f.run({ type: 'get', input: { animationId: shared.id } })).toEqual(shared)
    expect(f.db.prepare('SELECT id FROM workbench_managed_content WHERE id=?').get('shared.png')).toBeTruthy()
    expect(f.db.prepare('SELECT count(*) AS n FROM workbench_content_roots WHERE owner_id=?').get('animation-render:accepted-render')?.n).toBe(1)
    expect(() => f.create(doc.id)).toThrow('permanently deleted')
  })
  it('resolves blockers to exact native owners and their original conversation without resuming or reconciling a write', () => {
    const f = fixture(), doc = f.create('navigation-source'); f.project('project-a'); f.project('project-b')
    const put = (kind: string, id: string, projectId: string, value: unknown) => f.db.prepare(`INSERT INTO creative_${kind}(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,1,?,?,?)`).run(id, projectId, JSON.stringify(value), 'now', 'now')
    put('session', 'session-a', 'project-a', { role: 'primary', title: 'Original conversation', messages: [] })
    put('session', 'session-b', 'project-b', { role: 'primary', title: 'Other project', messages: [] })
    put('work', 'work-a', 'project-a', { sessionId: 'session-a', state: 'running', targetRefs: [doc.id] })
    put('operation', 'unknown-a', 'project-a', { phase: 'outcome_unknown', animationId: doc.id, scope: { sessionId: 'session-a' } })
    put('document', 'document-a', 'project-a', { animationId: doc.id, sourceWorkItemId: 'work-a', text: 'Editable source reference' })
    put('document', 'document-direct', 'project-a', { animationId: doc.id, sourceSessionId: 'session-a', text: 'Primary conversation source reference' })
    f.db.exec('CREATE TABLE storyboard_cells(id TEXT PRIMARY KEY,book_id TEXT,row_id TEXT,value_json TEXT,draft_json TEXT); CREATE TABLE director_scenes(id TEXT PRIMARY KEY,content_json TEXT)')
    f.db.prepare('INSERT INTO storyboard_cells VALUES(?,?,?,?,?)').run('exact-cell', 'exact-book', 'exact-row', '{}', JSON.stringify({ kind: 'animation', id: doc.id }))
    f.db.prepare('INSERT INTO director_scenes VALUES(?,?)').run('exact-scene', JSON.stringify({ animationId: doc.id }))
    const operations = f.db.prepare('SELECT * FROM creative_operation ORDER BY id').all(), work = f.db.prepare('SELECT * FROM creative_work ORDER BY id').all()
    const impact = f.impact(doc.id), targets = new Map(impact.blockers.map(blocker => [blocker.id, blocker.target]))
    expect(targets.get('unknown-a')).toEqual({ kind: 'assistant', projectId: 'project-a', sessionId: 'session-a' })
    expect(targets.get('work-a')).toEqual({ kind: 'assistant', projectId: 'project-a', sessionId: 'session-a' })
    expect(targets.get('document-a')).toEqual({ kind: 'assistant', projectId: 'project-a', sessionId: 'session-a', documentId: 'document-a' })
    expect(targets.get('document-direct')).toEqual({ kind: 'assistant', projectId: 'project-a', sessionId: 'session-a', documentId: 'document-direct' })
    expect(targets.get('exact-cell')).toEqual({ kind: 'storyboard', id: 'exact-book', rowId: 'exact-row' })
    expect(targets.get('exact-scene')).toEqual({ kind: 'director', id: 'exact-scene' })
    expect(impact.canTrash).toBe(false)
    expect(f.db.prepare('SELECT * FROM creative_operation ORDER BY id').all()).toEqual(operations)
    expect(f.db.prepare('SELECT * FROM creative_work ORDER BY id').all()).toEqual(work)
    f.db.prepare('UPDATE creative_operation SET value_json=? WHERE id=?').run(JSON.stringify({ phase: 'outcome_unknown', animationId: doc.id, scope: { sessionId: 'session-b' } }), 'unknown-a')
    expect(f.impact(doc.id).blockers.find(blocker => blocker.id === 'unknown-a')?.target).toEqual({ kind: 'assistant', projectId: 'project-a' })
  })
  it('requires explicit review of an interrupted local render before deletion and never restarts it', () => {
    const f = fixture(), doc = f.create(), render: AnimationRender = { id: 'interrupted-render', animationId: doc.id, sourceRevision: 1, sourceHash: 'hash', environment: 'fixture', format: 'png', snapshot: doc.content, state: 'queued', completedFrames: 0, totalFrames: 1, createdAt: '2026-11-09', updatedAt: '2026-11-09' }
    f.run({ type: 'renderPut', input: { requestFingerprint: 'interrupted', render } })
    f.run({ type: 'recover', input: {} })
    const interrupted = f.run<AnimationRender>({ type: 'renderGet', input: { renderId: render.id } })
    expect(interrupted.state).toBe('interrupted'); expect(f.impact(doc.id).canTrash).toBe(false)
    expect(() => f.run({ type: 'renderPut', input: { requestFingerprint: 'interrupted', render: { ...interrupted, state: 'rendering' } } })).toThrow('cannot be restarted')
    const review = { type: 'reviewInterrupted' as const, input: { renderId: render.id, expectedUpdatedAt: interrupted.updatedAt } }
    const reviewed = f.run<AnimationRender>(review)
    expect(reviewed.state).toBe('cancelled'); expect(reviewed.error).toBe('animation_interrupted_reviewed'); expect(f.run(review)).toEqual(reviewed)
    expect(f.impact(doc.id).canTrash).toBe(true); expect(f.run({ type: 'get', input: { animationId: doc.id } })).toEqual(doc)
  })
  it('persists trash, exact content history and project associations across an actual SQLite close/reopen', async () => {
    const parent = resolve('../../tmp/creative-assistant-ux-2026-11-09/animation-restart'); await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'run-')), file = join(directory, 'animation.sqlite'), f = fixture(file), doc = f.create('restart-source', true)
    f.project('project-a')
    const linked = f.run<AnimationDocument>({ type: 'setProjects', input: { operationId: 'link', animationId: doc.id, expectedRevision: 1, projectIds: ['project-a'] } })
    const trashed = f.run<AnimationDocument>({ type: 'trash', input: { operationId: 'trash', animationId: doc.id, expectedRevision: linked.revision } })
    f.db.close(); databases.splice(databases.indexOf(f.db), 1)
    const reopened = new DatabaseSync(file); databases.push(reopened); const store = new SqliteAnimationStore(reopened, () => '2026-11-09T01:00:00.000Z')
    const page = store.execute({ type: 'listCatalog', input: { trash: true, projectId: 'project-a' } }) as AnimationCatalogPage
    expect(page.items).toHaveLength(1); expect(page.items[0]).toMatchObject({ id: doc.id, revision: trashed.revision, projectIds: ['project-a'] })
    expect(store.execute({ type: 'get', input: { animationId: doc.id } })).toEqual(trashed)
    const restored = store.execute({ type: 'restoreTrashed', input: { operationId: 'restore-after-restart', animationId: doc.id, expectedRevision: trashed.revision } }) as AnimationDocument
    expect(restored.content).toEqual(doc.content); expect(restored.deletedAt).toBeUndefined()
    expect(store.execute({ type: 'versions', input: { animationId: doc.id } })).toHaveLength(4)
    expect(store.execute({ type: 'listCatalog', input: { trash: true } })).toMatchObject({ items: [], total: 0 })
  })
})
