import type { RuntimeProgressPort, RuntimeProgressState, RuntimeNoProgressProof } from './runtime/contracts'
import type { CreativeProjectService } from './CreativeProjectService'
import type { CreativeEffectGateService } from './CreativeEffectGate'
import { creativeFingerprint } from './CreativeStore'
import { RUNTIME_NO_PROGRESS_POLICY, RuntimeInputNoProgressError, runtimeProgressCycleCount } from './runtime/RuntimeToolLoopGuard'
import { creativeGoalContractHash, creativeGoalSourceHash, GOAL_DECISION_PURPOSE } from './CreativeGoalContracts'
import type { GoalContract } from './CreativeGoalTypes'
import type { CreativeReadCheck, CreativeRecord } from '../../shared/creative/contracts'

type RootRuntimeProgress = { ownerOperationId: string; runtimeKey: string; state: RuntimeProgressState }
// A discussion has no native requirement subset. Only the exact follow-up
// created by the original human answer may inherit the primary input's budget.
async function discussionChecks(projects: CreativeProjectService, input: CreativeRecord, root: CreativeRecord, goal: GoalContract): Promise<CreativeReadCheck[]> {
  const fixed = input.value.frozenInput as Record<string, unknown>
  const ref = input.value.decisionFollowup as { decisionId?: string; revision?: number } | undefined
  const confirmation = goal.confirmation
  const invalid = () => new Error('runtime_progress_root_scope_changed')
  if (goal.version !== 1 || goal.status !== 'confirmed' || !confirmation || goal.admission ||
      goal.proposal.slots.length || goal.proposal.requirements.length || input.value.goalScope !== undefined ||
      input.value.continuationId || input.value.repairOf || input.value.answerSourceTurnId ||
      !confirmation.humanOperationId || input.id !== `${confirmation.humanOperationId}:continue` ||
      goal.rootTurnId !== root.id || goal.projectId !== root.projectId || goal.sessionId !== root.value.sessionId ||
      typeof root.value.text !== 'string' || goal.userTextHash !== creativeGoalSourceHash(root.value.text) ||
      goal.hash !== creativeGoalContractHash(goal) || fixed.nativeGoalText !== root.value.text ||
      fixed.nativeGoalMessageId !== goal.userMessageId || fixed.nativeGoalDecisionId !== goal.decisionId ||
      !ref || ref.decisionId !== goal.decisionId || confirmation.decisionId !== goal.decisionId ||
      ref.revision !== confirmation.decisionRevision) throw invalid()

  const decision = await projects.get('document', goal.decisionId)
  const d = decision?.value
  if (!decision || decision.projectId !== goal.projectId || decision.revision !== confirmation.decisionRevision ||
      d?.kind !== 'decision' || d.purpose !== GOAL_DECISION_PURPOSE || d.workItemId ||
      d.sessionId !== goal.sessionId || d.rootTurnId !== root.id || d.goalHash !== goal.hash ||
      d.goalGeneration !== goal.generation || d.userMessageId !== goal.userMessageId || d.userTextHash !== goal.userTextHash ||
      d.status !== 'answered' || d.answeredBy !== 'human' || d.answer !== 'confirm_complete_checklist' ||
      d.answeredAt !== confirmation.confirmedAt) throw invalid()
  const session = await projects.session(goal.sessionId)
  if (session.projectId !== goal.projectId || session.value.role !== 'primary' || session.value.lifecycle === 'archived' ||
      !session.value.messages.some(m => m.role === 'user' && m.id === goal.userMessageId && m.turnId === root.id && m.text === root.value.text)) throw invalid()
  const answer = await projects.replay(confirmation.humanOperationId, {
    action: 'goal.answer_human', operationId: confirmation.humanOperationId, projectId: goal.projectId,
    decisionId: decision.id, expectedRevision: decision.revision - 1, answer: d.answer,
  })
  if (!answer) throw invalid()
  return [input, root, decision].map(row => ({ kind: row.kind, id: row.id, projectId: goal.projectId, expectedRevision: row.revision }))
}

/** Only Main-admitted primary inputs share this lane. Parallel workers keep
 * their independent scopes; a repair cannot acquire a fresh read-loop budget. */
