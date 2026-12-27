import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeEffectGateService } from './CreativeEffectGate'
import { CreativeGoalContracts } from './CreativeGoalContracts'
import { CreativeContinuations } from './CreativeContinuations'
import { continueCreativeGoal } from './CreativeGoalRepair'
import { creativeRuntimeProgressPort } from './CreativeRuntimeProgressStore'
import { creativeFingerprint } from './CreativeStore'
import { RuntimeToolLoopGuard } from './runtime/RuntimeToolLoopGuard'
import type { GoalNativeReader, GoalProposal } from './CreativeGoalTypes'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
const runtimeSessionId = 'actual-owned-runtime-session', runtimeKey = 'same-main-runtime-binding', rootId = 'original-main-user-turn', rootInputId = 'original-main-runtime-input'
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const directory = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/root-progress-budget')
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 15 ? 'Passed' : 'Failed', expectedProofs: 15, actualProofs: proofs.length,
    boundary: 'Actual production Main RuntimeProgressPort, GoalContracts/GoalRepair/Continuations, ProjectService and disk SQLite transactions. Production LoopGuard generates observations/correction/stop proofs; native reader and correction transport receipt data are controlled local fixtures. No official runtime executable, autonomous inference, supplier, Electron Main process or packaged UI is claimed.', officialRuntime: 'Unrun', actualPackage: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', proofs }, null, 2) + '\n', { flag: 'wx' })
})
function unchangedRead(guard: RuntimeToolLoopGuard, inputId: string, number: number) {
  guard.returned({ sessionId: runtimeSessionId, inputId, messageId: `message-${number}`, callId: `new-call-${number}`, toolName: 'canvas_read', args: { workflowId: 'original-native-canvas' } }, { operationId: `native-read-${inputId}-${number}`, state: 'read', targetRefs: [], result: { id: 'original-native-canvas', revision: 7, nodes: [{ id: 'original-node', data: { text: 'Keep this already saved editable original' } }], edges: [] } })
}
function sameLoadedSchema(guard: RuntimeToolLoopGuard, inputId: string, number: number) {
  guard.returned({ sessionId: runtimeSessionId, inputId, messageId: `schema-message-${number}`, callId: `schema-call-${number}`, toolName: 'native_load_modules', args: { modules: ['canvas'], toolNames: ['canvas_read'] } }, { operationId: `schema-read-${number}`, state: 'read', targetRefs: [], result: { tools: [{ name: 'canvas_read', schemaHash: 'actual-loaded-schema-hash' }] } })
}
function originalGuard() {
  const guard = new RuntimeToolLoopGuard(runtimeSessionId, rootInputId)
  sameLoadedSchema(guard, rootInputId, 0)
  for (let n = 0; n < 3; n++) unchangedRead(guard, rootInputId, n)
  expect(guard.correction()).toBeTruthy()
  guard.transported('original-input-actually-transported-request', 'chat_completions')
  return guard
}
async function fixture(discussion = false) {
  const temporary = resolve('../../tmp/autonomy-r2-validation/root-progress-budget'); await mkdir(temporary, { recursive: true })
  const directory = await mkdtemp(join(temporary, 'profile-')), databasePath = join(directory, 'generation.sqlite'), dataPath = join(directory, 'data.json')
  let database = new SqliteGenerationRepository(databasePath), projects = new CreativeProjectService(database, new VideoToolDataStore(dataPath)), gates = new CreativeEffectGateService(projects)
  cleanup.push(() => database.close())
  const created = await projects.createProject({ operationId: 'create-root-budget-project', title: 'Independent persisted root loop budget', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const text = discussion ? '只讨论创作思路，不创建作品。' : '只补齐原生正文缺失部分，保留已有内容和同一目标预算，读取当前原件核验。', ref = { kind: 'chat_message' as const, id: 'native-text', parentId: 'native-chat', revision: 1 }
  const frozen = { settings: { reviewPolicy: 'automatic', modelId: 'authorized-local-model' }, modelConfigId: 'authorized-local-model', configurationFingerprint: 'original-model-config', nativeModelBinding: { modelId: 'local-model', providerId: 'local-provider', protocol: 'chat_completions', toolCallingVerified: true }, nativeContextPermission: { accessPolicy: 'project_native', writeTargetRefs: [] }, nativeGoalTurnId: rootId, nativeGoalText: text, nativeGoalMessageId: 'original-user-message', inputContext: 'Original admitted native context', permissions: { projectId: created.projectId, context: [] } }
  const session = await projects.session(created.sessionId)
  await projects.commit('admit-original-user-root', {}, [
    { kind: 'settings', id: 'creative-settings', expectedRevision: 0, value: { reviewPolicy: 'automatic' } },
    { kind: 'operation', id: rootId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, runtimeSessionId, runtimeKey, inputId: rootInputId, text, context: [], frozenInput: frozen } },
    { kind: 'operation', id: 'original-following-FIFO', projectId: created.projectId, expectedRevision: 0, value: { phase: 'queued', sessionId: created.sessionId, inputId: 'human-original-successor', text: 'Keep this following human input', queueOrder: 99 } },
    { kind: 'document', id: 'saved-original-artifact', projectId: created.projectId, expectedRevision: 0, value: { text: 'Keep this native editable work', sourceSessionId: created.sessionId } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'original-user-message', turnId: rootId, role: 'user', text, createdAt: '2026-11-17T00:00:00Z' }] } },
  ], null)
  const forbidden = vi.fn(async (): Promise<never> => { throw Error('No model/media/subwork dispatch is authorized by this state-only test') })
  const reader: GoalNativeReader = { resolveExisting: async (_context, target) => ({ ref: target }), created: forbidden, read: async () => ({ kind: 'text', ref, token: 'saved-native-revision-1', text: 'Incomplete current native body' }), delivery: forbidden, adoption: forbidden, observations: forbidden, versions: async (_context, reads) => Object.fromEntries(reads.map(r => [r.key, r.token])) }
  let goals = new CreativeGoalContracts(projects, reader)
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'target', kind: 'chat_message', source: 'existing', ref }], requirements: [{ id: 'complete-native-body', kind: 'text_exact', targetSlot: 'target', text: 'Complete required native body' }] }
  if (discussion) {
    const pending = await goals.propose({ ...created, operationId: 'propose-discussion' }, rootId, { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] })
    const answered = await goals.answerHuman({ operationId: 'human-confirm', projectId: created.projectId, decisionId: pending.decisionId, expectedRevision: pending.revision, answer: 'confirm_complete_checklist' })
    await projects.commit('human-confirm:continue', {}, [{ kind: 'operation', id: 'human-confirm:continue', projectId: created.projectId, expectedRevision: 0, value: {
      phase: 'running', sessionId: created.sessionId, runtimeSessionId, runtimeKey, inputId: 'discussion-input',
      frozenInput: { ...frozen, nativeGoalDecisionId: answered.decisionId },
      decisionFollowup: { decisionId: answered.decisionId, revision: answered.revision },
    } }], null)
  } else expect((await goals.proposeAutonomous({ ...created, operationId: 'derive-original-policy-goal' }, rootId, proposal)).state).toBe('policy_admitted')
  const port = () => creativeRuntimeProgressPort({ projects, gates, projectId: created.projectId, runtimeKey, serialize: async <T>(_session: string, run: () => Promise<T>) => run(), pendingMedia: async () => false })
  const mutate = async (id: string, patch: Record<string, unknown>) => { const row = (await projects.get('operation', id))!; await projects.commit(`mutate-${id}-${row.revision}`, {}, [{ kind: 'operation', id, projectId: created.projectId, expectedRevision: row.revision, value: { ...row.value, ...patch } }], null) }
  const runRepair = async () => continueCreativeGoal({ projects, gates, goals, reader, continuations: new CreativeContinuations({ projects, observe: forbidden, admit: forbidden, authorizeDispatch: forbidden, dispatch: forbidden }) }, (await projects.get('operation', rootId))!, await goals.evaluateRoot(created.projectId, rootId, true))
  return { directory, databasePath, created, forbidden, get projects() { return projects }, get gates() { return gates }, get port() { return port() }, mutate, runRepair,
    budget: () => projects.get('operation', `goal-progress:${rootId}`),
    repairs: async () => (await projects.list('operation', created.projectId)).filter(r => r.value.repairOf === rootId),
    queueRepair: async () => { expect(await runRepair()).toBe('repair_queued'); const repair = (await projects.list('operation', created.projectId)).find(r => r.value.repairOf === rootId)!; await mutate(repair.id, { phase: 'running', runtimeSessionId, runtimeKey }); return (await projects.get('operation', repair.id))! },
    addGate: () => gates.recordUnknown({ scope: { ...created, operationId: 'exact-old-unknown-effect' }, tool: 'canvas_apply', reason: 'response_lost' }),
    reopen: async () => { await database.close(); database = new SqliteGenerationRepository(databasePath); projects = new CreativeProjectService(database, new VideoToolDataStore(dataPath)); gates = new CreativeEffectGateService(projects); goals = new CreativeGoalContracts(projects, reader) },
  }
}
async function rootPersisted(f: Awaited<ReturnType<typeof fixture>>) {
  const state = originalGuard().snapshot(); await f.port.persist(runtimeSessionId, rootInputId, state); return state
}
async function finishedRootWithRepair(f: Awaited<ReturnType<typeof fixture>>) {
  const state = await rootPersisted(f); await f.mutate(rootId, { phase: 'completed' }); const repair = await f.queueRepair(); return { state, repair, repairInputId: String(repair.value.inputId) }
}

