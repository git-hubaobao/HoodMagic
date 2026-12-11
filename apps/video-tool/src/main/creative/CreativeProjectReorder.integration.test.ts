import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeProjectReorderRequest, CreativeProjectReorderResult } from '../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function fixture() {
  const parent = path.resolve('../../tmp/creative-project-reorder-tests'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(directory, 'generation.sqlite')
  let repository = new SqliteGenerationRepository(databasePath)
  cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(path.join(directory, 'data.json')); await data.read()
  let projects = new CreativeProjectService(repository, data)
  const ids: string[] = []
  for (const title of ['One', 'Two', 'Three', 'Archive', 'Trash']) {
    const created = await projects.createProject({ operationId: `create-${title}`, title, creationMode: 'mixed' }) as { projectId: string }
    ids.push(created.projectId)
  }
  for (const [index, lifecycle] of [[3, 'archived'], [4, 'trashed']] as const) await projects.updateProject({ operationId: `lifecycle-${index}`, projectId: ids[index]!, expectedRevision: 1, lifecycle })
  // Exercise the existing duplicate-rank state rather than relying on timestamps.
  for (const projectId of ids.slice(0, 3)) await projects.updateProject({ operationId: `same-rank-${projectId}`, projectId, expectedRevision: 1, sortOrder: 5 })
  const forbidden = vi.fn(async () => { throw new Error('No runtime or provider calls are allowed in project ordering tests.') })
  const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden,
  })
  cleanup.push(() => service.close())
  const request = async (operationId = 'reorder', order = ids.slice(0, 3).reverse()): Promise<CreativeProjectReorderRequest> => ({ type: 'reorderProjects', operationId, scope: 'active', projects: await Promise.all(order.map(async projectId => ({ projectId, expectedRevision: (await projects.requireProject(projectId)).revision }))) })
  return { directory, databasePath, data, ids, repository, projects, service, forbidden, request,
    async reopen() { await service.close(); await repository.close(); repository = new SqliteGenerationRepository(databasePath); projects = new CreativeProjectService(repository, data); return projects },
  }
}

