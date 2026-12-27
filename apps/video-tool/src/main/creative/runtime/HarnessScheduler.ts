import { runtimeConversationOwnership } from './RuntimeConversationOwnership'
import type { CanvasWorkerState } from '../../../shared/creative/canvasWorker'
import type { CanvasGrant } from '../CreativeCanvasWorker'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { randomBytes, randomUUID } from 'node:crypto'
import type { CreativeRuntimeAdapter, RuntimeMessage, RuntimeToolReceipt, RuntimeFilePart } from './contracts'
import { CREATIVE_NATIVE_TOOL_GUIDANCE } from '../CreativeNativeToolGuidance'
import { effectiveCreativeDeliveries } from '../CreativeEffectiveDeliveries'
import type { GoalScope } from '../../../shared/creative/goals'
import { creativeFingerprint } from '../CreativeStore'

export type HarnessWorkState = CanvasWorkerState
export type HarnessHumanDecision = Readonly<{ decisionId: string; answer: string; label: string }>
export type HarnessWork = Readonly<{
  id: string; projectId: string; sessionId: string; parentWorkItemId?: string; role: string; objective: string
  dependsOn: readonly string[]; targetRefs: readonly string[]; readVersions: Readonly<Record<string, number>>
  state: HarnessWorkState; attempt: number; runtimeSessionId?: string; inputId: string
  agentReply?: string
  deliveries: readonly RuntimeToolReceipt[]; error?: string; startedAt?: string; finishedAt?: string
  contextRevision?: number; reviewRequired?: boolean; reviewDecisionId?: string; decisionReviewIds?: readonly string[]; latestHumanDecision?: HarnessHumanDecision
  internalStopOperationId?: string
  continuation?: Readonly<{ previousInputId: string; requestedAt: string; deliveryOffset: number; trigger?:'human'|'native'; objective?:string; humanDecision?: HarnessHumanDecision }>
  canvasGrant?: CanvasGrant
  goalScope?: GoalScope
  goalAssessment?: Readonly<{status:'Passed'|'Failed'|'Blocked'|'Unrun';complete:boolean;code:string}>
}>
export type HarnessSchedulerSnapshot = Readonly<{
  projectId: string; revision: number; paused: boolean; works: readonly HarnessWork[]
  takenOverTargets: readonly string[]; maxAgents: number; mediaConcurrency?: number
  budgets: Readonly<Record<'media' | 'render', { limit: number; reservations: readonly string[]; completed: readonly string[] }>>
}>
export interface HarnessSchedulerStore {
  load(): Promise<HarnessSchedulerSnapshot | undefined>
  /** Must be a durable compare-and-swap; never acknowledge before the database commit. */
  save(snapshot: HarnessSchedulerSnapshot, expectedRevision: number): Promise<void>
}
export type HarnessSchedulerOptions = Readonly<{
  projectId: string; runtime: CreativeRuntimeAdapter; store: HarnessSchedulerStore
  verifyDelivery: (work: HarnessWork, receipt: RuntimeToolReceipt) => Promise<boolean>
  verifyAggregate?: (work: HarnessWork, receipts: readonly RuntimeToolReceipt[]) => Promise<boolean>
  verifyGoal?: (work: HarnessWork) => Promise<NonNullable<HarnessWork['goalAssessment']>>
  prepareInput?: (work: HarnessWork) => Promise<Readonly<{text:string;files?:readonly RuntimeFilePart[]}>>
  /** Main persists the exact original runtime input's observed terminal fact.
   * Work can already be waiting_generation while its planning input completes. */
  onInputSettled?: (work: HarnessWork, messages: readonly RuntimeMessage[]) => Promise<void>
  verifyKnownStop?: (work: HarnessWork, error: unknown) => Promise<{operationId:string}|undefined>
  onChange?: (snapshot: HarnessSchedulerSnapshot) => void
  maxAgents?: number; mediaBudget?: number; renderBudget?: number; mediaConcurrency?: number
}>

