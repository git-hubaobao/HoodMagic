import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function fixture() {
  const base = resolve('../../tmp/delegation-state')
  await mkdir(base, { recursive: true })
  const directory = await mkdtemp(join(base, 'test-'))
  function open() {
    const repository = new SqliteGenerationRepository(join(directory, 'test.sqlite'))
    const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json')))
    const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
      extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      runtimeCheck: async () => ({ installed: true, state: 'ready' }),
      resolveModel: async () => { throw Error('No model required for status reconstruction') },
    })
    return { projects, service, close: async () => { await service.close(); await repository.close() } }
  }
  let app = open()
  cleanup.push(() => app.close())
  const { projectId, sessionId } = await app.projects.createProject({ operationId: 'create', title: 'Two workers', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const turnId = 'parent', id = 'animation', scope = { projectId, sessionId, operationId: id }
  await app.projects.commit('parent-admitted', {}, [
    { kind: 'operation', id: turnId, projectId, expectedRevision: 0, value: { sessionId, inputId: 'parent-input', phase: 'completed', frozenInput: {}, toolOperationIds: [id, 'editing'] } },
    { kind: 'operation', id, projectId, expectedRevision: 0, value: { scope, phase: 'completed', tool: 'harness_delegate', receipt: { ...scope, tool: 'harness_delegate', phase: 'accepted', result: {workItemId:id} } } },
    { kind: 'work', id, projectId, expectedRevision: 0, value: { sessionId, role: id, state: 'failed', error: 'goal_conditions_incomplete' } },
    { kind: 'work', id: 'editing', projectId, expectedRevision: 0, value: { sessionId, role: 'editing', state: 'running' } },
  ], null)
  await app.projects.commit('later-worker-input', {}, [
    { kind: 'operation', id: 'delegate-turn:animation', projectId, expectedRevision: 0, value: { sessionId, inputId: 'worker-input', phase: 'completed', workItemId: id, turnId } },
    { kind: 'continuation', id: 'legacy-worker-wait', projectId, expectedRevision: 0, value: { sessionId, state: 'waiting_native', sourceOperationId: id, turnId, runtimeInputOperationId: 'never-admitted', scope } },
  ], null)
  return {
    get projects() { return app.projects },
    projectId, sessionId, turnId,
    read: async () => app.service.readiness({sessionId}),
    tick: async () => app.service.tickContinuations(),
    reopen: async () => { await app.close(); app = open() },
    finish: async (state: string) => app.projects.commit('finish', {}, [
      { kind: 'work', id: 'editing', projectId, expectedRevision: 1, value: { sessionId, role: 'editing', state } },
    ], null),
  }
}

it('keeps the parent identity through a partial failure, stale media wait and SQLite reopen', async () => {
  const f = await fixture()
  expect((await f.read()).run).toMatchObject({ state: 'running', turnId: f.turnId })
  await f.finish('succeeded')
  const failed = { run: { state: 'failed', turnId: f.turnId, outcome: 'failed', error: { code: 'creative_delegation_failed', retryable: false } }, controls: { canStop: false } }
  expect(await f.read()).toMatchObject(failed)
  await f.reopen()
  expect(await f.read()).toMatchObject(failed)
  await f.tick()
  expect((await f.projects.get('continuation','legacy-worker-wait'))?.value).toMatchObject({state:'cancelled',error:'delegation_observed_by_scheduler'})
  expect(await f.projects.get('operation','never-admitted')).toBeUndefined()
  expect(await f.read()).toMatchObject(failed)
  expect((await f.projects.get('work','editing'))?.value.state).toBe('succeeded')
  await f.projects.commit('later-input', {}, [
    { kind: 'operation', id: 'later', projectId: f.projectId, expectedRevision: 0, value: { sessionId: f.sessionId, inputId: 'new-message', phase: 'completed' } },
  ], null)
  expect((await f.read()).run).toMatchObject({ state: 'completed', turnId: 'later' })
})

it.each([['failed','failed'], ['waiting_generation','waiting_media'], ['reconciliation_required','reconciliation_required']])(
  'keeps the other worker in %s visible independently of a failed sibling', async (state, expected) => {
    const f = await fixture()
    await f.finish(state)
    expect((await f.read()).run).toMatchObject({ state: expected, turnId: f.turnId })
  })

it('does not suppress an unrelated real native wait on the same turn', async () => {
  const f = await fixture()
  await f.finish('failed')
  await f.projects.commit('real-media-wait', {}, [
    { kind:'continuation', id:'actual-media', projectId:f.projectId, expectedRevision:0, value:{sessionId:f.sessionId, turnId:f.turnId, sourceOperationId:'image', state:'waiting_native'} },
  ], null)
  expect((await f.read()).run.state).toBe('waiting_media')
})
