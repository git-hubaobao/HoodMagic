import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import { CREATIVE_CHANNEL, type CreativeReadiness, type CreativeRequest } from '../../shared/creative/contracts'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { readCreativeBridgeError } from '../../shared/creative/errorBridge'
import { createCreativeApi } from '../../preload/creativeApi'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { classifyAssistantError } from './CreativeAssistantErrors'
import { CreativeProjectService } from './CreativeProjectService'
import type { HarnessScheduler, HarnessWork } from './runtime/HarnessScheduler'
// @ts-expect-error Shared local protocol fixture intentionally lives outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Shared protocol decoder intentionally lives outside the application TS project.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const dispose of cleanup.splice(0).reverse()) await dispose() })
const question = { question: '选择产品片的创作方向？', choices: [{ id: 'detail', label: '产品细节' }, { id: 'scene', label: '使用场景' }] }
async function setup(origin = 'http://127.0.0.1:1') {
  const parent = path.resolve('../../tmp/creative-harness/decision-resume'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite')); cleanup.push(() => repository.close())
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(root, 'data.json')))
  const created = await projects.createProject({ operationId: 'project', title: 'Human decisions', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const other = await projects.createSession({ operationId: 'second', projectId: created.projectId, title: 'Independent primary' }) as { sessionId: string }
  const extensions = new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), ports: {}, animation: {} as AnimationApi, extensions,
    resolveModel: async settings => {
      requireFixtureAgentModel(settings.modelId)
      return { binding: { providerId: 'local-protocol-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
    },
    runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state:'ready', version:'1.19.5' }),
  })
  cleanup.push(() => service.close()); await service.initialize(); await selectFixtureAgentModel(service)
  return { root, repository, projects, created, other, service }
}
async function fakeRuntime(f: Awaited<ReturnType<typeof setup>>) {
  const works: HarnessWork[] = ['one', 'two'].map(id => ({ id, projectId: f.created.projectId, sessionId: f.created.sessionId, role: id, objective: 'Independent work', dependsOn: [], targetRefs: [], readVersions: {}, state: 'waiting_user', attempt: 1, inputId: `input-${id}`, runtimeSessionId: `runtime-${id}`, deliveries: [] }))
  for (const work of works) await f.projects.commit(`work-${work.id}`, {}, [{ kind: 'work', id: work.id, projectId: f.created.projectId, expectedRevision: 0, value: { ...work } }], null)
  const scheduler = { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works }), resume: vi.fn(async () => {}), cancel: vi.fn(async () => {}), markDecisionReview: vi.fn(async () => {}), clearDecisionReview: vi.fn(async () => {}) }
  const context = { projectId:f.created.projectId, ownerSessionId:f.created.sessionId,runtimeKey:f.created.projectId,storeId:`scheduler-${f.created.projectId}`,scheduler, runtime: { messages: async () => [], close: async () => {} }, extensionFingerprint: '' }
  ;(f.service as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes.set(f.created.projectId, Promise.resolve(context))
  return { works, scheduler }
}
const readiness = async (f: Awaited<ReturnType<typeof setup>>, sessionId: string) => (await f.service.request({ type: 'readiness', sessionId })).result as CreativeReadiness
const publicApi = (f: Awaited<ReturnType<typeof setup>>) => createCreativeApi({ invoke: async (channel, request) => {
  expect(channel).toBe(CREATIVE_CHANNEL)
  try { return await f.service.request(request as CreativeRequest) }
  catch (error) { return { error: classifyAssistantError(error) } }
} })
const rejectedDetail = async (api: ReturnType<typeof publicApi>, request: CreativeRequest) => {
  const rejected = await api.creative(request).catch(error => error)
  // Electron copies Error.message; use only that surviving safe DTO envelope.
  const detail = readCreativeBridgeError(new Error((rejected as Error).message))
  expect(detail).toBeDefined()
  return detail!
}