/** Project scheduling is deterministic; all reasoning and tool looping stays in the embedded agent. */
export class HarnessScheduler {
  private state: HarnessSchedulerSnapshot
  private lock = Promise.resolve()
  private readonly active = new Map<string, Promise<void>>()
  private initialized = false
  private closing = false
  constructor(private readonly options: HarnessSchedulerOptions) {
    this.state = { projectId: options.projectId, revision: 0, paused: false, works: [], takenOverTargets: [], maxAgents: Math.max(1, Math.min(8, options.maxAgents ?? 2)), mediaConcurrency: Math.max(1, Math.min(8, options.mediaConcurrency ?? 2)), budgets: { media: { limit: options.mediaBudget ?? 20, reservations: [], completed: [] }, render: { limit: options.renderBudget ?? 4, reservations: [], completed: [] } } }
  }
  snapshot(): HarnessSchedulerSnapshot { return structuredClone(this.state) }
  workForRuntime(sessionId: string): HarnessWork | undefined {
    return this.state.works.find(work => work.runtimeSessionId === sessionId)
  }
  private async mutate(transform: (current: HarnessSchedulerSnapshot) => HarnessSchedulerSnapshot): Promise<void> {
    const next = this.lock.then(async () => {
      if (!this.initialized) { const saved = await this.options.store.load(); if (saved && saved.projectId !== this.options.projectId) throw new Error('scheduler_project_mismatch'); this.state = saved ?? this.state; this.initialized = true }
      const before = this.state; const result = transform(before)
      const updated = { ...result, revision: before.revision + 1 }
      await this.options.store.save(updated, before.revision)
      this.state = updated; this.options.onChange?.(this.snapshot())
    })
    this.lock = next.catch(() => undefined); return next
  }
  async initialize(): Promise<void> {
    await this.mutate(s => s)
    if (this.state.projectId !== this.options.projectId) throw new Error('scheduler_project_mismatch')
  }
  async enqueue(input: {
    id?: string; sessionId: string; objective: string; role?: string; parentWorkItemId?: string
    dependsOn?: readonly string[]; targetRefs?: readonly string[]; readVersions?: Readonly<Record<string, number>>
    canvasGrant?: CanvasGrant
    goalScope?: GoalScope
  }): Promise<HarnessWork> {
    const id = input.id ?? randomUUID()
    await this.mutate(state => {
      const grant = input.canvasGrant
      if (grant || input.role === 'canvas') {
        if (!grant || input.role !== 'canvas' || input.parentWorkItemId || input.dependsOn?.length || grant.workItemId !== id ||
            grant.sessionId !== input.sessionId || grant.projectId !== state.projectId || input.targetRefs?.length !== 1 ||
            input.targetRefs[0] !== grant.boardId || input.readVersions?.[grant.workflowId] !== grant.workflowRevision ||
            state.paused || state.takenOverTargets.includes(grant.boardId)) throw new KnownToolRejectionError('canvas_worker_scope_invalid', 'A current Main-issued Canvas grant is required.')
      }
      const duplicate = state.works.find(w => w.id === id)
      if (duplicate) {
        if (creativeFingerprint(duplicate.canvasGrant ?? null) !== creativeFingerprint(grant ?? null) ||
            (grant && creativeFingerprint(duplicate.readVersions) !== creativeFingerprint(input.readVersions)) || duplicate.objective !== input.objective || duplicate.sessionId !== input.sessionId || creativeFingerprint(duplicate.goalScope??null)!==creativeFingerprint(input.goalScope??null)) throw new KnownToolRejectionError('work_id_fingerprint_conflict', 'work_id_fingerprint_conflict')
        return state
      }
      if (!input.objective.trim()) throw new KnownToolRejectionError('work_objective_required', 'work_objective_required')
      const dependsOn = [...new Set(input.dependsOn ?? [])]
      if (dependsOn.includes(id) || dependsOn.some(dep => !state.works.some(w => w.id === dep))) throw new KnownToolRejectionError('dependency_missing_or_cyclic', 'dependency_missing_or_cyclic')
      if (dependsOn.some(dep => state.works.find(w => w.id === dep)?.reviewRequired)) throw new KnownToolRejectionError('dependency_requires_decision_review', 'dependency_requires_decision_review')
      if (input.parentWorkItemId) {
        const parent = state.works.find(w => w.id === input.parentWorkItemId)
        if (!parent || parent.parentWorkItemId || parent.canvasGrant || parent.role === 'canvas') throw new KnownToolRejectionError('recursive_delegation_not_granted', 'recursive_delegation_not_granted')
      }
      const work: HarnessWork = { id, ...(grant ? { canvasGrant: structuredClone(grant) } : {}), projectId: state.projectId, sessionId: input.sessionId, ...(input.parentWorkItemId ? { parentWorkItemId: input.parentWorkItemId } : {}), role: input.role ?? 'creative', objective: input.objective, dependsOn, targetRefs: [...new Set(input.targetRefs ?? [])], readVersions: input.readVersions ?? {}, ...(input.goalScope?{goalScope:structuredClone(input.goalScope)}:{}),state: dependsOn.length ? 'waiting_dependency' : 'queued', attempt: 0, inputId: `msg_${randomBytes(16).toString('hex')}`, deliveries: [] }
      return { ...state, works: [...state.works, work] }
    })
    this.pump(); return this.state.works.find(w => w.id === id)!
  }
  private pump(): void {
    if (this.closing || this.state.paused) return
    for (const work of this.state.works) {
      if (this.active.size >= this.state.maxAgents) break
      if (this.active.has(work.id) || work.reviewRequired || !['queued', 'ready', 'waiting_dependency'].includes(work.state)) continue
      const dependencies = work.dependsOn.map(id => this.state.works.find(w => w.id === id))
      if (dependencies.some(w => w?.state !== 'succeeded' || w.reviewRequired)) continue
      if (work.targetRefs.some(target => this.state.takenOverTargets.includes(target))) continue
      const promise = this.execute(work.id).finally(() => { this.active.delete(work.id); this.pump() })
      this.active.set(work.id, promise)
    }
  }
  private async updateWork(id: string, update: (work: HarnessWork) => HarnessWork): Promise<void> {
    await this.mutate(s => ({ ...s, works: s.works.map(w => w.id === id ? update(w) : w) }))
  }
  private async execute(id: string): Promise<void> {
    try {
      await this.updateWork(id, work => !['queued', 'ready', 'waiting_dependency'].includes(work.state) || this.state.paused || work.reviewRequired || work.targetRefs.some(target => this.state.takenOverTargets.includes(target)) ? work : ({ ...work, state: 'running', agentReply: '', attempt: work.attempt + 1, startedAt: new Date().toISOString() }))
      let work = this.state.works.find(w => w.id === id)!
      if (work.state !== 'running') return
      if ((work.role === 'canvas' || work.canvasGrant) && (!work.canvasGrant || !this.options.prepareInput)) throw new KnownToolRejectionError('canvas_worker_scope_invalid', 'Missing Canvas grant or verifier.')
      const runtimeSessionId = work.runtimeSessionId ?? await this.options.runtime.createSession({ ...(work.canvasGrant ? { parentId: work.canvasGrant.parentRuntimeId } : {}), title: `${work.role}: ${work.objective.slice(0, 80)}` })
      // Bind the runtime session durably before the first provider submission.
      await this.updateWork(id, w => ({ ...w, runtimeSessionId }))
      work = this.state.works.find(w => w.id === id)!
      if (work.state !== 'running') return
      const dependencies = work.dependsOn.map(dep => this.state.works.find(w => w.id === dep)!).map(w => ({ id: w.id, deliveries: w.deliveries }))
      const context = work.canvasGrant ? `Work item ${work.id}. Role: canvas.\nObjective: ${work.objective}` : `Work item ${work.id}. Role: ${work.role}.\nObjective: ${work.objective}\nGranted targets: ${JSON.stringify(work.targetRefs)}\nRead revisions: ${JSON.stringify(work.readVersions)}\nDependency deliveries: ${JSON.stringify(dependencies)}\n${work.continuation ? `${work.continuation.trigger==='native'?'Main verified the original native task and is continuing the already requested next step':'Human explicitly requested continuation'} at ${work.continuation.requestedAt}. Previous input: ${work.continuation.previousInputId}. Follow-up: ${work.continuation.objective??work.objective}. This is a new input, never a replay. Re-read every target and its latest revision before continuing; the revisions above are historical. Preserve human changes. Do not repeat previous media/provider submissions; inspect their existing receipts and reconcile any uncertainty first. Deliver the remaining work with new real receipts.\n${work.continuation.humanDecision ? `Saved human decision: ${JSON.stringify(work.continuation.humanDecision)}. Use read_decision with this decisionId to read the authoritative saved answer before continuing.\n` : ''}` : ''}Only claim completed work after real tool receipts exist.\n${work.role==='generation' && work.parentWorkItemId ? '' : CREATIVE_NATIVE_TOOL_GUIDANCE}`
      const prepared = await this.options.prepareInput?.(work)
      // Content preparation can await disk reads. A concurrent stop still owns
      // the final admission, including when preparation finishes late.
      if (this.state.works.find(item=>item.id===id)?.state !== 'running' || this.state.paused) return
      const messages = await this.options.runtime.send(runtimeSessionId, [prepared?.text,context].filter(Boolean).join('\n\n'), work.inputId, prepared?.files)
      const last=runtimeConversationOwnership(messages,new Map([[work.inputId,work.id]])).owned.at(-1)?.message
      if(last?.completed&&!last.error){
        const reply=last.parts.flatMap(part=>part && typeof part==='object' && 'type' in part && part.type==='text' && 'text' in part && typeof part.text==='string'?[part.text]:[]).join('\n').trim().slice(0,16000)
        if(reply)await this.updateWork(id,w=>w.inputId===work.inputId&&['running','waiting_generation'].includes(w.state)?{...w,agentReply:reply}:w)
      }
      await this.options.onInputSettled?.(work, messages)
      await this.finish(id, messages)
    } catch (error) {
      const current=this.state.works.find(work=>work.id===id),knownStop=current?await this.options.verifyKnownStop?.(current,error).catch(()=>undefined):undefined
      await this.updateWork(id, w => ['paused', 'cancelled', 'waiting_user', 'waiting_generation', 'reconciliation_required'].includes(w.state) ? w : knownStop?({...w,state:'failed',error:'runtime_no_progress_stopped',internalStopOperationId:knownStop.operationId,finishedAt:new Date().toISOString()}):({ ...w, state: error instanceof KnownToolRejectionError ? 'failed' : 'reconciliation_required', error: error instanceof Error ? error.message : 'runtime_submission_unknown' }))
    }
  }
  private async finish(id: string, messages: readonly RuntimeMessage[], recovering = false): Promise<void> {
    const work = this.state.works.find(w => w.id === id)!
    const mayFinish = (current: HarnessWork) => !current.reviewRequired && (current.state === 'running' || recovering && current.state === 'reconciliation_required' && !['cancel_requested_remote_effect_unknown', 'tool_effect_outcome_unknown'].includes(current.error ?? ''))
    if (!mayFinish(work)) return
    const inputOffset = messages.findIndex(message => message.id === work.inputId)
    const turnMessages = inputOffset >= 0 ? messages.slice(inputOffset + 1) : []
    const finalAssistant = turnMessages.filter(m => m.role === 'assistant').at(-1)
    if (!finalAssistant || (!finalAssistant.completed && !finalAssistant.error)) {
      await this.updateWork(id, w => mayFinish(w) ? ({ ...w, state: 'reconciliation_required', error: 'runtime_turn_not_complete' }) : w); return
    }
    const error = turnMessages.find(m => m.error)?.error
    const turnDeliveries = effectiveCreativeDeliveries(work.deliveries.slice(work.continuation?.deliveryOffset ?? 0))
    if (!error && turnDeliveries.some(receipt => ['accepted', 'waiting'].includes(receipt.state))) {
      await this.updateWork(id, w => mayFinish(w) ? ({ ...w, state: 'waiting_generation', error: 'native_result_pending' }) : w)
      return
    }
    // A persisted graph edit proves only preparation. Production needs its own plan receipt.
    const missingPlan = work.role === 'canvas_production' && !turnDeliveries.some(r => r.tool === 'canvas_production_plan' && r.state === 'completed')
    const nativeVerified = !error && !missingPlan && turnDeliveries.length > 0 && (this.options.verifyAggregate
      ? await this.options.verifyAggregate(work, turnDeliveries)
      : (await Promise.all(turnDeliveries.map(receipt => this.options.verifyDelivery(work, receipt)))).every(Boolean))
    const goalAssessment=!error?await this.options.verifyGoal?.(work):undefined
    const verified=nativeVerified&&(!work.goalScope||goalAssessment?.complete===true)
    // Verification can await a store/file read. A concurrent human pause or
    // unknown tool result has authority over this earlier runtime completion.
    await this.updateWork(id, w => mayFinish(w) ? ({ ...w, state: verified ? 'succeeded' : 'failed', ...(goalAssessment?{goalAssessment}:{}),...(!verified ? { error: error ? 'runtime_reported_error' : missingPlan ? 'canvas_production_plan_missing' : work.goalScope&&!goalAssessment?.complete?'goal_conditions_incomplete':'delivery_check_failed' } : {}), finishedAt: new Date().toISOString() }) : w)
    if (!verified && this.state.works.find(w => w.id === id)?.state === 'failed') await this.mutate(s => ({ ...s, works: s.works.map(w => w.dependsOn.includes(id) && ['queued', 'ready', 'waiting_dependency'].includes(w.state) ? { ...w, state: 'waiting_user', error: 'dependency_delivery_failed' } : w) }))
  }
  /** Main calls this before returning an uncertain business/MCP effect to the runtime. */
  async markUnknown(workId: string): Promise<void> {
    await this.mutate(s => {
      if (!s.works.some(work => work.id === workId)) throw new Error('unknown_effect_work_missing')
      return { ...s, works: s.works.map(work => {
        if (work.id === workId) {
          const { finishedAt: _finishedAt, ...retained } = work
          return { ...retained, state: 'reconciliation_required', error: 'tool_effect_outcome_unknown' }
        }
        return work.dependsOn.includes(workId) && ['queued', 'ready', 'waiting_dependency'].includes(work.state) ? { ...work, state: 'waiting_user', error: 'dependency_requires_reconciliation' } : work
      }) }
    })
  }
  async recordDelivery(runtimeSessionId: string, receipt: RuntimeToolReceipt): Promise<void> {
    const work = this.state.works.find(w => w.runtimeSessionId === runtimeSessionId)
    if (!work) throw new Error('work_session_not_bound')
    await this.updateWork(work.id, w => ({ ...w, deliveries: [...w.deliveries.filter(d => d.operationId !== receipt.operationId), receipt] }))
  }
  isWorkActive(workId:string):boolean{return this.active.has(workId)}
  /** Synchronize an already durable human goal revocation into the live queue.
   * Original unknown states and admitted identities remain unchanged. */
  async markGoalReview(rootTurnId:string,decisionId:string):Promise<void>{
    const sessions=this.state.works.filter(work=>work.goalScope?.rootTurnId===rootTurnId&&this.active.has(work.id)).flatMap(work=>work.runtimeSessionId?[work.runtimeSessionId]:[])
    await this.mutate(state=>({...state,works:state.works.map(work=>work.goalScope?.rootTurnId===rootTurnId?{...work,reviewRequired:true,reviewDecisionId:decisionId,decisionReviewIds:[...new Set([...(work.decisionReviewIds??[]),decisionId])],...(!['succeeded','failed','cancelled','reconciliation_required'].includes(work.state)?{state:'waiting_user' as const,error:'human_goal_changed_review_required'}:{})}:work)}))
    await Promise.all(sessions.map(sessionId=>this.options.runtime.stop(sessionId)))
  }
  async finishNodeCollection(id:string,sourceId:string,receipt:RuntimeToolReceipt){
    const work=this.state.works.find(w=>w.id===id)
    const eligible=(w:HarnessWork)=>w.state==='waiting_generation'&&w.error==='native_result_pending'&&!!w.parentWorkItemId&&
      !w.reviewRequired&&!this.state.paused&&!w.targetRefs.some(t=>this.state.takenOverTargets.includes(t))&&
      w.deliveries.some(d=>d.operationId===sourceId&&['accepted','waiting'].includes(d.state))
    if(!work||!eligible(work)||receipt.workItemId!==id||receipt.tool!=='delivery_collect'||
      (receipt.result as {sourceOperationId?:string}|undefined)?.sourceOperationId!==sourceId)return
    const deliveries=[...work.deliveries,receipt]
    const ok=receipt.state==='completed'&&!!await this.options.verifyAggregate?.(work,effectiveCreativeDeliveries(deliveries))
    await this.updateWork(id,w=>{
      if(!eligible(w)||w.deliveries.length!==work.deliveries.length)return w
      const {error:_,...rest}=w
      return {...rest,deliveries,state:ok?'succeeded':'failed',finishedAt:new Date().toISOString(),...(!ok?{error:'delivery_check_failed'}:{})}
    })
    this.pump()
  }