describe('Autonomy R2 real SQLite root progress budget across missing-work inputs', () => {
  it('atomically saves the original input and shared root state, retains it through GoalRepair admission and real SQLite reopen', async () => {
    const f = await fixture(), { state, repair, repairInputId } = await finishedRootWithRepair(f), budget = (await f.budget())!
    expect(budget.value).toMatchObject({ rootTurnId: rootId, attempts: [{ inputOperationId: repair.id }], runtimeProgress: { ownerOperationId: rootId, runtimeKey, state } })
    const restored = (await f.port.restore!(runtimeSessionId, repairInputId))!
    expect(restored).toMatchObject({ sessionId: runtimeSessionId, inputId: repairInputId, sequence: 0, phase: 'active', observations: state.observations, recent: state.recent, outcomes: state.outcomes, loadedSchemas: state.loadedSchemas, afterCorrection: [] })
    expect(restored.correction).toEqual({ factsHash: state.correction!.factsHash, atObservation: state.correction!.atObservation })
    expect(restored.correction).not.toHaveProperty('transportedAt'); expect(restored.correction).not.toHaveProperty('requestFingerprint')
    const hash = creativeFingerprint(restored); await f.reopen()
    expect(creativeFingerprint(await f.port.restore!(runtimeSessionId, repairInputId))).toBe(hash)
    expect(await f.budget()).toEqual(budget); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'root-state-CAS-preserved-by-repair-and-restart-exact-hash', databasePath: f.databasePath, state, inherited: restored, inheritedHash: hash, budget })
  })
  it('requires a new actual-input transport and commits only the exact repair stop proof without stopping root, FIFO, native work or session', async () => {
    const f = await fixture(), { state, repair, repairInputId } = await finishedRootWithRepair(f), rootBefore = (await f.projects.get('operation', rootId))!, fifo = (await f.projects.get('operation', 'original-following-FIFO'))!, artifact = (await f.projects.get('document', 'saved-original-artifact'))!, session = await f.projects.session(f.created.sessionId)
    const inherited = (await f.port.restore!(runtimeSessionId, repairInputId))!, guard = new RuntimeToolLoopGuard(runtimeSessionId, repairInputId, inherited)
    expect(guard.shouldStop()).toBe(false); expect(guard.stopProof()).toBeUndefined(); expect(guard.correction()).toContain(repairInputId)
    const inheritedCorrection = guard.snapshot().correction
    sameLoadedSchema(guard, repairInputId, 29)
    expect(guard.snapshot().loadedSchemas).toEqual(state.loadedSchemas); expect(guard.snapshot().correction).toEqual(inheritedCorrection)
    unchangedRead(guard, repairInputId, 30); unchangedRead(guard, repairInputId, 31)
    expect(guard.shouldStop()).toBe(false); expect(guard.snapshot().observations).toBe(state.observations + 3)
    guard.transported('repair-input-new-transport-request', 'responses'); unchangedRead(guard, repairInputId, 32); unchangedRead(guard, repairInputId, 33); guard.freeze()
    const stopped = guard.snapshot(), proof = guard.stopProof()!; expect(proof.correction.requestFingerprint).toBe('repair-input-new-transport-request'); expect(proof.inputId).toBe(repairInputId)
    await f.port.persist(runtimeSessionId, repairInputId, stopped)
    expect((await f.budget())!.value.runtimeProgress).toEqual({ ownerOperationId: repair.id, runtimeKey, state: stopped })
    const commit = await f.port.commitStop!(proof); expect(commit).toMatchObject({ revision: 1 })
    expect((await f.projects.get('operation', repair.id))!.value).toMatchObject({ phase: 'failed', internalStopOperationId: commit!.operationId })
    expect(await f.projects.get('operation', rootId)).toEqual(rootBefore); expect(await f.projects.get('operation', fifo.id)).toEqual(fifo); expect(await f.projects.get('document', artifact.id)).toEqual(artifact); expect(await f.projects.session(session.id)).toEqual(session)
    await f.reopen(); expect(await f.port.commitStop!(proof)).toEqual(commit); expect(await f.port.restore!(runtimeSessionId, repairInputId)).toEqual(stopped)
    expect(await f.runRepair()).toBe('stopped'); expect(await f.repairs()).toHaveLength(1)
    proofs.push({ id: 'inherited-correction-needs-current-input-transport-exact-per-input-stop', repairId: repair.id, stopped, proof, commit, preservedRootHash: creativeFingerprint(rootBefore) })
  })
  it.each(['owner-running', 'owner-unknown', 'gate', 'root-unconfirmed', 'root-stopping', 'root-budget-reset'] as const)('refuses cross-input handoff for %s without changing the saved root lane', async fault => {
    const f = await fixture(), state = await rootPersisted(f)
    await f.mutate(rootId, { phase: 'completed' }); const repair = await f.queueRepair(), repairInputId = String(repair.value.inputId)
    if (fault === 'owner-running') await f.mutate(rootId, { phase: 'running' })
    if (fault === 'owner-unknown') await f.mutate(rootId, { phase: 'reconciliation_required' })
    if (fault === 'gate') await f.addGate()
    if (fault === 'root-unconfirmed' || fault === 'root-stopping') {
      await f.mutate(rootId, { phase: 'running' }); await f.port.persist(runtimeSessionId, rootInputId, { ...state, sequence: state.sequence + 1, phase: fault === 'root-unconfirmed' ? 'unconfirmed' : 'stopping' }); await f.mutate(rootId, { phase: 'completed' })
    }
    const before = (await f.budget())!
    if (fault === 'root-budget-reset') {
      const reset = new RuntimeToolLoopGuard(runtimeSessionId, repairInputId).snapshot()
      await expect(f.port.persist(runtimeSessionId, repairInputId, { ...reset, sequence: 1 })).rejects.toThrow('runtime_progress_root_budget_reset')
    } else {
      await expect(f.port.restore!(runtimeSessionId, repairInputId)).rejects.toThrow(fault.startsWith('owner-') ? 'runtime_progress_root_owner_active' : 'runtime_progress_root_unresolved')
      const candidate = { ...state, inputId: repairInputId, sequence: 1, afterCorrection: [], correction: { factsHash: state.correction!.factsHash, atObservation: state.correction!.atObservation } }
      await expect(f.port.persist(runtimeSessionId, repairInputId, candidate)).rejects.toThrow(fault.startsWith('owner-') ? 'runtime_progress_root_owner_active' : 'runtime_progress_root_unresolved')
    }
    expect(await f.budget()).toEqual(before); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: `cross-input-root-handoff-refused-${fault}`, beforeHash: creativeFingerprint(before), repairId: repair.id })
  })
  it('refuses a late old-owner persist after repair takes ownership, without root rollback or changing the original known transport', async () => {
    const f = await fixture(), { state, repair, repairInputId } = await finishedRootWithRepair(f), inherited = (await f.port.restore!(runtimeSessionId, repairInputId))!, guard = new RuntimeToolLoopGuard(runtimeSessionId, repairInputId, inherited)
    unchangedRead(guard, repairInputId, 50); await f.port.persist(runtimeSessionId, repairInputId, guard.snapshot()); const before = (await f.budget())!
    await expect(f.port.persist(runtimeSessionId, rootInputId, { ...state, sequence: state.sequence + 10 })).rejects.toThrow('runtime_progress_input_changed')
    await f.mutate(rootId, { phase: 'failed' })
    await expect(f.port.persist(runtimeSessionId, rootInputId, { ...state, sequence: state.sequence + 10 })).rejects.toThrow('runtime_progress_root_owner_active')
    expect(await f.budget()).toEqual(before); expect((before.value.runtimeProgress as { ownerOperationId: string }).ownerOperationId).toBe(repair.id)
    proofs.push({ id: 'late-old-owner-cannot-rollback-shared-root', beforeHash: creativeFingerprint(before), repairId: repair.id })
  })
  it('rolls back per-input progress when the shared root CAS changes before the same SQLite transaction', async () => {
    const f = await fixture(), { repairInputId } = await finishedRootWithRepair(f), inherited = (await f.port.restore!(runtimeSessionId, repairInputId))!, guard = new RuntimeToolLoopGuard(runtimeSessionId, repairInputId, inherited)
    unchangedRead(guard, repairInputId, 70)
    const commit = f.projects.commit.bind(f.projects); let inserted = false
    const spy = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (!inserted && args[0].startsWith('runtime-progress:')) { inserted = true; const current = (await f.budget())!; await commit('concurrent-shared-budget-touch', {}, [{ kind: 'operation', id: current.id, projectId: f.created.projectId, expectedRevision: current.revision, value: { ...current.value, independentlyObserved: true } }], null) }
      return commit(...args)
    })
    try { await expect(f.port.persist(runtimeSessionId, repairInputId, guard.snapshot())).rejects.toThrow() } finally { spy.mockRestore() }
    expect(inserted).toBe(true)
    const records = await f.projects.list('operation', f.created.projectId)
    expect(records.filter(r => r.value.kind === 'runtime_progress' && r.value.inputOperationId !== rootId)).toHaveLength(0)
    expect((await f.budget())!.value).toMatchObject({ independentlyObserved: true, runtimeProgress: { ownerOperationId: rootId } })
    expect(await f.port.restore!(runtimeSessionId, repairInputId)).toEqual(inherited)
    proofs.push({ id: 'shared-root-and-input-state-same-CAS-transaction-rollback', inserted, preservedOwner: rootId })
  })
  it('keeps parallel workers independent and refuses a later repair when the shared root is stopped or unconfirmed', async () => {
    const f = await fixture(), state = await rootPersisted(f), before = (await f.budget())!, workerInputId = 'independent-worker-input'
    await f.projects.commit('admit-real-scoped-worker-row', {}, [{ kind: 'operation', id: 'parallel-worker-operation', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, runtimeSessionId, runtimeKey, inputId: workerInputId, workItemId: 'parallel-worker', frozenInput: { nativeGoalTurnId: rootId } } }], null)
    expect(await f.port.restore!(runtimeSessionId, workerInputId)).toBeUndefined()
    const worker = new RuntimeToolLoopGuard(runtimeSessionId, workerInputId); unchangedRead(worker, workerInputId, 90); await f.port.persist(runtimeSessionId, workerInputId, worker.snapshot())
    expect(await f.budget()).toEqual(before); expect(await f.port.restore!(runtimeSessionId, workerInputId)).toEqual(worker.snapshot())
    await f.port.persist(runtimeSessionId, rootInputId, { ...state, sequence: state.sequence + 1, phase: 'unconfirmed' }); expect(await f.runRepair()).toBe('unknown'); expect(await f.repairs()).toHaveLength(0)
    await f.port.persist(runtimeSessionId, rootInputId, { ...state, sequence: state.sequence + 2, phase: 'stopping' }); expect(await f.runRepair()).toBe('stopped'); expect(await f.repairs()).toHaveLength(0); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'workers-independent-and-root-unresolved-does-not-create-repair', savedRoot: before, workerState: worker.snapshot() })
  })
})

