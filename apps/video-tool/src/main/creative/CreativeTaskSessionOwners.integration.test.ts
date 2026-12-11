import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const parent = path.resolve('../../tmp/creative-assistant-feedback-2026-11-10/task-owner-tests'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), database = path.join(directory, 'generation.sqlite'), repository = new SqliteGenerationRepository(database), data = new VideoToolDataStore(path.join(directory, 'data.json'))
  cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, data)
  const a = await projects.createProject({ operationId: 'a', title: 'Project A', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const b = await projects.createProject({ operationId: 'b', title: 'Project B', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const session = await projects.createSession({ operationId: 'a-second', projectId: a.projectId, title: 'A second' }) as { sessionId: string }
  return { projects, repository, directory, database, data, a, b, session }
}

describe('authoritative task conversation ownership', () => {
  it('persists the exact owning primary conversation through reconstruction and leaves human project-only tasks unassigned', async () => {
    const f = await fixture()
    const owned = await f.projects.createTask({ operationId: 'new-owned', projectId: f.a.projectId, sessionId: f.session.sessionId, kind: 'canvas', title: 'Native Canvas' }) as { taskId: string }
    const projectOnly = await f.projects.createTask({ operationId: 'human-project-only', projectId: f.a.projectId, kind: 'chat', title: 'Project work' }) as { taskId: string }
    await f.repository.close()
    const reopened = new SqliteGenerationRepository(f.database); cleanup.push(() => reopened.close())
    const restored = new CreativeProjectService(reopened, f.data)
    expect((await restored.get('task', owned.taskId))!.value.sessionId).toBe(f.session.sessionId)
    expect((await restored.get('task', projectOnly.taskId))!.value.sessionId).toBeUndefined()
    const snapshot = await restored.snapshot(f.a.projectId)
    expect(snapshot.tasks.every(task => task.value.phase === 'committed')).toBe(true)
    expect(snapshot.tasks.find(task => task.id === owned.taskId)!.value.sessionId).toBe(f.session.sessionId)
  })
  it('rejects a foreign or nonexistent conversation before preparing a task', async () => {
    const f = await fixture()
    for (const sessionId of [f.b.sessionId, 'missing-session']) await expect(f.projects.createTask({ operationId: `bad-${sessionId}`, projectId: f.a.projectId, sessionId, kind: 'canvas', title: 'Invalid owner' })).rejects.toThrow('primary conversation')
    expect(await f.projects.list('task')).toEqual([])
    expect((await f.data.read()).workspaceItems).toEqual([])
  })
  it('recovers only exact Main project_create_task operation scope, preserving other history as project-level work', async () => {
    const f = await fixture(), tasks: Record<string, string> = {}
    for (const operationId of ['proven', 'unknown-proven', 'wrong-project', 'wrong-tool', 'missing-scope', 'manual']) {
      tasks[operationId] = (await f.projects.createTask({ operationId, projectId: f.a.projectId, kind: 'canvas', title: operationId }) as { taskId: string }).taskId
      if (operationId === 'manual') continue
      const sessionId = operationId === 'wrong-project' ? f.b.sessionId : f.session.sessionId
      await f.projects.commit(`scope-${operationId}`, {}, [{ kind: 'operation', id: operationId, projectId: f.a.projectId, expectedRevision: 0, value: {
        tool: operationId === 'wrong-tool' ? 'canvas_apply' : 'project_create_task', phase: operationId === 'unknown-proven' ? 'reconciliation_required' : 'completed',
        ...(operationId === 'missing-scope' ? {} : { scope: { projectId: f.a.projectId, sessionId, operationId } }),
      } }], null)
    }
    await f.projects.recoverTaskSessionOwners(); await f.projects.recoverTaskSessionOwners()
    for (const name of ['proven', 'unknown-proven']) expect((await f.projects.get('task', tasks[name]!))!.value.sessionId).toBe(f.session.sessionId)
    for (const name of ['wrong-project', 'wrong-tool', 'missing-scope', 'manual']) expect((await f.projects.get('task', tasks[name]!))!.value.sessionId).toBeUndefined()
    expect((await f.projects.get('operation', 'unknown-proven'))!.value.phase).toBe('reconciliation_required')
    expect((await f.projects.snapshot(f.a.projectId)).events.filter(event => event.type === 'task_session_recovered')).toHaveLength(2)
  })
  it('clears conversation ownership on an explicit project move and never guesses it when moved back', async () => {
    const f = await fixture(), result = await f.projects.createTask({ operationId: 'move-source', projectId: f.a.projectId, sessionId: f.session.sessionId, kind: 'canvas', title: 'Move me' }) as { taskId: string; workspaceItemId: string }
    const task = (await f.projects.get('task', result.taskId))!
    await f.projects.moveTask({ operationId: 'move-other-project', workspaceItemId: result.workspaceItemId, projectId: f.b.projectId, expectedRevision: task.revision })
    const moved = (await f.projects.get('task', result.taskId))!
    expect(moved.projectId).toBe(f.b.projectId); expect(moved.value.sessionId).toBeUndefined()
    await f.projects.moveTask({ operationId: 'move-back', workspaceItemId: result.workspaceItemId, projectId: f.a.projectId, expectedRevision: moved.revision })
    await f.projects.recoverTaskSessionOwners()
    expect((await f.projects.get('task', result.taskId))!.value.sessionId).toBeUndefined()
  })
  it('preserves a proven owner on same-project reorder and never replaces an existing owner with a historical scope', async () => {
    const f = await fixture(), result = await f.projects.createTask({ operationId: 'same-project', projectId: f.a.projectId, sessionId: f.session.sessionId, kind: 'chat', title: 'Existing owner' }) as { taskId: string; workspaceItemId: string }
    const task = (await f.projects.get('task', result.taskId))!
    await f.projects.moveTask({ operationId: 'same-project-reorder', workspaceItemId: result.workspaceItemId, projectId: f.a.projectId, expectedRevision: task.revision })
    await f.projects.recoverTaskSessionOwners()
    expect((await f.projects.get('task', result.taskId))!.value.sessionId).toBe(f.session.sessionId)
  })
})