  /** Close an accepted Canvas plan only after its last node has settled. No model slot stays occupied during execution. */
  async finishProduction(id:string,operationId:string,receipt?:RuntimeToolReceipt,reason='production_failed',followUp?:string) {
    const work=this.state.works.find(w=>w.id===id)
    const eligible=(w:HarnessWork)=>w.role==='canvas_production'&&w.state==='waiting_generation'&&!w.reviewRequired&&w.deliveries.some(d=>d.tool==='canvas_production_plan'&&d.operationId===operationId&&d.state==='accepted')
    if(!work||!eligible(work)||this.state.paused)return
    const deliveries=work.deliveries.map(d=>d.operationId===operationId&&receipt?receipt:d)
    const verified=!!receipt&&receipt.operationId===operationId&&receipt.state==='completed'&&receipt.workItemId===id&&
      !!await this.options.verifyAggregate?.(work,effectiveCreativeDeliveries(deliveries.slice(work.continuation?.deliveryOffset??0)))
    if(verified&&followUp){
      await this.updateWork(id,w=>{
        if(!eligible(w)||this.state.paused||w.targetRefs.some(t=>this.state.takenOverTargets.includes(t)))return w
        const {error:_,...rest}=w
        return {...rest,state:'queued',inputId:'msg_'+randomBytes(16).toString('hex'),deliveries,
          continuation:{previousInputId:w.inputId,requestedAt:new Date().toISOString(),trigger:'native',objective:followUp,deliveryOffset:deliveries.length}}
      })
      this.pump()
      return
    }
    const goal=verified&&work.goalScope?await this.options.verifyGoal?.({...work,deliveries}):undefined
    const ok=verified&&(!work.goalScope||goal?.complete===true)
    await this.updateWork(id,w=>{
      if(!eligible(w)||this.state.paused)return w
      const {error:_,...rest}=w
      return {...rest,deliveries,state:ok?'succeeded':'failed',finishedAt:new Date().toISOString(),...(goal?{goalAssessment:goal}:{}),...(!ok?{error:verified?'goal_conditions_incomplete':reason}:{})}
    })
    this.pump()
  }
  async waitForNative(workId:string):Promise<void>{
    await this.mutate(state=>{const work=state.works.find(item=>item.id===workId);if(!work||!['running','waiting_generation'].includes(work.state))throw new KnownToolRejectionError('native_wait_work_invalid','This worker cannot wait for a native source in its current state.');return {...state,works:state.works.map(item=>item.id===workId?{...item,state:'waiting_generation',error:'native_continuation_waiting'}:item)}})
  }
  /** A durable Main outbox supplies this fixed input identity after verifying
   * the original task. This does not release human/unknown holds. */
  async continueAfterNative(workId:string,inputId:string,objective:string):Promise<void>{
    if(this.active.has(workId))throw new KnownToolRejectionError('native_continuation_busy','The original worker input is still finishing.')
    await this.mutate(state=>{
      const work=state.works.find(item=>item.id===workId)
      if(work?.inputId===inputId)return state
      if(!work||work.state!=='waiting_generation'||state.paused||work.reviewRequired||work.targetRefs.some(target=>state.takenOverTargets.includes(target)))throw new KnownToolRejectionError('native_continuation_work_changed','The worker or its native targets require human review.')
      return {...state,works:state.works.map(item=>{if(item.id!==workId)return item;const {error:_error,finishedAt:_finishedAt,...rest}=item;return {...rest,state:'queued',inputId,continuation:{previousInputId:item.inputId,requestedAt:new Date().toISOString(),deliveryOffset:item.deliveries.length,trigger:'native',objective}}})}
    })
    this.pump()
  }
  /** Called inside a decision tool; let its receipt return before ending the turn. */
  async waitForHuman(workId: string): Promise<void> {
    await this.mutate(state => {
      const work = state.works.find(item => item.id === workId)
      if (!work) throw new Error('human_decision_work_missing')
      if (work.state !== 'running') throw new Error('human_decision_work_not_running')
      return { ...state, works: state.works.map(item => item.id === workId ? { ...item, state: 'waiting_user', error: 'human_decision_required' } : item) }
    })
  }
  /** Decision documents are the durable admission gate; mirror their review in scheduling before recovery or further pumping. */
  async markDecisionReview(decision: HarnessHumanDecision, contextRevision: number, affectedWorkIds: readonly string[]): Promise<void> {
    await this.mutate(s => ({ ...s, works: s.works.map(w => {
      if (!affectedWorkIds.includes(w.id)) return w
      const decisionReviewIds = [...new Set([...(w.decisionReviewIds ?? []), decision.decisionId])], preserveState = ['succeeded', 'failed', 'cancelled', 'reconciliation_required'].includes(w.state) || ['tool_effect_outcome_unknown', 'cancel_requested_remote_effect_unknown'].includes(w.error ?? '')
      const newest=contextRevision>=(w.contextRevision??0)
      return { ...w, contextRevision:Math.max(contextRevision,w.contextRevision??0), reviewRequired: true, reviewDecisionId: newest?decision.decisionId:w.reviewDecisionId??decision.decisionId, decisionReviewIds, ...(newest?{latestHumanDecision:{...decision}}:{}), ...(!preserveState ? { state: 'waiting_user' as const, error: 'human_decision_changed_review_required' } : {}) }
    }) }))
    await Promise.all(this.state.works.filter(w => affectedWorkIds.includes(w.id) && w.runtimeSessionId && this.active.has(w.id)).map(w => this.options.runtime.stop(w.runtimeSessionId!).catch(() => undefined)))
  }
  async clearDecisionReview(decisionId: string): Promise<void> {
    await this.mutate(s => ({ ...s, works: s.works.map(w => {
      if (!w.decisionReviewIds?.includes(decisionId)) return w
      const decisionReviewIds = w.decisionReviewIds.filter(id => id !== decisionId), { reviewDecisionId: _reviewDecisionId, ...retained } = w
      return { ...retained, decisionReviewIds, reviewRequired: decisionReviewIds.length > 0, ...(decisionReviewIds.length ? { reviewDecisionId: decisionReviewIds.at(-1)! } : {}) }
    }) }))
  }
  async pause(workId?: string): Promise<void> {
    await this.mutate(s => ({ ...s, paused: workId ? s.paused : true, works: s.works.map(w => (!workId || w.id === workId) && !['succeeded', 'failed', 'cancelled'].includes(w.state) ? { ...w, state: 'paused' } : w) }))
    await Promise.all(this.state.works.filter(w => (!workId || w.id === workId) && w.runtimeSessionId && this.active.has(w.id)).map(w => this.options.runtime.stop(w.runtimeSessionId!).catch(() => undefined)))
  }
  async takeover(target: string): Promise<void> {
    await this.takeoverTargets([target])
  }
  /** Main supplies aliases resolved from native ownership, never model data. */
  async takeoverTargets(targets: readonly string[], options: Readonly<{ replace?: boolean }> = {}): Promise<void> {
    const affected = (work: HarnessWork) => work.targetRefs.some(target => targets.includes(target))
    await this.mutate(s => ({ ...s, takenOverTargets: [...new Set([...(options.replace ? [] : s.takenOverTargets), ...targets])], works: s.works.map(w => affected(w) && !['succeeded', 'failed', 'cancelled', 'reconciliation_required'].includes(w.state) ? { ...w, state: 'waiting_user' } : w) }))
    await Promise.all(this.state.works.filter(w => affected(w) && w.runtimeSessionId && this.active.has(w.id)).map(w => this.options.runtime.stop(w.runtimeSessionId!).catch(() => undefined)))
  }
  async releaseTargets(targets: readonly string[]): Promise<void> {
    // Clearing a human lease does not resume unrelated work or a paused project.
    await this.mutate(s => ({ ...s, takenOverTargets: s.takenOverTargets.filter(target => !targets.includes(target)) }))
  }
  assertAutomaticWriteAllowed(runtimeSessionId: string, target: string, expectedRevision: number, actualRevision: number): void {
    const work = this.state.works.find(w => w.runtimeSessionId === runtimeSessionId)
    if (!work || work.state !== 'running' || !work.targetRefs.includes(target) || this.state.takenOverTargets.includes(target)) throw new Error('automatic_write_paused_or_out_of_scope')
    if (expectedRevision !== actualRevision) throw new Error('object_revision_conflict_reread_required')
  }
  async resume(workId?: string, releasedTargets: readonly string[] = [], human?: Readonly<{ effectsReconciled: true; decision?: HarnessHumanDecision }>): Promise<void> {
    // Only this explicit human action may create a new input after a pause.
    // Stop and await the old turn first so its delayed completion cannot finish
    // the new attempt. Startup recovery never calls this method.
    const resumable = (work: HarnessWork) => ['paused', 'waiting_user'].includes(work.state) || human?.effectsReconciled === true && work.state === 'reconciliation_required'
    if (human?.decision && !workId) throw new Error('human_decision_work_required')
    const selected = this.state.works.filter(w => (!workId || w.id === workId) && resumable(w))
    if (selected.some(w => w.reviewRequired)) throw new Error('decision_review_required')
    if (!human?.effectsReconciled && selected.some(w => ['tool_effect_outcome_unknown', 'cancel_requested_remote_effect_unknown'].includes(w.error ?? ''))) throw new Error('work_requires_effect_reconciliation')
    await Promise.all(selected.filter(w => w.runtimeSessionId && this.active.has(w.id)).map(async w => {
      await this.options.runtime.stop(w.runtimeSessionId!).catch(() => undefined)
      await this.active.get(w.id)
    }))
    await this.mutate(s => ({ ...s, paused: workId ? s.paused : false, takenOverTargets: s.takenOverTargets.filter(t => !releasedTargets.includes(t)), works: s.works.map(w => {
      if ((!workId || w.id === workId) && resumable(w)) {
        if (!human?.effectsReconciled && ['tool_effect_outcome_unknown', 'cancel_requested_remote_effect_unknown'].includes(w.error ?? '')) throw new Error('work_requires_effect_reconciliation')
        const { error: _error, finishedAt: _finishedAt, ...retained } = w
        const decision = human?.decision ?? w.latestHumanDecision
        return { ...retained, state: 'queued', inputId: `msg_${randomBytes(16).toString('hex')}`, ...(w.runtimeSessionId ? { continuation: { previousInputId: w.inputId, requestedAt: new Date().toISOString(), deliveryOffset: w.deliveries.length, ...(decision ? { humanDecision: { ...decision } } : {}) } } : {}) }
      }
      return w
    }) }))
    this.pump()
  }
  /** App shutdown preserves durable waiting work. Explicit user cancellation
   * remains separate; stopping the host must not cancel an accepted native job. */
  async shutdown():Promise<void>{
    this.closing=true
    await this.mutate(s=>({...s,works:s.works.map(work=>work.state==='running'?{...work,state:'reconciliation_required',error:'runtime_interrupted'}:work)}))
    await Promise.all(this.state.works.filter(work=>this.active.has(work.id)&&work.runtimeSessionId).map(work=>this.options.runtime.stop(work.runtimeSessionId!).catch(()=>undefined)))
  }
  async cancel(workId?: string): Promise<void> {
    await this.mutate(s => ({ ...s, works: s.works.map(w => (!workId || w.id === workId) && !['succeeded', 'failed', 'cancelled'].includes(w.state) ? { ...w, state: w.runtimeSessionId ? 'reconciliation_required' : 'cancelled', error: w.runtimeSessionId ? 'cancel_requested_remote_effect_unknown' : 'cancelled_before_submission' } : w) }))
    await Promise.all(this.state.works.filter(w => (!workId || w.id === workId) && w.runtimeSessionId).map(w => this.options.runtime.stop(w.runtimeSessionId!).catch(() => undefined)))
  }
  async reserve(kind: 'media' | 'render', operationId: string): Promise<void> {
    await this.mutate(s => {
      const budget = s.budgets[kind]
      if (budget.reservations.includes(operationId) || budget.completed.includes(operationId)) return s
      if (budget.reservations.length + budget.completed.length >= budget.limit) throw new Error(`${kind}_budget_exceeded`)
      if (kind === 'media' && budget.reservations.length >= (this.options.mediaConcurrency ?? s.mediaConcurrency ?? 2)) throw new Error('media_concurrency_limit')
      if (kind === 'render' && budget.reservations.length >= 1) throw new Error('render_concurrency_limit')
      return { ...s, budgets: { ...s.budgets, [kind]: { ...budget, reservations: [...budget.reservations, operationId] } } }
    })
  }
  async settle(kind: 'media' | 'render', operationId: string, outcome: 'completed' | 'not_submitted' | 'unknown'): Promise<void> {
    if (outcome === 'unknown') return // Unknown requests keep the reservation; they are never repeated automatically.
    await this.mutate(s => {
      const budget = s.budgets[kind]
      return { ...s, budgets: { ...s.budgets, [kind]: { ...budget, reservations: budget.reservations.filter(id => id !== operationId), completed: outcome === 'completed' ? [...new Set([...budget.completed, operationId])] : budget.completed } } }
    })
  }
  async recover(): Promise<void> {
    await this.options.runtime.start(); await this.options.runtime.listSessions()
    for (const work of this.state.works.filter(w => ['running', 'reconciliation_required'].includes(w.state))) {
      // No successful earlier delivery, missing input, or failed query can
      // downgrade the authoritative unknown-effect marker.
      if (work.reviewRequired || ['tool_effect_outcome_unknown', 'cancel_requested_remote_effect_unknown'].includes(work.error ?? '')) continue
      if (!work.runtimeSessionId) { await this.updateWork(work.id, w => ({ ...w, state: 'queued' })); continue }
      try {
        const messages = await this.options.runtime.messages(work.runtimeSessionId)
        if (!messages.some(m => m.id === work.inputId)) { await this.updateWork(work.id, w => ({ ...w, state: 'waiting_user', error: 'input_admission_unknown_no_automatic_resubmission' })); continue }
        await this.finish(work.id, messages, true)
      } catch { await this.updateWork(work.id, w => ({ ...w, state: 'reconciliation_required', error: 'runtime_reconciliation_failed' })) }
    }
  }
  async waitForIdle(): Promise<void> { while (this.active.size) await Promise.all([...this.active.values()]) }
}
