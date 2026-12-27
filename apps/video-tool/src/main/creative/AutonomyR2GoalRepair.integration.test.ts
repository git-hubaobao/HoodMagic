import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeGoalContracts } from './CreativeGoalContracts'
import { CreativeEffectGateService } from './CreativeEffectGate'
import { CreativeContinuations } from './CreativeContinuations'
import { CreativeDecisionService } from './CreativeDecisionService'
import { continueCreativeGoal, CREATIVE_GOAL_REPAIR_LIMIT } from './CreativeGoalRepair'
import type { GoalNativeReader, GoalNativeRef, GoalNativeSnapshot, GoalProposal } from './CreativeGoalTypes'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/goal-repair'); await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 16 ? 'Passed' : 'Failed', expectedProofs: 16, actualProofs: proofs.length,
    boundary: 'Actual continueCreativeGoal/goal evaluator/automatic admission/continuation registration/Main gate/SQLite. Native object reader snapshots and model/media facts are deterministic fixtures. No runtime, actual model reasoning, supplier, Electron Main or packaged UI was executed.', officialRuntime: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', actualPackage: 'Unrun', proofs }, null, 2) + '\n', { flag: 'wx' })
})
const nativeRefs = [{ kind: 'chat_message' as const, id: 'saved-first-native-text', parentId: 'saved-native-chat', revision: 1 }, { kind: 'chat_message' as const, id: 'saved-second-native-text', parentId: 'saved-native-chat', revision: 1 }] as const
const goalProposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: nativeRefs.map((ref, index) => ({ id: `slot-${index}`, kind: 'chat_message', source: 'existing', ref })), requirements: [{ id: 'keep-passed-first', kind: 'text_exact', targetSlot: 'slot-0', text: 'Retain this already correct first text' }, { id: 'repair-only-second', kind: 'text_exact', targetSlot: 'slot-1', text: 'Required complete second native text' }] }
async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/goal-repair'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  let repository = new SqliteGenerationRepository(database), projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile))
  cleanup.push(() => repository.close())
  const created = await projects.createProject({ operationId: 'repair-project', title: 'R2 root-owned missing-work budget', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootId = 'original-complete-user-goal', text = '请自主完成两条原生正文，保留已经正确的第一条，只补齐第二条并读取核验。原始全文及模型/原件版本必须保留。'
  const refs = [{ kind: 'object', objectKind: 'chat_message', id: nativeRefs[0].id, parentId: nativeRefs[0].parentId, revision: 1 }], frozen = { settings: { reviewPolicy: 'automatic', modelId: 'authorized-local-model', providerId: 'authorized-local-provider' }, modelConfigId: 'authorized-local-model', configurationFingerprint: 'original-model-configuration', nativeModelBinding: { modelId: 'actual-authorized-model-id', providerId: 'authorized-local-provider', protocol: 'chat_completions', toolCallingVerified: true }, nativeContextPermission: { accessPolicy: 'project_native', writeTargetRefs: [] }, nativeGoalText: text, nativeGoalTurnId: rootId, nativeGoalMessageId: 'original-saved-user-message', inputContext: 'Exact originally admitted local reference facts', permissions: { projectId: created.projectId, context: refs } }
  const session = await projects.session(created.sessionId)
  await projects.commit('admit-saved-user-root', {}, [
    { kind: 'settings', id: 'creative-settings', expectedRevision: 0, value: { reviewPolicy: 'automatic' } },
    { kind: 'operation', id: rootId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: created.sessionId, inputId: 'original-runtime-input', text, context: refs, frozenInput: frozen, toolOperationIds: ['already-completed-native-write'] } },
    { kind: 'operation', id: 'already-completed-native-write', projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'chat_text_write', scope: { ...created, operationId: 'already-completed-native-write' }, receipt: { operationId: 'already-completed-native-write', phase: 'completed', artifacts: [nativeRefs[0]] } } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'original-saved-user-message', turnId: rootId, role: 'user', text, createdAt: '2026-11-17T00:00:00Z' }] } },
  ], null)
  const snapshots = new Map<string, GoalNativeSnapshot>([
    [nativeRefs[0].id, { kind: 'text', ref: nativeRefs[0], token: 'first-native-revision-1', text: 'Retain this already correct first text' }],
    [nativeRefs[1].id, { kind: 'text', ref: nativeRefs[1], token: 'second-native-revision-1', text: 'Incomplete second native text' }],
  ])
  let revoked = false
  const forbidden = vi.fn(async (): Promise<never> => { throw Error('Registration must never generate, collect, admit or dispatch another model input') })
  const reader: GoalNativeReader = {
    resolveExisting: async (_context, ref: GoalNativeRef) => ({ ref }), created: forbidden,
    read: async (_context, ref) => { if (revoked && ref.id === nativeRefs[1].id) throw Error('Current native permission revoked'); const found = snapshots.get(ref.id); if (!found) throw Error('Current native object unavailable'); return found },
    delivery: forbidden, adoption: forbidden, observations: forbidden, versions: async (_context, reads) => Object.fromEntries(reads.map(read => [read.key, read.token])),
  }
  let goals = new CreativeGoalContracts(projects, reader), gates = new CreativeEffectGateService(projects)
  const makeContinuations = () => new CreativeContinuations({ projects, observe: forbidden, admit: forbidden, authorizeDispatch: forbidden, dispatch: forbidden })
  let continuations = makeContinuations()
  const receipt = await goals.proposeAutonomous({ ...created, operationId: 'automatic-original-goal' }, rootId, goalProposal)
  expect(receipt.state).toBe('policy_admitted')
  return { directory, database, created, rootId, text, frozen, refs, snapshots, forbidden, reader, get projects() { return projects }, get goals() { return goals }, get gates() { return gates }, get continuations() { return continuations },
    revoke: () => { revoked = true },
    evaluate: () => goals.evaluateRoot(created.projectId, rootId, true),
    run: async () => continueCreativeGoal({ projects, gates, goals, reader, continuations }, (await projects.get('operation', rootId))!, await goals.evaluateRoot(created.projectId, rootId, true)),
    repairs: async () => (await projects.list('operation', created.projectId)).filter(row => row.value.repairOf === rootId),
    reopen: async () => { await repository.close(); repository = new SqliteGenerationRepository(database); projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)); goals = new CreativeGoalContracts(projects, reader); gates = new CreativeEffectGateService(projects); continuations = makeContinuations() },
  }
}
describe('Autonomy R2 durable root missing-work continuation', () => {
  it('queues only failed requirements and carries the full original goal, frozen authority/model and exact reference identities', async () => {
    const f = await fixture(), evaluation = await f.evaluate(), goal = (await f.goals.read(f.created.projectId, f.rootId))!
    expect(evaluation.conditions).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'keep-passed-first', status: 'Passed' }), expect.objectContaining({ id: 'repair-only-second', status: 'Failed' })]))
    expect(await f.run()).toBe('repair_queued')
    const repairs = await f.repairs(); expect(repairs).toHaveLength(1)
    const repair = repairs[0]!, objective = JSON.parse(String(repair.value.text))
    expect(objective).toMatchObject({ rootTurnId: f.rootId, goalHash: goal.hash, passedRequirementIds: ['keep-passed-first'], missing: [{ id: 'repair-only-second' }], existingOperationIds: ['already-completed-native-write'] })
    expect(repair.value).toMatchObject({ phase: 'queued', context: f.refs, frozenInput: f.frozen, goalScope: { rootTurnId: f.rootId, hash: goal.hash, generation: goal.generation, requirementIds: ['keep-passed-first', 'repair-only-second'] } })
    expect((await f.projects.session(f.created.sessionId)).value.messages).toHaveLength(1)
    expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'only-missing-root-budget-frozen-context-model-and-authority', evaluation, repair: repair.value, operationId: repair.id })
  })
  it('does not mint another repair for unchanged facts, including after real SQLite reopen', async () => {
    const f = await fixture(); expect(await f.run()).toBe('repair_queued')
    const before = (await f.repairs())[0]!, budget = (await f.projects.get('operation', `goal-progress:${f.rootId}`))!
    expect(await f.run()).toBe('stopped'); await f.reopen(); expect(await f.run()).toBe('stopped')
    expect(await f.repairs()).toEqual([before]); expect(await f.projects.get('operation', budget.id)).toEqual(budget)
    expect((budget.value.attempts as unknown[])).toHaveLength(1)
    proofs.push({ id: 'same-native-facts-same-repair-identity-after-restart', repairOperationId: before.id, inputId: before.value.inputId, budget: budget.value, database: f.database })
  })
  it('stops after the persisted three-step root budget despite changed native facts and restart', async () => {
    const f = await fixture(); expect(CREATIVE_GOAL_REPAIR_LIMIT).toBe(3)
    for (let index = 0; index < CREATIVE_GOAL_REPAIR_LIMIT; index++) {
      f.snapshots.set(nativeRefs[1].id, { kind: 'text', ref: nativeRefs[1], token: `changed-native-${index}`, text: `Still incomplete second text ${index}` })
      expect(await f.run()).toBe('repair_queued')
    }
    await f.reopen(); f.snapshots.set(nativeRefs[1].id, { kind: 'text', ref: nativeRefs[1], token: 'changed-after-budget-restart', text: 'Still not complete after restart' })
    expect(await f.run()).toBe('stopped')
    expect(await f.repairs()).toHaveLength(3)
    const budget = (await f.projects.get('operation', `goal-progress:${f.rootId}`))!
    expect(budget.value).toMatchObject({ limit: 3 }); expect((budget.value.attempts as unknown[])).toHaveLength(3)
    expect(f.snapshots.get(nativeRefs[0].id)).toMatchObject({ text: 'Retain this already correct first text', token: 'first-native-revision-1' })
    proofs.push({ id: 'root-budget-three-across-fact-changes-and-restart', budget: budget.value, preservedFirstNativeSnapshot: f.snapshots.get(nativeRefs[0].id) })
  })
  it.each(['session-stop', 'input-stop', 'active-gate', 'native-revoked', 'pending-decision', 'frozen-authority-tamper'] as const)('does not dispatch or register a repair under %s', async fault => {
    const f = await fixture()
    if (fault === 'session-stop') { const session = await f.projects.session(f.created.sessionId); await f.projects.commit('human-stop-session', {}, [{ kind: 'session', id: session.id, projectId: f.created.projectId, expectedRevision: session.revision, value: { ...session.value, paused: true } }], null) }
    if (fault === 'input-stop' || fault === 'frozen-authority-tamper') { const root = (await f.projects.get('operation', f.rootId))!; await f.projects.commit('input-stop-or-permission-change', {}, [{ kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, ...(fault === 'input-stop' ? { stopRequested: true } : { frozenInput: { ...f.frozen, nativeContextPermission: { accessPolicy: 'expanded-after-admission' } } }) } }], null) }
    if (fault === 'active-gate') await f.gates.recordUnknown({ scope: { ...f.created, operationId: 'exact-original-unknown' }, tool: 'chat_text_write', reason: 'response_lost' })
    if (fault === 'native-revoked') f.revoke()
    if (fault === 'pending-decision') await new CreativeDecisionService(f.projects).request({ ...f.created, operationId: 'actual-required-user-question' }, { question: 'Which exact missing personal asset may be used?', choices: [], answerType: 'text', maxLength: 100 })
    if (fault === 'frozen-authority-tamper') await expect(f.run()).rejects.toMatchObject({ code: 'creative_goal_policy_invalid' })
    else expect(await f.run()).toBe(fault === 'active-gate' ? 'unknown' : fault === 'pending-decision' ? 'waiting_user' : 'stopped')
    expect(await f.repairs()).toHaveLength(0); expect(await f.continuations.list(f.created.projectId, f.created.sessionId)).toHaveLength(0); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: `no-goal-repair-under-${fault}`, noRepairQueued: true, noDispatch: true })
  })
  it('tracks an accepted delegation through its work and never registers it as native media', async () => {
    const f = await fixture(), id = 'worker', root = (await f.projects.get('operation', f.rootId))!
    const scope = { ...f.created, operationId: id }
    await f.projects.commit('accepted-delegation', {}, [
      { kind: 'operation', id, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'harness_delegate', scope, receipt: { ...scope, tool: 'harness_delegate', phase: 'accepted', result: { workItemId: id } } } },
      { kind: 'work', id, projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, state: 'running' } },
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [id] } },
    ], null)
    expect(await f.run()).toBe('waiting_worker')
    await f.projects.commit('failed-delegation', {}, [
      { kind: 'work', id, projectId: f.created.projectId, expectedRevision: 1, value: { sessionId: f.created.sessionId, state: 'failed' } },
    ], null)
    await f.reopen()
    expect(await f.run()).toBe('stopped')
    expect(await f.continuations.list(f.created.projectId, f.created.sessionId)).toHaveLength(0)
    expect(await f.repairs()).toHaveLength(0)
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('registers one persistent wait for the original accepted media identity without generating/collecting again', async () => {
    const f = await fixture(), sourceOperationId = 'accepted-original-native-media', root = (await f.projects.get('operation', f.rootId))!
    await f.projects.commit('persist-real-original-accepted-receipt-fixture', {}, [
      { kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'chat_video_generate', scope: { ...f.created, operationId: sourceOperationId }, receipt: { ...f.created, operationId: sourceOperationId, tool: 'chat_video_generate', phase: 'accepted', execution: 'accepted', result: { taskId: 'original-native-media-task' } } } },
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], sourceOperationId] } },
    ], null)
    expect(await f.run()).toBe('waiting_native'); const before = await f.continuations.list(f.created.projectId, f.created.sessionId)
    expect(before).toHaveLength(1); expect(before[0]!.value).toMatchObject({ state: 'waiting_native', sourceOperationId, turnId: f.rootId, frozenInput: f.frozen, goalScope: { rootTurnId: f.rootId } })
    expect(await f.run()).toBe('waiting_native'); await f.reopen(); expect(await f.run()).toBe('waiting_native')
    expect(await f.continuations.list(f.created.projectId, f.created.sessionId)).toEqual(before)
    expect(await f.repairs()).toHaveLength(0); expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'original-accepted-media-single-persistent-wait-no-resubmit', continuation: before[0], forbiddenGenerateCollectDispatchCalls: 0 })
  })
  it.each(['completed', 'cancelled', 'waiting_user', 'paused', 'reconciliation_required'] as const)('honors the original media continuation after its persisted state becomes %s, including after SQLite reopen', async state => {
    const f = await fixture(), sourceOperationId = 'accepted-original-native-media', root = (await f.projects.get('operation', f.rootId))!
    await f.projects.commit('persist-exact-media-source-before-terminal-wait', {}, [
      { kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'chat_video_generate', scope: { ...f.created, operationId: sourceOperationId }, receipt: { ...f.created, operationId: sourceOperationId, tool: 'chat_video_generate', phase: 'accepted', execution: 'accepted', result: { taskId: 'original-native-media-task' } } } },
      { kind: 'operation', id: root.id, projectId: f.created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], sourceOperationId] } },
    ], null)
    expect(await f.run()).toBe('waiting_native')
    const continuation = (await f.continuations.list(f.created.projectId, f.created.sessionId))[0]!
    await f.projects.commit(`persist-native-continuation-${state}`, {}, [{ kind: 'continuation', id: continuation.id, projectId: f.created.projectId, expectedRevision: continuation.revision, value: { ...continuation.value, state } }], null)
    const before = await f.continuations.list(f.created.projectId, f.created.sessionId)
    await f.reopen()
    expect(await f.run()).toBe(state === 'completed' ? 'repair_queued' : state === 'reconciliation_required' ? 'unknown' : 'waiting_user')
    expect(await f.continuations.list(f.created.projectId, f.created.sessionId)).toEqual(before)
    expect(await f.repairs()).toHaveLength(state === 'completed' ? 1 : 0)
    expect(f.forbidden).not.toHaveBeenCalled()
    proofs.push({ id: `original-media-wait-state-${state}-respected-after-restart`, originalContinuationId: continuation.id, state, noReplacementContinuation: true, noGenerateCollectDispatchCalls: true })
  })
  it('returns complete without creating any later input or media wait when native readback passes all conditions', async () => {
    const f = await fixture(); f.snapshots.set(nativeRefs[1].id, { kind: 'text', ref: nativeRefs[1], token: 'second-native-final', text: 'Required complete second native text' })
    const evaluation = await f.evaluate(); expect(evaluation).toMatchObject({ status: 'Passed', complete: true })
    expect(await f.run()).toBe('complete'); expect(await f.repairs()).toHaveLength(0)
    expect(await f.projects.get('operation', `goal-progress:${f.rootId}`)).toBeUndefined()
    expect(await f.continuations.list(f.created.projectId, f.created.sessionId)).toHaveLength(0)
    proofs.push({ id: 'complete-native-delivery-does-not-start-more-work', evaluation })
  })
})
