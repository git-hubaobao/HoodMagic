import { describe, expect, it } from 'vitest'
import { HarnessScheduler, type HarnessSchedulerSnapshot, type HarnessSchedulerOptions } from './HarnessScheduler'
import type { CreativeRuntimeAdapter, RuntimeMessage, RuntimeToolReceipt } from './contracts'

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5))
function setup(saved?: HarnessSchedulerSnapshot, verifyAggregate?: HarnessSchedulerOptions['verifyAggregate'], onInputSettled?: HarnessSchedulerOptions['onInputSettled']) {
  let snapshot = saved; let sessionCounter = 0
  const sends: { sessionId: string; text: string; inputId?: string }[] = []; const stopped: string[] = []
  const pending = new Map<string, ReturnType<typeof deferred<readonly RuntimeMessage[]>>>()
  const messages = new Map<string, readonly RuntimeMessage[]>()
  const runtime: CreativeRuntimeAdapter = {
    start: async () => undefined, health: async () => ({ healthy: true, version: 'test-only' }), createSession: async () => `session-${++sessionCounter}`, listSessions: async () => [],
    messages: async id => messages.get(id) ?? [],
    send: async (sessionId, text, inputId) => { sends.push({ sessionId, text, ...(inputId ? { inputId } : {}) }); const waiting = deferred<readonly RuntimeMessage[]>(); pending.set(sessionId, waiting); return waiting.promise },
    stop: async id => { stopped.push(id) }, async *events() {}, close: async () => undefined,
  }
  const scheduler = new HarnessScheduler({ projectId: 'project', runtime, store: { load: async () => snapshot, save: async (value, revision) => { expect(snapshot?.revision ?? 0).toBe(revision); snapshot = value } }, verifyDelivery: async (_work, receipt) => receipt.state === 'committed', ...(verifyAggregate?{verifyAggregate}:{}), ...(onInputSettled?{onInputSettled}:{}), maxAgents: 2, mediaBudget: 1 })
  const delivery: RuntimeToolReceipt = { operationId: 'op', state: 'committed', targetRefs: [{ kind: 'document', id: 'real-doc', revision: 1 }] }
  async function finish(sessionId: string, realDelivery = true, reply = '') {
    const work = scheduler.snapshot().works.find(w => w.runtimeSessionId === sessionId)!
    if (realDelivery) await scheduler.recordDelivery(sessionId, { ...delivery, operationId: `op-${sessionId}-${work.inputId}` })
    const result = [{ id: work.inputId, role: 'user', parts: [] }, { id: `${sessionId}-assistant`, role: 'assistant', parentId: work.inputId, parts: reply?[{type:'text',text:reply}]:[], completed: true }]
    messages.set(sessionId, result); pending.get(sessionId)!.resolve(result); await tick()
  }
  return { scheduler, sends, stopped, messages, finish, snapshot: () => snapshot }
}
describe('persistent dependency-aware Harness scheduling', () => {
  it('saves the assigned public reply without exposing internal summaries', async () => {
    const {scheduler,sends,finish}=setup()
    await scheduler.initialize()
    await scheduler.enqueue({sessionId:'main',role:'canvas_production',objective:'Generate an avatar'})
    await tick()
    await finish(sends[0]!.sessionId,false,'交接完毕')
    await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]?.agentReply).toBe('交接完毕')
  })
  it('does not count a saved prompt node as finished Canvas production', async () => {
    const {scheduler,sends,finish}=setup(undefined,async()=>true)
    await scheduler.initialize()
    await scheduler.enqueue({sessionId:'main',role:'canvas_production',objective:'Generate an avatar'})
    await tick()
    const session=sends[0]!.sessionId
    await scheduler.recordDelivery(session,{operationId:'node',state:'completed',tool:'canvas_create_nodes',targetRefs:[]})
    await finish(session,false)
    await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]).toMatchObject({state:'failed',error:'canvas_production_plan_missing'})
  })
  it('reports a settled original planning input even when its work already waits on a native task', async () => {
    const observed: { inputId: string; runtimeSessionId: string | undefined; messages: readonly RuntimeMessage[] }[] = []
    const { scheduler, sends, finish } = setup(undefined, undefined, async (work, messages) => { observed.push({ inputId: work.inputId, runtimeSessionId: work.runtimeSessionId, messages }) })
    await scheduler.initialize(); const work = await scheduler.enqueue({sessionId:'main',objective:'Generate once, then wait for its original'})
    await tick(); await scheduler.waitForNative(work.id)
    expect(observed).toEqual([])
    await finish(sends[0]!.sessionId,false); await scheduler.waitForIdle()
    expect(observed).toHaveLength(1)
    expect(observed[0]).toMatchObject({inputId:work.inputId,runtimeSessionId:sends[0]!.sessionId,messages:[{id:work.inputId,role:'user'},{role:'assistant',completed:true}]})
    expect(scheduler.snapshot().works[0]!.state).toBe('waiting_generation')
  })
  it('awaits Main input settlement before classifying otherwise complete work', async () => {
    const durable = deferred<void>(), entered = deferred<void>()
    const {scheduler,sends,finish}=setup(undefined,undefined,async()=>{entered.resolve();await durable.promise})
    await scheduler.initialize();await scheduler.enqueue({sessionId:'main',objective:'Save and verify a real delivery'});await tick()
    await finish(sends[0]!.sessionId);await entered.promise
    expect(scheduler.snapshot().works[0]!.state).toBe('running')
    durable.resolve();await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]!.state).toBe('succeeded')
  })
  it('does not finish from an earlier draft while a later native generation is accepted', async () => {
    let inspected = 0
    const { scheduler, sends, finish } = setup(undefined, async () => { inspected++; return true })
    await scheduler.initialize()
    const source = await scheduler.enqueue({ sessionId: 'main', objective: 'Save a draft and generate its image' })
    await scheduler.enqueue({ sessionId: 'main', objective: 'Use the finished original', dependsOn: [source.id] })
    await tick()
    await scheduler.recordDelivery(sends[0]!.sessionId, { operationId: 'draft', tool: 'project_document', state: 'completed', targetRefs: [{ kind: 'document', id: 'draft', revision: 1 }] })
    await scheduler.recordDelivery(sends[0]!.sessionId, { operationId: 'generation', tool: 'chat_image_generate', state: 'accepted', targetRefs: [] })
    await finish(sends[0]!.sessionId, false); await scheduler.waitForIdle()
    expect(scheduler.snapshot().works.map(work => work.state)).toEqual(['waiting_generation', 'waiting_dependency'])
    expect(inspected).toBe(0)
    expect(sends).toHaveLength(1)
  })
  it('uses the latest exact collection after earlier polling without retaining the historical accepted source', async () => {
    const { scheduler, sends, finish } = setup(undefined, async (_work, receipts) => {
      expect(receipts.map(receipt => receipt.operationId)).toEqual(['collected'])
      return true
    })
    await scheduler.initialize(); await scheduler.enqueue({ sessionId: 'main', objective: 'Generate and observe its original' }); await tick()
    for (const receipt of [
      { operationId: 'source', tool: 'chat_image_generate', state: 'accepted', targetRefs: [] },
      { operationId: 'poll', tool: 'delivery_collect', state: 'waiting', targetRefs: [], result: { sourceOperationId: 'source' } },
      { operationId: 'collected', tool: 'delivery_collect', state: 'completed', targetRefs: [{ kind: 'asset', id: 'original' }], result: { sourceOperationId: 'source' } },
    ]) await scheduler.recordDelivery(sends[0]!.sessionId, receipt)
    await finish(sends[0]!.sessionId, false); await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]!.state).toBe('succeeded')
    expect(scheduler.snapshot().works[0]!.deliveries).toHaveLength(3)
  })
  it('keeps dependent work waiting when valid container receipts fail the final content check',async()=>{
    let inspected=0
    const {scheduler,sends,finish}=setup(undefined,async(_work,receipts)=>{inspected++;expect(receipts).toHaveLength(1);return false})
    await scheduler.initialize()
    const source=await scheduler.enqueue({sessionId:'main',objective:'Make substantive native work'})
    await scheduler.enqueue({sessionId:'main',objective:'Use its content',dependsOn:[source.id]})
    await tick();await finish(sends[0]!.sessionId);await scheduler.waitForIdle()
    expect(inspected).toBe(1)
    expect(scheduler.snapshot().works.map(work=>work.state)).toEqual(['failed','waiting_user'])
    expect(sends).toHaveLength(1)
  })
  it('waits for the original native task then admits one fixed worker follow-up without replaying its old input',async()=>{
    const {scheduler,sends,finish}=setup();await scheduler.initialize()
    const work=await scheduler.enqueue({sessionId:'main',objective:'Generate then adopt',targetRefs:['scene']})
    await tick();const runtimeId=sends[0]!.sessionId
    await scheduler.waitForNative(work.id)
    await expect(scheduler.continueAfterNative(work.id,'fixed-native-follow-up','Adopt original')).rejects.toMatchObject({code:'native_continuation_busy'})
    await finish(runtimeId,false);await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]!.state).toBe('waiting_generation')
    await scheduler.continueAfterNative(work.id,'fixed-native-follow-up','Adopt original')
    await tick()
    expect(sends).toHaveLength(2)
    expect(sends[1]!.inputId).toBe('fixed-native-follow-up')
    expect(sends[1]!.text).toContain('Adopt original')
    expect(sends[1]!.text).toContain('never a replay')
    await expect(scheduler.continueAfterNative(work.id,'fixed-native-follow-up','Adopt original')).rejects.toMatchObject({code:'native_continuation_busy'})
    await finish(runtimeId,true);await scheduler.waitForIdle()
    expect(scheduler.snapshot().works[0]!.state).toBe('succeeded')
    expect(sends).toHaveLength(2)
  })
  it('never resumes a waiting native worker through a human takeover or unknown effect',async()=>{
    const {scheduler,sends,finish}=setup();await scheduler.initialize()
    const work=await scheduler.enqueue({sessionId:'main',objective:'Render then adopt',targetRefs:['scene']})
    await tick();await scheduler.waitForNative(work.id);await finish(sends[0]!.sessionId,false);await scheduler.waitForIdle()
    await scheduler.takeover('scene')
    await expect(scheduler.continueAfterNative(work.id,'blocked-follow-up','Adopt')).rejects.toMatchObject({code:'native_continuation_work_changed'})
    await scheduler.markUnknown(work.id)
    await expect(scheduler.continueAfterNative(work.id,'another-follow-up','Adopt')).rejects.toMatchObject({code:'native_continuation_work_changed'})
    expect(sends).toHaveLength(1)
  })
  it('runs two independent contexts concurrently and only releases dependencies after verified deliveries', async () => {
    const { scheduler, sends, finish } = setup(); await scheduler.initialize()
    const a = await scheduler.enqueue({ sessionId: 'main', objective: 'image first frame', targetRefs: ['image'] })
    await scheduler.enqueue({ sessionId: 'main', objective: 'copy in parallel', targetRefs: ['copy'] })
    await scheduler.enqueue({ sessionId: 'main', objective: 'video requires image', dependsOn: [a.id], targetRefs: ['video'] })
    await tick(); expect(sends).toHaveLength(2)
    await finish(sends[1]!.sessionId); expect(sends).toHaveLength(2)
    await finish(sends[0]!.sessionId); await tick(); expect(sends).toHaveLength(3)
    await finish(sends[2]!.sessionId); await scheduler.waitForIdle()
    expect(scheduler.snapshot().works.map(w => w.state)).toEqual(['succeeded', 'succeeded', 'succeeded'])
    expect(new Set(sends.map(s => s.sessionId)).size).toBe(3)
  })
  it('protects a taken-over object while unrelated work continues, and rejects stale writes', async () => {
    const { scheduler, sends, stopped, finish } = setup(); await scheduler.initialize()
    await scheduler.enqueue({ sessionId: 'main', objective: 'edit scene', targetRefs: ['scene'], readVersions: { scene: 2 } })
    await scheduler.enqueue({ sessionId: 'main', objective: 'write copy', targetRefs: ['copy'] })
    await tick()
    expect(() => scheduler.assertAutomaticWriteAllowed(sends[0]!.sessionId, 'scene', 2, 3)).toThrow('object_revision_conflict')
    await scheduler.takeover('scene'); expect(stopped).toContain(sends[0]!.sessionId)
    expect(() => scheduler.assertAutomaticWriteAllowed(sends[0]!.sessionId, 'scene', 3, 3)).toThrow('paused')
    await finish(sends[1]!.sessionId)
    expect(scheduler.snapshot().works[1]!.state).toBe('succeeded')
    await finish(sends[0]!.sessionId)
    expect(scheduler.snapshot().works[0]!.state).toBe('waiting_user')
  })
  it('does not accept an assistant completion claim without real delivery or release downstream work', async () => {
    const { scheduler, sends, finish } = setup(); await scheduler.initialize()
    const a = await scheduler.enqueue({ sessionId: 'main', objective: 'claim complete' })
    await scheduler.enqueue({ sessionId: 'main', objective: 'dependent', dependsOn: [a.id] })
    await tick(); await finish(sends[0]!.sessionId, false)
    expect(scheduler.snapshot().works.map(w => w.state)).toEqual(['failed', 'waiting_user'])
    expect(sends).toHaveLength(1)
  })
  it('atomically reserves budgets and retains unknown submissions across recovery', async () => {
    const { scheduler } = setup(); await scheduler.initialize()
    const results = await Promise.allSettled([scheduler.reserve('media', 'one'), scheduler.reserve('media', 'two')])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    await scheduler.settle('media', 'one', 'unknown')
    expect(scheduler.snapshot().budgets.media.reservations).toEqual(['one'])
    await scheduler.reserve('media', 'one')
    await expect(scheduler.reserve('media', 'three')).rejects.toThrow('media_budget_exceeded')
  })
  it('restores a persisted ambiguous input by querying its existing session without resubmission', async () => {
    const first = setup(); await first.scheduler.initialize()
    await first.scheduler.enqueue({ sessionId: 'main', objective: 'persisted request' }); await tick()
    const saved = first.snapshot()!; const work = saved.works[0]!
    const second = setup(saved); await second.scheduler.initialize()
    second.messages.set(work.runtimeSessionId!, [{ id: work.inputId, role: 'user', parts: [] }, { id: 'unfinished', role: 'assistant', parts: [], completed: false }])
    await second.scheduler.recover()
    expect(second.sends).toHaveLength(0)
    expect(second.scheduler.snapshot().works[0]!.state).toBe('reconciliation_required')
  })
  it('rejects missing dependencies, recursive delegation and cross-project snapshots', async () => {
    const first = setup(); await first.scheduler.initialize()
    await expect(first.scheduler.enqueue({ sessionId: 'main', objective: 'bad', dependsOn: ['missing'] })).rejects.toThrow('dependency_missing')
    const parent = await first.scheduler.enqueue({ sessionId: 'main', objective: 'parent' })
    const child = await first.scheduler.enqueue({ sessionId: 'main', objective: 'child', parentWorkItemId: parent.id })
    await expect(first.scheduler.enqueue({ sessionId: 'main', objective: 'grandchild', parentWorkItemId: child.id })).rejects.toThrow('recursive_delegation')
    const wrong = setup({ ...first.scheduler.snapshot(), projectId: 'other-project' })
    await expect(wrong.scheduler.initialize()).rejects.toThrow('project_mismatch')
  })
  it('keeps a later uncertain effect unresolved even when an earlier delivery and final assistant reply are successful', async () => {
    const first = setup(); await first.scheduler.initialize()
    const uncertain = await first.scheduler.enqueue({ sessionId: 'main', objective: 'save a document then lose a media response' })
    await first.scheduler.enqueue({ sessionId: 'main', objective: 'independent successful work' })
    await first.scheduler.enqueue({ sessionId: 'main', objective: 'depends on unknown effect', dependsOn: [uncertain.id] })
    await tick()
    await first.scheduler.recordDelivery(first.sends[0]!.sessionId, { operationId: 'old-valid-delivery', state: 'committed', targetRefs: [{ kind: 'document', id: 'real-doc', revision: 1 }] })
    await first.scheduler.markUnknown(uncertain.id)
    await first.finish(first.sends[0]!.sessionId, false)
    await first.finish(first.sends[1]!.sessionId)
    expect(first.scheduler.snapshot().works.map(work => work.state)).toEqual(['reconciliation_required', 'succeeded', 'waiting_user'])
    expect(first.scheduler.snapshot().works[0]!.error).toBe('tool_effect_outcome_unknown')
    const restored = setup(first.snapshot()); await restored.scheduler.initialize()
    for (const [id, messages] of first.messages) restored.messages.set(id, messages)
    await restored.scheduler.recover()
    expect(restored.sends).toHaveLength(0)
    expect(restored.scheduler.snapshot().works.map(work => work.state)).toEqual(['reconciliation_required', 'succeeded', 'waiting_user'])
    await expect(restored.scheduler.markUnknown('untrusted-other-work')).rejects.toThrow('work_missing')
  })
  it.each(['pause', 'cancel'] as const)('does not let a completed runtime reply override a local %s with an old successful delivery', async action => {
    const { scheduler, sends, finish } = setup(); await scheduler.initialize()
    const work = await scheduler.enqueue({ sessionId: 'main', objective: 'local control during runtime completion' }); await tick()
    await scheduler[action](work.id)
    await finish(sends[0]!.sessionId)
    expect(scheduler.snapshot().works[0]!.state).toBe(action === 'pause' ? 'paused' : 'reconciliation_required')
    expect(scheduler.snapshot().works[0]!.state).not.toBe('succeeded')
  })
  it('continues a human-paused work with a fresh input and latest-object instruction without accepting old deliveries', async () => {
    const { scheduler, sends, finish } = setup(); await scheduler.initialize()
    const work = await scheduler.enqueue({ sessionId: 'main', objective: 'preserve a human edit', targetRefs: ['document'] }); await tick()
    const original = sends[0]!
    await scheduler.pause(work.id); await finish(original.sessionId)
    await scheduler.resume(work.id); await tick()
    expect(sends).toHaveLength(2); expect(sends[1]!.sessionId).toBe(original.sessionId)
    expect(sends[1]!.inputId).not.toBe(original.inputId)
    expect(sends[1]!.text).toContain('Re-read every target and its latest revision')
    expect(scheduler.snapshot().works[0]!.attempt).toBe(2)
    await finish(original.sessionId, false)
    expect(scheduler.snapshot().works[0]!.state).toBe('failed')
  })
  it('keeps effect-unknown authority through recovery without an input or query result and refuses human resume', async () => {
    const first = setup(); await first.scheduler.initialize()
    const work = await first.scheduler.enqueue({ sessionId: 'main', objective: 'uncertain effect' }); await tick()
    await first.scheduler.markUnknown(work.id)
    const restored = setup(first.snapshot()); await restored.scheduler.initialize(); await restored.scheduler.recover()
    expect(restored.scheduler.snapshot().works[0]!.error).toBe('tool_effect_outcome_unknown')
    await restored.scheduler.pause(work.id)
    await expect(restored.scheduler.resume(work.id)).rejects.toThrow('effect_reconciliation')
    expect(restored.sends).toHaveLength(0)
    await restored.scheduler.resume(work.id, [], { effectsReconciled: true }); await tick()
    expect(restored.sends).toHaveLength(1)
    expect(restored.sends[0]!.inputId).not.toBe(work.inputId)
  })
  it('limits active media independently from total budget and the single render slot, retaining unknown reservations', async () => {
    let saved: HarnessSchedulerSnapshot | undefined
    const base = setup(); const runtime = (base.scheduler as unknown as { options: { runtime: CreativeRuntimeAdapter } }).options.runtime
    const scheduler = new HarnessScheduler({ projectId: 'project', runtime, store: { load: async () => saved, save: async value => { saved = value } }, verifyDelivery: async () => true, mediaBudget: 8, mediaConcurrency: 2 })
    await scheduler.initialize(); await scheduler.reserve('media', 'a'); await scheduler.reserve('media', 'b')
    await expect(scheduler.reserve('media', 'c')).rejects.toThrow('media_concurrency_limit')
    await scheduler.reserve('render', 'render-a')
    await expect(scheduler.reserve('render', 'render-b')).rejects.toThrow('render_concurrency_limit')
    await scheduler.settle('media', 'a', 'unknown')
    await expect(scheduler.reserve('media', 'c')).rejects.toThrow('media_concurrency_limit')
    await scheduler.settle('media', 'b', 'completed'); await scheduler.reserve('media', 'c')
    expect(scheduler.snapshot().budgets.media).toEqual({ limit: 8, reservations: ['a', 'c'], completed: ['b'] })
  })
  it('returns a decision-tool receipt without aborting and waits for a fresh explicit human continuation', async () => {
    const { scheduler, sends, stopped, finish } = setup(); await scheduler.initialize()
    const work = await scheduler.enqueue({ sessionId: 'main', objective: 'ask a necessary decision' }); await tick()
    const first = sends[0]!
    await scheduler.waitForHuman(work.id); expect(stopped).toHaveLength(0)
    await finish(first.sessionId)
    expect(scheduler.snapshot().works[0]!.state).toBe('waiting_user')
    await scheduler.recover(); expect(sends).toHaveLength(1)
    await scheduler.resume(work.id); await tick()
    expect(sends).toHaveLength(2); expect(sends[1]!.inputId).not.toBe(first.inputId)
    await finish(first.sessionId); expect(scheduler.snapshot().works[0]!.state).toBe('succeeded')
  })
  it('persists the exact human choice only on its worker continuation and never resubmits it during recovery', async () => {
    const f = setup(); await f.scheduler.initialize()
    const work = await f.scheduler.enqueue({ sessionId: 'main', objective: 'continue the saved human choice' }); await tick()
    const original = f.sends[0]!, decision = { decisionId: 'decision-native-id', answer: 'scene', label: '使用场景' }
    await f.scheduler.waitForHuman(work.id); await f.finish(original.sessionId, false)
    await expect(f.scheduler.resume(undefined, [], { effectsReconciled: true, decision })).rejects.toThrow('decision_work_required')
    await f.scheduler.resume(work.id, [], { effectsReconciled: true, decision }); await tick()
    expect(f.sends[1]!.sessionId).toBe(original.sessionId); expect(f.sends[1]!.inputId).not.toBe(original.inputId)
    expect(f.sends[1]!.text).toContain(`Saved human decision: ${JSON.stringify(decision)}`)
    expect(f.sends[1]!.text).toContain('Use read_decision with this decisionId')
    expect(f.snapshot()!.works[0]!.continuation!.humanDecision).toEqual(decision)
    const restored = setup(f.snapshot()); await restored.scheduler.initialize(); await restored.scheduler.recover()
    expect(restored.sends).toHaveLength(0); expect(restored.scheduler.snapshot().works[0]!.continuation!.humanDecision).toEqual(decision)
    await f.finish(original.sessionId); expect(f.scheduler.snapshot().works[0]!.state).toBe('succeeded')
  })
  it('holds changed-decision work and dependencies for explicit review, preserves delivered results, and never automatically resumes after clearing it', async () => {
    const f=setup();await f.scheduler.initialize()
    const completed=await f.scheduler.enqueue({sessionId:'main',objective:'delivered before human changed decision'}),independent=await f.scheduler.enqueue({sessionId:'main',objective:'unrelated active work'});await tick()
    await f.finish(f.sends[0]!.sessionId)
    const dependent=await f.scheduler.enqueue({sessionId:'main',objective:'downstream',dependsOn:[completed.id]});await tick()
    const first={decisionId:'decision-one',answer:'scene',label:'Scene'},second={decisionId:'decision-two',answer:'detail',label:'Detail'}
    await f.scheduler.markDecisionReview(first,2,[completed.id,dependent.id])
    await expect(f.scheduler.enqueue({sessionId:'main',objective:'late unreviewed dependency',dependsOn:[completed.id]})).rejects.toThrow('dependency_requires_decision_review')
    const reviewed=f.scheduler.snapshot().works
    expect(reviewed.find(w=>w.id===completed.id)).toMatchObject({state:'succeeded',reviewRequired:true});expect(reviewed.find(w=>w.id===completed.id)!.deliveries).toHaveLength(1)
    expect(reviewed.find(w=>w.id===dependent.id)).toMatchObject({state:'waiting_user',reviewRequired:true});expect(reviewed.find(w=>w.id===independent.id)!.state).toBe('running')
    expect(f.stopped).toContain(f.sends[2]!.sessionId);await f.finish(f.sends[2]!.sessionId)
    await expect(f.scheduler.resume(dependent.id,[],{effectsReconciled:true})).rejects.toThrow('decision_review_required')
    await f.scheduler.markDecisionReview(second,3,[dependent.id]);await f.scheduler.markDecisionReview(first,2,[dependent.id])
    expect(f.scheduler.snapshot().works.find(w=>w.id===dependent.id)).toMatchObject({contextRevision:3,latestHumanDecision:second})
    await f.scheduler.clearDecisionReview(first.decisionId)
    expect(f.scheduler.snapshot().works.find(w=>w.id===dependent.id)).toMatchObject({reviewRequired:true,decisionReviewIds:[second.decisionId]})
    await f.scheduler.clearDecisionReview(second.decisionId);expect(f.sends).toHaveLength(3)
    expect(f.scheduler.snapshot().works.find(w=>w.id===dependent.id)).toMatchObject({state:'waiting_user',reviewRequired:false})
    await f.scheduler.resume(dependent.id,[],{effectsReconciled:true});await tick()
    expect(f.sends).toHaveLength(4);expect(f.sends[3]!.text).toContain(`Saved human decision: ${JSON.stringify(second)}`)
    await f.finish(f.sends[3]!.sessionId);await f.finish(f.sends[1]!.sessionId)
    expect(f.scheduler.snapshot().works.map(w=>w.state)).toEqual(['succeeded','succeeded','succeeded'])
  })
  it('keeps an unknown-effect marker through pause and decision review so clearing review never authorizes a retry', async () => {
    const f=setup();await f.scheduler.initialize()
    const work=await f.scheduler.enqueue({sessionId:'main',objective:'unknown original effect'});await tick()
    await f.scheduler.markUnknown(work.id);await f.scheduler.pause(work.id);await f.finish(f.sends[0]!.sessionId,false)
    await f.scheduler.markDecisionReview({decisionId:'decision-unknown',answer:'new',label:'New direction'},2,[work.id])
    expect(f.scheduler.snapshot().works[0]!.error).toBe('tool_effect_outcome_unknown')
    await f.scheduler.clearDecisionReview('decision-unknown')
    await expect(f.scheduler.resume(work.id)).rejects.toThrow('effect_reconciliation');expect(f.sends).toHaveLength(1)
  })
  it('preserves a requested native wait across host shutdown and resumes one fixed input after reopening',async()=>{
    const f=setup();await f.scheduler.initialize()
    const work=await f.scheduler.enqueue({sessionId:'main',objective:'continue after the original native task'});await tick()
    await f.scheduler.waitForNative(work.id);await f.finish(f.sends[0]!.sessionId,false)
    await f.scheduler.shutdown()
    expect(f.snapshot()!.works[0]).toMatchObject({state:'waiting_generation',inputId:work.inputId})
    const restored=setup(f.snapshot());await restored.scheduler.initialize();await restored.scheduler.recover()
    expect(restored.sends).toHaveLength(0)
    await restored.scheduler.continueAfterNative(work.id,'fixed-native-input','merge the completed original');await tick()
    expect(restored.sends).toHaveLength(1);expect(restored.sends[0]!.inputId).toBe('fixed-native-input')
    await restored.finish(restored.sends[0]!.sessionId)
    expect(restored.scheduler.snapshot().works[0]!.state).toBe('succeeded')
  })
  it('marks an active runtime interruption unknown on host shutdown without starting queued work',async()=>{
    const f=setup();await f.scheduler.initialize()
    const work=await f.scheduler.enqueue({sessionId:'main',objective:'active request'});await tick()
    await f.scheduler.shutdown();await f.finish(f.sends[0]!.sessionId,false)
    expect(f.scheduler.snapshot().works.find(item=>item.id===work.id)).toMatchObject({state:'reconciliation_required',error:'runtime_interrupted'})
    await f.scheduler.enqueue({sessionId:'other',objective:'remain queued until the host is reopened'});await tick()
    expect(f.sends).toHaveLength(1)
  })

})
