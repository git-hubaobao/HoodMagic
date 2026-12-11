import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeDecisionService, type CreativeDecisionRequest } from './CreativeDecisionService'
import { KnownToolRejectionError } from './CreativeToolRejection'

const repositories: SqliteGenerationRepository[] = []
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(repositories.splice(0).map(repository => repository.close())) })
const args: CreativeDecisionRequest = { question: '选择这次作品的方向？', choices: [{ id: 'green', label: '绿色自然风格' }, { id: 'orange', label: '橙色活力风格' }] }
async function setup() {
  const parent = resolve('../../tmp/creative-harness/decisions'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, 'profile-')), database = join(root, 'generation.sqlite'), repository = new SqliteGenerationRepository(database); repositories.push(repository)
  const data = new VideoToolDataStore(join(root, 'data.json')), projects = new CreativeProjectService(repository, data), created = await projects.createProject({ operationId: 'parent', title: 'Decisions', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const second = await projects.createSession({ operationId: 'second-session', projectId: created.projectId, title: 'Second primary' }) as { sessionId: string }
  for (const id of ['worker-one', 'worker-two']) await projects.commit(`create-${id}`, { id }, [{ kind: 'work', id, projectId: created.projectId, expectedRevision: 0, value: { sessionId: created.sessionId, state: 'running' } }], null)
  const scope: CreativeToolScope = { projectId: created.projectId, sessionId: created.sessionId, workItemId: 'worker-one', operationId: 'decision-request' }
  return { root, database, repository, data, projects, created, second, scope, decisions: new CreativeDecisionService(projects) }
}
describe('native durable human decisions', () => {
  it('returns waiting_user immediately, gives two legitimate calls separate identities, and replays each immutable request receipt', async () => {
    const f = await setup(), first = await f.decisions.request(f.scope, args), otherScope = { ...f.scope, operationId: 'decision-request-two' }, second = await f.decisions.request(otherScope, args)
    expect(first).toMatchObject({ revision: 1, state: 'waiting_user', status: 'pending', sessionId: f.scope.sessionId, workItemId: f.scope.workItemId, question: args.question }); expect(second.decisionId).not.toBe(first.decisionId)
    expect(await f.decisions.request(f.scope, args)).toEqual(first); expect(await f.decisions.request(otherScope, args)).toEqual(second)
    await expect(f.decisions.request(f.scope, { ...args, question: 'Different request' })).rejects.toThrow('different input')
    expect((await f.projects.list('document', f.created.projectId)).filter(document => document.value.kind === 'decision')).toHaveLength(2)
    expect((await f.projects.snapshot(f.created.projectId)).events.filter(event => event.type === 'decision_requested')).toHaveLength(2)
    expect(await f.decisions.read({ ...f.scope, operationId: 'read-only' }, first.decisionId)).toEqual(first)
  })
  it('recovers a lost commit acknowledgment and persists human-only exact-choice answers/revisions across restart', async () => {
    const f = await setup(), commit = f.projects.commit.bind(f.projects)
    vi.spyOn(f.projects, 'commit').mockImplementationOnce(async (...input) => { await commit(...input); throw new Error('Lost request acknowledgment') })
    await expect(f.decisions.request(f.scope, args)).rejects.toThrow('Lost request acknowledgment')
    const requested = await f.decisions.request(f.scope, args), answer = { operationId: 'human-answer', projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: requested.revision, answer: 'orange' }
    await expect(f.decisions.answerHuman({ ...answer, answer: 'invented' })).rejects.toBeInstanceOf(KnownToolRejectionError)
    await expect(f.decisions.answerHuman({ ...answer, expectedRevision: 99 })).rejects.toThrow('changed')
    vi.spyOn(f.projects, 'commit').mockImplementationOnce(async (...input) => { await commit(...input); throw new Error('Lost answer acknowledgment') })
    await expect(f.decisions.answerHuman(answer)).rejects.toThrow('Lost answer acknowledgment')
    const answered = await f.decisions.answerHuman(answer)
    expect(answered).toMatchObject({ status: 'answered', state: 'answered', answer: 'orange', revision: 2 }); expect(await f.decisions.request(f.scope, args)).toEqual(requested)
    await expect(f.decisions.answerHuman({ ...answer, answer: 'green' })).rejects.toThrow('different input')
    await expect(f.decisions.answerHuman({ ...answer, operationId: 'new-attempt-after-answer', expectedRevision: 2 })).rejects.toThrow('already been answered')
    const stored = await f.projects.get('document', requested.decisionId); expect(stored?.value).toMatchObject({ kind: 'decision', status: 'answered', answeredBy: 'human', answer: 'orange' })
    await f.repository.close()
    const reopened = new SqliteGenerationRepository(f.database); repositories.push(reopened); const restoredProjects = new CreativeProjectService(reopened, f.data), restored = new CreativeDecisionService(restoredProjects)
    expect(await restored.read(f.scope, requested.decisionId)).toEqual(answered); expect(await restored.answerHuman(answer)).toEqual(answered)
    expect((await restoredProjects.list('document', f.created.projectId))).toHaveLength(1)
    expect((await restoredProjects.snapshot(f.created.projectId)).events.filter(event => event.type === 'decision_answered_by_human')).toHaveLength(1)
  })
  it('rejects model-supplied authority/answers, invalid choices and cross-project/session/worker reads', async () => {
    const f = await setup()
    for (const extra of [{ answer: 'green' }, { actor: 'human' }, { sessionId: f.second.sessionId }, { projectId: 'forged' }, { workItemId: 'worker-two' }, { operationId: 'forged' }]) await expect(f.decisions.request(f.scope, { ...args, ...extra } as unknown as CreativeDecisionRequest)).rejects.toBeInstanceOf(KnownToolRejectionError)
    await expect(f.decisions.request(f.scope, { ...args, choices: [{ id: 'same', label: 'One' }, { id: 'same', label: 'Two' }] })).rejects.toThrow('unique')
    await expect(f.decisions.request(f.scope, { ...args, choices: [] })).rejects.toThrow('between 2 and 12')
    const first = await f.decisions.request(f.scope, args)
    const foreign = await f.projects.createProject({ operationId: 'other-parent', title: 'Other project', creationMode: 'chat' }) as { projectId: string; sessionId: string }
    await expect(f.decisions.read({ ...f.scope, projectId: foreign.projectId }, first.decisionId)).rejects.toThrow('outside the trusted project')
    await expect(f.decisions.read({ projectId: foreign.projectId, sessionId: foreign.sessionId, operationId: 'foreign-read' }, first.decisionId)).rejects.toThrow('outside this project')
    await expect(f.decisions.read({ ...f.scope, sessionId: f.second.sessionId }, first.decisionId)).rejects.toThrow('outside the trusted session')
    await expect(f.decisions.read({ projectId: f.scope.projectId, sessionId: f.second.sessionId, operationId: 'other-primary-read' }, first.decisionId)).rejects.toThrow('different session')
    await expect(f.decisions.read({ ...f.scope, workItemId: 'worker-two' }, first.decisionId)).rejects.toThrow('different session or work item')
    expect(await f.decisions.read({ projectId: f.scope.projectId, sessionId: f.scope.sessionId, operationId: 'parent-read' }, first.decisionId)).toEqual(first)
    await expect(f.decisions.answerHuman({ operationId: 'foreign-answer', projectId: foreign.projectId, decisionId: first.decisionId, expectedRevision: 1, answer: 'green' })).rejects.toThrow('outside this project')
    const documents = await f.projects.list('document', f.scope.projectId); expect(documents).toHaveLength(1); expect(documents[0]!.revision).toBe(1); expect(documents[0]!.value.status).toBe('pending')
  })
  it('accepts only one concurrent human answer at a revision and keeps the competing answer from overwriting it', async () => {
    const f = await setup(), requested = await f.decisions.request(f.scope, args), input = { projectId: f.created.projectId, decisionId: requested.decisionId, expectedRevision: 1 }
    const attempts = await Promise.allSettled([f.decisions.answerHuman({ ...input, operationId: 'human-one', answer: 'green' }), f.decisions.answerHuman({ ...input, operationId: 'human-two', answer: 'orange' })])
    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1); expect(attempts.filter(attempt => attempt.status === 'rejected')).toHaveLength(1)
    const saved = await f.decisions.read(f.scope, requested.decisionId); expect(saved.revision).toBe(2); expect(['green', 'orange']).toContain(saved.answer)
    expect((await f.projects.snapshot(f.created.projectId)).events.filter(event => event.type === 'decision_answered_by_human')).toHaveLength(1)
  })
  it('revises a saved human answer atomically with context and downstream review while preserving deliveries, unknown operations and retry identity', async () => {
    const f=await setup(),requested=await f.decisions.request(f.scope,args)
    await f.decisions.answerHuman({operationId:'first-answer',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:1,answer:'orange'})
    const one=await f.projects.get('work','worker-one')!
    await f.projects.commit('seed-review-deliveries',{},[
      {kind:'work',id:'worker-one',projectId:f.created.projectId,expectedRevision:one!.revision,value:{...one!.value,state:'succeeded',deliveries:[{operationId:'completed-original'}]}},
      {kind:'work',id:'downstream',projectId:f.created.projectId,expectedRevision:0,value:{sessionId:f.created.sessionId,state:'waiting_dependency',dependsOn:['worker-one']}},
      {kind:'work',id:'transitive',projectId:f.created.projectId,expectedRevision:0,value:{sessionId:f.second.sessionId,state:'reconciliation_required',error:'tool_effect_outcome_unknown',dependsOn:['downstream']}},
      {kind:'document',id:'delivered-document',projectId:f.created.projectId,expectedRevision:0,value:{title:'Preserved original',text:'Original saved human result'}},
      {kind:'operation',id:'unknown-paid-original',projectId:f.created.projectId,expectedRevision:0,value:{phase:'reconciliation_required',inputId:'do-not-repeat'}},
    ],null)
    const input={operationId:'human-revise',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:2,answer:'green'}
    await expect(f.decisions.reviseHuman({...input,expectedRevision:99})).rejects.toThrow('changed')
    expect((await f.projects.list('workspace',f.created.projectId))[0]!.value.contextRevision).toBe(1)
    const commit=f.projects.commit.bind(f.projects);vi.spyOn(f.projects,'commit').mockImplementationOnce(async(...values)=>{await commit(...values);throw new Error('Lost revision acknowledgment')})
    await expect(f.decisions.reviseHuman(input)).rejects.toThrow('Lost revision acknowledgment')
    const revised=await f.decisions.reviseHuman(input)
    expect(revised).toMatchObject({revision:3,answer:'green',reviewRequired:true,contextRevision:2});expect([...revised.affectedWorkIds!].sort()).toEqual(['downstream','transitive','worker-one'])
    expect((await f.projects.list('workspace',f.created.projectId))[0]!.value.contextRevision).toBe(2);expect((await f.projects.requireProject(f.created.projectId)).value.contextRevision).toBe(2)
    expect((await f.projects.get('work','worker-one'))!.value).toMatchObject({state:'succeeded',reviewRequired:true,decisionReviewIds:[requested.decisionId],deliveries:[{operationId:'completed-original'}]})
    expect((await f.projects.get('work','downstream'))!.value).toMatchObject({state:'waiting_user',reviewRequired:true})
    expect((await f.projects.get('work','transitive'))!.value).toMatchObject({state:'reconciliation_required',error:'tool_effect_outcome_unknown',reviewRequired:true})
    expect((await f.projects.get('work','worker-two'))!.value.reviewRequired).toBeUndefined()
    expect((await f.projects.get('document','delivered-document'))!.revision).toBe(1);expect((await f.projects.get('operation','unknown-paid-original'))!.revision).toBe(1)
    expect((await f.projects.get('document',requested.decisionId))!.value.previousAnswers).toMatchObject([{answer:'orange',revision:2}])
    expect(await f.decisions.read({...f.scope,sessionId:f.second.sessionId,workItemId:'transitive'},requested.decisionId)).toEqual(revised)
    await expect(f.decisions.read({...f.scope,workItemId:'worker-two'},requested.decisionId)).rejects.toThrow('different session or work item')
    await f.repository.close();const reopened=new SqliteGenerationRepository(f.database);repositories.push(reopened)
    const restored=new CreativeDecisionService(new CreativeProjectService(reopened,f.data))
    expect(await restored.reviseHuman(input)).toEqual(revised)
    const resolved=await restored.resolveReviewHuman({operationId:'reviewed',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:3,reason:'Checked original delivery and downstream work.'})
    expect(resolved).toMatchObject({revision:4,reviewRequired:false,contextRevision:2,answer:'green'})
    expect(await restored.resolveReviewHuman({operationId:'reviewed',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:3,reason:'Checked original delivery and downstream work.'})).toEqual(resolved)
    const projects=new CreativeProjectService(reopened,f.data)
    expect((await projects.get('work','downstream'))!.value).toMatchObject({state:'waiting_user',reviewRequired:false})
    expect((await projects.get('work','transitive'))!.value).toMatchObject({state:'reconciliation_required',error:'tool_effect_outcome_unknown',reviewRequired:false})
    expect((await projects.get('operation','unknown-paid-original'))!.value.inputId).toBe('do-not-repeat')
  })
  it('scopes primary decision revision to its session and transitive dependencies, and preserves independent concurrent review gates', async () => {
    const f=await setup(),primary={projectId:f.created.projectId,sessionId:f.created.sessionId,operationId:'primary-question'}
    await f.projects.commit('other-session-work',{},[{kind:'work',id:'unrelated',projectId:f.created.projectId,expectedRevision:0,value:{sessionId:f.second.sessionId,state:'running',dependsOn:[]}}],null)
    const requested=await f.decisions.request(primary,args)
    await f.decisions.answerHuman({operationId:'primary-first',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:1,answer:'green'})
    const second=await f.decisions.request({...f.scope,operationId:'second-worker-question'},args)
    await f.decisions.answerHuman({operationId:'second-first',projectId:f.created.projectId,decisionId:second.decisionId,expectedRevision:1,answer:'green'})
    const revised=await f.decisions.reviseHuman({operationId:'primary-revised',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:2,answer:'orange'})
    expect([...revised.affectedWorkIds!].sort()).toEqual(['worker-one','worker-two'])
    await f.decisions.reviseHuman({operationId:'worker-revised',projectId:f.created.projectId,decisionId:second.decisionId,expectedRevision:2,answer:'orange'})
    await f.decisions.resolveReviewHuman({operationId:'one-review-resolved',projectId:f.created.projectId,decisionId:requested.decisionId,expectedRevision:3,reason:'Reviewed primary decision.'})
    expect((await f.projects.get('work','worker-one'))!.value).toMatchObject({reviewRequired:true,decisionReviewIds:[second.decisionId]})
    expect((await f.projects.get('work','worker-two'))!.value.reviewRequired).toBe(false)
    expect((await f.projects.get('work','unrelated'))!.value).toMatchObject({state:'running'});expect((await f.projects.get('work','unrelated'))!.value.reviewRequired).toBeUndefined()
    expect((await f.projects.list('workspace',f.created.projectId))[0]!.value.contextRevision).toBe(3)
    await expect(f.decisions.reviseHuman({...primary,decisionId:requested.decisionId,expectedRevision:4,answer:'green',actor:'model'} as never)).rejects.toThrow('unsupported fields')
  })
})