describe('production Main decision resume gates', () => {
  it('projects a primary decision revision into only its session readiness, rejects bypass before admission and unlocks after explicit review', async () => {
    const f = await setup(), { scheduler } = await fakeRuntime(f), api = publicApi(f)
    const requested = await f.service.decisions.request({ ...f.created, operationId: 'readiness-primary-request' }, question)
    await f.service.decisions.answerHuman({ operationId: 'readiness-primary-answer', projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: 1, answer: 'scene' })
    expect((await f.projects.get('document', requested.decisionId))!.revision).toBe(2)
    expect(await readiness(f, f.created.sessionId)).toMatchObject({ canSubmit: true, run: { state: 'idle' } })
    const bBefore = await readiness(f, f.other.sessionId), bSession = await f.projects.session(f.other.sessionId)
    const session = await f.projects.session(f.created.sessionId), draft = 'Keep this human draft until the changed decision is reviewed.'
    await f.service.request({ type: 'saveSessionDraft', operationId: 'readiness-human-draft', sessionId: session.id, expectedRevision: session.revision, draft })
    await f.service.request({ type: 'reviseDecision', operationId: 'readiness-primary-revise', projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: 2, answer: 'detail' })
    const revised = await f.projects.get('document', requested.decisionId)
    expect(revised).toMatchObject({ revision: 3, value: { answer: 'detail', reviewRequired: true } })
    const blocked = await readiness(f, session.id)
    expect(blocked).toMatchObject({ canSubmit: false, run: { state: 'waiting_user' } })
    expect(blocked.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'human_decision_review_required', scope: 'session', retryable: false })]))
    expect(await readiness(f, f.other.sessionId)).toEqual(bBefore)
    const beforeRejected = await f.projects.session(session.id), operationsBefore = await f.projects.list('operation', f.created.projectId)
    const resolveModel = vi.spyOn(f.service.d, 'resolveModel')
    const detail = await rejectedDetail(api, { type: 'send', operationId: 'readiness-rejected-direct-input', sessionId: session.id, text: draft })
    expect(detail).toMatchObject({ code: 'human_decision_review_required', scope: 'session', retryable: false })
    expect(detail.messageZh).toContain('重审结论'); expect(detail.messageEn).toContain('record and confirm your review')
    expect(detail.action).toBeUndefined()
    await expect(f.service.request({ type: 'control', operationId: 'readiness-rejected-direct-resume', projectId: f.created.projectId, scope: 'session', sessionId: session.id, action: 'resume' })).rejects.toMatchObject({ code: 'human_decision_review_required' })
    expect(resolveModel).not.toHaveBeenCalled(); expect(scheduler.resume).not.toHaveBeenCalled()
    expect(await f.projects.session(session.id)).toEqual(beforeRejected)
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(operationsBefore)
    expect((await f.projects.session(session.id)).value.draft).toBe(draft)
    expect(await f.projects.get('document', requested.decisionId)).toEqual(revised)
    await f.service.request({ type: 'resolveDecisionReview', operationId: 'readiness-primary-reviewed', projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: 3, reason: 'Inspected retained results and affected work.' })
    expect(await f.projects.get('document', requested.decisionId)).toMatchObject({ revision: 4, value: { answer: 'detail', reviewRequired: false, reviewResolvedBy: 'human' } })
    const reviewed = await readiness(f, session.id)
    expect(reviewed).toMatchObject({ canSubmit: true, run: { state: 'idle' } })
    expect(reviewed.blockers.some(blocker => blocker.code.startsWith('human_decision'))).toBe(false)
    expect((await f.projects.session(session.id)).value.draft).toBe(draft)
    expect(await f.projects.session(f.other.sessionId)).toEqual(bSession); expect(await readiness(f, f.other.sessionId)).toEqual(bBefore)
    expect(scheduler.resume).not.toHaveBeenCalled()
    await f.service.request({ type: 'control', operationId: 'readiness-explicit-work-resume', projectId: f.created.projectId, scope: 'work', workItemId: 'one', action: 'resume' })
    expect(scheduler.resume).toHaveBeenCalledExactlyOnceWith('one', [], { effectsReconciled: true })
  })
  it('keeps worker-only review out of primary input readiness while guarding only its worker and cross-session dependents', async () => {
    const f = await setup(), { scheduler, works } = await fakeRuntime(f)
    const dependent = { ...works[0]!, id: 'review-dependent-b', sessionId: f.other.sessionId, dependsOn: ['one'] }
    const independent = { ...works[0]!, id: 'review-independent-b', sessionId: f.other.sessionId }
    works.push(dependent, independent)
    await f.projects.commit('readiness-worker-scope-seed', {}, [dependent, independent].map(work => ({ kind: 'work' as const, id: work.id, projectId: f.created.projectId, expectedRevision: 0, value: { ...work } })), null)
    const requested = await f.service.decisions.request({ ...f.created, workItemId: 'one', operationId: 'readiness-worker-request' }, question)
    for (const sessionId of [f.created.sessionId, f.other.sessionId]) expect(await readiness(f, sessionId)).toMatchObject({ canSubmit: true, run: { state: 'idle' } })
    await f.service.decisions.answerHuman({ operationId: 'readiness-worker-answer', projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: 1, answer: 'scene' })
    const revised = (await f.service.request({ type: 'reviseDecision', operationId: 'readiness-worker-revise', projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: 2, answer: 'detail' })).result as { affectedWorkIds: string[] }
    expect([...revised.affectedWorkIds].sort()).toEqual(['one', dependent.id].sort())
    for (const sessionId of [f.created.sessionId, f.other.sessionId]) {
      const state = await readiness(f, sessionId)
      expect(state).toMatchObject({ canSubmit: true, run: { state: 'idle' } })
      expect(state.blockers.some(blocker => blocker.code.startsWith('human_decision'))).toBe(false)
    }
    for (const workItemId of ['one', dependent.id]) await expect(f.service.request({ type: 'control', operationId: 'readiness-worker-blocked-' + workItemId, projectId: f.created.projectId, scope: 'work', workItemId, action: 'resume' })).rejects.toMatchObject({ code: 'human_decision_review_required' })
    expect(scheduler.resume).not.toHaveBeenCalled()
    for (const workItemId of ['two', independent.id]) await f.service.request({ type: 'control', operationId: 'readiness-worker-independent-' + workItemId, projectId: f.created.projectId, scope: 'work', workItemId, action: 'resume' })
    expect(scheduler.resume).toHaveBeenCalledTimes(2)
    expect(scheduler.resume).toHaveBeenNthCalledWith(1, 'two', [], { effectsReconciled: true })
    expect(scheduler.resume).toHaveBeenNthCalledWith(2, independent.id, [], { effectsReconciled: true })
  })
  it('maps a pending primary human decision through the safe Preload envelope without accepting input or clearing its draft', async () => {
    const f = await setup(), api = publicApi(f), session = await f.projects.session(f.created.sessionId), draft = 'Keep this pending-choice draft.'
    await f.service.request({ type: 'saveSessionDraft', operationId: 'pending-readiness-draft', sessionId: session.id, expectedRevision: session.revision, draft })
    await f.service.decisions.request({ ...f.created, operationId: 'pending-readiness-decision' }, question)
    const before = await f.projects.session(session.id), operationsBefore = await f.projects.list('operation', f.created.projectId)
    expect(await readiness(f, session.id)).toMatchObject({ canSubmit: false, run: { state: 'waiting_user' }, blockers: expect.arrayContaining([expect.objectContaining({ code: 'human_decision_required', scope: 'session' })]) })
    expect(await readiness(f, f.other.sessionId)).toMatchObject({ canSubmit: true, run: { state: 'idle' } })
    const resolveModel = vi.spyOn(f.service.d, 'resolveModel')
    const detail = await rejectedDetail(api, { type: 'send', operationId: 'pending-readiness-bypass', sessionId: session.id, text: draft })
    expect(detail).toMatchObject({ code: 'human_decision_required', scope: 'session', retryable: false })
    expect(detail.messageZh).toContain('待决定事项'); expect(detail.messageEn).toContain('saved human decision'); expect(detail.action).toBeUndefined()
    expect(resolveModel).not.toHaveBeenCalled()
    expect(await f.projects.session(session.id)).toEqual(before)
    expect(await f.projects.list('operation', f.created.projectId)).toEqual(operationsBefore)
  })
  it('blocks local and project resume before any scheduler call while a worker decision is pending, keeping another worker independent', async () => {
    const f = await setup(), { scheduler } = await fakeRuntime(f)
    await f.service.decisions.request({ ...f.created, workItemId: 'one', operationId: 'worker-decision' }, question)
    for (const workItemId of ['one', undefined]) await expect(f.service.request({ type: 'control', projectId: f.created.projectId, action: 'resume', operationId: `blocked-${workItemId}`, ...(workItemId ? { workItemId } : {}) })).rejects.toThrow('saved human decision')
    expect(scheduler.resume).not.toHaveBeenCalled()
    await f.service.request({ type: 'control', projectId: f.created.projectId, action: 'resume', operationId: 'independent', workItemId: 'two' })
    expect(scheduler.resume).toHaveBeenCalledExactlyOnceWith('two', [], { effectsReconciled: true })
  })
  it('blocks a session decision for its workers and project resume without blocking another primary session', async () => {
    const f = await setup(), { scheduler, works } = await fakeRuntime(f)
    works[1] = { ...works[1]!, sessionId: f.other.sessionId }
    const prior=await f.projects.get('work','two');await f.projects.commit('move-fake-work-session',{},[{kind:'work',id:'two',projectId:f.created.projectId,expectedRevision:prior!.revision,value:{...works[1]}}],null)
    await f.service.decisions.request({ ...f.created, operationId: 'primary-decision' }, question)
    for (const workItemId of ['one', undefined]) await expect(f.service.request({ type: 'control', projectId: f.created.projectId, action: 'resume', operationId: `session-blocked-${workItemId}`, ...(workItemId ? { workItemId } : {}) })).rejects.toThrow('saved human decision')
    expect(scheduler.resume).not.toHaveBeenCalled()
    await f.service.request({ type: 'control', projectId: f.created.projectId, action: 'resume', operationId: 'other-session', workItemId: 'two' })
    expect(scheduler.resume).toHaveBeenCalledExactlyOnceWith('two', [], { effectsReconciled: true })
  })
  it('checks primary-session pending choices even with no worker records', async () => {
    const f = await setup(), { scheduler, works } = await fakeRuntime(f); works.splice(0)
    await f.service.decisions.request({ projectId: f.created.projectId, sessionId: f.other.sessionId, operationId: 'other-primary-decision' }, question)
    await expect(f.service.request({ type: 'control', projectId: f.created.projectId, action: 'resume', operationId: 'global-no-workers' })).rejects.toThrow('saved human decision')
    expect(scheduler.resume).not.toHaveBeenCalled()
  })
  it('preserves every unresolved review and pins a resolved removal against a later human revision',async()=>{
    const f=await setup();await fakeRuntime(f)
    const create=async(label:string)=>{const d=await f.service.decisions.request({...f.created,workItemId:'one',operationId:`${label}-request`},question);await f.service.decisions.answerHuman({operationId:`${label}-answer`,projectId:f.created.projectId,decisionId:d.decisionId,expectedRevision:1,answer:'scene'});await f.service.decisions.reviseHuman({operationId:`${label}-revise`,projectId:f.created.projectId,decisionId:d.decisionId,expectedRevision:2,answer:'detail'});return d.decisionId}
    const first=await create('first'),second=await create('second'),prior=(await f.projects.get('work','one'))!
    const checks=(next:HarnessWork)=>(f.service as unknown as {reviewUpdateChecks(projectId:string,held:typeof prior,next:HarnessWork):Promise<import('../../shared/creative/contracts').CreativeReadCheck[]>}).reviewUpdateChecks(f.created.projectId,prior,next)
    const retained={...prior.value,id:prior.id,projectId:prior.projectId!} as HarnessWork
    const removingFirst={...retained,decisionReviewIds:[second],reviewDecisionId:second,reviewRequired:true}
    await expect(checks(removingFirst)).rejects.toMatchObject({code:'creative_goal_review_required'})
    await expect(checks({...retained,contextRevision:Number(prior.value.contextRevision)-1})).rejects.toMatchObject({code:'creative_goal_review_required'})
    await expect(checks({...retained,contextRevision:Number.NaN})).rejects.toMatchObject({code:'creative_goal_review_required'})
    await f.service.decisions.resolveReviewHuman({operationId:'first-reviewed',projectId:f.created.projectId,decisionId:first,expectedRevision:3,reason:'Inspected the first changed decision.'})
    const proof=await checks(removingFirst)
    expect(proof).toEqual([{kind:'document',id:first,projectId:f.created.projectId,expectedRevision:4}])
    await f.service.decisions.reviseHuman({operationId:'first-changed-again',projectId:f.created.projectId,decisionId:first,expectedRevision:4,answer:'scene'})
    const heldWork=await f.projects.get('work','one'),heldDecision=await f.projects.get('document',first)
    await expect(f.projects.commit('stale-reviewed-removal',{},[],null,undefined,proof)).rejects.toThrow()
    expect(await f.projects.get('work','one')).toEqual(heldWork);expect(await f.projects.get('document',first)).toEqual(heldDecision)
  })
  it('rejects a pending decision before starting any new runtime or model capability probe', async () => {
    const f=await setup(),resolveModel=vi.spyOn(f.service.d,'resolveModel')
    await f.service.decisions.request({...f.created,operationId:'pre-start-decision'},question)
    await expect(f.service.request({type:'control',projectId:f.created.projectId,operationId:'pre-start-resume',action:'resume'})).rejects.toThrow('saved human decision')
    expect(resolveModel).not.toHaveBeenCalled()
    await expect(f.service.request({type:'send',sessionId:f.created.sessionId,operationId:'pre-start-send',text:'Continue without choosing'})).rejects.toThrow('saved human decision')
    expect(resolveModel).not.toHaveBeenCalled()
  })
  it('supplies the saved exact human answer only after its decision revision is committed', async () => {
    const f = await setup(), { scheduler } = await fakeRuntime(f)
    const decision = await f.service.decisions.request({ ...f.created, workItemId: 'one', operationId: 'answer-request' }, question)
    await f.service.request({ type: 'answerDecision', operationId: 'human-answer', projectId: f.created.projectId, decisionId: decision.decisionId, expectedRevision: 1, answer: 'scene' })
    expect((await f.projects.get('document', decision.decisionId))!.value).toMatchObject({ status: 'answered', answer: 'scene', answeredBy: 'human' })
    expect(scheduler.resume).toHaveBeenCalledExactlyOnceWith('one', [], { effectsReconciled: true, decision: { decisionId: decision.decisionId, answer: 'scene', label: '使用场景' } })
    await f.service.request({ type: 'control', projectId: f.created.projectId, action: 'resume', operationId: 'answered-resume', workItemId: 'one' })
    expect(scheduler.resume).toHaveBeenCalledTimes(2)
  })
  it('marks the revised decision and related scheduler scope, blocks its writes/resume and clears review without automatically sending input', async () => {
    const f=await setup(),{scheduler,works}=await fakeRuntime(f)
    const dependent={...works[0]!,id:'downstream',dependsOn:['one'],state:'waiting_dependency' as const};works.push(dependent)
    await f.projects.commit('seed-dependent',{},[{kind:'work',id:dependent.id,projectId:f.created.projectId,expectedRevision:0,value:{...dependent}}],null)
    const requested=await f.service.decisions.request({...f.created,workItemId:'one',operationId:'revise-worker-request'},question)
    await f.service.decisions.answerHuman({operationId:'revise-initial-answer',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:1,answer:'scene'})
    const revised=(await f.service.request({type:'reviseDecision',operationId:'human-revise',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:2,answer:'detail'})).result as {revision:number;contextRevision:number;affectedWorkIds:string[]}
    expect(revised).toMatchObject({revision:3,contextRevision:2});expect([...revised.affectedWorkIds].sort()).toEqual(['downstream','one'])
    expect(scheduler.markDecisionReview).toHaveBeenCalledExactlyOnceWith({decisionId:requested.decisionId,answer:'detail',label:'产品细节'},2,revised.affectedWorkIds)
    for(const workItemId of ['one','downstream'])await expect(f.service.request({type:'control',operationId:`review-blocked-${workItemId}`,projectId:f.created.projectId,action:'resume',workItemId})).rejects.toThrow('Review the changed human decision')
    expect(scheduler.resume).not.toHaveBeenCalled()
    await f.service.request({type:'control',operationId:'review-independent',projectId:f.created.projectId,action:'resume',workItemId:'two'})
    expect(scheduler.resume).toHaveBeenCalledTimes(1)
    await f.service.request({type:'resolveDecisionReview',operationId:'human-reviewed',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:3,reason:'Reviewed the preserved document and dependent work.'})
    expect(scheduler.clearDecisionReview).toHaveBeenCalledExactlyOnceWith(requested.decisionId);expect(scheduler.resume).toHaveBeenCalledTimes(1)
    await f.service.request({type:'control',operationId:'review-explicit-resume',projectId:f.created.projectId,action:'resume',workItemId:'one'})
    expect(scheduler.resume).toHaveBeenCalledTimes(2)
  })
  it('holds primary-session writes and a later admitted same-session worker during review while another primary stays independent', async () => {
    const f=await setup(),{scheduler,works}=await fakeRuntime(f),requested=await f.service.decisions.request({...f.created,operationId:'primary-revise-request'},question)
    await f.service.decisions.answerHuman({operationId:'primary-answer',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:1,answer:'scene'})
    await f.service.request({type:'reviseDecision',operationId:'primary-revise',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:2,answer:'detail'})
    const late={...works[0]!,id:'late-worker'},other={...works[0]!,id:'other-worker',sessionId:f.other.sessionId};works.push(late,other)
    await f.projects.commit('late-admission',{},[late,other].map(work=>({kind:'work' as const,id:work.id,projectId:f.created.projectId,expectedRevision:0,value:{...work}})),null)
    await expect(f.service.request({type:'control',operationId:'late-review-guard',projectId:f.created.projectId,action:'resume',workItemId:late.id})).rejects.toThrow('Review the changed human decision')
    await expect(f.service.request({type:'send',operationId:'primary-review-guard',sessionId:f.created.sessionId,text:'Continue before review'})).rejects.toThrow('Review the changed human decision')
    expect(scheduler.resume).not.toHaveBeenCalled()
    await f.service.request({type:'control',operationId:'other-primary-independent',projectId:f.created.projectId,action:'resume',workItemId:other.id})
    expect(scheduler.resume).toHaveBeenCalledExactlyOnceWith(other.id,[],{effectsReconciled:true})
  })
  it('uses current durable review state when an older immutable revision or review acknowledgment is retried', async () => {
    const f=await setup(),{scheduler,works}=await fakeRuntime(f),requested=await f.service.decisions.request({...f.created,workItemId:'one',operationId:'replay-request'},question)
    await f.service.decisions.answerHuman({operationId:'replay-initial',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:1,answer:'scene'})
    const first={type:'reviseDecision' as const,operationId:'replay-revise-one',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:2,answer:'detail'},review={type:'resolveDecisionReview' as const,operationId:'replay-resolve-one',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:3,reason:'Checked first changed direction.'}
    await f.service.request(first);await f.service.request(review)
    await f.service.request({type:'reviseDecision',operationId:'replay-revise-two',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:4,answer:'scene'})
    scheduler.clearDecisionReview.mockClear();scheduler.markDecisionReview.mockClear()
    const immutable=(await f.service.request(review)).result as {revision:number;reviewRequired:boolean}
    expect(immutable).toMatchObject({revision:4,reviewRequired:false});expect(scheduler.clearDecisionReview).not.toHaveBeenCalled()
    expect(scheduler.markDecisionReview).toHaveBeenCalledExactlyOnceWith({decisionId:requested.decisionId,answer:'scene',label:'使用场景'},3,['one'])
    await f.service.request({type:'resolveDecisionReview',operationId:'replay-resolve-two',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:5,reason:'Checked second changed direction.'})
    works[0]={...works[0]!,contextRevision:3,reviewRequired:false,latestHumanDecision:{decisionId:requested.decisionId,answer:'scene',label:'使用场景'}}
    scheduler.markDecisionReview.mockClear();scheduler.clearDecisionReview.mockClear()
    expect((await f.service.request(first)).result).toMatchObject({revision:3,contextRevision:2,reviewRequired:true})
    expect(scheduler.markDecisionReview).not.toHaveBeenCalled();expect(scheduler.clearDecisionReview).toHaveBeenCalledExactlyOnceWith(requested.decisionId)
    expect((await f.projects.get('document',requested.decisionId))!.value).toMatchObject({contextRevision:3,reviewRequired:false,answer:'scene'})
  })
  it('serializes human revision and review acknowledgment until their scheduler synchronization finishes', async () => {
    const f=await setup(),{scheduler}=await fakeRuntime(f),requested=await f.service.decisions.request({...f.created,workItemId:'one',operationId:'serial-request'},question)
    await f.service.decisions.answerHuman({operationId:'serial-initial',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:1,answer:'scene'})
    let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve})
    scheduler.markDecisionReview.mockImplementationOnce(async()=>gate)
    const revising=f.service.request({type:'reviseDecision',operationId:'serial-revise',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:2,answer:'detail'})
    await vi.waitFor(()=>expect(scheduler.markDecisionReview).toHaveBeenCalledTimes(1))
    const reviewing=f.service.request({type:'resolveDecisionReview',operationId:'serial-resolve',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:3,reason:'Checked direction after revision completed.'})
    await new Promise(resolve=>setTimeout(resolve,10));expect((await f.projects.get('document',requested.decisionId))!.value.reviewRequired).toBe(true)
    expect(scheduler.clearDecisionReview).not.toHaveBeenCalled();release();await Promise.all([revising,reviewing])
    expect((await f.projects.get('document',requested.decisionId))!.value.reviewRequired).toBe(false)
    expect(scheduler.clearDecisionReview).toHaveBeenCalledExactlyOnceWith(requested.decisionId)
  })
})