describe('human-confirmed discussion progress', () => {
  const inputId = 'discussion-input', operationId = 'human-confirm:continue'
  it('inherits the original budget after reopen and refuses active owners, resets and unresolved effects', async () => {
    const f = await fixture(true), state = await rootPersisted(f)
    await expect(f.port.restore!(runtimeSessionId, inputId)).rejects.toThrow('runtime_progress_root_owner_active')
    await f.mutate(rootId, { phase: 'completed' })
    await f.reopen()
    const inherited = (await f.port.restore!(runtimeSessionId, inputId))!
    expect(inherited).toMatchObject({ inputId, sequence: 0, observations: state.observations, recent: state.recent })
    expect(inherited.correction).not.toHaveProperty('transportedAt')
    const before = await f.budget()
    await expect(f.port.persist(runtimeSessionId, inputId, { ...inherited, observations: 0, sequence: 1 })).rejects.toThrow('runtime_progress_root_budget_reset')
    await f.addGate()
    await expect(f.port.restore!(runtimeSessionId, inputId)).rejects.toThrow('runtime_progress_root_unresolved')
    await expect(f.port.persist(runtimeSessionId, inputId, { ...inherited, sequence: 1 })).rejects.toThrow('runtime_progress_root_unresolved')
    expect(await f.budget()).toEqual(before)
    proofs.push({ id: 'discussion-retains-budget-owner-and-gates', inherited })
  })
  it('rejects mismatched decisions, scope injection and an unrelated follow-up operation', async () => {
    const f = await fixture(true)
    await rootPersisted(f)
    await f.mutate(rootId, { phase: 'completed' })
    const followup = (await f.projects.get('operation', operationId))!, before = await f.budget()
    const ref = followup.value.decisionFollowup as { decisionId: string; revision: number }
    const candidate = (await f.port.restore!(runtimeSessionId, inputId))!
    for (const patch of [
      { decisionFollowup: { ...ref, decisionId: 'unrelated' } },
      { decisionFollowup: { ...ref, revision: ref.revision - 1 } },
      { goalScope: { rootTurnId: rootId, requirementIds: ['injected'] } },
      { continuationId: 'unrelated' },
      { frozenInput: { ...followup.value.frozenInput as object, nativeGoalText: 'changed' } },
    ]) {
      await f.mutate(operationId, patch)
      await expect(f.port.restore!(runtimeSessionId, inputId)).rejects.toThrow('runtime_progress_root_scope_changed')
      await expect(f.port.persist(runtimeSessionId, inputId, { ...candidate, sequence: 1 })).rejects.toThrow('runtime_progress_root_scope_changed')
      await f.mutate(operationId, { ...followup.value, goalScope: undefined, continuationId: undefined })
    }
    await f.projects.commit('unrelated', {}, [{ kind: 'operation', id: 'unrelated', projectId: f.created.projectId, expectedRevision: 0, value: { ...followup.value, inputId: 'copied-input' } }], null)
    await expect(f.port.restore!(runtimeSessionId, 'copied-input')).rejects.toThrow('runtime_progress_root_scope_changed')
    // Matching document fields alone cannot replace the stored human-answer receipt.
    const replay = vi.spyOn(f.projects, 'replay').mockResolvedValueOnce(undefined)
    try { await expect(f.port.restore!(runtimeSessionId, inputId)).rejects.toThrow('runtime_progress_root_scope_changed') }
    finally { replay.mockRestore() }
    expect(await f.port.restore!(runtimeSessionId, inputId)).toEqual(candidate)
    expect(await f.budget()).toEqual(before)
    proofs.push({ id: 'discussion-requires-exact-human-followup' })
  })
  it('rolls back both progress records when the saved decision changes during persistence', async () => {
    const f = await fixture(true)
    await rootPersisted(f)
    await f.mutate(rootId, { phase: 'completed' })
    const candidate = (await f.port.restore!(runtimeSessionId, inputId))!, before = await f.budget()
    const ref = (await f.projects.get('operation', operationId))!.value.decisionFollowup as { decisionId: string }
    const d = (await f.projects.get('document', ref.decisionId))!, commit = f.projects.commit.bind(f.projects)
    const spy = vi.spyOn(f.projects, 'commit').mockImplementationOnce(async (...args) => {
      await commit('concurrent-decision-change', {}, [{ kind: 'document', id: d.id, projectId: f.created.projectId, expectedRevision: d.revision, value: { ...d.value, answer: 'revise_complete_checklist' } }], null)
      return commit(...args)
    })
    try { await expect(f.port.persist(runtimeSessionId, inputId, { ...candidate, sequence: 1 })).rejects.toThrow() } finally { spy.mockRestore() }
    await expect(f.port.restore!(runtimeSessionId, inputId)).rejects.toThrow('runtime_progress_root_scope_changed')
    expect(await f.budget()).toEqual(before)
    expect((await f.projects.list('operation', f.created.projectId)).some(row => row.value.inputOperationId === operationId)).toBe(false)
    proofs.push({ id: 'discussion-decision-cas-rollback' })
  })
  it('never admits a native repair without its required scope', async () => {
    const f = await fixture(), { repair, repairInputId } = await finishedRootWithRepair(f)
    await f.mutate(repair.id, { goalScope: undefined, decisionFollowup: { decisionId: 'unrelated', revision: 2 } })
    await expect(f.port.restore!(runtimeSessionId, repairInputId)).rejects.toThrow('runtime_progress_root_scope_changed')
    proofs.push({ id: 'native-repair-still-requires-scope' })
  })
})