async function rootProgress(projects: CreativeProjectService, input: CreativeRecord) {
  if (input.value.workItemId) return undefined
  const fixed = input.value.frozenInput as Record<string, unknown> | undefined
  if (!fixed || typeof fixed.nativeGoalTurnId !== 'string') return undefined
  const root = await projects.get('operation', fixed.nativeGoalTurnId)
  if (!root || root.projectId !== input.projectId || root.value.sessionId !== input.value.sessionId || root.value.workItemId || root.value.continuationId || !root.value.frozenInput) throw new Error('runtime_progress_root_invalid')
  let checks: CreativeReadCheck[] = []
  if (input.id !== root.id) {
    const scope = input.value.goalScope as { rootTurnId?: string; hash?: string; generation?: number } | undefined
    const goal = root.value.nativeGoal as GoalContract | undefined
    if (goal?.proposal?.intent === 'discussion') checks = await discussionChecks(projects, input, root, goal)
    else if (!scope || !goal || scope.rootTurnId !== root.id || scope.hash !== goal.hash || scope.generation !== goal.generation || goal.status !== 'confirmed') throw new Error('runtime_progress_root_scope_changed')
  }
  const id = `goal-progress:${root.id}`, budget = await projects.get('operation', id)
  return { id, root, budget, checks, saved: budget?.value.runtimeProgress as RootRuntimeProgress | undefined }
}

function inheritRootProgress(state: RuntimeProgressState, sessionId: string, inputId: string): RuntimeProgressState {
  const { correction, ...rest } = state
  return { ...rest, sessionId, inputId, sequence: 0, phase: state.phase === 'active' ? 'active' : 'unconfirmed', afterCorrection: [],
    ...(correction ? { correction: { factsHash: correction.factsHash, atObservation: correction.atObservation } } : {}) }
}

async function requireRootHandoff(projects: CreativeProjectService, gates: CreativeEffectGateService, input: CreativeRecord, shared: NonNullable<Awaited<ReturnType<typeof rootProgress>>>) {
  if (!shared.saved || shared.saved.ownerOperationId === input.id) return
  const previous = await projects.get('operation', shared.saved.ownerOperationId)
  if (!previous || previous.projectId !== input.projectId || previous.value.sessionId !== input.value.sessionId || !['completed', 'failed', 'failed_before_submit', 'withdrawn'].includes(String(previous.value.phase))) throw new Error('runtime_progress_root_owner_active')
  if (shared.saved.state.phase !== 'active' || previous.value.internalStopOperationId) throw new Error('runtime_progress_root_unresolved')
  const facts = await gates.contextFacts({ projectId: input.projectId!, sessionId: String(input.value.sessionId) })
  if (facts.gates.some(gate => gate.value.active)) throw new Error('runtime_progress_root_unresolved')
}

/** Main is the only authority that can certify a known internal input stop.
 * Runtime observations alone never release an effect gate or pause a session. */
