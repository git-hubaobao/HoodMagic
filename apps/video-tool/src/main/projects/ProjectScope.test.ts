import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { CreativeDirectoryGrants } from '../creative/CreativeDirectoryGrants'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { initializeMainBoard, projectPaths } from './ProjectScope'

const stores: SqliteGenerationRepository[] = []
afterEach(async () => { for (const store of stores.splice(0)) await store.close() })
async function fixture() {
  const base = resolve('../../tmp/project-canvas')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'scope-'))
  async function open(key: string) {
    const paths = projectPaths(root, key)
    await mkdir(paths.profile, { recursive: true })
    const store = new SqliteGenerationRepository(join(paths.profile, 'generation.sqlite'))
    stores.push(store)
    let data = createDefaultVideoToolData()
    const projects = new CreativeProjectService(store, {
      read: async () => data,
      transact: async update => (data = await update(data)),
    })
    const workflows = new WorkflowRepository({ dataDirectory: paths.profile })
    const init = () => initializeMainBoard(projects, workflows, { operationId: 'identical-operation', title: '同名工程' })
    return { paths, projects, workflows, init, current: await init(), data: () => data }
  }
  return { root, a: await open(crypto.randomUUID()), b: await open(crypto.randomUUID()) }
}

it('isolates same-name projects in real repositories and replays only the original main board', async () => {
  const { a, b } = await fixture()
  expect(await a.init()).toEqual(a.current)
  expect(a.data().workspaceItems.map(item => item.kind)).toEqual(['canvas'])
  expect((await a.projects.list('session')).map(item => item.id)).toEqual([a.current.sessionId])
  expect((await a.projects.list('task'))[0]?.value.sessionId).toBe(a.current.sessionId)
  expect(a.current.projectId).not.toBe(b.current.projectId)
  expect(await b.projects.get('project', a.current.projectId)).toBeUndefined()
  await expect(b.workflows.getWorkflow(a.current.workflowId)).rejects.toThrow()
  await expect(b.projects.assertTask(b.current.projectId, a.current.boardId)).rejects.toThrow()
  expect((await a.workflows.getWorkflow(a.current.workflowId)).nodes).toHaveLength(0)
})

it('blocks managed data even if the user granted the common parent and the path is known', async () => {
  const { root, a, b } = await fixture()
  await writeFile(join(a.paths.profile, 'private.txt'), 'A')
  await writeFile(join(root, 'public.txt'), 'ok')
  const grants = new CreativeDirectoryGrants(b.projects, [b.paths.domains])
  const projectId = b.current.projectId
  const { grantId } = await grants.grant({ operationId: 'grant', projectId, directory: root }) as { grantId: string }
  expect((await grants.entries({ projectId, grantId })).entries.map(entry => entry.name)).toEqual(['public.txt'])
  await expect(grants.resolve(projectId, grantId, join(a.paths.profile.slice(root.length + 1), 'private.txt'))).rejects.toThrow()
  await expect(grants.grant({ operationId: 'private', projectId, directory: a.paths.profile })).rejects.toThrow()
})

it.each(['..', '', 'A/B', 'x:stream', 'CON', '0'.repeat(36)])('rejects untrusted instance key %s', key => {
  expect(() => projectPaths('profile', key)).toThrow()
})
