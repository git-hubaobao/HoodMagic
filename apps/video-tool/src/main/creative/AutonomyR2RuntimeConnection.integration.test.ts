import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeEffectGateService } from './CreativeEffectGate'
import { recordCreativeRuntimeConnection, creativeRuntimeSynchronizing } from './CreativeRuntimeConnection'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/runtime-connection'); await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 5 ? 'Passed' : 'Failed', expectedProofs: 5, actualProofs: proofs.length,
    boundary: 'Actual production Main connection recorder/project service/effect gate/SQLite and session read-check CAS. Connection events are deterministic values. No live socket/runtime reconnection, model, supplier, Electron process or actual packaged UI was exercised.', proofs }, null, 2) + '\n', { flag: 'wx' })
})
async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/runtime-connection'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  let repository = new SqliteGenerationRepository(database), projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)), gates = new CreativeEffectGateService(projects)
  cleanup.push(() => repository.close())
  const created = await projects.createProject({ operationId: 'connection-project', title: 'R2 current runtime connection facts', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const session = await projects.session(created.sessionId)
  await projects.commit('bind-original-runtime', {}, [
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeBinding: 'current-runtime-key', runtimeSessionId: 'current-runtime-session' } },
    { kind: 'operation', id: 'original-current-input', projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'original-input-id', sessionId: session.id, runtimeKey: 'current-runtime-key', runtimeSessionId: 'current-runtime-session' } },
    { kind: 'work', id: 'actual-running-child', projectId: created.projectId, expectedRevision: 0, value: { state: 'running', sessionId: session.id } },
  ], null)
  const gate = await gates.recordUnknown({ scope: { ...created, operationId: 'original-unknown-write' }, tool: 'canvas_apply', reason: 'response_lost' })
  return { created, database, gate, get projects() { return projects }, get gates() { return gates },
    record: (state: string, runtimeKey = 'current-runtime-key', projectId = created.projectId) => recordCreativeRuntimeConnection(projects, { ...created, projectId, runtimeKey, state }),
    synchronizing: async () => creativeRuntimeSynchronizing(projects, await projects.session(created.sessionId)),
    records: async () => (await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'runtime_connection'),
    changeSession: async (patch: Record<string, unknown>) => { const current = await projects.session(created.sessionId); await projects.commit(`change-session-${current.revision}`, {}, [{ kind: 'session', id: current.id, projectId: created.projectId, expectedRevision: current.revision, value: { ...current.value, ...patch } }], null) },
    reopen: async () => { await repository.close(); repository = new SqliteGenerationRepository(database); projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)); gates = new CreativeEffectGateService(projects) },
  }
}
describe('Autonomy R2 persisted connection facts remain separate from execution and effects', () => {
  it('persists the exact current binding and runtime session and makes duplicate observations idempotent', async () => {
    const f = await fixture(); expect(await f.synchronizing()).toBe(false)
    expect(await creativeRuntimeSynchronizing(f.projects, undefined)).toBe(false)
    expect(await f.record('reconnecting')).toBe(true); expect(await f.synchronizing()).toBe(true)
    const before = await f.records(); expect(before).toHaveLength(1)
    expect(before[0]!.value).toEqual({ kind: 'runtime_connection', sessionId: f.created.sessionId, runtimeKey: 'current-runtime-key', runtimeSessionId: 'current-runtime-session', state: 'reconnecting' })
    expect(await f.record('reconnecting')).toBe(true); expect(await f.records()).toEqual(before)
    proofs.push({ id: 'exact-current-binding-and-idempotent-connection-observation', record: before[0], noObservationIsNotLiveEvidence: true })
  })
  it('reconnection only updates connection facts, preserving unknown gate, current input, work and session even across SQLite reopen', async () => {
    const f = await fixture(), input = await f.projects.get('operation', 'original-current-input'), work = await f.projects.get('work', 'actual-running-child'), session = await f.projects.session(f.created.sessionId), gates = await f.gates.list(f.created.projectId)
    await f.record('reconnecting'); await f.record('connected'); expect(await f.synchronizing()).toBe(false)
    const records = await f.records(); expect(records).toHaveLength(1); expect(records[0]!.revision).toBe(2)
    await f.reopen(); expect(await f.synchronizing()).toBe(false); expect(await f.records()).toEqual(records)
    expect(await f.projects.get('operation', 'original-current-input')).toEqual(input); expect(await f.projects.get('work', 'actual-running-child')).toEqual(work); expect(await f.projects.session(f.created.sessionId)).toEqual(session); expect(await f.gates.list(f.created.projectId)).toEqual(gates)
    expect(gates[0]!.value).toMatchObject({ active: true, unknownEffects: [{ operationId: 'original-unknown-write' }] })
    proofs.push({ id: 'connected-does-not-complete-input-or-work-or-clear-unknown', records, unchangedGate: gates[0], database: f.database })
  })
  it('ignores old binding and wrong project callbacks and refuses observations when Main has no admitted runtime session', async () => {
    const f = await fixture(); await f.record('reconnecting'); const before = await f.records()
    expect(await f.record('connected', 'old-runtime-key')).toBe(false); expect(await f.record('connected', 'current-runtime-key', 'other-project')).toBe(false); expect(await f.records()).toEqual(before)
    await f.changeSession({ runtimeSessionId: undefined })
    expect(await f.record('connected')).toBe(false); expect(await f.records()).toEqual(before); expect(await f.synchronizing()).toBe(false)
    proofs.push({ id: 'old-binding-wrong-project-and-unbound-runtime-refused', unchangedRecord: before[0] })
  })
  it('does not apply an old runtime connection record to a replacement binding or accept its late connected callback', async () => {
    const f = await fixture(); await f.record('reconnecting'); const before = await f.records(), gates = await f.gates.list(f.created.projectId)
    await f.changeSession({ runtimeBinding: 'replacement-runtime-key', runtimeSessionId: 'replacement-runtime-session' })
    expect(await f.synchronizing()).toBe(false); expect(await f.record('connected')).toBe(false); expect(await f.records()).toEqual(before)
    expect(await f.record('reconnecting', 'replacement-runtime-key')).toBe(true); expect(await f.synchronizing()).toBe(true)
    await f.reopen(); expect(await f.synchronizing()).toBe(true)
    expect(await f.records()).toHaveLength(2); expect(await f.gates.list(f.created.projectId)).toEqual(gates)
    proofs.push({ id: 'replacement-binding-freshness-and-late-old-callback-isolation', records: await f.records(), unchangedGate: gates[0] })
  })
  it('rejects a session replacement racing the connection commit using the same SQLite read-check CAS', async () => {
    const f = await fixture(), commit = f.projects.commit.bind(f.projects); let injected = false
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (args[0].startsWith('runtime-connection:') && !injected) { injected = true; await f.changeSession({ runtimeBinding: 'racing-replacement-key', runtimeSessionId: 'racing-replacement-session' }) }
      return commit(...args)
    })
    await expect(f.record('reconnecting')).rejects.toThrow()
    expect(injected).toBe(true); expect(await f.records()).toHaveLength(0)
    expect((await f.projects.session(f.created.sessionId)).value.runtimeBinding).toBe('racing-replacement-key')
    expect((await f.gates.list(f.created.projectId))[0]!.value.active).toBe(true)
    expect((await f.projects.get('operation', 'original-current-input'))!.value.phase).toBe('running')
    proofs.push({ id: 'racing-session-replacement-fails-atomic-session-CAS', injected, noStaleConnectionSaved: true, gatePreserved: true })
  })
})
