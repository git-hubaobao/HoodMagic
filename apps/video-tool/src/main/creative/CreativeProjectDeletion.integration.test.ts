import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import type { CreativeEntityKind } from '../../shared/creative/contracts'
import type { CreativeProjectDeletionRequest } from '../../shared/creative/projectDeletion'
import { createAnimationContent } from '../../shared/animation/model'
import type { AnimationRender } from '../../shared/animation/contracts'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeProjectDeletionService } from './CreativeProjectDeletionService'

const repositories: SqliteGenerationRepository[] = [], databases: DatabaseSync[] = [], proof: Record<string, unknown>[] = []
afterEach(async () => { for (const db of databases.splice(0)) db.close(); for (const repo of repositories.splice(0)) await repo.close() })
afterAll(async () => { const output = path.resolve('../../output/creative-harness'); await mkdir(output, { recursive: true }); await writeFile(path.join(output, 'project-deletion-proof.json'), JSON.stringify({ evidenceClass: 'Production Main deletion service + actual migrated SQLite serialized transactions + native JSON tasks, editable Canvas file, Chat text history, director/storyboard/animation documents and original directory. Injected local persistence faults; no Electron UI, real model or paid provider call.', paidRequests: 0, cases: proof }, null, 2)) })

async function fixture() {
  const parent = path.resolve('../../tmp/creative-harness/project-deletion'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(root, 'generation.sqlite')
  const repo = new SqliteGenerationRepository(databasePath); repositories.push(repo)
  const data = new VideoToolDataStore(path.join(root, 'data.json')); await data.read()
  const projects = new CreativeProjectService(repo, data), deletion = new CreativeProjectDeletionService({ store: repo })
  const created = await projects.createProject({ operationId: 'create-project', title: '待删除协作项目', creationMode: 'mixed' }) as { projectId: string; sessionId: string; workspaceId: string }
  const other = await projects.createProject({ operationId: 'other-project', title: 'Retained project', creationMode: 'mixed' }) as { projectId: string }
  const chat = await projects.createTask({ operationId: 'create-chat', projectId: created.projectId, kind: 'chat', title: 'Retain Chat' }) as { taskId: string; workspaceItemId: string }
  const canvas = await projects.createTask({ operationId: 'create-canvas', projectId: created.projectId, kind: 'canvas', title: 'Retain Canvas' }) as { taskId: string; workspaceItemId: string }
  const db = new DatabaseSync(databasePath); databases.push(db)
  const put = async (kind: CreativeEntityKind, id: string, value: Record<string, unknown>, projectId = created.projectId) => {
    const previous = await projects.get(kind, id)
    return projects.commit(`put-${id}:${previous?.revision ?? 0}`, { kind, id, value }, [{ kind, id, projectId, expectedRevision: previous?.revision ?? 0, value }], { id })
  }
  const trash = async () => { const project = await projects.requireProject(created.projectId, false); await projects.updateProject({ operationId: `trash-${project.revision}`, projectId: project.id, expectedRevision: project.revision, lifecycle: 'trashed' }) }
  const request = async (operationId = 'delete-project'): Promise<CreativeProjectDeletionRequest> => { const impact = await deletion.impact(created.projectId); return { operationId, projectId: created.projectId, expectedProjectRevision: impact.projectRevision, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_PROJECT' } }
  return { root, databasePath, repo, data, db, projects, deletion, created, other, chat, canvas, put, trash, request }
}

describe('human-only project permanent deletion with retained native content', () => {
  it('deletes collaboration context atomically, detaches exact task identities and preserves original native/domain content', async () => {
    const f = await fixture(), { projectId, sessionId } = f.created
    await f.projects.appendMessage(sessionId, { id: 'secret-context', role: 'user', text: 'Private parent conversation to remove' }, 'parent-message')
    await f.put('document', 'context-document', { title: 'Private context', text: 'Context body to remove' })
    const originalDirectory = path.join(f.root, 'user-original-directory'), original = path.join(originalDirectory, 'untouched.txt'); await mkdir(originalDirectory); await writeFile(original, 'user original is never deleted')
    await f.put('settings', 'directory-grant-test', { kind: 'directory_grant', active: true, directory: originalDirectory, name: 'originals' })
    await f.repo.workbench({ type: 'creativeCommit', input: { operationId: 'global-extension', fingerprint: 'fixture-global', mutations: [{ kind: 'extension', id: 'retained-extension', expectedRevision: 0, value: { projectIds: [projectId, f.other.projectId], name: 'Retained installation', enabled: true } }], result: null } })
    await f.repo.workbench({ type: 'creativeCommit', input: { operationId: 'unrelated-native-receipt', fingerprint: 'unrelated-native', mutations: [], result: { workspaceItemId: f.chat.workspaceItemId, nativeReceipt: 'Retain this domain identity receipt' } } })
    const chat = await f.repo.workbench({ type: 'chatTextWrite', input: { operationId: 'native-text-1', workspaceItemId: f.chat.workspaceItemId, messageId: 'native-message', expectedRevision: 0, role: 'assistant', text: 'Original native text' } })
    await f.repo.workbench({ type: 'chatTextWrite', input: { operationId: 'native-text-2', workspaceItemId: f.chat.workspaceItemId, messageId: chat.id, expectedRevision: chat.revision, role: 'assistant', text: 'Human edited native text' } })
    const versions = await f.repo.workbench({ type: 'chatTextVersions', input: { workspaceItemId: f.chat.workspaceItemId, messageId: chat.id } })
    const workflows = new WorkflowRepository({ dataDirectory: f.root, assertProjectExists: id => f.data.assertExistingWorkflowOwner(id) })
    const workflow = await workflows.getPrimaryWorkflow(f.canvas.workspaceItemId, (owner, at) => ({ ...createCanvasPrimaryWorkflow(owner, at), name: 'Human editable preserved Canvas' }))
    const director = await new DirectorSceneService(f.repo, () => {}).create({ operationId: 'domain-director', title: 'Retained director scene' })
    const storyboard = await f.repo.workbench({ type: 'createStoryboardBook', input: { commandId: 'domain-storyboard', title: 'Retained storyboard' } })
    const animation = await f.repo.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'domain-animation', animationId: 'retained-animation', content: createAnimationContent('Retained animation', 'title', key => `animation-${key}`) } } })
    for (const [kind, id] of [['director_scene', director.id], ['storyboard', storyboard.book.bookId], ['animation', 'retained-animation']] as const) await f.put('link', `link-${kind}`, { objectKind: kind, objectId: id, relation: 'owned' })
    const nativeBefore = await f.data.read(); await f.trash()
    const impact = await f.deletion.impact(projectId); expect(impact.canDelete).toBe(true); expect(impact.detachedTasks).toHaveLength(2); expect(impact.retainedObjects).toHaveLength(3); expect(impact.counts.revokedExtensionScopes).toBe(1)
    const input = await f.request(), receipt = await f.deletion.delete(input)
    expect(receipt).toMatchObject({ deleted: true, projectId }); expect(await f.projects.get('project', projectId)).toBeUndefined()
    for (const kind of ['workspace', 'session', 'document', 'work', 'link', 'operation', 'lease', 'settings'] as const) expect(await f.projects.list(kind, projectId)).toHaveLength(0)
    expect(await f.repo.workbench({ type: 'creativeEvents', input: { projectId } })).toHaveLength(0)
    for (const task of [f.chat, f.canvas]) { const relation = await f.projects.get('task', task.taskId); expect(relation).toMatchObject({ id: task.taskId, revision: 3, value: { workspaceItemId: task.workspaceItemId, phase: 'committed' } }); expect(relation?.projectId).toBeUndefined() }
    expect(await f.data.read()).toEqual(nativeBefore); expect(await workflows.getWorkflow(workflow.id)).toEqual(workflow)
    expect(await f.repo.workbench({ type: 'chatTextVersions', input: { workspaceItemId: f.chat.workspaceItemId, messageId: chat.id } })).toEqual(versions)
    expect(await f.repo.workbench({ type: 'getDirectorScene', input: { sceneId: director.id } })).toEqual(director)
    expect(await f.repo.workbench({ type: 'getStoryboardBook', input: { bookId: storyboard.book.bookId } })).toEqual(storyboard)
    expect(await f.repo.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId: 'retained-animation' } } })).toEqual(animation)
    expect(await readFile(original, 'utf8')).toBe('user original is never deleted')
    expect((await f.projects.get('extension', 'retained-extension'))?.value.projectIds).toEqual([f.other.projectId])
    const receipts = f.db.prepare('SELECT result_json FROM creative_receipts').all().map(row => String(row.result_json)).join('\n')
    expect(receipts).not.toContain('Private parent conversation'); expect(receipts).not.toContain('Context body to remove'); expect(receipts).not.toContain(originalDirectory)
    expect(receipts).toContain('Retain this domain identity receipt')
    expect(await f.deletion.delete(input)).toEqual(receipt)
    proof.push({ id: 'permanent-delete-retains-native', status: 'Passed', actualSqliteTransaction: true, sameTaskIdentitiesDetached: true, nativeJsonAndWorkflowAndChatVersionsPreserved: true, directorStoryboardAnimationPreserved: true, originalDirectoryPreserved: true, contextAndEventsRemoved: true, extensionAuthorizationRevoked: true, exactReplay: true })
  })

  it('requires trash, explicit confirmation and exact project revision and impact, then rejects an intervening context write', async () => {
    const f = await fixture(); expect((await f.deletion.impact(f.created.projectId)).blockers.map(b => b.code)).toContain('project_not_trashed')
    await expect(f.deletion.delete(await f.request())).rejects.toThrow('blocked')
    await f.trash(); const input = await f.request()
    await expect(f.deletion.delete({ ...input, confirmation: 'wrong' as never })).rejects.toThrow('confirmation')
    await expect(f.deletion.delete({ ...input, expectedProjectRevision: 1 })).rejects.toThrow('project changed')
    await f.put('document', 'human-late-edit', { text: 'Saved after preview' })
    await expect(f.deletion.delete(input)).rejects.toThrow('impact changed')
    expect((await f.projects.get('document', 'human-late-edit'))?.value.text).toBe('Saved after preview')
    proof.push({ id: 'explicit-current-impact', status: 'Passed', activeProjectBlocked: true, missingConfirmationBlocked: true, revisionConflict: true, transactionRecomputesContentFingerprint: true })
  })

  const blockers: readonly [CreativeEntityKind, string, Record<string, unknown>][] = [
    ['continuation', 'continuation_unreviewed', { sessionId: 'session', sourceOperationId: 'source', stepId: 'adopt', state: 'waiting_native' }],
    ['continuation', 'continuation_unreviewed', { sessionId: 'session', sourceOperationId: 'source', stepId: 'adopt', state: 'reconciliation_required' }],
    ['continuation', 'continuation_unreviewed', { sessionId: 'session', sourceOperationId: 'source', stepId: 'adopt', state: 'paused' }],
    ['operation', 'operation_unreviewed', { phase: 'reconciliation_required' }], ['operation', 'effect_gate_unreviewed', { kind: 'effect_reconciliation_gate', active: true, unknownEffects: [{ operationId: 'lost' }] }], ['operation', 'scheduler_unreviewed', { snapshot: { works: [], budgets: { media: { reservations: ['unsettled'] } } } }],
    ['work', 'agent_work_unreviewed', { state: 'paused' }], ['work', 'agent_work_unreviewed', { state: 'succeeded', reviewRequired: true }], ['lease', 'manual_lease_active', { active: true, actor: 'human' }], ['document', 'human_decision_unreviewed', { kind: 'decision', status: 'pending' }], ['document', 'human_decision_unreviewed', { kind: 'decision', status: 'answered', reviewRequired: true }],
    ['task', 'task_creation_unreviewed', { workspaceItemId: 'new-pending-native', taskKind: 'chat', operationId: 'prepared-operation', phase: 'prepared' }],
  ]
  it('removes completed continuation and observation context in the same reviewed deletion while preserving other projects', async () => {
    const f = await fixture()
    await f.put('continuation', 'done-followup', { sessionId: f.created.sessionId, sourceOperationId: 'source-op', stepId: 'adopt', state: 'completed' })
    await f.put('observation', 'observed-original', { contentId: 'retained-native-original', sourceRevision: 4 })
    await f.put('observation', 'other-project-observation', { contentId: 'another-original' }, f.other.projectId)
    await f.trash()
    const impact = await f.deletion.impact(f.created.projectId)
    expect(impact).toMatchObject({ canDelete: true, counts: { continuations: 1, observations: 1 } })
    const before = await f.request('delete-with-native-context')
    await f.put('observation', 'late-observation', { contentId: 'same-original', sourceRevision: 5 })
    await expect(f.deletion.delete(before)).rejects.toMatchObject({ code: 'project_deletion_impact_conflict' })
    await f.deletion.delete(await f.request('delete-with-current-native-context'))
    expect(await f.projects.get('continuation', 'done-followup')).toBeUndefined()
    expect(await f.projects.get('observation', 'observed-original')).toBeUndefined()
    expect(await f.projects.get('observation', 'late-observation')).toBeUndefined()
    expect(await f.projects.get('observation', 'other-project-observation')).toBeDefined()
  })
  it.each(blockers)('blocks %s %s rather than discarding unreviewed execution', async (kind, code, value) => {
    const f = await fixture(); await f.put(kind, 'blocking-record', value); await f.trash()
    const impact = await f.deletion.impact(f.created.projectId); expect(impact.blockers.map(blocker => blocker.code)).toContain(code)
    await expect(f.deletion.delete(await f.request())).rejects.toThrow('blocked'); expect(await f.projects.get('project', f.created.projectId)).toBeDefined()
    proof.push({ id: code, value, status: 'Passed' })
  })

  it('blocks other-project references to owned objects and native external activity', async () => {
    const f = await fixture(); await f.repo.workbench({type:'animationCall',input:{type:'create',input:{animationId:'shared-animation',operationId:'shared-animation-create',content:createAnimationContent('Shared animation','title',key=>`shared-${key}`)}}}); await f.put('link', 'owned-animation', { objectKind: 'animation', objectId: 'shared-animation', relation: 'owned' }); await f.put('link', 'external-reference', { objectKind: 'animation', objectId: 'shared-animation', relation: 'reference' }, f.other.projectId); await f.trash()
    expect((await f.deletion.impact(f.created.projectId)).blockers.map(b => b.code)).toContain('owned_object_referenced')
    const guarded = new CreativeProjectDeletionService({ store: f.repo, hasActiveTask: async id => id === f.chat.workspaceItemId })
    expect((await guarded.impact(f.created.projectId)).blockers.map(b => b.code)).toContain('active_native_task')
    await expect(guarded.delete(await f.request())).rejects.toThrow('native task is active')
    proof.push({ id: 'external-reference-and-native-active', status: 'Passed' })
  })

  it('detects active/unknown native generation inside the transaction and retains completed history', async () => {
    const f = await fixture(), workflowId = `workflow-${f.canvas.workspaceItemId}-primary`
    const accepted = createAcceptedGenerationRun({ type: 'start_generation', commandId: 'native-generation', workflowId, nodeId: 'native-node', mediaKind: 'text', inputSnapshot: { prompt: 'local fixture only' }, configurationSnapshot: { model: 'fixture' }, submittedBy: 'user', expectedNodeRevision: 0 }, 1, { clock: { now: () => '2026-11-07T00:00:00.000Z' }, ids: { nextId: () => 'native-run' } })
    await f.repo.transact(workflowId, uow => uow.insertRun(accepted)); await f.trash()
    expect((await f.deletion.impact(f.created.projectId)).blockers.map(b => b.code)).toContain('generation_unreviewed')
    await expect(f.deletion.delete(await f.request())).rejects.toThrow('blocked')
    f.db.prepare("UPDATE generation_runs SET status='submission_unknown',revision=revision+1 WHERE id=?").run(accepted.id)
    expect((await f.deletion.impact(f.created.projectId)).blockers.map(b => b.code)).toContain('generation_unreviewed')
    f.db.prepare("UPDATE generation_runs SET status='succeeded',completed_at=?,revision=revision+1 WHERE id=?").run('2026-11-07T00:00:01.000Z', accepted.id)
    await f.deletion.delete(await f.request()); expect(f.db.prepare('SELECT status FROM generation_runs WHERE id=?').get(accepted.id)?.status).toBe('succeeded')
    proof.push({ id: 'native-generation-active-unknown-terminal', status: 'Passed', generationHistoryPreserved: true, providerRequests: 0 })
  })

  it('rolls back every deletion and detach if SQLite fails before parent deletion', async () => {
    const f = await fixture(); await f.trash(); const input = await f.request(), before = await f.projects.snapshot(f.created.projectId)
    f.db.exec("CREATE TRIGGER fixture_delete_failure BEFORE DELETE ON creative_project BEGIN SELECT RAISE(ABORT,'fixture permanent-delete fault'); END")
    await expect(f.deletion.delete(input)).rejects.toThrow('fixture permanent-delete fault')
    expect(await f.projects.snapshot(f.created.projectId)).toEqual(before)
    expect(await f.repo.workbench({ type: 'creativeReceipt', input: { operationId: input.operationId } })).toBeUndefined()
    f.db.exec('DROP TRIGGER fixture_delete_failure'); expect((await f.deletion.delete(input)).deleted).toBe(true)
    proof.push({ id: 'transaction-rollback-before-final-parent-delete', status: 'Passed', completeContextAndTaskRelationsRolledBack: true, noReceiptBeforeCommit: true })
  })

  it('blocks real native animation renders, storyboard preparation and director work until their local terminal receipts', async () => {
    const f = await fixture(), at = '2026-11-07T00:00:00.000Z', content = createAnimationContent('Active render fixture', 'title', key => `local-${key}`)
    await f.repo.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'active-animation-create', animationId: 'active-animation', content } } })
    const render = { id: 'active-render', animationId: 'active-animation', sourceRevision: 1, sourceHash: 'local-source-hash', environment: 'local fixture, no execution', format: 'mp4' as const, snapshot: content, state: 'rendering' as const, completedFrames: 0, totalFrames: content.frameCount, createdAt: at, updatedAt: at }
    await f.repo.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'local-render', render } } })
    await f.put('link', 'active-animation-link', { objectKind: 'animation', objectId: 'active-animation', relation: 'owned' })
    const storyboard = await f.repo.workbench({ type: 'createStoryboardBook', input: { commandId: 'active-storyboard-create', title: 'Active storyboard' } }), cell = storyboard.cells[0]!
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    await f.repo.workbench({ type: 'prepareStoryboardGeneration', input: { request: { commandId: 'active-storyboard-request', target, expectedValueRevision: 0, expectedDraftRevision: 0, expectedContextToken: 'local-token' }, dependencyGuard: { structureRevision: storyboard.book.structureRevision, defaultsRevision: storyboard.book.defaultsRevision, cells: [{ cellId: cell.cellId, expectedValueRevision: 0, expectedDraftRevision: 0 }] }, frozenInput: { fixture: true }, contentIds: [] } })
    await f.put('link', 'active-storyboard-link', { objectKind: 'storyboard_book', objectId: storyboard.book.bookId, relation: 'owned' })
    const director = await new DirectorSceneService(f.repo, () => {}).create({ operationId: 'active-director-create', title: 'Active director' })
    await f.put('link', 'active-director-link', { objectKind: 'director_scene', objectId: director.id, relation: 'owned' })
    const operation = await f.repo.workbench({ type: 'beginOperation', input: { id: 'active-director-operation', kind: 'director_render', fingerprint: 'a'.repeat(64), state: 'rendering', privateData: { sceneId: director.id }, publicResult: null } })
    await f.trash(); const codes = (await f.deletion.impact(f.created.projectId)).blockers.map(blocker => blocker.code)
    expect(codes).toContain('animation_render_unreviewed'); expect(codes).toContain('storyboard_generation_unreviewed'); expect(codes).toContain('native_operation_unreviewed')
    await expect(f.deletion.delete(await f.request())).rejects.toThrow('blocked')
    await f.repo.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'local-render', render: { ...render, state: 'cancelled' } } } })
    await f.repo.workbench({ type: 'updateStoryboardGeneration', input: { commandId: 'active-storyboard-request', target, state: 'cancelled' } })
    await f.repo.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: 'completed', privateData: operation.privateData, publicResult: { cancelledBeforeExecution: true } } })
    expect((await f.deletion.impact(f.created.projectId)).canDelete).toBe(true)
    await f.deletion.delete(await f.request())
    expect((await f.repo.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: render.id } } }) as AnimationRender | undefined)?.state).toBe('cancelled')
    expect((await f.repo.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: 'active-storyboard-request', target } }))?.view.state).toBe('cancelled')
    expect((await f.repo.workbench({ type: 'getOperation', input: { id: operation.id } }))?.state).toBe('completed')
    proof.push({ id: 'native-animation-storyboard-director-admission', status: 'Passed', actualDomainDocumentsAndRecords: true, paidRequests: 0, renderHistoryPreserved: true })
  })

  it('recovers a lost acknowledgement with the identical request after repository reconstruction and rejects identity reuse', async () => {
    const f = await fixture(); await f.trash(); const input = await f.request(); let lost = false
    const interrupted = new CreativeProjectDeletionService({ store: { workbench: async request => { const result = await f.repo.workbench(request as never); if (request.type === 'creativeDeleteProject' && !lost) { lost = true; throw new Error('lost caller acknowledgement after COMMIT') } return result } } as WorkbenchStorePort })
    await expect(interrupted.delete(input)).rejects.toThrow('lost caller acknowledgement')
    const durable = await f.repo.workbench({ type: 'creativeReceipt', input: { operationId: input.operationId } }); expect(durable).toBeDefined()
    await f.repo.close(); const reopened = new SqliteGenerationRepository(f.databasePath); repositories.push(reopened)
    const recovered = new CreativeProjectDeletionService({ store: reopened })
    expect(await recovered.delete(input)).toEqual(durable!.result)
    await expect(recovered.delete({ ...input, expectedProjectRevision: input.expectedProjectRevision + 1 })).rejects.toThrow('different input')
    proof.push({ id: 'lost-ack-restart-exact-operation-recovery', status: 'Passed', actualRepositoryReopen: true, unknownResultDoesNotMintNewOperation: true })
  })
})
