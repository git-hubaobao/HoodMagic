import type { CreativeProjectService } from './CreativeProjectService'
import type { CreativeEffectGateService } from './CreativeEffectGate'
import type { CreativeGoalContracts } from './CreativeGoalContracts'
import type { CreativeContinuations } from './CreativeContinuations'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { GoalEvaluation, GoalNativeReader, GoalScope } from './CreativeGoalTypes'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import { creativeFingerprint } from './CreativeStore'

export const CREATIVE_GOAL_REPAIR_LIMIT=3
type Result='complete'|'waiting_native'|'waiting_worker'|'repair_queued'|'waiting_user'|'unresolved'|'stopped'|'unknown'

/** Root-owned durable missing-work budget. It never retries an old operation;
 * new steps receive only exact missing conditions plus all existing receipts. */
export async function continueCreativeGoal(d:{projects:CreativeProjectService;gates:CreativeEffectGateService;goals:CreativeGoalContracts;reader:GoalNativeReader;continuations:CreativeContinuations},input:CreativeRecord,evaluation:GoalEvaluation):Promise<Result>{
  if(evaluation.complete)return 'complete'
  const p=d.projects,projectId=input.projectId!,sessionId=String(input.value.sessionId),fixed=input.value.frozenInput as Record<string,unknown>|undefined
  const rootId=evaluation.goalRef?.rootTurnId??String(fixed?.nativeGoalTurnId??input.id),root=await p.get('operation',rootId),goal=await d.goals.read(projectId,rootId)
  if(!root||!fixed||!goal||goal.status!=='confirmed')return 'unresolved'
  if(goal.version!==2||goal.admission?.kind!=='policy_admitted')return 'waiting_user'
  const session=await p.session(sessionId)
  if(session.value.paused||session.value.lifecycle==='archived'||input.value.stopRequested)return 'stopped'
  const gates=await d.gates.contextFacts({projectId,sessionId})
  if(gates.gates.some(gate=>gate.value.active))return 'unknown'
  const goalScope:GoalScope={rootTurnId:rootId,hash:goal.hash,generation:goal.generation,requirementIds:goal.proposal.requirements.map(item=>item.id)}
  const readChecks=await d.goals.admissionChecks(projectId,goalScope)
  const documents=await p.list('document',projectId),approvals=await p.list('operation',projectId)
  if(documents.some(record=>record.value.sessionId===sessionId&&record.value.kind==='decision'&&(record.value.status==='pending'||record.value.reviewRequired))||approvals.some(record=>record.value.kind==='tool_approval'&&(record.value.scope as {sessionId?:unknown}|undefined)?.sessionId===sessionId&&record.value.status==='pending'))return 'waiting_user'
  if(evaluation.conditions.some(condition=>condition.code==='native_outcome_unknown'))return 'unknown'
  const ids=[...new Set([...(Array.isArray(root.value.toolOperationIds)?root.value.toolOperationIds as string[]:[]),...(Array.isArray(input.value.toolOperationIds)?input.value.toolOperationIds as string[]:[])])]
  let waiting=false,delegated=false,workerStopped=false
  for(const id of ids){
    const source=await p.get('operation',id),receipt=source?.value.receipt as CreativeToolReceipt|undefined
    if(source?.value.phase!=='completed'||!receipt||receipt.sessionId!==sessionId||!['accepted','waiting'].includes(receipt.phase))continue
    // Delegation has a scheduler receipt, not a media original. Its worker owns
    // any native follow-up. Polling the delegation as media can never finish.
    if (receipt.tool === 'harness_delegate') {
      const work = await p.get('work', id)
      if (!work || work.projectId !== projectId || work.value.sessionId !== sessionId ||
          (receipt.result as { workItemId?: unknown } | undefined)?.workItemId !== id || work.value.state === 'reconciliation_required') return 'unknown'
      if (['failed','cancelled','paused'].includes(String(work.value.state))) workerStopped = true
      else if (work.value.state !== 'succeeded' || work.value.reviewRequired) delegated = true
      continue
    }
    // Collection observes the exact existing task; no generate/submit is called.
    const active=(await d.continuations.list(projectId,sessionId)).find(record=>record.value.sourceOperationId===id&&record.value.goalScope?.rootTurnId===rootId)
    if(active?.value.state==='completed')continue
    if(active&&['cancelled','waiting_user','paused'].includes(active.value.state))return 'waiting_user'
    if(active?.value.state==='reconciliation_required')return 'unknown'
    if(!active)await d.continuations.register({projectId,sessionId,operationId:`goal-wait:${rootId}:${id}`},input.id,{sourceOperationId:id,stepId:`goal-${creativeFingerprint({rootId,source:id,hash:goal.hash}).slice(0,32)}`,objective:`Finish the original goal ${rootId} after this exact native task. Read its original result, fill only missing requirements, adopt and observe as required. Never regenerate or resubmit this source.`},{scope:goalScope,readChecks})
    waiting=true
  }
  if(waiting)return 'waiting_native'
  if(delegated)return 'waiting_worker'
  if(workerStopped)return 'stopped'
  if(!evaluation.conditions.length)return 'unresolved'
  const missing=evaluation.conditions.filter(item=>item.status!=='Passed')
  // Missing native readers/authority and terminal provider failures cannot be
  // repaired by blindly issuing another generation. Keep exact partial facts.
  if(missing.some(item=>['native_reader_unavailable','native_terminal_failure','native_identity_mismatch','delivery_identity_mismatch','adoption_target_identity_mismatch'].includes(item.code)))return 'stopped'
  const tokens=[]
  for(const [slot,binding] of Object.entries(goal.bindings)){try{const native=await d.reader.read({projectId,sessionId,rootTurnId:rootId,hash:goal.hash},binding.ref);tokens.push({slot,token:native.token})}catch{tokens.push({slot,unavailable:true})}}
  const factsHash=creativeFingerprint({goal:goal.hash,missing:missing.map(({id,status,code,refs})=>({id,status,code,refs})),tokens})
  const budgetId=`goal-progress:${rootId}`,budget=await p.get('operation',budgetId),attempts=(budget?.value.attempts??[]) as readonly {factsHash:string;inputOperationId:string}[]
  const runtimeProgress=budget?.value.runtimeProgress as {state?:{phase?:string}}|undefined
  if(runtimeProgress?.state?.phase==='unconfirmed')return 'unknown'
  if(runtimeProgress?.state?.phase&&runtimeProgress.state.phase!=='active')return 'stopped'
  if(attempts.some(attempt=>attempt.factsHash===factsHash)||attempts.length>=CREATIVE_GOAL_REPAIR_LIMIT)return 'stopped'
  const id=`goal-repair:${creativeFingerprint({rootId,factsHash})}`,prior=await p.get('operation',id)
  if(prior)return ['queued','running'].includes(String(prior.value.phase))?'repair_queued':'stopped'
  const objective=JSON.stringify({kind:'Main_missing_conditions',rootTurnId:rootId,goalHash:goal.hash,passedRequirementIds:evaluation.conditions.filter(item=>item.status==='Passed').map(item=>item.id),missing,existingOperationIds:ids,instruction:'Continue the original full user goal. Repair only these missing conditions using current saved objects and revisions. Keep existing successful work. Never resubmit a completed or unknown operation. If a necessary user-owned reference is absent, request only that exact missing information.'})
  const queueOrder=Date.now()
  const inputId=`msg_${creativeFingerprint(id).slice(0,32)}`
  await p.commit(`${id}:admit`,{rootTurnId:rootId,factsHash},[
    {kind:'operation',id:budgetId,projectId,expectedRevision:budget?.revision??0,value:{...budget?.value,kind:'goal_progress_budget',phase:'completed',rootTurnId:rootId,goalHash:goal.hash,limit:CREATIVE_GOAL_REPAIR_LIMIT,attempts:[...attempts,{factsHash,inputOperationId:id}]}},
    {kind:'operation',id,projectId,expectedRevision:0,value:{phase:'queued',sessionId,inputId,text:objective,context:input.value.context??[],frozenInput:{...fixed,nativeGoalTurnId:rootId,nativeGoalText:root.value.text,nativeGoalMessageId:goal.userMessageId},goalScope,repairOf:rootId,repairFactsHash:factsHash,queueOrder}},
  ],{operationId:id,state:'queued'},{projectId,sessionId,operationId:rootId,type:'goal_repair_queued',data:{inputOperationId:id,missingRequirementIds:missing.map(item=>item.id)}},[...readChecks,...await d.gates.readChecks({projectId,sessionId,operationId:id}),{kind:'session',id:sessionId,projectId,expectedRevision:session.revision}])
  return 'repair_queued'
}
