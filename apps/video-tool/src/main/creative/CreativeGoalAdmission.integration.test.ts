import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { GoalNativeReader, GoalProposal, GoalScope } from './CreativeGoalTypes'
import type { HarnessScheduler, HarnessSchedulerOptions, HarnessSchedulerSnapshot } from './runtime/HarnessScheduler'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeContinuations } from './CreativeContinuations'

// Only the runtime adapter is a fixture. The Main-created scheduler store,
// goal/decision services, continuation registration and SQLite CAS are real.
vi.mock('./runtime/OpenCodeRuntimeAdapter', () => ({ OpenCodeRuntimeAdapter: class {
  async start() {} async health() { return { healthy: true, version: 'fixture-only' } }
  async listSessions() { return [] } async messages() { return [] }
  async createSession(): Promise<never> { throw new Error('This admission regression must not start a worker.') }
  async send(): Promise<never> { throw new Error('This admission regression must not submit a model input.') }
  async stop() {} async close() {}
  async *events(signal: AbortSignal) { await new Promise<void>(done => { if (signal.aborted) done(); else signal.addEventListener('abort', () => done(), { once: true }) }) }
} }))

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [
  { id: 'first-text', kind: 'chat_message', source: 'created' }, { id: 'second-text', kind: 'chat_message', source: 'created' },
], requirements: [
  { id: 'part-a', kind: 'text_exact', targetSlot: 'first-text', text: 'First complete requested text.' },
  { id: 'part-b', kind: 'text_exact', targetSlot: 'second-text', text: 'Second complete requested text.' },
] }
async function fixture() {
  const parent = resolve('../../tmp/native-goal-contracts/admission'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'goal-admission-project', title: 'Goal admission CAS', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'actual-root-input', originalText = '请分别保存两篇完整的原生文本作品。', session = await projects.session(created.sessionId)
  await projects.commit('admit-original-goal-input', {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: session.id, inputId: 'actual-root-runtime-input', text: originalText, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: originalText, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'actual-original-message', role: 'user', turnId: rootTurnId, text: originalText, createdAt: 'now' }] } },
  ], null)
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('A goal admission must not read native content, invoke providers or fabricate a delivery.') })
  const reader: GoalNativeReader = { resolveExisting: forbidden, created: forbidden, read: forbidden, delivery: forbidden, adoption: forbidden, observations: forbidden, versions: forbidden }
  const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as never, goalReader: reader,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => 'unstarted-local-runtime.exe', runtimeCheck: async () => ({ state: 'ready', installed: true, version: 'fixture-only' }),
    resolveModel: async () => ({ binding: { providerId: 'fixture', modelId: 'fixture-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: forbidden }),
  })
  const decision = await service.goals.propose({ ...created, operationId: 'propose-original-complete-goal' }, rootTurnId, proposal)
  await service.goals.answerHuman({ operationId: 'human-confirms-original-complete-goal', projectId: created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await service.goals.read(created.projectId, rootTurnId))!, scope: GoalScope = { rootTurnId, hash: goal.hash, generation: goal.generation, requirementIds: ['part-a'] }
  type Context = { storeId: string; scheduler: HarnessScheduler }
  const context = await (service as unknown as { runtime(projectId: string, sessionId: string): Promise<Context> }).runtime(created.projectId, created.sessionId)
  const store = (context.scheduler as unknown as { options: HarnessSchedulerOptions }).options.store
  await context.scheduler.pause()
  cleanup.push(async () => {
    const current = await service.goals.read(created.projectId, rootTurnId)
    if (current?.status === 'needs_revision') await context.scheduler.markGoalReview(rootTurnId, current.decisionId)
    await service.close()
  })
  const revise = async (operationId = 'human-revises-complete-goal') => service.goals.reviseHuman({ operationId, projectId: created.projectId, decisionId: goal.decisionId, expectedRevision: goal.confirmation!.decisionRevision, answer: 'revise_complete_checklist' })
  const enqueue = () => context.scheduler.enqueue({ id: 'fixed-worker', sessionId: created.sessionId, objective: 'Save the first requested text.', goalScope: scope })
  const sourceOperationId = 'original-native-source', sourceScope = { ...created, operationId: sourceOperationId }
  const sourceReceipt: CreativeToolReceipt = { ...created, operationId: sourceOperationId, tool: 'canvas_generate', phase: 'accepted', targets: [], artifacts: [{ kind: 'generation_run', id: 'actual-native-run' }], readVersions: [], warnings: [], nextActions: [], result: { runId: 'actual-native-run' } }
  await projects.commit('persist-original-native-source', {}, [{ kind: 'operation', id: sourceOperationId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: sourceReceipt.tool, scope: sourceScope, receipt: sourceReceipt } }], null)
  return { ...created, projects, service, rootTurnId, goal, scope, context, store, revise, enqueue, forbidden, sourceOperationId, sourceScope }
}