export function creativeRuntimeProgressPort(d: {
  projects: CreativeProjectService; gates: CreativeEffectGateService; projectId: string; runtimeKey: string
  serialize<T>(sessionId: string, run: () => Promise<T>): Promise<T>
  pendingMedia(): Promise<boolean>
}): RuntimeProgressPort {
  const key = (sessionId: string, inputId: string) => `runtime-progress:${creativeFingerprint({runtimeKey:d.runtimeKey,sessionId,inputId})}`
  const original = async (runtimeSessionId: string, inputId: string) => {
    const matches=(await d.projects.list('operation',d.projectId)).filter(op=>op.value.inputId===inputId&&op.value.runtimeSessionId===runtimeSessionId&&op.value.runtimeKey===d.runtimeKey&&typeof op.value.sessionId==='string')
    return matches.length===1?matches[0]:undefined
  }
  return {
    async restore(sessionId,inputId) {
      const input=await original(sessionId,inputId)
      if(!input)return undefined
      const record=await d.projects.get('operation',key(sessionId,inputId))
      const shared=await rootProgress(d.projects,input)
      if(shared)await requireRootHandoff(d.projects,d.gates,input,shared)
      if(record)return record.value.state as RuntimeProgressState | undefined
      return shared?.saved?inheritRootProgress(shared.saved.state,sessionId,inputId):undefined
    },
    async persist(sessionId,inputId,state) {
      if(state.version!==1||state.sessionId!==sessionId||state.inputId!==inputId||!Number.isSafeInteger(state.sequence)||state.sequence<0)throw new Error('runtime_progress_identity_invalid')
      const input=await original(sessionId,inputId)
      if(!input||!['running','stopping','failed'].includes(String(input.value.phase)))throw new Error('runtime_progress_input_changed')
      const id=key(sessionId,inputId),prior=await d.projects.get('operation',id),previous=prior?.value.state as RuntimeProgressState|undefined
      const shared=await rootProgress(d.projects,input)
      if(shared)await requireRootHandoff(d.projects,d.gates,input,shared)
      if(previous&&previous.sequence>state.sequence)throw new Error('runtime_progress_sequence_stale')
      if(previous?.sequence===state.sequence){if(creativeFingerprint(previous)!==creativeFingerprint(state))throw new Error('runtime_progress_sequence_conflict');return}
      if(shared?.saved&&shared.saved.ownerOperationId!==input.id&&state.observations<shared.saved.state.observations)throw new Error('runtime_progress_root_budget_reset')
      await d.projects.commit(`${id}:s${state.sequence}`,{state},[
        {kind:'operation',id,projectId:d.projectId,expectedRevision:prior?.revision??0,value:{kind:'runtime_progress',phase:'completed',sessionId:input.value.sessionId,inputOperationId:input.id,runtimeKey:d.runtimeKey,state}},
        ...(shared?[{kind:'operation' as const,id:shared.id,projectId:d.projectId,expectedRevision:shared.budget?.revision??0,value:{...shared.budget?.value,kind:'goal_progress_budget',phase:'completed',sessionId:input.value.sessionId,rootTurnId:shared.root.id,runtimeProgress:{ownerOperationId:input.id,runtimeKey:d.runtimeKey,state}}}]:[]),
      ],null,undefined,shared?.checks)
    },
    async commitStop(proof:RuntimeNoProgressProof) {
      const input=await original(proof.sessionId,proof.inputId)
      if(!input||typeof input.value.sessionId!=='string')return undefined
      return d.serialize(input.value.sessionId,async()=>{
        // Collection checks include absent/new rows. A late gate or child work
        // appearing after inspection invalidates this same SQLite transaction.
        const checks=await d.projects.readChecks(d.projectId,['operation','work','continuation','session','project'])
        const current=await d.projects.get('operation',input.id),progress=await d.projects.get('operation',key(proof.sessionId,proof.inputId))
        const stopId=`no-progress-stop:${creativeFingerprint({runtimeKey:d.runtimeKey,sessionId:proof.sessionId,inputId:proof.inputId})}`
        const saved=await d.projects.get('operation',stopId)
        if(saved?.value.stateHash===proof.stateHash&&current?.value.internalStopOperationId===stopId)return {operationId:saved.id,revision:saved.revision}
        const state=progress?.value.state as RuntimeProgressState|undefined
        const shared=current?await rootProgress(d.projects,current):undefined
        if(shared&&(!shared.saved||shared.saved.ownerOperationId!==current!.id||shared.saved.runtimeKey!==d.runtimeKey||creativeFingerprint(shared.saved.state)!==proof.stateHash))return undefined
        if(!current||current.value.phase!=='running'||current.value.stopRequested||current.value.runtimeKey!==d.runtimeKey||current.value.runtimeSessionId!==proof.sessionId||current.value.inputId!==proof.inputId||!state||state.phase!=='stopping'||creativeFingerprint(state)!==proof.stateHash||!state.correction?.transportedAt||!state.correction.requestFingerprint)return undefined
        if(proof.version!==state.version||proof.code!=='runtime_no_progress_stopped'||proof.knownOutcomesOnly!==true||proof.observations!==state.observations||proof.reason!==state.reason||creativeFingerprint(proof.correction)!==creativeFingerprint(state.correction)||creativeFingerprint(proof.recent)!==creativeFingerprint(state.recent))return undefined
        if(proof.repeatedCycles!==runtimeProgressCycleCount(state.recent)||proof.afterCorrectionCycles!==runtimeProgressCycleCount(state.afterCorrection)||proof.afterCorrectionCycles<RUNTIME_NO_PROGRESS_POLICY.stopCyclesAfterTransport||state.correction.atObservation<1||state.observations<=state.correction.atObservation)return undefined
        const session=await d.projects.session(String(current.value.sessionId))
        if(session.value.paused||session.value.lifecycle==='archived')return undefined
        const facts=await d.gates.contextFacts({projectId:d.projectId,sessionId:session.id})
        if(facts.gates.some(gate=>gate.value.active)||await d.pendingMedia())return undefined
        const operations=await d.projects.list('operation',d.projectId)
        if(operations.some(op=>op.id!==current.id&&(op.value.scope as {sessionId?:unknown}|undefined)?.sessionId===session.id&&['executing','reconciliation_required'].includes(String(op.value.phase))))return undefined
        const works=(await d.projects.list('work',d.projectId)).filter(work=>work.value.sessionId===session.id)
        const ownWork=typeof current.value.workItemId==='string'?works.find(work=>work.id===current.value.workItemId):undefined
        if(current.value.workItemId&&(!ownWork||ownWork.value.inputId!==proof.inputId||ownWork.value.runtimeSessionId!==proof.sessionId||ownWork.value.state!=='running'||ownWork.value.reviewRequired))return undefined
        if(works.some(work=>work.id!==ownWork?.id&&!['succeeded','failed','cancelled'].includes(String(work.value.state))))return undefined
        const continuations=(await d.projects.list('continuation',d.projectId)).filter(record=>record.value.sessionId===session.id)
        const ownContinuation=typeof current.value.continuationId==='string'?continuations.find(record=>record.id===current.value.continuationId):undefined
        if(current.value.continuationId&&(!ownContinuation||ownContinuation.value.runtimeInputOperationId!==current.id||ownContinuation.value.workItemId!==current.value.workItemId||ownContinuation.value.state!=='dispatching'||ownContinuation.value.stopRequested||ownContinuation.value.dispatchClaimId!==current.value.dispatchClaimId))return undefined
        if(continuations.some(record=>record.id!==ownContinuation?.id&&!['completed','cancelled'].includes(String(record.value.state))))return undefined
        const error={code:'runtime_no_progress_stopped',messageZh:'重复读取或拒绝未推进目标，自动纠正后仍未完成。已停止当前输入并保留现有作品。',messageEn:'Repeated reads or rejections did not advance the goal after automatic correction. This input stopped; existing work is preserved.',scope:'input',retryable:false}
        await d.projects.commit(stopId,{proof,inputOperationId:current.id},[
          {kind:'operation',id:stopId,projectId:d.projectId,expectedRevision:0,value:{kind:'runtime_known_stop',phase:'completed',sessionId:session.id,inputOperationId:current.id,runtimeKey:d.runtimeKey,stateHash:proof.stateHash,proof}},
          {kind:'operation',id:current.id,projectId:d.projectId,expectedRevision:current.revision,value:{...current.value,phase:'failed',internalStopOperationId:stopId,error}},
          ...(ownWork?[{kind:'work' as const,id:ownWork.id,projectId:d.projectId,expectedRevision:ownWork.revision,value:{...ownWork.value,state:'failed',internalStopOperationId:stopId,error:'runtime_no_progress_stopped',finishedAt:new Date().toISOString()}}]:[]),
          ...(ownContinuation?[{kind:'continuation' as const,id:ownContinuation.id,projectId:d.projectId,expectedRevision:ownContinuation.revision,value:{...ownContinuation.value,state:'cancelled',internalStopOperationId:stopId,error:'runtime_no_progress_stopped',observedInputPhase:'failed'}}]:[]),
        ],{operationId:stopId,revision:1},{projectId:d.projectId,sessionId:session.id,operationId:current.id,type:'input_internally_stopped',data:{stopOperationId:stopId,reason:proof.reason}},[...checks,...(shared?.checks.filter(check => check.kind === 'document') ?? [])])
        return {operationId:stopId,revision:1}
      })
    },
  }
}

