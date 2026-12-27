import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import type { GoalNativeReader, GoalProposal } from './CreativeGoalTypes'

// Actual Main Harness tool/IPC routes and SQLite. Runtime/model boundaries are
// forbidden here; this does not claim autonomous model or packaged UI proof.
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const discussion: GoalProposal = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
async function fixture() {
  const parent = resolve('../../tmp/native-goal-contracts/harness'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), repository = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(join(directory, 'data.json')), projects = new CreativeProjectService(repository, data)
  const created = await projects.createProject({ operationId: 'create-goal-parent', title: 'Trusted goal Main wiring', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'exact-original-input', originalText = '先完整讨论这次创作方向，原文中的全部约束都必须保留。', runtimeSessionId = 'actual-fixture-runtime-session'
  const session = await projects.session(created.sessionId)
  await projects.commit('admit-exact-original', {}, [
    // Keep this historical human-confirmation path distinct from R2 policy
    // admission. A later automatic setting cannot broaden a frozen manual input.
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: 'actual-main-input', text: originalText, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: originalText, settings: { reviewPolicy: 'manual' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, runtimeBinding: session.id, messages: [{ id: 'exact-original-user-message', role: 'user', turnId: rootTurnId, text: originalText, createdAt: 'now' }] } },
  ], null)
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('This Main fixture must not run a runtime, provider or native content reader.') })
  const reader: GoalNativeReader = { resolveExisting: forbidden, created: forbidden, read: forbidden, delivery: forbidden, adoption: forbidden, observations: forbidden, versions: forbidden }
  const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as never, goalReader: reader,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden,
  }); cleanup.push(() => service.close())
  const scheduler = { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works: [], budgets: {}, paused: false }), pause: async () => {}, cancel: async () => {}, markGoalReview: vi.fn(async () => {}) }
  const context = { projectId: created.projectId, ownerSessionId: session.id, runtimeKey: session.id, storeId: `scheduler-${session.id}`, extensionFingerprint: '', runtime: { stop: vi.fn(async () => {}), close: async () => {} }, scheduler }
  const internal = service as unknown as {
    runtimes: Map<string, Promise<unknown>>; turnsByRuntimeSession: Map<string, string>
    execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt>
    send(request: unknown, originalRootTurnId?: string, reanswer?: undefined, followup?: {decisionId:string;revision:number}): Promise<unknown>
    kickQueue(sessionId: string): void
    definitions(): readonly { name: string; parameters: unknown }[]
  }
  internal.runtimes.set(session.id, Promise.resolve(context)); internal.turnsByRuntimeSession.set(runtimeSessionId, rootTurnId)
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'automatic-review-setting', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const invoke = (toolName: string, args: unknown, callId = 'fixed-goal-call') => internal.execute(created.projectId, context, { sessionId: runtimeSessionId, messageId: 'actual-model-message', callId, toolName, args }, new AbortController().signal)
  return { directory, repository, projects, created, service, internal, scheduler, context, reader, runtimeSessionId, invoke, forbidden, rootTurnId, originalText }
}

