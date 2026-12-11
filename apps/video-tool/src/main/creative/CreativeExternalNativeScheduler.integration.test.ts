import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeExternalNativeScheduler } from './CreativeExternalNativeScheduler'

const repositories: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(repositories.splice(0).map(repository => repository.close())) })
it('shares durable project native budgets, retains unknown reservations after restart, and never starts a runtime', async () => {
  const parent = resolve('../../tmp/creative-harness/external-scheduler'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'profile-')), database = join(root, 'generation.sqlite')
  const repository = new SqliteGenerationRepository(database); repositories.push(repository)
  const data = new VideoToolDataStore(join(root, 'data.json')), projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'scheduler-project', title: 'Native scheduler', creationMode: 'mixed' }) as { projectId: string }
  let budget = 2
  const settings = async () => ({ generationBudget: budget, mediaConcurrency: 1 })
  const scheduler = new CreativeExternalNativeScheduler({ projects, settings })
  await scheduler.reserve(created.projectId, 'media', 'original-one')
  await scheduler.reserve(created.projectId, 'media', 'original-one')
  await expect(scheduler.reserve(created.projectId, 'media', 'other-session-two')).rejects.toMatchObject({ code: 'media_concurrency_limit', outcome: 'not_executed' })
  await scheduler.settle(created.projectId, 'media', 'original-one', 'unknown')
  await repository.close()
  const reopened = new SqliteGenerationRepository(database); repositories.push(reopened)
  const restoredProjects = new CreativeProjectService(reopened, data), restored = new CreativeExternalNativeScheduler({ projects: restoredProjects, settings })
  const recovered = await restored.recover(created.projectId)
  expect(recovered.works).toEqual([]); expect(recovered.budgets.media.reservations).toEqual(['original-one'])
  await expect(restored.reserve(created.projectId, 'media', 'new-id-cannot-bypass')).rejects.toMatchObject({ code: 'media_concurrency_limit' })
  await restored.settle(created.projectId, 'media', 'original-one', 'completed')
  await restored.reserve(created.projectId, 'media', 'other-session-two')
  await restored.settle(created.projectId, 'media', 'other-session-two', 'not_submitted')
  await restored.reserve(created.projectId, 'media', 'third-known-original')
  await restored.settle(created.projectId, 'media', 'third-known-original', 'completed')
  await expect(restored.reserve(created.projectId, 'media', 'budget-exceeded')).rejects.toMatchObject({ code: 'media_budget_exceeded' })
  budget = 3; await restored.reserve(created.projectId, 'media', 'explicit-budget-change')
  await restored.reserve(created.projectId, 'render', 'render-one')
  await expect(restored.reserve(created.projectId, 'render', 'render-two')).rejects.toMatchObject({ code: 'render_concurrency_limit' })
  const snapshot = await restored.snapshot(created.projectId)
  expect(snapshot?.budgets.media).toMatchObject({ limit: 3, completed: ['original-one', 'third-known-original'], reservations: ['explicit-budget-change'] })
  expect((await restoredProjects.list('work', created.projectId))).toEqual([])
  expect((await restoredProjects.list('operation', created.projectId)).every(row => row.id === CreativeExternalNativeScheduler.storeId(created.projectId))).toBe(true)
})
it('adopts existing runtime scheduler budgets once, deduplicating consumed identities while preserving unknown holds', async () => {
  const parent = resolve('../../tmp/creative-harness/external-scheduler'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'legacy-')), repository = new SqliteGenerationRepository(join(root, 'generation.sqlite')); repositories.push(repository)
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(root, 'data.json')))
  const created = await projects.createProject({ operationId: 'legacy-project', title: 'Legacy native scheduler', creationMode: 'mixed' }) as { projectId: string }
  const snapshot = { projectId: created.projectId, revision: 1, paused: false, works: [], takenOverTargets: [], maxAgents: 2, budgets: { media: { limit: 20, reservations: ['unknown-original'], completed: ['known-consumed'] }, render: { limit: 10, reservations: ['unknown-render'], completed: [] } } }
  await projects.commit('seed-legacy-schedulers', {}, [
    { kind: 'operation', id: `scheduler-${created.projectId}`, projectId: created.projectId, expectedRevision: 0, value: { snapshot } },
    { kind: 'operation', id: `scheduler-${created.projectId}:session:binding`, projectId: created.projectId, expectedRevision: 0, value: { snapshot: { ...snapshot, budgets: { ...snapshot.budgets, media: { ...snapshot.budgets.media, reservations: ['unknown-original', 'second-unknown'], completed: ['known-consumed', 'unknown-original'] } } } } },
  ], null)
  const scheduler = new CreativeExternalNativeScheduler({ projects, settings: async () => ({ generationBudget: 20, mediaConcurrency: 2 }) })
  const recovered = await scheduler.recover(created.projectId)
  expect(recovered.budgets.media).toMatchObject({ reservations: ['unknown-original', 'second-unknown'], completed: ['known-consumed'] })
  expect(recovered.budgets.render.reservations).toEqual(['unknown-render'])
  await expect(scheduler.reserve(created.projectId, 'media', 'new-external-id')).rejects.toMatchObject({ code: 'media_concurrency_limit' })
  await expect(scheduler.reserve(created.projectId, 'render', 'new-render-id')).rejects.toMatchObject({ code: 'render_concurrency_limit' })
  await scheduler.settle(created.projectId, 'media', 'unknown-original', 'completed')
  const restored = new CreativeExternalNativeScheduler({ projects, settings: async () => ({ generationBudget: 20, mediaConcurrency: 2 }) })
  expect((await restored.recover(created.projectId)).budgets.media.reservations).toEqual(['second-unknown'])
})
