import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeEffectGateService } from '../CreativeEffectGate'
import { creativeRuntimeProgressPort, readCreativeRuntimeKnownStop } from '../CreativeRuntimeProgressStore'
import { RuntimeInputNoProgressError, RuntimeToolLoopGuard } from './RuntimeToolLoopGuard'
import { HarnessScheduler, type HarnessSchedulerSnapshot } from './HarnessScheduler'
import type { CreativeRuntimeAdapter } from './contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const runtimeKey = 'original-worker-epoch', runtimeSessionId = 'original-worker-runtime', inputId = 'original-worker-input', workItemId = 'original-work'
function stoppedState(currentInput = inputId) {
  const guard = new RuntimeToolLoopGuard(runtimeSessionId, currentInput)
  const read = (index: number) => guard.returned({ sessionId: runtimeSessionId, inputId: currentInput, messageId: `message-${index}`, callId: `call-${index}`, toolName: 'canvas_read', args: { workflowId: 'native' } }, { operationId: `read-${index}`, state: 'read', targetRefs: [], result: { id: 'native', revision: 1, nodes: [], edges: [] } })
  for (let index = 0; index < 3; index++) read(index)
  guard.transported('exact-correction-transport', 'responses'); read(4); read(5); guard.freeze()
  return { state: guard.snapshot(), proof: guard.stopProof()! }
}
async function fixture(continuation = false) {
  const parent = path.resolve('../../tmp/autonomy-r2-runtime/worker-progress'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), database = path.join(root, 'generation.sqlite'), data = path.join(root, 'data.json')
  let repository = new SqliteGenerationRepository(database), projects = new CreativeProjectService(repository, new VideoToolDataStore(data))
  cleanup.push(() => repository.close())
  const created = await projects.createProject({ operationId: 'project', title: 'Worker durable internal stop', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  await projects.commit('seed-input-worker-fifo', {}, [
    { kind: 'operation', id: 'worker-input-operation', projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, runtimeSessionId, runtimeKey, inputId, workItemId, ...(continuation ? { continuationId: 'worker-continuation', dispatchClaimId: 'original-claim', dispatchBoundaryVersion: 1 } : {}) } },
    { kind: 'work', id: workItemId, projectId: created.projectId, expectedRevision: 0, value: { sessionId: created.sessionId, state: 'running', runtimeSessionId, inputId, deliveries: [{ operationId: 'existing-write', state: 'completed' }] } },
    { kind: 'operation', id: 'later-primary-input', projectId: created.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: created.sessionId, inputId: 'later-input' } },
    ...(continuation ? [{ kind: 'continuation' as const, id: 'worker-continuation', projectId: created.projectId, expectedRevision: 0, value: { state: 'dispatching', sessionId: created.sessionId, workItemId, runtimeInputOperationId: 'worker-input-operation', dispatchClaimId: 'original-claim', dispatchBoundaryVersion: 1 } }] : []),
  ], null)
  const port = () => creativeRuntimeProgressPort({ projects, gates: new CreativeEffectGateService(projects), projectId: created.projectId, runtimeKey, serialize: async <T>(_session: string, run: () => Promise<T>) => run(), pendingMedia: async () => false })
  return { root, created, get projects() { return projects }, get port() { return port() },
    reopen: async () => { await repository.close(); repository = new SqliteGenerationRepository(database); projects = new CreativeProjectService(repository, new VideoToolDataStore(data)) },
    patch: async (kind: 'operation' | 'work' | 'continuation', id: string, patch: Record<string, unknown>) => { const record = (await projects.get(kind, id))!; await projects.commit(`patch-${kind}-${id}-${record.revision}`, {}, [{ kind, id, projectId: created.projectId, expectedRevision: record.revision, value: { ...record.value, ...patch } }], null) },
  }
}