describe('complete goal version authority at real Main scheduler and continuation admissions', () => {
  it.each(['rootTurnId', 'hash', 'generation', 'requirementIds'] as const)('rejects reuse of the same worker ID with a changed goal %s', async field => {
    const f = await fixture(), first = await f.enqueue()
    const changed: GoalScope = { ...f.scope, ...(field === 'rootTurnId' ? { rootTurnId: 'another-root' } : field === 'hash' ? { hash: 'f'.repeat(64) } : field === 'generation' ? { generation: f.scope.generation + 1 } : { requirementIds: ['part-b'] }) }
    await expect(f.context.scheduler.enqueue({ id: first.id, sessionId: f.sessionId, objective: first.objective, goalScope: changed })).rejects.toMatchObject({ code: 'work_id_fingerprint_conflict' })
    expect((await f.projects.get('work', first.id))!.value.goalScope).toEqual(f.scope)
    expect((await f.enqueue()).inputId).toBe(first.inputId); expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('prevents an older live scheduler snapshot from removing a durable human goal review', async () => {
    const f = await fixture(), work = await f.enqueue(), old = f.context.scheduler.snapshot()
    await f.revise()
    const held = (await f.projects.get('work', work.id))!, saved = (await f.projects.get('operation', f.context.storeId))!
    await expect(f.store.save({ ...old, revision: old.revision + 1 }, old.revision)).rejects.toMatchObject({ code: 'creative_goal_review_required' })
    expect(await f.projects.get('work', work.id)).toEqual(held); expect(await f.projects.get('operation', f.context.storeId)).toEqual(saved)
    expect(held.value).toMatchObject({ state: 'waiting_user', reviewRequired: true, goalScope: f.scope })
  })
  it('CAS rejects a phantom worker when human revocation commits after Main read checks but before its scheduler transaction', async () => {
    const f = await fixture(), work = await f.enqueue(), before = f.context.scheduler.snapshot(), phantom = { ...work, id: 'new-worker-after-read', inputId: 'new-actual-runtime-input', goalScope: { ...f.scope, requirementIds: ['part-b'] } }
    const next: HarnessSchedulerSnapshot = { ...before, revision: before.revision + 1, works: [...before.works, phantom] }, commit = f.projects.commit.bind(f.projects)
    let raced = false
    const intercept = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (!raced && args[0] === `${f.context.storeId}:${next.revision}`) { raced = true; await f.revise('human-revokes-during-scheduler-admit') }
      return commit(...args)
    })
    await expect(f.store.save(next, before.revision)).rejects.toThrow(); intercept.mockRestore()
    expect(raced).toBe(true); expect(await f.projects.get('work', phantom.id)).toBeUndefined()
    expect((await f.projects.get('work', work.id))!.value).toMatchObject({ reviewRequired: true, state: 'waiting_user' })
    expect((await f.projects.get('operation', f.context.storeId))!.revision).toBe(before.revision)
  })
  it('CAS rejects a continuation registered using a complete-goal read from before a human revocation', async () => {
    const f = await fixture(), checks = await f.service.goals.admissionChecks(f.projectId, f.scope)
    await f.revise()
    await expect(f.service.continuations.register({ ...f.sourceScope, operationId: 'register-stale-continuation' }, f.rootTurnId, { sourceOperationId: f.sourceOperationId, stepId: 'adopt-original', objective: 'Adopt only the original requested result.' }, { scope: f.scope, readChecks: checks })).rejects.toThrow()
    expect(await f.projects.list('continuation', f.projectId)).toHaveLength(0); expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('the production Main continuation transaction rejects a goal revoked after its final read checks', async () => {
    const f = await fixture()
    await f.context.scheduler.resume()
    const registered = await f.service.continuations.register({ ...f.sourceScope, operationId: 'register-dispatch-cas-test' }, f.rootTurnId, { sourceOperationId: f.sourceOperationId, stepId: 'adopt-original', objective: 'Adopt only the original requested result.' }, { scope: f.scope, readChecks: await f.service.goals.admissionChecks(f.projectId, f.scope) })
    await f.projects.commit('fixture-durable-main-dispatch-claim', {}, [{ kind: 'continuation', id: registered.id, projectId: f.projectId, expectedRevision: registered.revision, value: { ...registered.value, state: 'dispatching', dispatchClaimId: 'fixed-original-main-claim', dispatchBoundaryVersion: 1 } }], null)
    const claimed = (await f.projects.get<Awaited<ReturnType<CreativeContinuations['register']>>['value']>('continuation', registered.id))!, commit = f.projects.commit.bind(f.projects)
    let raced = false
    const intercept = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      if (!raced && args[0] === claimed.value.runtimeInputOperationId) { raced = true; await f.revise('human-revokes-during-native-follow-up-admit') }
      return commit(...args)
    })
    await expect((f.service as unknown as { dispatchContinuation(record: typeof claimed): Promise<void> }).dispatchContinuation(claimed)).rejects.toMatchObject({ code: 'revision_conflict', outcome: 'not_executed' }); intercept.mockRestore()
    expect(raced).toBe(true); expect(await f.projects.get('operation', claimed.value.runtimeInputOperationId)).toBeUndefined()
    expect((await f.projects.get('continuation', claimed.id))!.value).toMatchObject({ dispatchClaimId: 'fixed-original-main-claim', runtimeInputOperationId: claimed.value.runtimeInputOperationId, goalScope: f.scope })
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('keeps an existing logical continuation bound to its original goal generation after a newly confirmed checklist', async () => {
    const f = await fixture(), input = { sourceOperationId: f.sourceOperationId, stepId: 'adopt-original', objective: 'Adopt only the original requested result.' }, actor = { ...f.sourceScope, operationId: 'register-original-continuation' }
    const original = await f.service.continuations.register(actor, f.rootTurnId, input, { scope: f.scope, readChecks: await f.service.goals.admissionChecks(f.projectId, f.scope) })
    await f.revise()
    const decision = await f.service.goals.propose({ ...actor, operationId: 'propose-next-goal-generation' }, f.rootTurnId, proposal)
    await f.service.goals.answerHuman({ operationId: 'human-confirms-next-goal-generation', projectId: f.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
    const latest = (await f.service.goals.read(f.projectId, f.rootTurnId))!, changed: GoalScope = { ...f.scope, hash: latest.hash, generation: latest.generation }
    await expect(f.service.continuations.register({ ...actor, operationId: 'attempt-rebind-old-continuation' }, f.rootTurnId, input, { scope: changed, readChecks: await f.service.goals.admissionChecks(f.projectId, changed) })).rejects.toMatchObject({ code: 'continuation_identity_conflict' })
    expect((await f.projects.get('continuation', original.id))!.value).toMatchObject({ goalScope: f.scope, runtimeInputOperationId: original.value.runtimeInputOperationId })
    expect(await f.projects.get('operation', original.value.runtimeInputOperationId)).toBeUndefined(); expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('projects only public continuation diagnostics through the actual Main request route', async () => {
    const f = await fixture(), record = await f.service.continuations.register({ ...f.sourceScope, operationId: 'register-public-diagnostic-test' }, f.rootTurnId, { sourceOperationId: f.sourceOperationId, stepId: 'inspect-public-error', objective: 'Inspect the original native result.' })
    const diagnostic = { code: 'continuation_delivery_unknown', category: 'unknown' as const, messageZh: '核对原请求后继续。', messageEn: 'Inspect the original request before continuing.', effect: 'unknown' as const, path: '$.sourceOperationId', operationId: f.sourceOperationId, recovery: 'inspect_original' as const }
    const receipt = { operationId: 'original-collect-receipt', projectId: f.projectId, sessionId: f.sessionId, tool: 'delivery_collect', phase: 'outcome_unknown', execution: 'outcome_unknown', delivery: 'blocked', targets: [], artifacts: [], readVersions: [], warnings: ['Original identity requires inspection.'], nextActions: [], result: { privateModelTrace: 'private-result-marker' }, rawResult: 'private-raw-result-marker', credential: 'private-credential-marker', diagnostics: [{ ...diagnostic, rawResult: 'private-diagnostic-raw-marker', credential: 'private-diagnostic-credential-marker', privateTrace: 'private-diagnostic-trace-marker' }] }
    await f.projects.commit('persist-original-diagnostic-fixture', {}, [{ kind: 'continuation', id: record.id, projectId: f.projectId, expectedRevision: record.revision, value: { ...record.value, state: 'reconciliation_required', error: 'continuation_delivery_unknown', receipt, credential: 'private-continuation-credential-marker', rawResult: 'private-continuation-raw-marker' } }], null)
    const response = await f.service.request({ type: 'nativeContinuations', projectId: f.projectId, sessionId: f.sessionId }) as { result: { id: string; value: { sourceTargets: unknown[]; receipt: Record<string, unknown> } }[] }
    expect(response.result).toHaveLength(1)
    const publicRecord = response.result[0]
    if (!publicRecord) throw new Error('The registered continuation was omitted from its owning public route.')
    expect(publicRecord.id).toBe(record.id)
    expect(publicRecord.value.sourceTargets).toEqual([{ kind: 'generation_run', id: 'actual-native-run' }])
    expect(publicRecord.value.receipt).toEqual({ phase: receipt.phase, execution: receipt.execution, delivery: receipt.delivery, warnings: receipt.warnings, diagnostics: [diagnostic] })
    const serialized = JSON.stringify(response)
    for (const field of ['rawResult', 'credential', 'privateTrace', 'privateModelTrace']) expect(serialized).not.toContain(field)
    expect(serialized).not.toContain('private-'); expect(f.forbidden).not.toHaveBeenCalled()
  })
  it.each(['dispatchClaimId', 'dispatchBoundaryVersion'] as const)('does not attribute a new-boundary input missing %s to its original continuation claim', async missing => {
    const f = await fixture(), dispatch = vi.fn(async (record: Awaited<ReturnType<CreativeContinuations['register']>>) => {
      const value = { phase: 'completed', sessionId: f.sessionId, inputId: 'actual-continuation-input', continuationId: record.id, ...(missing !== 'dispatchClaimId' ? { dispatchClaimId: record.value.dispatchClaimId } : {}), ...(missing !== 'dispatchBoundaryVersion' ? { dispatchBoundaryVersion: 1 } : {}) }
      await f.projects.commit('persist-input-with-missing-new-boundary-identity', {}, [{ kind: 'operation', id: record.value.runtimeInputOperationId, projectId: f.projectId, expectedRevision: 0, value }], null)
    }), completed = vi.fn(async () => true)
    const engine = new CreativeContinuations({ projects: f.projects, admit: async () => true, authorizeDispatch: async () => {}, dispatch, verifyCompleted: completed,
      observe: async () => ({ operationId: 'fixture-native-collect', projectId: f.projectId, sessionId: f.sessionId, tool: 'delivery_collect', phase: 'completed', targets: [], artifacts: [{ kind: 'generation_run', id: 'actual-native-run' }], readVersions: [], warnings: [], nextActions: [], result: { proofs: [{ state: 'completed' }] } }),
    }); cleanup.push(async () => engine.close())
    const registered = await engine.register({ ...f.sourceScope, operationId: 'register-claim-identity-test' }, f.rootTurnId, { sourceOperationId: f.sourceOperationId, stepId: 'exact-identity-only', objective: 'Inspect the original identity without creating a replacement.' })
    await engine.tick()
    const claimed = (await f.projects.get('continuation', registered.id))!, identity = { projectId: f.projectId, sessionId: f.sessionId, continuationId: claimed.id, expectedRevision: claimed.revision, runtimeInputOperationId: String(claimed.value.runtimeInputOperationId), dispatchClaimId: String(claimed.value.dispatchClaimId) }
    expect(claimed.value.dispatchBoundaryVersion).toBe(1)
    await expect(engine.reconcile(identity)).rejects.toMatchObject({ code: 'continuation_input_identity_conflict' })
    await engine.tick()
    expect(dispatch).toHaveBeenCalledTimes(1); expect(completed).not.toHaveBeenCalled()
    expect((await f.projects.get('continuation', registered.id))!.value).toMatchObject({ state: 'dispatching', dispatchClaimId: identity.dispatchClaimId, runtimeInputOperationId: identity.runtimeInputOperationId })
  })
})
