import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CreativeReadCheck } from '../../shared/creative/contracts'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { atLocalCasBoundary } from './CreativeLocalCasRejection'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const parent = resolve('../../tmp/creative-runtime/continuation-admission')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-'))
  const repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(join(directory, 'data.json'))
  const direct = new CreativeProjectService(repository, data)
  const created = await direct.createProject({ operationId: 'parent', title: 'Admission CAS', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  let beforeInputCommit: (() => Promise<void>) | undefined
  const store = { workbench: async (request: AnyWorkbenchStoreRequest) => {
    if (request.type === 'creativeCommit' && request.input.operationId === 'original-runtime-input' && beforeInputCommit) {
      const action = beforeInputCommit; beforeInputCommit = undefined; await action()
    }
    return repository.workbench(request as never)
  } } as WorkbenchStorePort
  const projects = new CreativeProjectService(store, data)
  const scope = { ...created, operationId: 'original-source' }
  await direct.commit('seed-main-continuation', {}, [
    { kind: 'link', id: 'source-link', projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'storyboard', objectId: 'source-book', access: 'write' } },
    { kind: 'operation', id: 'original-source', projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', scope, receipt: { targets: [{ kind: 'storyboard', id: 'source-book' }], artifacts: [] } } },
    { kind: 'continuation', id: 'original-step', projectId: created.projectId, expectedRevision: 0, value: { state: 'dispatching', sessionId: created.sessionId, scope, turnId: 'original-turn', objective: 'Continue the same approved work', sourceOperationId: 'original-source', runtimeInputOperationId: 'original-runtime-input', dispatchClaimId: 'original-claim', dispatchBoundaryVersion: 1, frozenInput: { settings: {} } } },
  ], null)
  const service = new CreativeHarnessService({ projects, directory,
    ports: {}, animation: {}, extensions: { close: async () => {} },
    runtimeExecutable: async () => { throw new Error('No runtime may be started by a rejected continuation') },
    runtimeCheck: async () => ({}), resolveModel: async () => { throw new Error('No model may be called') },
  } as unknown as ConstructorParameters<typeof CreativeHarnessService>[0])
  cleanup.push(() => service.close())
  const dispatch = async () => {
    const record = (await projects.get('continuation', 'original-step'))!
    return (service as unknown as { dispatchContinuation(record: unknown): Promise<void> }).dispatchContinuation(record)
  }
  return { ...created, repository, projects, direct, service, dispatch, setRace: (action: () => Promise<void>) => { beforeInputCommit = action } }
}

describe('Main continuation final admission transaction', () => {
  it.each(['new_manual_lease', 'revoke_link', 'archive_project', 'stop_session', 'revise_decision', 'new_unknown_gate'] as const)('rejects %s at the actual SQLite input boundary without an input or receipt', async change => {
    const f = await fixture()
    f.setRace(async () => {
      if (change === 'new_unknown_gate') {
        await f.service.gates.recordUnknown({ scope: { projectId: f.projectId, sessionId: f.sessionId, operationId: 'other-unknown' }, tool: 'storyboard_generate', reason: 'response_lost' })
        return
      }
      const kind = change === 'new_manual_lease' ? 'lease' : change === 'revoke_link' ? 'link' : change === 'archive_project' ? 'project' : change === 'stop_session' ? 'session' : 'document'
      const id = kind === 'lease' ? 'new-human-lease' : kind === 'link' ? 'source-link' : kind === 'project' ? f.projectId : kind === 'session' ? f.sessionId : 'new-human-decision'
      const prior = await f.direct.get(kind, id)
      const value = kind === 'lease' ? { targetId: 'source-book', active: true, actor: 'human' } : kind === 'link' ? { ...prior!.value, access: 'read' } : kind === 'project' ? { ...prior!.value, lifecycle: 'archived' } : kind === 'session' ? { ...prior!.value, paused: true } : { kind: 'decision', status: 'pending', sessionId: f.sessionId, question: 'Review the exact changed work' }
      await f.direct.commit(`race-${change}`, {}, [{ kind, id, ...(kind === 'project' ? {} : { projectId: f.projectId }), expectedRevision: prior?.revision ?? 0, value }], null)
    })
    await expect(f.dispatch()).rejects.toMatchObject({ code: 'revision_conflict', outcome: 'not_executed' })
    expect(await f.projects.get('operation', 'original-runtime-input')).toBeUndefined()
    expect(await f.repository.workbench({ type: 'creativeReceipt', input: { operationId: 'original-runtime-input' } })).toBeUndefined()
    const step = (await f.projects.get('continuation', 'original-step'))!
    expect(step.value).toMatchObject({ runtimeInputOperationId: 'original-runtime-input', dispatchClaimId: 'original-claim', state: 'dispatching' })
    expect((await f.projects.get('operation', 'original-source'))?.value.phase).toBe('completed')
    expect((await f.projects.list('operation', f.projectId)).filter(row => row.value.inputId)).toEqual([])
  })

  it('checks collection membership beyond one page and preserves a committed receipt on later scope changes', async () => {
    const f = await fixture()
    for (let start = 0; start < 1001; start += 400) {
      const mutations = Array.from({ length: Math.min(400, 1001 - start) }, (_, offset) => ({ kind: 'lease' as const, id: `lease-${String(start + offset).padStart(5, '0')}`, projectId: f.projectId, expectedRevision: 0, value: { targetId: 'unrelated', active: false } }))
      await f.direct.commit(`seed-leases-${start}`, {}, mutations, null)
    }
    const checks = await f.projects.readChecks(f.projectId, ['lease'])
    const last = (await f.direct.get('lease', 'lease-01000'))!
    await f.direct.commit('activate-last-lease', {}, [{ kind: 'lease', id: last.id, projectId: f.projectId, expectedRevision: last.revision, value: { ...last.value, active: true } }], null)
    const input = { exact: 'logical-original' }, mutations = [{ kind: 'operation' as const, id: 'guarded-input', projectId: f.projectId, expectedRevision: 0, value: { phase: 'queued' } }]
    await expect(atLocalCasBoundary('creative', () => f.projects.commit('guarded-input', input, mutations, { original: true }, undefined, checks))).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(await f.projects.get('operation', 'guarded-input')).toBeUndefined()
    const currentChecks: readonly CreativeReadCheck[] = await f.projects.readChecks(f.projectId, ['lease'])
    await f.projects.commit('guarded-input', input, mutations, { original: true }, undefined, currentChecks)
    await f.direct.commit('change-after-commit', {}, [{ kind: 'lease', id: 'post-commit', projectId: f.projectId, expectedRevision: 0, value: { active: true } }], null)
    expect(await f.projects.commit('guarded-input', input, mutations, { original: false }, undefined, currentChecks)).toEqual({ original: true })
    expect((await f.projects.get('operation', 'guarded-input'))?.revision).toBe(1)
  })
})