type FixtureContext = { userText: string; body: { messages: { role: string; tool_calls?: { id: string; function: { name: string } }[] }[] }; call(name: string, args: Record<string, unknown>): { function: { arguments: string } } }
const nativeDecisionFixtureEnvelope = (userText: string): NativeContextEnvelopeV2 => {
  const line = userText.split('\n').find(value => value.startsWith('{"fullManifest":'))
  expect(line, 'The actual model request must include the current Main v2 wire context.').toBeDefined()
  const envelope = (JSON.parse(line!) as { context: NativeContextEnvelopeV2 }).context
  expect(envelope).toMatchObject({ version: 2, authority: 'Main' })
  expect(envelope.identity.inputId).toBeTruthy()
  expect(envelope.admission.executionObjective.text).toContain('FIXTURE_WORKER_DECISION')
  return envelope
}
const poll = async (read: () => Promise<boolean>) => { const end = Date.now() + 90000; while (!await read()) { if (Date.now() > end) throw new Error('native_decision_continuation_timeout'); await new Promise(resolve => setTimeout(resolve, 30)) } }
describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('actual OpenCode + production Main worker decisions', () => {
  it('waits without resubmission, accepts a human answer, reads that decision in a new native input and delivers a real editable document', async () => {
    const observed: { tool: string; result: Record<string, unknown> }[] = [], contexts: string[] = []
    const fixture = await startCreativeHarnessFixture({ delayMs: 25, scenario: { selectCalls: async (c: FixtureContext) => {
      if (!c.userText.includes('FIXTURE_WORKER_DECISION')) return []
      const messages = c.body.messages, lastUser = messages.map(m => m.role).lastIndexOf('user'), calls = messages.slice(lastUser + 1).flatMap(m => m.tool_calls ?? []), names = new Set(calls.map(call => call.function.name)), replies = creativeScenarioReplies(c.body)
      for (const call of calls) { const receipt = replies.get(call.id); if (receipt && !observed.some(value => value.result.operationId === receipt.operationId)) observed.push({ tool: call.function.name, result: receipt }) }
      // Read only the actual Main v2 wire; task text cannot manufacture a worker or saved answer.
      const envelope = nativeDecisionFixtureEnvelope(c.userText), workItemId = envelope.identity.workItemId
      const answered = workItemId ? envelope.dispatch?.decisions.items.find(value => value.workItemId === workItemId && value.status === 'answered') : undefined
      const needed = !workItemId ? ['harness_delegate'] : answered ? ['read_decision', 'project_document'] : ['request_decision']
      const emit = (name: string, args: Record<string, unknown>) => { const selected = c.call(name, args); selected.function.arguments = JSON.stringify({ input: args }); return [selected] }
      if (!names.has('native_load_modules')) return emit('native_load_modules', { modules: [], toolNames: needed })
      const loaded = calls.find(call => call.function.name === 'native_load_modules')!, selection = replies.get(loaded.id)
      expect(selection).toMatchObject({ state: 'read' })
      expect([...(selection?.result.selectedToolNames ?? [])].sort()).toEqual([...new Set(['native_modules', 'native_load_modules', 'native_schema_read', 'project_context', ...needed])].sort())
      if (!workItemId) return names.has('harness_delegate') ? [] : emit('harness_delegate', { role: 'decision', objective: 'FIXTURE_WORKER_DECISION: ask the necessary direction, then deliver according to its saved answer.', dependsOn: [], targetRefs: [] })
      expect(envelope.admission.source).toMatchObject({ kind: 'worker', sourceWorkItemId: workItemId })
      if (!answered) return names.has('request_decision') ? [] : emit('request_decision', question)
      if (!contexts.includes(c.userText)) contexts.push(c.userText)
      const answer = answered.answer?.text, decision = { decisionId: answered.id, answer, label: answered.choices.find(choice => choice.id === answer)?.label }
      expect(decision).toMatchObject({ answer: 'scene', label: '使用场景' })
      if (!names.has('read_decision')) return emit('read_decision', { decisionId: decision.decisionId })
      const read = calls.find(call => call.function.name === 'read_decision')!, saved = replies.get(read.id)?.result
      expect(saved).toMatchObject({ decisionId: decision.decisionId, status: 'answered', answer: 'scene', revision: 2 })
      return names.has('project_document') ? [] : emit('project_document', { title: 'Saved human direction delivery', text: JSON.stringify(saved), expectedRevision: 0 })
    } } }); cleanup.push(() => fixture.close())
    const f = await setup(fixture.origin)
    await f.service.request({ type: 'send', operationId: 'native-decision-input', sessionId: f.created.sessionId, text: 'FIXTURE_WORKER_DECISION: delegate the necessary human direction to a work Agent.' })
    await poll(async () => { const s = await f.projects.snapshot(f.created.projectId); return s.work[0]?.value.state === 'waiting_user' && observed.some(item => item.tool === 'request_decision') })
    const before = await f.projects.snapshot(f.created.projectId), decision = before.documents.find(record => record.value.kind === 'decision')!, work = before.work[0]!, inputId = work.value.inputId, runtimeSessionId = work.value.runtimeSessionId
    expect(before.documents).toHaveLength(1)
    await expect(f.service.request({ type: 'control', operationId: 'native-blocked-resume', projectId: f.created.projectId, workItemId: work.id, action: 'resume' })).rejects.toThrow('saved human decision')
    await f.service.request({ type: 'answerDecision', operationId: 'native-human-answer', projectId: f.created.projectId, decisionId: decision.id, expectedRevision: 1, answer: 'scene' })
    await poll(async () => (await f.projects.get('work', work.id))?.value.state === 'succeeded')
    const after = await f.projects.snapshot(f.created.projectId), resumed = after.work.find(record => record.id === work.id)!, document = after.documents.find(record => record.value.title === 'Saved human direction delivery')!
    expect(resumed.value.runtimeSessionId).toBe(runtimeSessionId); expect(resumed.value.inputId).not.toBe(inputId); expect(resumed.value.attempt).toBe(2)
    expect(document.value.sourceWorkItemId).toBe(work.id); expect(JSON.parse(String(document.value.text))).toMatchObject({ decisionId: decision.id, answer: 'scene', status: 'answered' })
    expect(document.revision).toBe(1); expect(observed.filter(item => item.tool === 'request_decision')).toHaveLength(1)
    expect(observed.filter(item => item.tool === 'read_decision')).toHaveLength(1); expect(contexts).toHaveLength(1)
    await poll(async () => observed.some(item => item.tool === 'project_document'))
    const requestsBeforeRevision=fixture.evidence.length,revised=(await f.service.request({type:'reviseDecision',operationId:'native-human-revise',projectId:f.created.projectId,decisionId:decision.id,expectedRevision:2,answer:'detail'})).result as {contextRevision:number;affectedWorkIds:string[];revision:number;reviewRequired:boolean}
    expect(revised).toMatchObject({contextRevision:2,revision:3,reviewRequired:true,affectedWorkIds:[work.id]})
    await expect(f.service.request({type:'control',operationId:'native-review-blocked',projectId:f.created.projectId,workItemId:work.id,action:'resume'})).rejects.toThrow('Review the changed human decision')
    await new Promise(resolve=>setTimeout(resolve,100));expect(fixture.evidence).toHaveLength(requestsBeforeRevision)
    expect((await f.projects.get('work',work.id))!.value).toMatchObject({state:'succeeded',reviewRequired:true,contextRevision:2})
    expect((await f.projects.get('document',document.id))!.revision).toBe(1)
    // A stale live snapshot cannot release an unresolved durable human review.
    const reviewContexts=await (f.service as unknown as {projectRuntimes(projectId:string,sessionId:string):Promise<{scheduler:HarnessScheduler}[]>}).projectRuntimes(f.created.projectId,f.created.sessionId)
    expect(reviewContexts).toHaveLength(1)
    const heldWork=await f.projects.get('work',work.id),heldDecision=await f.projects.get('document',decision.id)
    await expect(reviewContexts[0]!.scheduler.clearDecisionReview(decision.id)).rejects.toMatchObject({code:'creative_goal_review_required'})
    expect(await f.projects.get('work',work.id)).toEqual(heldWork)
    expect(await f.projects.get('document',decision.id)).toEqual(heldDecision)
    expect(fixture.evidence).toHaveLength(requestsBeforeRevision)
    await f.service.request({type:'resolveDecisionReview',operationId:'native-reviewed',projectId:f.created.projectId,decisionId:decision.id,expectedRevision:3,reason:'Reviewed the preserved scene delivery after changing the direction.'})
    await new Promise(resolve=>setTimeout(resolve,100));expect(fixture.evidence).toHaveLength(requestsBeforeRevision)
    await f.service.close()
    const reopened=new CreativeHarnessService({...f.service.d});cleanup.push(()=>reopened.close());await reopened.initialize()
    await reopened.request({type:'control',operationId:'native-reviewed-restart',projectId:f.created.projectId,action:'resume'})
    expect(fixture.evidence).toHaveLength(requestsBeforeRevision)
    expect((await f.projects.get('work',work.id))!.value).toMatchObject({state:'succeeded',reviewRequired:false,contextRevision:2,latestHumanDecision:{decisionId:decision.id,answer:'detail'}})
    const output = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.join(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'native-decision-resume') : '../../output/creative-harness'); await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'native-worker-decision-resume-proof.json'), JSON.stringify({ status: 'Passed', evidenceClass: 'Actual OpenCode v1.19.5 + official SDK + local model fixture + production Main/SQLite; not packaged UI or a paid model', projectId: f.created.projectId, workItemId: work.id, runtimeSessionId, inputIds: [inputId, resumed.value.inputId], decision: { id: decision.id, answer: 'scene', revision: 2 }, revisedDecision:revised,revisionCreatesNoModelRequest:true,reviewResolutionCreatesNoModelRequest:true,restartPreservesRevisedContextWithoutModelRequest:true, document: { id: document.id, revision: document.revision }, observed, fixtureEvidence: fixture.evidence, paidRequests: 0 }, null, 2))
  }, 120000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'fixture-agent') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'fixture-agent') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'fixture-agent' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'fixture-agent', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}
