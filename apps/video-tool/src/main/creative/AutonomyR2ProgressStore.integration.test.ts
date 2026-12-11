import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeEffectGateService } from './CreativeEffectGate'
import { creativeRuntimeProgressPort } from './CreativeRuntimeProgressStore'
import { RuntimeToolLoopGuard } from './runtime/RuntimeToolLoopGuard'
import { creativeFingerprint } from './CreativeStore'
import type { RuntimeNoProgressProof, RuntimeProgressState } from './runtime/contracts'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/progress-store'); await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 16 ? 'Passed' : 'Failed', expectedProofs: 16, actualProofs: proofs.length,
    boundary: 'Actual Main progress port + CreativeProjectService + CreativeEffectGateService + SQLite/CAS. Production RuntimeToolLoopGuard generates state/proof; local reader outcomes and correction transport receipt are deterministic data. No model/runtime executable, supplier, Electron process or packaged UI was run.', officialRuntime: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', actualPackage: 'Unrun', proofs }, null, 2) + '\n', { flag: 'wx' })
})
const runtimeSessionId = 'original-runtime-session', inputId = 'original-runtime-input', runtimeKey = 'original-runtime-epoch'
function guardState() {
  const guard = new RuntimeToolLoopGuard(runtimeSessionId, inputId)
  const read = (n: number) => guard.returned({ sessionId: runtimeSessionId, inputId, messageId: `model-${n}`, callId: `read-${n}`, toolName: 'canvas_read', args: { workflowId: 'native-workflow' } }, { operationId: `native-read-${n}`, state: 'read', targetRefs: [], result: { id: 'native-workflow', revision: 1, nodes: [{ id: 'kept-node', data: { text: 'Real saved content is unchanged' } }], edges: [] } })
  for (let n = 0; n < 3; n++) read(n)
  guard.transported('exact-transported-correction-request', 'chat_completions')
  read(4); read(5); guard.freeze()
  const state = guard.snapshot(), proof = guard.stopProof()!
  expect(proof).toBeDefined(); expect(proof.stateHash).toBe(creativeFingerprint(state))
  return { state, proof }
}
async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/progress-store'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  let repository = new SqliteGenerationRepository(database), projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)), gates = new CreativeEffectGateService(projects), media = false
  cleanup.push(() => repository.close())
  const created = await projects.createProject({ operationId: 'progress-project', title: 'R2 durable known input stop', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  await projects.commit('persist-current-and-FIFO-and-content', {}, [
    { kind: 'operation', id: 'original-user-input', projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, runtimeSessionId, runtimeKey, inputId, text: 'Create then verify this native work' } },
    { kind: 'operation', id: 'next-FIFO-input', projectId: created.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: created.sessionId, inputId: 'next-original-input-id', text: 'This successor must survive an internal stop', queueOrder: 2 } },
    { kind: 'document', id: 'existing-native-document', projectId: created.projectId, expectedRevision: 0, value: { kind: 'document', text: 'Keep already completed native work', sourceSessionId: created.sessionId } },
  ], null)
  const serialize = async <T>(_sessionId: string, run: () => Promise<T>): Promise<T> => run()
  const port = () => creativeRuntimeProgressPort({ projects, gates, projectId: created.projectId, runtimeKey, serialize, pendingMedia: async () => media })
  return { directory, database, created, get projects() { return projects }, get gates() { return gates }, get port() { return port() }, serialize,
    setMedia: () => { media = true },
    reopen: async () => { await repository.close(); repository = new SqliteGenerationRepository(database); projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)); gates = new CreativeEffectGateService(projects) },
    mutateInput: async (patch: Record<string, unknown>) => { const row = (await projects.get('operation', 'original-user-input'))!; await projects.commit(`change-input-${row.revision}`, {}, [{ kind: 'operation', id: row.id, projectId: created.projectId, expectedRevision: row.revision, value: { ...row.value, ...patch } }], null) },
    addGate: () => gates.recordUnknown({ scope: { ...created, operationId: 'actual-unknown-original-effect' }, tool: 'canvas_apply', reason: 'response_lost' }),
  }
}
describe('Autonomy R2 production Main no-progress persistence and stop CAS', () => {
  it('persists/restores bounded original state, accepts exact replay and refuses stale/conflicting sequences or identities', async () => {
    const f = await fixture(), { state } = guardState()
    expect(await f.port.restore!(runtimeSessionId, inputId)).toBeUndefined()
    await f.port.persist(runtimeSessionId, inputId, state)
    await expect(f.port.restore!(runtimeSessionId, inputId)).resolves.toEqual(state)
    await expect(f.port.persist(runtimeSessionId, inputId, state)).resolves.toBeUndefined()
    await expect(f.port.persist(runtimeSessionId, inputId, { ...state, observations: 999 })).rejects.toThrow('runtime_progress_sequence_conflict')
    await expect(f.port.persist(runtimeSessionId, inputId, { ...state, sequence: state.sequence - 1 })).rejects.toThrow('runtime_progress_sequence_stale')
    await expect(f.port.persist(runtimeSessionId, inputId, { ...state, inputId: 'forged-input' })).rejects.toThrow('runtime_progress_identity_invalid')
    await expect(f.port.persist('other-runtime-session', inputId, { ...state, sessionId: 'other-runtime-session' })).rejects.toThrow('runtime_progress_input_changed')
    expect(await f.port.restore!('other-runtime-session', inputId)).toBeUndefined()
    proofs.push({ id: 'save-restore-sequence-and-original-input-authority', state })
  })
  it('commits only current input terminal state while preserving FIFO, session and artifacts; rereads the same proof across restart', async () => {
    const f = await fixture(), { state, proof } = guardState(), beforeQueue = (await f.projects.get('operation', 'next-FIFO-input'))!, beforeDocument = (await f.projects.get('document', 'existing-native-document'))!, beforeSession = await f.projects.session(f.created.sessionId)
    await f.port.persist(runtimeSessionId, inputId, state)
    const committed = await f.port.commitStop!(proof)
    expect(committed).toMatchObject({ revision: 1 })
    const current = (await f.projects.get('operation', 'original-user-input'))!, stored = (await f.projects.get('operation', committed!.operationId))!
    expect(current.value).toMatchObject({ phase: 'failed', internalStopOperationId: committed!.operationId, inputId, error: { code: 'runtime_no_progress_stopped', scope: 'input' } })
    expect(stored.value).toMatchObject({ kind: 'runtime_known_stop', phase: 'completed', stateHash: proof.stateHash, proof })
    expect(await f.projects.get('operation', beforeQueue.id)).toEqual(beforeQueue)
    expect(await f.projects.get('document', beforeDocument.id)).toEqual(beforeDocument)
    expect(await f.projects.session(f.created.sessionId)).toEqual(beforeSession)
    expect((await f.projects.session(f.created.sessionId)).value.paused).not.toBe(true)
    await expect(f.port.commitStop!(proof)).resolves.toEqual(committed)
    await f.reopen()
    await expect(f.port.restore!(runtimeSessionId, inputId)).resolves.toEqual(state)
    await expect(f.port.commitStop!(proof)).resolves.toEqual(committed)
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toHaveLength(1)
    proofs.push({ id: 'known-current-input-stop-keeps-FIFO-session-native-content-and-restarts', committed, proof, beforeQueue: beforeQueue.value, savedInput: current.value, database: f.database })
  })
  it.each(['undelivered', 'state-hash', 'old-runtime-key', 'old-runtime-session', 'gate', 'executing-operation', 'unknown-operation', 'media', 'work', 'continuation', 'user-stop', 'paused-session'] as const)('refuses a safe-stop certificate for %s', async fault => {
    const f = await fixture(), { state, proof } = guardState(); await f.port.persist(runtimeSessionId, inputId, state)
    let candidate: RuntimeNoProgressProof = proof
    if (fault === 'undelivered') { const { transportedAt: _at, requestFingerprint: _request, ...correction } = proof.correction; candidate = { ...proof, correction } }
    if (fault === 'state-hash') candidate = { ...proof, stateHash: 'a'.repeat(64) }
    if (fault === 'old-runtime-key') await f.mutateInput({ runtimeKey: 'new-runtime-epoch' })
    if (fault === 'old-runtime-session') await f.mutateInput({ runtimeSessionId: 'new-runtime-session' })
    if (fault === 'gate') await f.addGate()
    if (fault === 'media') f.setMedia()
    if (fault === 'user-stop') await f.mutateInput({ stopRequested: true })
    if (fault === 'executing-operation' || fault === 'unknown-operation') await f.projects.commit(`seed-${fault}`, {}, [{ kind: 'operation', id: fault, projectId: f.created.projectId, expectedRevision: 0, value: { phase: fault === 'executing-operation' ? 'executing' : 'reconciliation_required', scope: { ...f.created, operationId: fault } } }], null)
    if (fault === 'work') await f.projects.commit('seed-nonterminal-work', {}, [{ kind: 'work', id: 'unfinished-child', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running' } }], null)
    if (fault === 'continuation') await f.projects.commit('seed-nonterminal-continuation', {}, [{ kind: 'continuation', id: 'waiting-original-media', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'waiting_media' } }], null)
    if (fault === 'paused-session') { const session = await f.projects.session(f.created.sessionId); await f.projects.commit('human-paused-session', {}, [{ kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, paused: true } }], null) }
    await expect(f.port.commitStop!(candidate)).resolves.toBeUndefined()
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toHaveLength(0)
    expect((await f.projects.get('operation', 'original-user-input'))!.value.phase).toBe('running')
    if (fault === 'gate') expect((await f.gates.list(f.created.projectId))[0]!.value.active).toBe(true)
    proofs.push({ id: `stop-certificate-refused-${fault}`, noTerminalCertificate: true })
  })
  it('rejects a new gate inserted after all inspections using the same SQLite collection CAS and preserves its unknown effect', async () => {
    const f = await fixture(), { state, proof } = guardState(); await f.port.persist(runtimeSessionId, inputId, state)
    const commit = f.projects.commit.bind(f.projects); let injected = false
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (args[0].startsWith('no-progress-stop:') && !injected) { injected = true; await f.addGate() }
      return commit(...args)
    })
    await expect(f.port.commitStop!(proof)).rejects.toThrow()
    expect(injected).toBe(true)
    expect((await f.projects.get('operation', 'original-user-input'))!.value.phase).toBe('running')
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.kind === 'runtime_known_stop')).toHaveLength(0)
    expect((await f.gates.list(f.created.projectId))[0]!.value).toMatchObject({ active: true, unknownEffects: [{ operationId: 'actual-unknown-original-effect' }] })
    proofs.push({ id: 'late-new-gate-invalidates-collection-CAS', injected, gatePreserved: true, noTerminalCertificate: true })
  })
  it('refuses an untransported saved state even if the proposed proof claims a transported correction', async () => {
    const f = await fixture(), { state, proof } = guardState(), { transportedAt: _at, requestFingerprint: _request, ...correction } = state.correction!
    const untransported: RuntimeProgressState = { ...state, correction }
    await f.port.persist(runtimeSessionId, inputId, untransported)
    const claimed: RuntimeNoProgressProof = { ...proof, stateHash: creativeFingerprint(untransported) }
    await expect(f.port.commitStop!(claimed)).resolves.toBeUndefined()
    expect((await f.projects.get('operation', 'original-user-input'))!.value.phase).toBe('running')
    proofs.push({ id: 'proof-transport-claim-cannot-replace-saved-transport-fact', refused: true })
  })
})