describe('production Main goal tool and human decision integration', () => {
  it('assigns only animation requirements to a motion specialist when optional IDs are empty', async () => {
    const f = await fixture()
    const proposal: GoalProposal = { purpose:'goal_proposal', intent:'native',
      slots:[{id:'render',kind:'animation_render',source:'created'},{id:'caption',kind:'chat_message',source:'created'}],
      requirements:[
        {id:'render-done',kind:'task_terminal',sourceSlot:'render'},
        {id:'render-original',kind:'originals',sourceSlot:'render',count:1},
        {id:'caption-text',kind:'text_exact',targetSlot:'caption',text:'A different assignment'},
      ],
    }
    const pending = (await f.invoke('native_goal_propose', proposal)).result as { decisionId: string; revision: number }
    await f.service.goals.answerHuman({ projectId:f.created.projectId, operationId: 'confirm-motion', decisionId: pending.decisionId, expectedRevision: pending.revision, answer: 'confirm_complete_checklist' })
    const enqueue = vi.fn(async (input:{id:string}) => ({id:input.id,state:'queued'}))
    Object.assign(f.scheduler,{enqueue})
    await f.invoke('harness_delegate',{role:'animation',objective:'Render',requirementIds:[]},'assigned')
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({
      goalScope:expect.objectContaining({rootTurnId:f.rootTurnId,requirementIds:['render-done','render-original']}),
    }))
    await expect(f.invoke('harness_delegate',{role:'editing',objective:'Edit',requirementIds:null},'unrelated')).rejects.toMatchObject({code:'creative_goal_assignment_invalid'})
    await expect(f.invoke('harness_delegate',{role:'animation',objective:'Render',requirementIds:['invented']},'unknown')).rejects.toMatchObject({code:'creative_goal_scope_invalid'})
    await expect(f.invoke('harness_delegate',{role:'editing',objective:'Edit',emptyEditProjectName:'Bypass'},'bypass')).rejects.toMatchObject({code:'delegate_argument_invalid'})
    expect(enqueue).toHaveBeenCalledOnce()
  })
  it('derives the exact original input from Main mapping and rejects model-supplied source authority', async () => {
    const f = await fixture()
    expect(f.internal.definitions().some(definition => definition.name === 'native_goal_propose')).toBe(true)
    await expect(f.invoke('native_goal_propose', { ...discussion, rootTurnId: 'model-claimed-turn' }, 'forbidden-root-argument')).rejects.toThrow()
    const receipt = await f.invoke('native_goal_propose', discussion), result = receipt.result as { decisionId: string; question: string }
    expect(receipt.state).toBe('waiting_user'); expect(result.question).toContain(f.originalText)
    const goal = (await f.service.goals.read(f.created.projectId, f.rootTurnId))!
    expect(goal).toMatchObject({ rootTurnId: f.rootTurnId, userMessageId: 'exact-original-user-message', status: 'pending_confirmation', proposal: discussion })
    const projection = await f.invoke('native_goal_read', {}, 'read-own-goal')
    expect(projection.state).toBe('read'); expect(projection.result).toMatchObject({ rootTurnId: f.rootTurnId, goal: { hash: goal.hash } })
    expect(f.forbidden).not.toHaveBeenCalled(); expect(await f.projects.list('task', f.created.projectId)).toHaveLength(0)
  })
  it('routes exact human confirmation atomically and carries the original root into the follow-up input', async () => {
    const f = await fixture(), receipt = await f.invoke('native_goal_propose', discussion), decision = receipt.result as { decisionId: string; revision: number }
    const send = vi.spyOn(f.internal, 'send').mockResolvedValue({ resumed: true })
    await expect(f.service.request({ type: 'answerDecision', operationId: 'human-arbitrary-yes', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'yes' })).rejects.toThrow('exact offered')
    const answer = { type: 'answerDecision' as const, operationId: 'human-complete-checklist', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' }
    await f.service.request(answer)
    expect((await f.service.goals.read(f.created.projectId, f.rootTurnId))!.status).toBe('confirmed')
    expect((await f.projects.get('document', decision.decisionId))!.value).toMatchObject({ answeredBy: 'human', answer: 'confirm_complete_checklist' })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ sessionId: f.created.sessionId, operationId: `${answer.operationId}:continue` }), f.rootTurnId, undefined,
      { decisionId: decision.decisionId, revision: decision.revision + 1 })
    expect(await f.service.goals.evaluateRoot(f.created.projectId, f.rootTurnId, true)).toMatchObject({ goal: 'discussion', complete: true, status: 'Passed' })
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it.each(['confirm_complete_checklist', 'revise_complete_checklist'] as const)('queues the real %s follow-up with the complete original goal and its separate execution objective', async humanAnswer => {
    const f = await fixture(), receipt = await f.invoke('native_goal_propose', discussion), decision = receipt.result as { decisionId: string; revision: number }
    // Keep the real send/readiness/queue/envelope admission. Only waking a
    // runtime is blocked; no provider or model planning is claimed here.
    const wake = vi.spyOn(f.internal, 'kickQueue').mockImplementation(() => {})
    f.service.d.runtimeCheck = async () => ({ state: 'ready', installed: true, version: 'fixture-only' })
    f.service.d.resolveModel = async () => ({ binding: { providerId: 'fixture', modelId: 'fixture-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, configurationFingerprint: 'fixture-follow-up-model', transport: f.forbidden })
    const settings = await f.service.settings()
    await f.service.request({ type: 'saveSettings', operationId: 'select-existing-local-fixture-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-model', providerId: 'fixture' } })
    const answer = { type: 'answerDecision' as const, operationId: 'human-confirmation-real-follow-up', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: humanAnswer }
    await f.service.request(answer)
    const input = (await f.projects.get('operation', `${answer.operationId}:continue`))!
    expect(input.value).toMatchObject({ phase: 'queued', sessionId: f.created.sessionId, frozenInput: { nativeGoalTurnId: f.rootTurnId, nativeGoalText: f.originalText, nativeGoalMessageId: 'exact-original-user-message', nativeGoalDecisionId: decision.decisionId } })
    const envelope = input.value.contextEnvelope as { version: number; identity: { turnId: string }; admission: { goal: { text: string }; source: { kind: string; sourceTurnId: string; inputOperationId: string }; executionObjective: { text: string; source: { kind: string; id: string; field: string } } } }
    expect(envelope.version).toBe(2); expect(envelope.identity.turnId).toBe(input.id)
    expect(envelope.admission.goal.text).toBe(f.originalText)
    expect(envelope.admission.source).toMatchObject({ kind: 'goal_followup', sourceTurnId: f.rootTurnId, inputOperationId: input.id, sourceDecisionId: decision.decisionId })
    expect(envelope.admission.executionObjective).toMatchObject({ text: input.value.text, source: { kind: 'input', id: input.id, field: 'text' } })
    expect(envelope.admission.executionObjective.text).not.toBe(f.originalText)
    // A saved decision is an internal continuation, not a second user message.
    // Assert the exact persisted objective and decision identity in their native record.
    expect(input.value.decisionFollowup).toEqual({ decisionId: decision.decisionId, revision: decision.revision + 1 })
    expect(input.value.text).toBe(`Continue the original work after reading saved human decision ${decision.decisionId} and the latest objects.`)
    const users=(await f.projects.session(f.created.sessionId)).value.messages.filter(m=>m.role==='user')
    expect(users.map(({id,text})=>({id,text}))).toEqual([{id:'exact-original-user-message',text:f.originalText}])
    expect(wake).toHaveBeenCalledExactlyOnceWith(f.created.sessionId); expect(f.forbidden).not.toHaveBeenCalled()
    expect((await f.service.goals.read(f.created.projectId, f.rootTurnId))!.status).toBe(humanAnswer === 'confirm_complete_checklist' ? 'confirmed' : 'needs_revision')
    if (humanAnswer === 'revise_complete_checklist') expect((input.value.frozenInput as Record<string, unknown>).goalScope).toBeUndefined()
  })
  it('routes a later human revision through the original session and invalidates the full contract', async () => {
    const f = await fixture(), receipt = await f.invoke('native_goal_propose', discussion), decision = receipt.result as { decisionId: string; revision: number }
    const send = vi.spyOn(f.internal, 'send').mockResolvedValue({ resumed: true })
    const stop = vi.spyOn(f.service.continuations, 'stop')
    await f.service.request({ type: 'answerDecision', operationId: 'human-confirms-first', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
    await f.service.request({ type: 'reviseDecision', operationId: 'human-explicit-revision', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: 2, answer: 'revise_complete_checklist' })
    expect((await f.service.goals.read(f.created.projectId, f.rootTurnId))!.status).toBe('needs_revision')
    expect((await f.projects.get('document', decision.decisionId))!.value).toMatchObject({ rootTurnId: f.rootTurnId, answeredBy: 'human', answer: 'revise_complete_checklist' })
    expect(send).toHaveBeenCalledTimes(1)
    expect(f.scheduler.markGoalReview).toHaveBeenCalledWith(f.rootTurnId, decision.decisionId)
    expect(stop).toHaveBeenCalledExactlyOnceWith(f.created.projectId, f.created.sessionId, undefined, f.rootTurnId)
    expect(await f.service.goals.evaluateRoot(f.created.projectId, f.rootTurnId, true)).toMatchObject({ complete: false, status: 'Blocked' })
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('pages Main-proven same-kind creation ordinals and rejects continuation after the original source revision changes', async () => {
    const f = await fixture(), proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'first', kind: 'chat_message', source: 'created' }, { id: 'second', kind: 'chat_message', source: 'created' }], requirements: [{ id: 'body-first', kind: 'text_exact', targetSlot: 'first', text: 'First body' }, { id: 'body-second', kind: 'text_exact', targetSlot: 'second', text: 'Second body' }] }
    const pending = (await f.invoke('native_goal_propose', proposal)).result as { decisionId: string; revision: number }
    await f.service.goals.answerHuman({ operationId: 'human-confirms-paged-create-goal', projectId: f.created.projectId, decisionId: pending.decisionId, expectedRevision: pending.revision, answer: 'confirm_complete_checklist' })
    const sourceOperationId = 'actual-main-create-with-two-texts', refs = [{ kind: 'chat_message' as const, id: 'created-first-body', parentId: 'native-chat' }, { kind: 'chat_message' as const, id: 'created-second-body', parentId: 'native-chat' }]
    await f.projects.commit('persist-main-create-assignment-fixture', {}, [{ kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'chat_text_write', scope: { ...f.created, operationId: sourceOperationId }, receipt: { ...f.created, operationId: sourceOperationId, tool: 'chat_text_write', phase: 'completed', artifacts: refs } } }], null)
    const created = vi.spyOn(f.reader, 'created').mockResolvedValue({ sourceOperationId, rootTurnId: f.rootTurnId, refs })
    const first = await f.invoke('native_goal_read', { sourceOperationId, limit: 1 }, 'first-creation-page')
    expect(first.result).toMatchObject({ created: { sourceOperationId, sourceRevision: 1, entries: [{ creationOrdinal: 0, ref: refs[0] }], total: 2, offset: 0, hasMore: true, nextOffset: 1 } })
    await expect(f.invoke('native_goal_read', { sourceOperationId, offset: 1, limit: 1 }, 'missing-page-source-revision')).rejects.toMatchObject({ code: 'creative_goal_creation_changed' })
    const second = await f.invoke('native_goal_read', { sourceOperationId, offset: 1, limit: 1, expectedSourceRevision: 1 }, 'second-creation-page')
    expect(second.result).toMatchObject({ created: { sourceRevision: 1, entries: [{ creationOrdinal: 1, ref: refs[1] }], total: 2, offset: 1, hasMore: false } })
    const original = (await f.projects.get('operation', sourceOperationId))!
    await f.projects.commit('actual-source-journal-version-changes', {}, [{ kind: 'operation', id: original.id, projectId: f.created.projectId, expectedRevision: original.revision, value: { ...original.value, inspectedAt: 'later-main-observation' } }], null)
    await expect(f.invoke('native_goal_read', { sourceOperationId, offset: 1, expectedSourceRevision: 1 }, 'stale-creation-page')).rejects.toMatchObject({ code: 'creative_goal_creation_changed' })
    expect(created).toHaveBeenCalledTimes(2)
    vi.spyOn(f.reader, 'resolveExisting').mockImplementation(async (_context, ref) => ({ ref }))
    await expect(f.invoke('native_goal_bind_created', { slotId: 'first', sourceOperationId, creationOrdinal: 2 }, 'selector-invalid-ordinal')).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    const boundFirst = await f.invoke('native_goal_bind_created', { slotId: 'first', sourceOperationId, creationOrdinal: 0 }, 'selector-binds-first')
    const boundSecond = await f.invoke('native_goal_bind_created', { slotId: 'second', sourceOperationId, creationOrdinal: 1 }, 'selector-binds-second')
    expect(boundFirst.result).toMatchObject({ slotId: 'first', ref: refs[0], sourceOperationId, creationOrdinal: 0 })
    expect(boundSecond.result).toMatchObject({ slotId: 'second', ref: refs[1], sourceOperationId, creationOrdinal: 1 })
    expect((await f.service.goals.read(f.created.projectId, f.rootTurnId))!.bindings).toMatchObject({ first: { ref: refs[0] }, second: { ref: refs[1] } })
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('returns only the worker assigned requirements, slots and bindings and refuses another worker creation source', async () => {
    const f = await fixture(), first = { kind: 'chat_message' as const, id: 'worker-own-native-body', parentId: 'native-chat' }, hidden = { kind: 'chat_message' as const, id: 'other-worker-private-body', parentId: 'native-chat' }, sourceOperationId = 'same-root-main-creates-two-texts'
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'own-slot', kind: 'chat_message', source: 'created' }, { id: 'private-other-slot', kind: 'chat_message', source: 'created' }], requirements: [{ id: 'own-required-body', kind: 'text_exact', targetSlot: 'own-slot', text: 'Assigned body only' }, { id: 'private-other-requirement', kind: 'text_exact', targetSlot: 'private-other-slot', text: 'PRIVATE_OTHER_REQUIREMENT_TEXT' }] }
    const pending = (await f.invoke('native_goal_propose', proposal)).result as { decisionId: string; revision: number }
    await f.service.goals.answerHuman({ operationId: 'human-confirms-worker-subsets', projectId: f.created.projectId, decisionId: pending.decisionId, expectedRevision: pending.revision, answer: 'confirm_complete_checklist' })
    const goal = (await f.service.goals.read(f.created.projectId, f.rootTurnId))!, goalRef = { rootTurnId: f.rootTurnId, hash: goal.hash, generation: goal.generation }, goalScope = { ...goalRef, requirementIds: ['own-required-body'] }
    await f.projects.commit('persist-integration-source-and-worker-admission', {}, [
      { kind: 'operation', id: sourceOperationId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'chat_text_write', scope: { ...f.created, operationId: sourceOperationId }, receipt: { operationId: sourceOperationId, artifacts: [first, hidden] } } },
      { kind: 'operation', id: 'other-worker-original-create', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', tool: 'chat_text_write', scope: { ...f.created, operationId: 'other-worker-original-create', workItemId: 'different-worker' }, receipt: { operationId: 'other-worker-original-create', artifacts: [hidden] } } },
      { kind: 'work', id: 'selected-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, runtimeSessionId: 'selected-worker-runtime', state: 'running', goalScope } },
      { kind: 'operation', id: 'actual-worker-admitted-input', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, workItemId: 'selected-worker', inputId: 'worker-input-id', frozenInput: { nativeGoalTurnId: f.rootTurnId, nativeGoalText: f.originalText }, goalScope } },
      { kind: 'operation', id: 'delegate-turn:selected-worker', projectId: f.created.projectId, expectedRevision: 0, value: { sessionId: f.created.sessionId, turnId: f.rootTurnId, runtimeContinuationTurnId: 'actual-worker-admitted-input' } },
    ], null)
    vi.spyOn(f.reader, 'created').mockResolvedValue({ sourceOperationId, rootTurnId: f.rootTurnId, refs: [first, hidden] }); vi.spyOn(f.reader, 'resolveExisting').mockImplementation(async (_context, ref) => ({ ref }))
    await f.service.goals.bindCreated({ ...f.created, operationId: 'primary-binds-own-result' }, goalRef, 'own-slot', sourceOperationId, 0)
    await f.service.goals.bindCreated({ ...f.created, operationId: 'primary-binds-other-result' }, goalRef, 'private-other-slot', sourceOperationId, 1)
    const snapshot = f.scheduler.snapshot()
    vi.spyOn(f.scheduler, 'snapshot').mockReturnValue({ ...snapshot, works: [{ id: 'selected-worker', sessionId: f.created.sessionId, runtimeSessionId: 'selected-worker-runtime', state: 'running', goalScope }] } as never)
    const invoke = (args: unknown, callId: string) => f.internal.execute(f.created.projectId, f.context, { sessionId: 'selected-worker-runtime', messageId: 'worker-model-message', callId, toolName: 'native_goal_read', args }, new AbortController().signal)
    const result = (await invoke({}, 'worker-reads-only-assigned-subset')).result
    expect(result).toMatchObject({ goal: { proposal: { slots: [{ id: 'own-slot' }], requirements: [{ id: 'own-required-body' }] }, bindings: [{ slotId: 'own-slot', ref: first }] } })
    const serialized = JSON.stringify(result)
    for (const secret of ['private-other-slot', 'private-other-requirement', 'PRIVATE_OTHER_REQUIREMENT_TEXT', hidden.id]) expect(serialized).not.toContain(secret)
    await expect(invoke({ sourceOperationId: 'other-worker-original-create' }, 'worker-cannot-page-another-worker-source')).rejects.toMatchObject({ code: 'creative_goal_creation_unproven' })
    expect(f.forbidden).not.toHaveBeenCalled()
  })
})
