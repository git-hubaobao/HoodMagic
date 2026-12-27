import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { initializeMainBoard } from '../projects/ProjectScope'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeProjectService } from './CreativeProjectService'

const stores = new Set<SqliteGenerationRepository>()
afterEach(async () => {
  for (const store of stores) await store.close()
  stores.clear()
})

async function fixture(fileDomain = true) {
  const parent = resolve('../../tmp/creative-file-domain')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-'))
  function open() {
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    stores.add(store)
    const data = new VideoToolDataStore(join(directory, 'data.json'))
    const projects = new CreativeProjectService(store, data, undefined, fileDomain)
    const workflows = new WorkflowRepository({ dataDirectory: directory })
    return {
      projects, data,
      init: () => initializeMainBoard(projects, workflows, { operationId: 'init', title: 'Synthetic project' }),
      receipt: (operationId: string) => store.workbench({ type: 'creativeReceipt', input: { operationId } }),
      async reopen() { await store.close(); stores.delete(store); return open() },
    }
  }
  return open()
}

const create = { operationId: 'create', title: 'Synthetic project', creationMode: 'canvas' } as const

describe('project file ownership in the creative service', () => {
  it('keeps the root active and replayable across restart without disabling conversation lifecycle or metadata', async () => {
    const f = await fixture(), board = await f.init(), { projectId, sessionId } = board
    const before = await f.projects.snapshot()
    for (const lifecycle of ['archived', 'trashed'] as const) {
      await expect(f.projects.updateProject({ operationId: lifecycle, projectId, expectedRevision: 1, lifecycle, title: 'Rejected' })).rejects.toThrow(/archived/)
      expect(await f.receipt(lifecycle)).toBeUndefined()
    }
    for (const creationMode of ['chat', 'mixed'] as const) {
      await expect(f.projects.updateProject({ operationId: creationMode, projectId, expectedRevision: 1, creationMode })).rejects.toThrow(/Canvas/)
    }
    await expect(f.projects.updateProject({ operationId: 'rank', projectId, expectedRevision: 1, sortOrder: 2 })).rejects.toThrow(/reorder/)
    await expect(f.projects.reorderProjects({ type: 'reorderProjects', operationId: 'order', scope: 'active', projects: [{ projectId, expectedRevision: 1 }] })).rejects.toThrow(/reorder/)
    expect(await f.projects.snapshot()).toEqual(before)
    await f.projects.updateProject({ operationId: 'edit', projectId, expectedRevision: 1, title: 'Renamed', brief: 'New brief', modelId: 'fixture' })
    await f.projects.updateSession({ type: 'updateSession', operationId: 'archive-chat', sessionId, expectedRevision: 1, lifecycle: 'archived' })
    const reopened = await f.reopen()
    expect(await reopened.init()).toEqual(board)
    expect((await reopened.projects.requireProject(projectId)).value).toMatchObject({ lifecycle: 'active', creationMode: 'canvas', title: 'Renamed', brief: 'New brief', modelId: 'fixture' })
    expect((await reopened.projects.session(sessionId)).value.lifecycle).toBe('archived')
    await reopened.projects.updateSession({ type: 'updateSession', operationId: 'restore-chat', sessionId, expectedRevision: 2, lifecycle: 'active' })
    await expect(reopened.projects.createProject(create)).rejects.toThrow(/only one project/)
    expect((await reopened.data.read()).workspaceItems.map(item => item.id)).toEqual([board.boardId])
  })

  it('admits only one Canvas root even for competing initializers and replays the winner', async () => {
    const f = await fixture()
    for (const creationMode of ['chat', 'mixed'] as const) {
      await expect(f.projects.createProject({ ...create, creationMode })).rejects.toThrow(/Canvas/)
    }
    const inputs = [create, { ...create, operationId: 'other' }]
    const results = await Promise.allSettled(inputs.map(input => f.projects.createProject(input)))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    for (const [i, result] of results.entries()) {
      if (result.status === 'fulfilled') expect(await f.projects.createProject(inputs[i]!)).toEqual(result.value)
      else expect(await f.receipt(inputs[i]!.operationId)).toBeUndefined()
    }
    for (const kind of ['project', 'workspace', 'session'] as const) expect(await f.projects.list(kind)).toHaveLength(1)
    expect((await f.projects.snapshot()).events).toHaveLength(1)
  })

  it('rejects Chat, attachment, detachment and ownership rewrites without preparing or moving a task', async () => {
    const f = await fixture(), { projectId, boardId, sessionId } = await f.init()
    const before = await f.projects.snapshot(), board = before.tasks[0]!
    await expect(f.projects.createTask({ operationId: 'chat', projectId, sessionId, kind: 'chat', title: 'Chat' })).rejects.toThrow(/Canvas/)
    for (const request of [
      { operationId: 'detach', workspaceItemId: boardId, expectedRevision: board.revision },
      { operationId: 'move', workspaceItemId: boardId, expectedRevision: board.revision, projectId: 'foreign' },
      { operationId: 'attach', workspaceItemId: 'independent', expectedRevision: 0, projectId },
    ]) await expect(f.projects.moveTask(request)).rejects.toThrow(/owners/)
    const attachment = { ...board.value, workspaceItemId: 'independent' }
    await expect(f.projects.commit('attach-raw', attachment, [
      { kind: 'task', id: 'outside', projectId, expectedRevision: 0, value: attachment },
    ], {})).rejects.toThrow(/owners/)
    for (const patch of [{ taskKind: 'chat' }, { sessionId: 'other' }, { workspaceItemId: 'other' }]) {
      await expect(f.projects.commit('rewrite', patch, [{ kind: 'task', id: board.id, projectId, expectedRevision: board.revision, value: { ...board.value, ...patch } }], {})).rejects.toThrow(/Canvas|owners/)
    }
    for (const op of ['chat:prepare', 'chat', 'detach', 'move', 'attach', 'attach-raw', 'rewrite']) expect(await f.receipt(op)).toBeUndefined()
    expect(await f.projects.snapshot()).toEqual(before)
    const second = await f.projects.createSession({ operationId: 'second-session', projectId, title: 'Second' }) as { sessionId: string }
    await f.projects.createTask({ operationId: 'extra', projectId, sessionId: second.sessionId, kind: 'canvas', title: 'Second board' })
    expect((await f.data.read()).workspaceItems.map(item => item.kind)).toEqual(['canvas', 'canvas'])
    expect((await f.projects.list('task', projectId)).map(t => t.value.sessionId).sort()).toEqual([sessionId, second.sessionId].sort())
  })

  it('guards batch publication and existing file profiles that predate the single-root claim', async () => {
    const f = await fixture()
    const root = { kind: 'project', id: 'one', expectedRevision: 0, value: { title: 'One', creationMode: 'canvas', lifecycle: 'active', brief: '' } } as const
    await expect(f.projects.commit('batch', {}, [root, { ...root, id: 'two' }], {})).rejects.toThrow(/only one project/)
    expect(await f.projects.list('project')).toEqual([])
    const previous = new CreativeProjectService(f.projects.store, f.data)
    await previous.commit('previous', {}, [root], {})
    await expect(f.projects.createProject(create)).rejects.toThrow(/only one project/)
    expect((await f.projects.list('project')).map(p => p.id)).toEqual(['one'])
  })

  it('leaves legacy multi-project Chat creation, moves, detachment and project lifecycle intact', async () => {
    const { projects } = await fixture(false)
    const a = await projects.createProject({ ...create, creationMode: 'mixed' }) as { projectId: string }
    const b = await projects.createProject({ ...create, operationId: 'second', creationMode: 'chat' }) as { projectId: string }
    const { workspaceItemId, taskId } = await projects.createTask({ operationId: 'chat', projectId: a.projectId, kind: 'chat', title: 'Chat' }) as { workspaceItemId: string; taskId: string }
    await projects.moveTask({ operationId: 'move', workspaceItemId, projectId: b.projectId, expectedRevision: 2 })
    await projects.assertTask(b.projectId, workspaceItemId)
    await projects.moveTask({ operationId: 'detach', workspaceItemId, expectedRevision: 3 })
    expect((await projects.get('task', taskId))?.projectId).toBeUndefined()
    await projects.updateProject({ operationId: 'archive', projectId: a.projectId, expectedRevision: 1, lifecycle: 'archived' })
    await projects.updateProject({ operationId: 'trash', projectId: b.projectId, expectedRevision: 1, lifecycle: 'trashed' })
    expect((await projects.list('project')).map(p => p.value.lifecycle).sort()).toEqual(['archived', 'trashed'])
  })
})