describe('production Main worker/continuation stop transaction and scheduler authority', () => {
  it.each([false, true])('atomically stops only its own worker and exact continuation=%s, retaining work and FIFO across reopen', async continuation => {
    const f = await fixture(continuation), { state, proof } = stoppedState(); await f.port.persist(runtimeSessionId, inputId, state)
    const commit = await f.port.commitStop(proof); expect(commit).toBeDefined()
    const error = new RuntimeInputNoProgressError(proof, commit!), identity = { ...f.created, runtimeKey, runtimeSessionId, inputId, workItemId }
    expect(await readCreativeRuntimeKnownStop(f.projects, identity, error)).toEqual({ operationId: commit!.operationId })
    const work = (await f.projects.get('work', workItemId))!; expect(work.value).toMatchObject({ state: 'failed', error: 'runtime_no_progress_stopped', internalStopOperationId: commit!.operationId, deliveries: [{ operationId: 'existing-write' }] })
    if (continuation) expect((await f.projects.get('continuation', 'worker-continuation'))?.value).toMatchObject({ state: 'cancelled', error: 'runtime_no_progress_stopped', observedInputPhase: 'failed', internalStopOperationId: commit!.operationId })
    expect((await f.projects.get('operation', 'later-primary-input'))?.value.phase).toBe('queued'); expect(Boolean((await f.projects.session(f.created.sessionId)).value.paused)).toBe(false)
    await f.reopen(); expect(await f.port.commitStop(proof)).toEqual(commit); expect(await f.port.restore!(runtimeSessionId, inputId)).toEqual(state)
    expect(await readCreativeRuntimeKnownStop(f.projects, identity, error)).toEqual({ operationId: commit!.operationId })
    expect(await readCreativeRuntimeKnownStop(f.projects, { ...identity, runtimeKey: 'obsolete-epoch' }, error)).toBeUndefined()
    expect(await readCreativeRuntimeKnownStop(f.projects, identity, new Error('runtime_no_progress_stopped'))).toBeUndefined()
    const output = path.resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/worker-stop'); await mkdir(output, { recursive: true })
    await writeFile(path.join(output, `atomic-${continuation}-${Date.now()}.json`), JSON.stringify({ status: 'Passed', boundary: 'Production Main progress store, real SQLite transaction/CAS, deterministic guard states. No official runtime, autonomous model, media supplier or packaged UI.', root: f.root, continuation, commit, proof, work: work.value, retainedFifo: true, reopenedProof: true }, null, 2))
  })

  it.each(['wrong-work-input', 'wrong-runtime-session', 'unrelated-running-work', 'continuation-claim', 'continuation-input', 'post-transport-short-window'] as const)('refuses %s without converting unrelated or uncertain execution into a terminal proof', async fault => {
    const f = await fixture(true), { state, proof } = stoppedState()
    if (fault === 'wrong-work-input') await f.patch('work', workItemId, { inputId: 'other-input' })
    if (fault === 'wrong-runtime-session') await f.patch('work', workItemId, { runtimeSessionId: 'other-runtime' })
    if (fault === 'unrelated-running-work') await f.projects.commit('unrelated-work', {}, [{ kind: 'work', id: 'other-work', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running' } }], null)
    if (fault === 'continuation-claim') await f.patch('continuation', 'worker-continuation', { dispatchClaimId: 'new-claim' })
    if (fault === 'continuation-input') await f.patch('continuation', 'worker-continuation', { runtimeInputOperationId: 'other-original' })
    await f.port.persist(runtimeSessionId, inputId, state)
    expect(await f.port.commitStop(fault === 'post-transport-short-window' ? { ...proof, afterCorrectionCycles: 1 } : proof)).toBeUndefined()
    expect((await f.projects.get('work', workItemId))?.value.state).toBe('running'); expect((await f.projects.get('operation', 'worker-input-operation'))?.value.phase).toBe('running')
  })

  it('lets the scheduler classify a worker error only after the production Main proof is read back', async () => {
    const f = await fixture(); let snapshot: HarnessSchedulerSnapshot | undefined, scheduler!: HarnessScheduler
    const runtime: CreativeRuntimeAdapter = { start: async () => {}, health: async () => ({ healthy: true, version: 'deterministic-interface' }), createSession: async () => runtimeSessionId, listSessions: async () => [], messages: async () => [], stop: async () => {}, async *events() {}, close: async () => {}, send: async (_sessionId, _text, admittedInput) => {
      await f.patch('operation', 'worker-input-operation', { inputId: admittedInput }); await f.patch('work', workItemId, { inputId: admittedInput })
      const { state, proof } = stoppedState(admittedInput!); await f.port.persist(runtimeSessionId, admittedInput!, state); const commit = await f.port.commitStop(proof); expect(commit).toBeDefined(); throw new RuntimeInputNoProgressError(proof, commit!)
    } }
    scheduler = new HarnessScheduler({ projectId: f.created.projectId, runtime, store: { load: async () => snapshot, save: async (value, expected) => { expect(snapshot?.revision ?? 0).toBe(expected); snapshot = value } }, verifyDelivery: async () => false,
      verifyKnownStop: (work, error) => readCreativeRuntimeKnownStop(f.projects, { ...f.created, runtimeKey, workItemId: work.id, inputId: work.inputId, ...(work.runtimeSessionId ? { runtimeSessionId: work.runtimeSessionId } : {}) }, error),
    })
    await scheduler.initialize(); await scheduler.enqueue({ id: workItemId, sessionId: f.created.sessionId, objective: 'Verify the requested native task' }); await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]).toMatchObject({ state: 'failed', error: 'runtime_no_progress_stopped', internalStopOperationId: expect.any(String) })
    expect((await f.projects.get('operation', 'later-primary-input'))?.value.phase).toBe('queued')
  })
})
