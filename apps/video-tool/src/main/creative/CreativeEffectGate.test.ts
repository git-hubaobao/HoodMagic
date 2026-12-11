import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeEffectGateService, CreativeEffectReconciliationError } from './CreativeEffectGate'

const repositories: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(repositories.splice(0).map(repository => repository.close())) })
async function setup() {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime/effect-gates'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(path.join(parent, 'profile-'))
  const database = path.join(root, 'generation.sqlite'), repository = new SqliteGenerationRepository(database); repositories.push(repository)
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(root, 'data.json'))), created = await projects.createProject({ operationId: 'project', title: 'Unknown effect admission', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'session-two', projectId: created.projectId, title: 'Independent primary' }) as { sessionId: string }
  for (const workItemId of ['worker-one', 'worker-two']) await projects.commit(`create-${workItemId}`, {}, [{ kind: 'work', id: workItemId, projectId: created.projectId, expectedRevision: 0, value: { sessionId: created.sessionId, state: 'running' } }], null)
  const scope: CreativeToolScope = { projectId: created.projectId, sessionId: created.sessionId, workItemId: 'worker-one', operationId: 'unknown-call-one' }
  return { root, database, repository, projects, created, second, scope, gates: new CreativeEffectGateService(projects) }
}
describe('production SQLite unknown-effect admission gates', () => {
  it('records an explicit human reconciliation with an optional note without resubmitting the original unknown operation', async () => {
    const {gates,scope,projects}=await setup()
    await projects.commit('original-unknown-record',{},[{kind:'operation',id:scope.operationId,projectId:scope.projectId,expectedRevision:0,value:{scope,tool:'canvas_apply',phase:'reconciliation_required'}}],null)
    const original=await projects.get('operation',scope.operationId)
    await gates.recordUnknown({scope,tool:'canvas_apply',reason:'response_lost'})
    const [gate]=await gates.list(scope.projectId)
    await gates.releaseFromHuman({operationId:'explicit-confirmation',projectId:scope.projectId,gateId:gate!.id,expectedRevision:gate!.revision,reason:''})
    const history=(await gates.list(scope.projectId,false))[0]!
    expect(history.value.lastRelease!.reason).toContain('will not be resubmitted')
    expect(history.value.lastRelease!.effectOperationIds).toEqual([scope.operationId])
    expect(await projects.get('operation',scope.operationId)).toEqual(original)
  })
  it('blocks later writes with a different call identity in the affected worker while keeping reads and sibling/independent work available', async () => {
    const { gates, scope, second } = await setup()
    await gates.recordUnknown({ scope, tool: 'chat_image_generate', reason: 'outcome_unknown' })
    await expect(gates.assertAllowed({ ...scope, operationId: 'new-call-id' }, 'write')).rejects.toBeInstanceOf(CreativeEffectReconciliationError)
    await gates.assertAllowed({ ...scope, operationId: 'read-existing-result' }, 'read')
    await gates.assertAllowed({ ...scope, workItemId: 'worker-two', operationId: 'sibling-call' }, 'write')
    await gates.assertAllowed({ projectId: scope.projectId, sessionId: second.sessionId, operationId: 'other-primary' }, 'write')
    expect((await gates.list(scope.projectId))[0]!.value.unknownEffects).toMatchObject([{ operationId: scope.operationId, tool: 'chat_image_generate', reason: 'outcome_unknown' }])
  })
  it('persists across reconstruction and only exact explicit human release reopens admission without changing original unknown receipts', async () => {
    const { gates, scope, database, repository, root } = await setup()
    const unknown = { scope, tool: 'ext_fixture_write_lost', reason: 'response_lost' as const }
    await gates.recordUnknown(unknown); await repository.close()
    const reopened = new SqliteGenerationRepository(database); repositories.push(reopened)
    const projects = new CreativeProjectService(reopened, new VideoToolDataStore(path.join(root, 'data.json'))), restored = new CreativeEffectGateService(projects), gate = (await restored.list(scope.projectId))[0]!
    await expect(restored.assertAllowed({ ...scope, operationId: 'after-restart' }, 'write')).rejects.toThrow('unknown outcome')
    await expect(restored.releaseFromHuman({ operationId: 'stale-release', projectId: scope.projectId, gateId: gate.id, expectedRevision: 0, reason: 'Inspected provider receipt' })).rejects.toThrow('changed')
    const release = { operationId: 'human-release', projectId: scope.projectId, gateId: gate.id, expectedRevision: gate.revision, reason: 'Inspected the original receipt and explicitly resumed independent writes.' }
    await restored.releaseFromHuman(release); await restored.releaseFromHuman(release)
    await restored.assertAllowed({ ...scope, operationId: 'after-human-release' }, 'write')
    await restored.recordUnknown(unknown) // delayed duplicate event cannot reactivate a released gate.
    expect(await restored.list(scope.projectId)).toHaveLength(0)
    const history = (await restored.list(scope.projectId, false))[0]!; expect(history.value.lastRelease!.effectOperationIds).toEqual([scope.operationId])
    expect((await projects.snapshot(scope.projectId)).events.filter(event => event.type === 'effect_reconciliation_released_by_human')).toHaveLength(1)
  })
  it('merges concurrent uncertain effects with CAS and a session gate covers its workers without stopping another primary session', async () => {
    const { gates, scope, second } = await setup(), primary = { projectId: scope.projectId, sessionId: scope.sessionId, operationId: 'primary-unknown-one' }
    await Promise.all([gates.recordUnknown({ scope: primary, tool: 'ext_fixture_write_lost', reason: 'response_lost' }), gates.recordUnknown({ scope: { ...primary, operationId: 'primary-unknown-two' }, tool: 'library_upload', reason: 'cancel_outcome_unknown' })])
    const [gate] = await gates.list(scope.projectId); expect(gate!.value.level).toBe('session'); expect(gate!.value.unknownEffects).toHaveLength(2)
    await expect(gates.assertAllowed({ ...primary, operationId: 'next-primary-write' }, 'write')).rejects.toThrow('unknown outcome')
    await expect(gates.assertAllowed({ ...scope, operationId: 'next-child-write' }, 'write')).rejects.toThrow('unknown outcome')
    await gates.assertAllowed({ projectId: scope.projectId, sessionId: second.sessionId, operationId: 'other-primary' }, 'write')
  })
  it('keeps the first observation when startup reports a different reason and never reactivates a human-released effect', async () => {
    const { gates, scope, database, repository, root } = await setup()
    const first = await gates.recordUnknown({ scope, tool: 'chat_image_generate', reason: 'response_lost' })
    const observed = (await gates.list(scope.projectId))[0]!
    await repository.close()
    const reopened = new SqliteGenerationRepository(database); repositories.push(reopened)
    const projects = new CreativeProjectService(reopened, new VideoToolDataStore(path.join(root, 'data.json'))), restored = new CreativeEffectGateService(projects)
    expect(await restored.recordUnknown({ scope, tool: 'chat_image_generate', reason: 'runtime_interrupted' })).toEqual(first)
    const gate = (await restored.list(scope.projectId))[0]!
    expect(gate.revision).toBe(observed.revision)
    expect(gate.value.unknownEffects).toEqual(observed.value.unknownEffects)
    expect(gate.value.unknownEffects[0]!.reason).toBe('response_lost')
    await restored.releaseFromHuman({ operationId: 'different-reason-human-release', projectId: scope.projectId, gateId: gate.id, expectedRevision: gate.revision, reason: 'Checked the recorded image task; resume only future work.' })
    expect(await restored.recordUnknown({ scope, tool: 'chat_image_generate', reason: 'cancel_outcome_unknown' })).toEqual(first)
    expect(await restored.list(scope.projectId)).toHaveLength(0)
    await restored.assertAllowed({ ...scope, operationId: 'future-work' }, 'write')
    expect((await projects.snapshot(scope.projectId)).events.filter(event => event.type === 'effect_reconciliation_required')).toHaveLength(1)
  })
  it('supports an explicit project-wide gate and rejects cross-project/cross-session/changed-operation authority', async () => {
    const { gates, scope, projects, second } = await setup()
    const other = await projects.createProject({ operationId: 'other-project', title: 'Other project', creationMode: 'chat' }) as { projectId: string; sessionId: string }
    await expect(gates.recordUnknown({ scope: { ...scope, projectId: other.projectId }, tool: 'chat_video_generate', reason: 'outcome_unknown' })).rejects.toThrow('outside the project')
    await expect(gates.assertAllowed({ ...scope, sessionId: second.sessionId }, 'write')).rejects.toThrow('outside the session')
    const input = { scope, tool: 'generation_cancel', reason: 'cancel_outcome_unknown' as const, level: 'project' as const }; await gates.recordUnknown(input)
    await expect(gates.recordUnknown({ ...input, tool: 'chat_image_generate' })).rejects.toThrow('different input')
    await expect(gates.assertAllowed({ projectId: scope.projectId, sessionId: second.sessionId, operationId: 'project-gated-write' }, 'write')).rejects.toThrow('unknown outcome')
    await gates.assertAllowed({ projectId: other.projectId, sessionId: other.sessionId, operationId: 'other-project-write' }, 'write')
    const gate = (await gates.list(scope.projectId))[0]!
    await expect(gates.releaseFromHuman({ operationId: 'cross-project-release', projectId: other.projectId, gateId: gate.id, expectedRevision: gate.revision, reason: 'Attempt' })).rejects.toThrow('outside this project')
  })
})