describe('atomic creative active-project ordering through production Main and SQLite', () => {
  it('writes one complete contiguous order, preserves inactive projects/children, and persists its receipt across restart and response loss', async () => {
    const f = await fixture(), before = await f.projects.snapshot(), input = await f.request()
    const lostResponse = new CreativeProjectService({ workbench: async request => { const result = await f.repository.workbench(request); if (request.type === 'creativeReorderProjects') throw new Error('fixture response lost after commit'); return result } } as WorkbenchStorePort, f.data)
    await expect(lostResponse.reorderProjects(input)).rejects.toThrow('response lost after commit')
    const expected: CreativeProjectReorderResult = { scope: 'active', projects: input.projects.map((project, sortOrder) => ({ projectId: project.projectId, revision: project.expectedRevision + 1, sortOrder })) }
    // Main routing replays the exact durable result, rather than writing twice.
    expect(await f.service.request(input)).toEqual({ result: expected })
    const current = await f.projects.snapshot()
    expect(current.projects.filter(project => project.value.lifecycle === 'active').map(project => [project.id, project.value.sortOrder, project.revision])).toEqual(expected.projects.map(project => [project.projectId, project.sortOrder, project.revision]))
    expect(current.projects.filter(project => project.value.lifecycle !== 'active')).toEqual(before.projects.filter(project => project.value.lifecycle !== 'active'))
    expect(current.sessions).toEqual(before.sessions)
    expect(current.events.filter(event => event.type === 'projects_reordered')).toHaveLength(1)
    const reopened = await f.reopen()
    expect(await reopened.reorderProjects(input)).toEqual(expected)
    expect((await reopened.snapshot()).projects).toEqual(current.projects)
    const renamed = await reopened.requireProject(f.ids[0]!)
    await reopened.updateProject({ operationId: 'later-title', projectId: renamed.id, expectedRevision: renamed.revision, title: 'Manual title after reorder' })
    expect(await reopened.reorderProjects(input)).toEqual(expected)
    expect((await reopened.requireProject(renamed.id)).value.title).toBe('Manual title after reorder')
    await expect(reopened.reorderProjects({ ...input, projects: [...input.projects].reverse() })).rejects.toMatchObject({ code: 'operation_identity_conflict' })
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('refuses stale revisions before changing any rank or recording a receipt', async () => {
    const f = await fixture(), input = await f.request(), project = await f.projects.requireProject(f.ids[0]!)
    await f.projects.updateProject({ operationId: 'concurrent-name', projectId: project.id, expectedRevision: project.revision, title: 'Changed while dragging' })
    const before = await f.projects.snapshot()
    await expect(f.service.request(input)).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(await f.projects.snapshot()).toEqual(before)
    expect(await f.repository.workbench({ type: 'creativeReceipt', input: { operationId: input.operationId } })).toBeUndefined()
  })

  it.each(['created', 'archived', 'restored'] as const)('checks the complete active set inside the transaction after a project is %s', async change => {
    const f = await fixture(), input = await f.request()
    if (change === 'created') await f.projects.createProject({ operationId: 'concurrent-new', title: 'New while dragging', creationMode: 'mixed' })
    else {
      const projectId = f.ids[change === 'archived' ? 0 : 3]!, project = await f.projects.requireProject(projectId, false)
      await f.projects.updateProject({ operationId: `concurrent-${change}`, projectId, expectedRevision: project.revision, lifecycle: change === 'archived' ? 'archived' : 'active' })
    }
    const before = await f.projects.snapshot()
    await expect(f.projects.reorderProjects(input)).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(await f.projects.snapshot()).toEqual(before)
  })

  it('rejects partial, archived, trash, duplicate and malformed scopes without writes', async () => {
    const f = await fixture(), input = await f.request(), before = await f.projects.snapshot()
    const invalid: unknown[] = [
      { ...input, scope: 'archived' }, { ...input, scope: 'trashed' }, { ...input, search: 'One' },
      { ...input, projects: input.projects.slice(1) }, { ...input, projects: [] },
      { ...input, projects: [input.projects[0], input.projects[0], input.projects[2]] },
      { ...input, projects: [...input.projects.slice(1), { projectId: f.ids[3], expectedRevision: 2 }] },
      { ...input, projects: [...input.projects.slice(1), { projectId: f.ids[4], expectedRevision: 2 }] },
      { ...input, projects: [{ ...input.projects[0], expectedRevision: 0 }, ...input.projects.slice(1)] },
      { ...input, projects: [{ ...input.projects[0], projectId: ` ${input.projects[0]!.projectId}` }, ...input.projects.slice(1)] },
      { ...input, projects: [{ ...input.projects[0], sortOrder: 3 }, ...input.projects.slice(1)] },
    ]
    for (const [index, value] of invalid.entries()) {
      const request = { ...(value as CreativeProjectReorderRequest), operationId: `invalid-${index}` }
      await expect(f.service.request(request)).rejects.toMatchObject({ code: expect.stringMatching(/project_order_invalid|revision_conflict/u) })
      expect(await f.repository.workbench({ type: 'creativeReceipt', input: { operationId: request.operationId } })).toBeUndefined()
    }
    expect(await f.projects.snapshot()).toEqual(before)
    const invalidError = await f.projects.reorderProjects({ ...input, scope: 'archived' } as never).catch(error => error)
    expect(classifyAssistantError(invalidError)).toMatchObject({ code: 'project_order_invalid', messageZh: expect.any(String), messageEn: expect.any(String), retryable: false })
  })

  it('allows only one concurrent reorder from the same revisions and never mixes the two orders', async () => {
    const f = await fixture(), one = await f.request('drag-one'), two = await f.request('drag-two', f.ids.slice(0, 3))
    const results = await Promise.allSettled([f.projects.reorderProjects(one), f.projects.reorderProjects(two)])
    const passed = results.filter(item => item.status === 'fulfilled'), failed = results.filter(item => item.status === 'rejected')
    expect(passed).toHaveLength(1); expect(failed).toHaveLength(1)
    expect((failed[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'revision_conflict' })
    const expected = (passed[0] as PromiseFulfilledResult<CreativeProjectReorderResult>).value.projects
    expect((await f.projects.snapshot()).projects.filter(project => project.value.lifecycle === 'active').map(project => [project.id, project.value.sortOrder])).toEqual(expected.map(project => [project.projectId, project.sortOrder]))
  })

  it('rolls back all project ranks and the event if durable receipt persistence fails', async () => {
    const f = await fixture(), input = await f.request('receipt-failure'), before = await f.projects.snapshot()
    const db = new DatabaseSync(f.databasePath); cleanup.push(() => db.close())
    db.exec("CREATE TRIGGER reject_project_order_receipt BEFORE INSERT ON creative_receipts WHEN NEW.operation_id='receipt-failure' BEGIN SELECT RAISE(ABORT,'fixture receipt write failed'); END")
    await expect(f.projects.reorderProjects(input)).rejects.toThrow('fixture receipt write failed')
    expect(await f.projects.snapshot()).toEqual(before)
    expect(await f.repository.workbench({ type: 'creativeReceipt', input: { operationId: input.operationId } })).toBeUndefined()
    db.exec('DROP TRIGGER reject_project_order_receipt')
    expect((await f.projects.reorderProjects(input)).projects.map(project => project.sortOrder)).toEqual([0, 1, 2])
  })
})