/** Scheduler catch/recovery can only classify this exact worker as stopped by
 * reading Main's terminal records. Runtime error text has no authority. */
export async function readCreativeRuntimeKnownStop(projects:CreativeProjectService,identity:{projectId:string;runtimeKey:string;sessionId:string;workItemId:string;runtimeSessionId?:string;inputId:string},error:unknown):Promise<{operationId:string}|undefined>{
  if(!(error instanceof RuntimeInputNoProgressError)||!identity.runtimeSessionId)return undefined
  const saved=await projects.get('operation',error.commit.operationId),proof=saved?.value.proof as RuntimeNoProgressProof|undefined
  if(!saved||saved.revision!==error.commit.revision||saved.projectId!==identity.projectId||saved.value.kind!=='runtime_known_stop'||saved.value.phase!=='completed'||saved.value.runtimeKey!==identity.runtimeKey||!proof||proof.sessionId!==identity.runtimeSessionId||proof.inputId!==identity.inputId||proof.stateHash!==error.proof.stateHash||typeof saved.value.inputOperationId!=='string')return undefined
  const input=await projects.get('operation',saved.value.inputOperationId),work=await projects.get('work',identity.workItemId)
  if(input?.projectId!==identity.projectId||input.value.sessionId!==identity.sessionId||input.value.workItemId!==identity.workItemId||input.value.inputId!==identity.inputId||input.value.runtimeSessionId!==identity.runtimeSessionId||input.value.runtimeKey!==identity.runtimeKey||input.value.phase!=='failed'||input.value.internalStopOperationId!==saved.id||work?.projectId!==identity.projectId||work.value.sessionId!==identity.sessionId||work.value.inputId!==identity.inputId||work.value.runtimeSessionId!==identity.runtimeSessionId||work.value.state!=='failed'||work.value.internalStopOperationId!==saved.id)return undefined
  return {operationId:saved.id}
}
