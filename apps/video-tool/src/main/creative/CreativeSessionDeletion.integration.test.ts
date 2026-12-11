import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCreativeApi } from '../../preload/creativeApi'
import { CREATIVE_CHANNEL, type CreativeEntityKind, type CreativeRequest } from '../../shared/creative/contracts'
import type { CreativeSessionDeletionImpact, CreativeSessionDeletionReceipt, CreativeSessionDeletionRequest } from '../../shared/creative/sessionDeletion'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeSessionDeletionService, handleCreativeSessionDeletion } from './CreativeSessionDeletionService'
import { creativeFingerprint } from './CreativeStore'

const repositories: SqliteGenerationRepository[] = []
afterEach(async () => { for (const repository of repositories.splice(0)) await repository.close() })

async function fixture() {
  const parent = path.resolve('../../tmp/creative-session-deletion')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), database = path.join(directory, 'generation.sqlite')
  const open = () => { const repo = new SqliteGenerationRepository(database); repositories.push(repo); return repo }
  const repo = open(), data = new VideoToolDataStore(path.join(directory, 'data.json'))
  const projects = new CreativeProjectService(repo, data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'create-project', title: 'same project name', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const { sessionId: siblingId } = await projects.createSession({ operationId: 'create-sibling', projectId, title: 'same session name' }) as { sessionId: string }
  const { projectId: otherId, sessionId: foreignId } = await projects.createProject({ operationId: 'create-other', title: 'same project name', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const admission = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => [] })
  const hasActiveTask = vi.fn(async (_id: string) => false), releaseSessionRuntime = vi.fn(async (_projectId: string, _sessionId: string) => {})
  const makeService = (store: WorkbenchStorePort = repo) => new CreativeSessionDeletionService({ store, directory, admission, hasActiveTask, releaseSessionRuntime })
  const makeBridge = (service = makeService()) => createCreativeApi({ invoke: async (channel, request) => {
    expect(channel).toBe(CREATIVE_CHANNEL)
    try { return await handleCreativeSessionDeletion(service, request as CreativeRequest) }
    catch (error) { return { error: classifyAssistantError(error) } }
  } })
  const bridge = makeBridge()
  const archive = async (owner = sessionId) => {
    const session = await projects.session(owner)
    await projects.updateSession({ type: 'updateSession', operationId: `archive-${owner}-${session.revision}`, sessionId: owner, lifecycle: 'archived', expectedRevision: session.revision })
  }
  const impact = async (owner = sessionId, project = projectId) => (await bridge.creative({ type: 'sessionDeletionImpact', projectId: project, sessionId: owner })).result as CreativeSessionDeletionImpact
  const request = async (operationId = 'delete-reviewed-session'): Promise<CreativeSessionDeletionRequest> => {
    const reviewed = await impact()
    return { operationId, projectId, sessionId, expectedSessionRevision: reviewed.sessionRevision, impactFingerprint: reviewed.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_SESSION' }
  }
  const remove = async (input: CreativeSessionDeletionRequest) => (await bridge.creative({ type: 'deleteSession', ...input })).result as CreativeSessionDeletionReceipt
  const put = async (kind: CreativeEntityKind, id: string, value: Record<string, unknown>, owner = projectId) => {
    const prior = await projects.get(kind, id)
    await projects.commit(`put-${id}-${prior?.revision ?? 0}`, { id, value }, [{ kind, id, projectId: owner, expectedRevision: prior?.revision ?? 0, value }], { id })
  }
  return { directory, database, open, repo, projects, data, projectId, sessionId, siblingId, otherId, foreignId, admission, archive, impact, request, remove, put, makeBridge, makeService, hasActiveTask, releaseSessionRuntime }
}

describe('archived session permanent deletion through Creative IPC', () => {
  it('checks actual ownership, lifecycle, confirmation and session revision', async () => {
    const f = await fixture()
    expect(await f.impact()).toMatchObject({ canDelete: false, blockers: [{ code: 'session_not_archived' }] })
    await expect(f.remove(await f.request())).rejects.toMatchObject({ assistantError: { code: 'session_deletion_blocked' } })
    await expect(f.impact(f.sessionId, f.otherId)).rejects.toMatchObject({ assistantError: { code: 'session_deletion_owner_mismatch' } })
    await f.archive()
    const input = await f.request()
    await expect(f.remove({ ...input, projectId: f.otherId })).rejects.toMatchObject({ assistantError: { code: 'session_deletion_owner_mismatch' } })
    await expect(f.remove({ ...input, confirmation: 'wrong' as never })).rejects.toMatchObject({ assistantError: { code: 'session_deletion_confirmation_required' } })
    await expect(f.remove({ ...input, expectedSessionRevision: input.expectedSessionRevision + 1 })).rejects.toMatchObject({ assistantError: { code: 'session_deletion_revision_conflict' } })
    const project = await f.projects.requireProject(f.projectId)
    await f.projects.updateProject({ operationId: 'trash-parent', projectId: f.projectId, expectedRevision: project.revision, lifecycle: 'trashed' })
    expect(await f.impact()).toMatchObject({ canDelete: false, blockers: [{ code: 'session_project_in_trash' }] })
    await expect(f.remove(input)).rejects.toMatchObject({ assistantError: { code: 'session_deletion_impact_conflict' } })
    expect(await f.projects.get('session', f.sessionId)).toBeDefined()
  })

  it('serializes against admission and rechecks session-scoped execution, queues, reviews, references and native activity', async () => {
    const f = await fixture(); await f.archive()
    const target = { sessionId: f.sessionId }, sibling = { sessionId: f.siblingId }
    await f.put('operation', 'sibling-input', { ...sibling, phase: 'running' })
    expect((await f.impact()).canDelete).toBe(true)
    await f.put('operation', 'queue', { ...target, phase: 'queued', inputId: 'not-sent' })
    await f.put('operation', 'approval', { scope: { projectId: f.projectId, ...target }, kind: 'tool_approval', status: 'pending' })
    await f.put('operation', 'unknown', { ...target, phase: 'reconciliation_required' })
    await f.put('operation', 'session-gate', { kind: 'effect_reconciliation_gate', level: 'session', targetId: f.sessionId, active: true })
    await f.put('continuation', 'followup', { ...target, sourceOperationId: 'unknown', stepId: 'adopt', state: 'paused' })
    const blocked = await f.impact()
    expect(blocked.blockers.map(entry => entry.code)).toEqual(expect.arrayContaining(['session_queue_unsettled', 'session_approval_pending', 'session_operation_unreviewed', 'session_continuation_unreviewed']))
    await expect(f.remove(await f.request())).rejects.toMatchObject({ assistantError: { code: 'session_deletion_blocked' } })
    await f.put('operation', 'queue', { ...target, phase: 'cancelled', inputId: 'not-sent' })
    await f.put('operation', 'approval', { scope: { projectId: f.projectId, ...target }, kind: 'tool_approval', status: 'rejected' })
    await f.put('operation', 'unknown', { ...target, phase: 'completed' })
    await f.put('operation', 'session-gate', { kind: 'effect_reconciliation_gate', level: 'session', targetId: f.sessionId, active: false })
    await f.put('continuation', 'followup', { ...target, sourceOperationId: 'unknown', stepId: 'adopt', state: 'completed' })
    await f.put('operation', 'foreign-ref', { ...sibling, phase: 'completed', sourceOperationId: 'unknown' }, f.otherId)
    expect((await f.impact()).blockers.map(entry => entry.code)).toContain('session_shared_reference')
    await f.put('operation', 'foreign-ref', { ...sibling, phase: 'completed' }, f.otherId)
    await f.put('task', 'attached-task', { ...target, phase: 'committed', workspaceItemId: 'native-canvas', taskKind: 'canvas' })
    const preview = await f.request()
    f.hasActiveTask.mockResolvedValueOnce(true)
    await expect(f.remove(preview)).rejects.toMatchObject({ assistantError: { code: 'session_deletion_busy' } })
    let enter!: () => void, release!: () => void
    const entered = new Promise<void>(resolve => { enter = resolve }), wait = new Promise<void>(resolve => { release = resolve })
    const admitted = f.admission.runProject(f.projectId, async () => { enter(); await wait; await f.put('observation', 'late-evidence', { ...target, sourceOperationId: 'unknown' }) })
    await entered
    const deletion = f.remove(preview), rejected = expect(deletion).rejects.toMatchObject({ assistantError: { code: 'session_deletion_impact_conflict' } })
    release(); await admitted; await rejected
    expect(await f.projects.get('observation', 'late-evidence')).toBeDefined()
    expect(await f.projects.get('operation', 'sibling-input')).toBeDefined()
  })

  it('rolls back every target change if the tombstone cannot commit, and exposes retryable cleanup until completion', async () => {
    const f = await fixture(); await f.archive()
    await f.put('operation', 'before-rollback', { sessionId: f.sessionId, phase: 'completed', text: 'original' })
    const request = await f.request()
    const sql = new DatabaseSync(f.database)
    try {
      sql.exec(`CREATE TRIGGER fail_session_deletion BEFORE INSERT ON creative_session_tombstones BEGIN SELECT RAISE(ABORT, 'test rollback'); END`)
      await expect(f.remove(request)).rejects.toMatchObject({ assistantError: { code: 'session_deletion_outcome_unknown', retryable: true } })
      expect(await f.projects.get('session', f.sessionId)).toBeDefined()
      expect(await f.projects.get('operation', 'before-rollback')).toBeDefined()
      expect(await f.repo.workbench({ type: 'creativeReceipt', input: { operationId: request.operationId } })).toBeUndefined()
      sql.exec('DROP TRIGGER fail_session_deletion')
    } finally { sql.close() }
    f.releaseSessionRuntime.mockRejectedValueOnce(new Error('test: local runtime could not close'))
    await expect(f.remove(request)).rejects.toMatchObject({ assistantError: { code: 'session_deletion_cleanup_pending', retryable: true } })
    expect(await f.projects.get('session', f.sessionId)).toBeUndefined()
    await f.makeService().resumePendingCleanup()
    expect(await f.remove(request)).toMatchObject({ deleted: true, sessionId: f.sessionId })
    expect(f.releaseSessionRuntime).toHaveBeenCalledTimes(2)
  })

  it('removes only target data, preserves native originals, and replays exactly after a lost acknowledgement and cold reopen', async () => {
    const f = await fixture(), { projectId, sessionId, siblingId } = f
    const runtimeKey = `${projectId}:${sessionId}:${'a'.repeat(64)}`
    const profile = path.join(f.directory, 'runtime', projectId, sessionId, 'a'.repeat(16)), work = path.join(f.directory, 'runtime-work', creativeFingerprint(runtimeKey))
    const shared = path.join(f.directory, 'runtime', projectId, siblingId, 'shared-original.txt')
    for (const dir of [profile, work, path.dirname(shared)]) await mkdir(dir, { recursive: true })
    await writeFile(path.join(profile, 'target-history.txt'), 'target runtime transcript')
    await writeFile(path.join(work, 'target-tmp.txt'), 'target runtime temp')
    await writeFile(shared, 'untouched shared/original fixture')
    const session = await f.projects.session(sessionId)
    const saved = { ...session.value, draft: 'private draft', runtimeBinding: runtimeKey, runtimeSessionId: 'original-open-code-session', messages: [{ id: 'target-message', text: 'private transcript', role: 'user', createdAt: new Date().toISOString() }] }
    await f.put('session', sessionId, saved)
    await f.put('operation', 'runtime-mapping', { kind: 'runtime_connection', sessionId, runtimeKey, runtimeSessionId: 'original-open-code-session', state: 'connected' })
    await f.put('operation', 'target-turn', { sessionId, phase: 'completed', text: 'private transcript' })
    await f.put('work', 'target-work', { sessionId, state: 'succeeded' })
    await f.put('operation', 'sibling-turn', { sessionId: siblingId, phase: 'completed', text: sessionId })
    await f.put('observation', 'target-observation', { sessionId, workItemId: 'target-work', externalHash: 'preserved-native-asset' })
    await f.projects.commit('legacy-runtime-event', {}, [], null, { projectId, type: 'runtime_activity', data: { runtimeSessionId: 'original-open-code-session' } })
    await f.projects.commit('private-event-receipt', {}, [], { transcript: 'private' }, { projectId, sessionId, type: 'conversation_projection', data: { text: 'private' } })
    const chat = await f.projects.createTask({ operationId: 'native-chat', projectId, sessionId, kind: 'chat', title: 'Native Chat' }) as { taskId: string; workspaceItemId: string }
    const canvas = await f.projects.createTask({ operationId: 'native-canvas', projectId, sessionId: siblingId, kind: 'canvas', title: 'Sibling Canvas' }) as { taskId: string; workspaceItemId: string }
    const text = await f.repo.workbench({ type: 'chatTextWrite', input: { operationId: 'native-text', workspaceItemId: chat.workspaceItemId, messageId: 'native-message', expectedRevision: 0, role: 'assistant', text: 'Keep native text' } })
    await f.put('link', 'project-original-link', { objectKind: 'asset', objectId: 'preserved-native-asset', createdBySessionId: sessionId, createdByWorkItemId: 'target-work' })
    await f.put('document', 'retained-brief', { title: 'adopted brief', text: 'saved project work', sourceSessionId: sessionId, sourceWorkItemId: 'target-work' })
    const nativeBefore = await f.data.read()
    await f.archive()
    const impact = await f.impact()
    expect(impact).toMatchObject({ canDelete: true, counts: { messages: 1, drafts: 1, detachedTasks: 1, workItems: 1, operations: 2, observations: 1, runtimeProfiles: 1 } })
    const input = await f.request()
    const faulted = f.makeBridge(f.makeService({ workbench: async request => {
      const result = await f.repo.workbench(request)
      if (request.type === 'creativeDeleteSession') throw new Error('test: reply lost after commit')
      return result
    } }))
    await expect(faulted.creative({ type: 'deleteSession', ...input })).rejects.toMatchObject({ assistantError: { code: 'session_deletion_outcome_unknown', retryable: true } })
    expect(await f.projects.get('session', sessionId)).toBeUndefined()
    expect(await f.repo.workbench({ type: 'creativePendingSessionCleanup', input: {} })).toHaveLength(1)
    await f.repo.close()
    const reopened = f.open(), replay = f.makeBridge(f.makeService(reopened))
    const confirmed = await replay.creative({ type: 'deleteSession', ...input })
    expect(confirmed.result).toMatchObject({ deleted: true, sessionId, projectId, operationId: input.operationId })
    expect(await replay.creative({ type: 'deleteSession', ...input })).toEqual(confirmed)
    await expect(replay.creative({ type: 'deleteSession', ...input, sessionId: siblingId })).rejects.toMatchObject({ assistantError: { code: 'operation_identity_conflict' } })
    await expect(replay.creative({ type: 'deleteSession', ...input, expectedSessionRevision: input.expectedSessionRevision + 1 })).rejects.toMatchObject({ assistantError: { code: 'operation_identity_conflict' } })
    expect(await reopened.workbench({ type: 'creativePendingSessionCleanup', input: {} })).toHaveLength(0)
    await expect(access(profile)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(access(work)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(shared, 'utf8')).toBe('untouched shared/original fixture')
    const get = (kind: CreativeEntityKind, id: string) => reopened.workbench({ type: 'creativeGet', input: { kind, id } })
    for (const [kind, id] of [['session', sessionId], ['work', 'target-work'], ['operation', 'runtime-mapping'], ['operation', 'target-turn'], ['observation', 'target-observation']] as const) expect(await get(kind, id)).toBeUndefined()
    expect(await reopened.workbench({ type: 'creativeEvents', input: { projectId, sessionId } })).toEqual([])
    for (const operationId of ['private-event-receipt', 'legacy-runtime-event']) expect(await reopened.workbench({ type: 'creativeReceipt', input: { operationId } })).toBeUndefined()
    expect(await reopened.workbench({ type: 'creativeEvents', input: { projectId, eventType: 'runtime_activity' } })).toEqual([])
    expect(await get('session', siblingId)).toBeDefined()
    expect(await get('session', f.foreignId)).toBeDefined()
    expect(await get('operation', 'sibling-turn')).toMatchObject({ value: { text: sessionId } })
    expect(await get('task', chat.taskId)).toMatchObject({ projectId, value: { workspaceItemId: chat.workspaceItemId } })
    expect((await get('task', chat.taskId))?.value).not.toHaveProperty('sessionId')
    expect(await get('task', canvas.taskId)).toMatchObject({ projectId, value: { sessionId: siblingId } })
    expect((await get('link', 'project-original-link'))?.value).toEqual({ objectKind: 'asset', objectId: 'preserved-native-asset' })
    expect((await get('document', 'retained-brief'))?.value).toEqual({ title: 'adopted brief', text: 'saved project work' })
    expect(await reopened.workbench({ type: 'chatTextGet', input: { workspaceItemId: chat.workspaceItemId, messageId: text.id } })).toEqual(text)
    expect(await f.data.read()).toEqual(nativeBefore)
    const stale = new CreativeProjectService(reopened, f.data)
    await expect(stale.commit('late-callback', {}, [{ kind: 'operation', id: 'late-callback', projectId, expectedRevision: 0, value: { ownerSessionId: sessionId, snapshot: { works: [] } } }], null)).rejects.toMatchObject({ code: 'session_deleted' })
    await expect(stale.commit('recreate-target', {}, [{ kind: 'session', id: sessionId, projectId, expectedRevision: 0, value: saved }], null)).rejects.toMatchObject({ code: 'session_deleted' })
  })
})
