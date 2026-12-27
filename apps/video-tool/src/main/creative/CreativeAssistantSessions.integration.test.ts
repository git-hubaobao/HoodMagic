import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../shared/animation/contracts'
import { CREATIVE_CHANNEL, type CreativeConversationEvent, type CreativeInputReference, type CreativeReadiness, type CreativeRequest } from '../../shared/creative/contracts'
import { createCreativeApi } from '../../preload/creativeApi'
import { projectCreativeMessages } from '../../renderer/src/features/creative/creativeMessageProjection'
import { retainCreativeTransientEvents } from '../../renderer/src/features/creative/useCreativeConversationEvents'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { continueCreativeGoal } from './CreativeGoalRepair'
import type { GoalNativeReader } from './CreativeGoalTypes'
import { CreativeProjectDeletionService } from './CreativeProjectDeletionService'
import type { RuntimeMessage } from './runtime/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'

const runtime=vi.hoisted(()=>({instances:[] as {modelId:string;stopped:string[];calls:{sessionId:string;text:string;inputId:string;finish(reply?:string|null,completed?:boolean):void}[];close():Promise<void>}[],next:0,failObservationModel:undefined as string|undefined}))
vi.mock('./runtime/NativeAgentRuntime',()=>({NativeAgentRuntime:class {
  modelId:string;stopped:string[]=[];calls:{sessionId:string;text:string;inputId:string;finish(reply?:string|null,completed?:boolean):void}[]=[]
  constructor(options:{binding:{modelId:string}}){this.modelId=options.binding.modelId;runtime.instances.push(this)}
  async start(){} async health(){return {healthy:true,version:'1.19.5'}}
  async createSession(){return `ses_fixture_${++runtime.next}`}
  async listSessions(){return []} async messages(){return []}
  nativeToolSelection(_sessionId:string):undefined{return undefined}
  async send(sessionId:string,text:string,inputId:string){return new Promise<readonly RuntimeMessage[]>(resolve=>{this.calls.push({sessionId,text,inputId,finish:(reply=`Reply from ${this.modelId}`,completed=true)=>resolve(reply===null?[{id:inputId,role:'user',parts:[]}]:[{id:inputId,role:'user',parts:[]},{id:`reply_${inputId}`,role:'assistant',parts:[{type:'text',text:reply}],completed}])})})}
  async stop(sessionId:string){this.stopped.push(sessionId);for(const call of this.calls.filter(c=>c.sessionId===sessionId))call.finish()}
  async *events(signal:AbortSignal){if(runtime.failObservationModel===this.modelId)throw new Error('local observation connection lost');await new Promise<void>(resolve=>{if(signal.aborted)resolve();else signal.addEventListener('abort',()=>resolve(),{once:true})})}
  async close(){for(const call of this.calls)call.finish()}
}}))

const cleanup:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const close of cleanup.splice(0).reverse())await close();runtime.instances.splice(0);runtime.failObservationModel=undefined})
const wait=async(test:()=>boolean|Promise<boolean>)=>{for(let n=0;n<150;n++){if(await test())return;await new Promise(resolve=>setTimeout(resolve,10))}throw new Error('session_fixture_timeout')}
async function setup(initialize=true,selectModel=true,goalReader?:GoalNativeReader){
  const parent=path.resolve('../../tmp/creative-assistant-ux-2026-11-09/session-tests');await mkdir(parent,{recursive:true})
  const directory=await mkdtemp(path.join(parent,'profile-')),repo=new SqliteGenerationRepository(path.join(directory,'generation.sqlite'))
  cleanup.push(async()=>{await repo.close()})
  const projects=new CreativeProjectService(repo,new VideoToolDataStore(path.join(directory,'data.json')))
  const created=await projects.createProject({operationId:'create-project',title:'Session tests',creationMode:'mixed'}) as {projectId:string;sessionId:string}
  const other=await projects.createSession({operationId:'create-other',projectId:created.projectId,title:'Second conversation'}) as {sessionId:string}
  const extensions=new CreativeExtensions({projects,root:path.join(directory,'extensions'),credentials:{get:async()=>undefined,set:async()=>{},delete:async()=>{}}})
  let runtimeState='ready',modelRequests=0,capable=true,connectionChanged=false,referenceRequests=0,referenceFailure=false
  const service=new CreativeHarnessService({projects,extensions,directory,...(goalReader?{goalReader}:{}),ports:{createTask:async(input:{scope:CreativeToolScope;operationId:string;kind:'canvas'|'chat';title:string})=>projects.createTask({...input,projectId:input.scope.projectId})},animation:{} as AnimationApi,
    runtimeCheck:async()=>({version:'1.19.5',state:runtimeState,installed:runtimeState==='ready'}),runtimeExecutable:async()=>'fixture.exe',
    resolveModel:async settings=>{
      if(!['default','next'].includes(settings.modelId))throw new Error('Select the local fixture model configuration before admission.')
      return {configurationFingerprint:`model-${settings.modelId}${connectionChanged ? '-changed' : ''}`,binding:{providerId:'fixture',modelId:settings.modelId,protocol:'chat_completions',toolCallingVerified:capable,maxOutputTokens:4096,contextTokens:32000},transport:async()=>{modelRequests++;return new Response('{}')}}
    },
    listModels:async()=>['default','next'].map(id=>({modelConfigId:id,label:id,providerLabel:'fixture',state:capable?'ready' as const:'untested' as const})),
    inputReferences:async()=>{referenceRequests++;if(referenceFailure)throw new Error('Library is unrelated to this ordinary text turn.');return [{kind:'object',objectKind:'animation',id:'animation-reference',revision:3,label:'Referenced animation'}]},
  })
  cleanup.push(()=>service.close())
  if(selectModel){const current=await service.settings();await service.request({type:'saveSettings',operationId:'select-local-session-fixture-model',expectedRevision:current.revision,settings:{...current.settings,modelId:'default'}})}
  if(initialize)await service.initialize()
  return {directory,repo,projects,service,created,other,setRuntime:(state:string)=>{runtimeState=state},setConnectionChanged:(value:boolean)=>{connectionChanged=value},setCapable:(value:boolean)=>{capable=value},getModelRequests:()=>modelRequests,getReferenceRequests:()=>referenceRequests,setReferenceFailure:()=>{referenceFailure=true}}
}
const readiness=async(service:CreativeHarnessService,sessionId:string)=>(await service.request({type:'readiness',sessionId})).result as CreativeReadiness

// Stop at the actual durable admission boundary, before initialize wakes queues.
// Main creates the user message, input identity, frozen model and context envelope.
async function admitQueued(f:Awaited<ReturnType<typeof setup>>,inputs:readonly {operationId:string;sessionId:string;text:string}[]){
  const kickoff=vi.spyOn(f.service as unknown as {kickQueue(sessionId:string):void},'kickQueue').mockImplementation(()=>{})
  try{for(const input of inputs)await f.service.request({type:'send',...input})}finally{kickoff.mockRestore()}
  // These restart fixtures represent successors waiting behind earlier work.
  // R2's first send is durably claimed, so explicitly seed the unclaimed FIFO
  // boundary instead of treating a newly claimed current input as a successor.
  for(const input of inputs){const record=(await f.projects.get('operation',input.operationId))!;const {inputClaim:_claim,...value}=record.value;await f.projects.commit(`${input.operationId}:seed-waiting-fifo`,{},[{kind:'operation',id:record.id,projectId:record.projectId,expectedRevision:record.revision,value}],null)}
  const records=await Promise.all(inputs.map(input=>f.projects.get('operation',input.operationId)))
  for(const record of records){expect(record!.value).toMatchObject({phase:'queued',frozenInput:{modelConfigId:'default',configurationFingerprint:'model-default'},contextEnvelope:{admission:{model:{modelConfigId:'default',configurationFingerprint:'model-default'}}}})}
  expect(runtime.instances).toHaveLength(0)
  return records
}

describe('assistant Main readiness and session input authority',()=>{
  it.each(['chat','mixed','canvas'])('retires the old %s preference without rewriting the project or other settings',async creationMode=>{
    const {service,projects,created}=await setup(false,false)
    const defaults=await service.settings()
    expect(defaults.settings).not.toHaveProperty('creationMode')
    const current={...defaults.settings,modelId:'default',generationBudget:42,inferenceConcurrency:4,reviewPolicy:'manual' as const}
    const legacy={...current,creationMode}
    await projects.commit('legacy-preference',{},[{kind:'settings',id:'creative-settings',expectedRevision:0,value:legacy}],null)
    expect(await service.settings()).toEqual({revision:1,settings:current})
    expect((await projects.get('settings','creative-settings'))?.value).toEqual(legacy)
    await service.request({type:'saveSettings',operationId:'save-preferences',expectedRevision:1,settings:legacy})
    expect((await projects.get('settings','creative-settings'))?.value).toEqual(current)
    expect((await projects.get('project',created.projectId))?.value.creationMode).toBe('mixed')
  })
  it('reanswers the exact original input once in an isolated text branch and preserves the draft',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'branch-source',sessionId,text:'The original input only'})
    await wait(()=>calls().length===1)
    calls()[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','branch-source'))?.value.phase==='completed')
    const old=await f.projects.session(sessionId)
    await f.projects.commit('keep-branch-draft',{},[{kind:'session',id:sessionId,projectId:old.projectId,expectedRevision:old.revision,value:{...old.value,draft:'Do not consume this unrelated draft'}}],null)
    const request={type:'reanswer' as const,operationId:'new-branch',sessionId,sourceTurnId:'branch-source'}
    const [left,right]=await Promise.all([f.service.request(request),f.service.request(request)])
    expect(left.result).toEqual(right.result)
    await wait(()=>calls().length===2)
    const branch=calls()[1]!
    expect(branch.sessionId).not.toBe(calls()[0]!.sessionId)
    expect(branch.text).toContain('The original input only')
    expect(branch.text).not.toContain('Do not consume this unrelated draft')
    branch.finish()
    await wait(async()=>(await f.projects.get('operation','new-branch'))?.value.phase==='completed')
    const after=await f.projects.session(sessionId)
    expect(after.value.draft).toBe('Do not consume this unrelated draft')
    expect(after.value.runtimeSessionId).toBe(old.value.runtimeSessionId)
    expect(after.value.messages.filter(message=>message.role==='user')).toEqual(old.value.messages.filter(message=>message.role==='user'))
    expect(after.value.messages.filter(message=>message.role==='assistant').map(message=>[message.turnId,message.answerSourceTurnId])).toEqual([['branch-source',undefined],['new-branch','branch-source']])
    await expect(f.service.request({...request,operationId:'wrong-session-branch',sessionId:f.other.sessionId})).rejects.toThrow('original completed input')
    expect(calls()).toHaveLength(2)
  })

  it.each([
    ['blank',' ',true,'failed','creative_reanswer_empty'],
    ['oversized','x'.repeat(200001),true,'failed','creative_reanswer_too_long'],
    ['nonterminal','Incomplete text must never become a branch.',false,'reconciliation_required',undefined],
  ] as const)('preserves the original when an isolated reanswer is %s',async(_case,reply,completed,phase,code)=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'reanswer-terminal-source',sessionId,text:'Original input.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('Original answer.')
    await wait(async()=>(await f.projects.get('operation','reanswer-terminal-source'))?.value.phase==='completed')
    const before=(await f.projects.session(sessionId)).value.messages
    const request={type:'reanswer' as const,operationId:'reanswer-terminal',sessionId,sourceTurnId:'reanswer-terminal-source'}
    const admission=await f.service.request(request)
    await wait(()=>calls().length===2);calls()[1]!.finish(reply,completed)
    await wait(async()=>(await f.projects.get('operation',request.operationId))?.value.phase===phase)
    expect((await f.projects.session(sessionId)).value.messages).toEqual(before)
    const state=await readiness(f.service,sessionId)
    expect(state.canSubmit).toBe(phase==='failed')
    if(code)expect(state.run.error?.code).toBe(code)
    else expect(state.run.unresolvedOperationIds).toContain(request.operationId)
    expect((await f.service.request(request)).result).toEqual(admission.result)
    expect(calls()).toHaveLength(2)
  })

  it('continues an exact assistant ID through the production Preload facade and appends one durable suffix',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    const fromPreload=createCreativeApi({invoke:async(channel,value)=>{
      expect(channel).toBe(CREATIVE_CHANNEL)
      return f.service.request(structuredClone(value) as CreativeRequest)
    }})
    await fromPreload.creative({type:'send',operationId:'continue-original',sessionId,text:'Write a complete opening.'})
    await wait(()=>calls().length===1)
    calls()[0]!.finish('Original opening.')
    await wait(async()=>(await f.projects.get('operation','continue-original'))?.value.phase==='completed')
    const original=(await f.projects.session(sessionId)).value.messages.find(message=>message.role==='assistant')!
    const owner=await f.projects.session(sessionId)
    await fromPreload.creative({type:'saveSessionDraft',operationId:'continue-preserve-draft',sessionId,expectedRevision:owner.revision,draft:'Unrelated draft'})
    const request={type:'continueAnswer' as const,operationId:'continue-segment',sessionId,sourceAnswerId:original.id}
    const [left,right]=await Promise.all([fromPreload.creative(request),fromPreload.creative(request)])
    expect(left.result).toEqual(right.result)
    await wait(()=>calls().length===2)
    expect(calls()[1]!.sessionId).not.toBe(calls()[0]!.sessionId)
    expect(calls()[1]!.text).toContain('Original opening.')
    expect(calls()[1]!.text).not.toContain('Unrelated draft')
    calls()[1]!.finish('The next paragraph.')
    await wait(async()=>(await f.projects.get('operation',request.operationId))?.value.phase==='completed')
    const after=await f.projects.session(sessionId)
    expect(after.value.draft).toBe('Unrelated draft')
    expect(after.value.runtimeSessionId).toBe(owner.value.runtimeSessionId)
    expect(after.value.messages.filter(message=>message.role==='assistant')).toEqual([{...original,text:'Original opening.\n\nThe next paragraph.',parts:[...original.parts!,{type:'text',text:'\n\nThe next paragraph.'}]}])
    expect(after.value.messages.filter(message=>message.role==='user')).toEqual(owner.value.messages.filter(message=>message.role==='user'))
    expect((await f.projects.get('operation',request.operationId))?.value).toMatchObject({answerContinuationApplied:{operationId:request.operationId,sourceAnswerId:original.id}})
    expect((await fromPreload.creative(request)).result).toEqual(left.result)
    await expect(fromPreload.creative({...request,operationId:'foreign-answer-op',sessionId:f.other.sessionId})).rejects.toThrow('completed answer')
    expect(calls()).toHaveLength(2)

    await f.service.close();await f.repo.close()
    const reopened=new SqliteGenerationRepository(path.join(f.directory,'generation.sqlite'));cleanup.push(()=>reopened.close())
    const projects=new CreativeProjectService(reopened,new VideoToolDataStore(path.join(f.directory,'data.json')))
    expect((await projects.session(sessionId)).value.messages.find(message=>message.id===original.id)?.text).toBe('Original opening.\n\nThe next paragraph.')
    expect((await projects.session(sessionId)).value.runtimeHistoryInvalidationId).toBe(request.operationId)
    expect((await projects.replay(request.operationId,request))?.result).toEqual(left.result)
    expect((await projects.snapshot(f.created.projectId)).events.filter(event=>event.type==='answer_continued')).toHaveLength(1)
  })

  it('seeds the next ordinary turn from the completed continuation instead of stale runtime history',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'history-source',sessionId,text:'Write the opening.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('The original opening.')
    await wait(async()=>(await f.projects.get('operation','history-source'))?.value.phase==='completed')
    const answer=(await f.projects.session(sessionId)).value.messages.find(message=>message.role==='assistant')!
    await f.service.request({type:'continueAnswer',operationId:'history-suffix',sessionId,sourceAnswerId:answer.id})
    await wait(()=>calls().length===2);calls()[1]!.finish('The newly continued ending.')
    await wait(async()=>(await f.projects.get('operation','history-suffix'))?.value.phase==='completed')
    expect((await f.projects.session(sessionId)).value.runtimeHistoryInvalidationId).toBe('history-suffix')
    await f.service.request({type:'reanswer',operationId:'history-independent',sessionId,sourceTurnId:'history-source'})
    await wait(()=>calls().length===3)
    const independentId=(await f.projects.get('operation','history-independent'))!.value.inputId
    calls().find(call=>call.inputId===independentId)!.finish('An independent rewrite.')
    await wait(async()=>(await f.projects.get('operation','history-independent'))?.value.phase==='completed')
    expect((await f.projects.session(sessionId)).value.runtimeHistoryInvalidationId).toBe('history-suffix')
    const service=f.service as unknown as {kickQueue(sessionId:string):void}
    const kickoff=vi.spyOn(service,'kickQueue').mockImplementation(()=>{})
    try{
      await f.service.request({type:'send',operationId:'history-preflight-failure',sessionId,text:'Revise the ending.'})
      f.setConnectionChanged(true)
    }finally{kickoff.mockRestore()}
    service.kickQueue(sessionId)
    await wait(async()=>(await f.projects.session(sessionId)).value.messages.some(message=>message.id==='error-history-preflight-failure'))
    expect((await f.projects.session(sessionId)).value.runtimeHistoryInvalidationId).toBe('history-suffix')
    expect(calls()).toHaveLength(3)
    f.setConnectionChanged(false)
    await f.service.request({type:'send',operationId:'history-next',sessionId,text:'Revise the ending I just received.'})
    await wait(()=>calls().length===4)
    const nextInput=(await f.projects.get('operation','history-next'))!.value.inputId
    const next=calls().find(call=>call.inputId===nextInput)!
    expect(next.text).toContain('The newly continued ending.')
    expect(next.text).toContain('The original opening.')
    expect(next.sessionId).not.toBe(calls()[0]!.sessionId)
    next.finish('Revised ending.')
    await wait(async()=>(await f.projects.get('operation','history-next'))?.value.phase==='completed')
    await wait(async()=>(await f.projects.session(sessionId)).value.runtimeHistoryInvalidationId===undefined)
  })

  it.each([
    ['terminal blank',' ', 'creative_continue_answer_empty','failed'],
    ['terminal oversized','x'.repeat(200000),'creative_continue_answer_too_long','failed'],
    ['missing terminal answer',null,undefined,'reconciliation_required'],
  ] as const)('preserves the source and distinguishes %s from an unknown continuation',async(_case,reply,code,phase)=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'continue-base',sessionId,text:'Write the base paragraph.'})
    await wait(()=>calls().length===1)
    calls()[0]!.finish('Keep this text.')
    await wait(async()=>(await f.projects.get('operation','continue-base'))?.value.phase==='completed')
    const source=(await f.projects.session(sessionId)).value.messages.find(message=>message.role==='assistant')!
    const request={type:'continueAnswer' as const,operationId:'no-suffix',sessionId,sourceAnswerId:source.id}
    const admission=await f.service.request(request)
    await wait(()=>calls().length===2)
    calls()[1]!.finish(reply)
    await wait(async()=>(await f.projects.get('operation','no-suffix'))?.value.phase===phase)
    expect((await f.projects.session(sessionId)).value.messages.find(message=>message.id===source.id)).toEqual(source)
    const operation=(await f.projects.get('operation','no-suffix'))?.value
    expect(operation?.answerContinuationApplied).toBeUndefined()
    const state=await readiness(f.service,sessionId)
    expect(state.canSubmit).toBe(phase==='failed')
    if(code)expect(operation?.error).toMatchObject({code})
    else expect(state.run.unresolvedOperationIds).toContain(request.operationId)
    expect((await f.service.request(request)).result).toEqual(admission.result)
    expect(calls()).toHaveLength(2)
  })

  it('does not recover stopped answer-only actions as executable user drafts',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'restore-answer-source',sessionId,text:'Create the original native work.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('Original answer.')
    await wait(async()=>(await f.projects.get('operation','restore-answer-source'))?.value.phase==='completed')
    const answer=(await f.projects.session(sessionId)).value.messages.find(message=>message.role==='assistant')!
    await f.service.request({type:'send',operationId:'restore-answer-active',sessionId,text:'Keep the conversation active.'})
    await wait(()=>calls().length===2)
    await f.service.request({type:'reanswer',operationId:'restore-answer-branch',sessionId,sourceTurnId:'restore-answer-source'})
    await f.service.request({type:'continueAnswer',operationId:'restore-answer-continuation',sessionId,sourceAnswerId:answer.id})
    const pending=(await readiness(f.service,sessionId)).queue
    expect(pending.map(input=>input.origin)).toEqual(['answer_only','answer_only'])
    for(const input of pending)await expect(f.service.request({type:'updateQueuedInput',operationId:'edit-'+input.id,sessionId,inputOperationId:input.id,expectedRevision:input.revision,text:'Run a new action.'})).rejects.toThrow('text-only answer action')
    await f.service.request({type:'control',operationId:'stop-restore-answer',projectId:f.created.projectId,sessionId,action:'stop'})
    await wait(async()=>(await f.projects.get('operation','restore-answer-active'))?.value.phase==='cancelled')
    for(const id of ['restore-answer-branch','restore-answer-continuation']){
      const input=(await f.projects.get('operation',id))!,session=await f.projects.session(sessionId)
      expect(input.value).toMatchObject({phase:'cancelled',withdrawnBeforeStart:true,answerSourceTurnId:'restore-answer-source'})
      await expect(f.service.request({type:'restoreQueuedDraft',operationId:'recover-'+id,sessionId,inputOperationId:id,expectedInputRevision:input.revision,expectedSessionRevision:session.revision})).rejects.toMatchObject({detail:{code:'input_reanswer_fixed'}})
    }
    const final=(await f.projects.session(sessionId)).value
    expect(final.draft??'').toBe('')
    expect(final.draftContext??[]).toEqual([])
    expect(final.messages.find(message=>message.id===answer.id)).toEqual(answer)
    expect(calls()).toHaveLength(2)
  })

  it('keeps a failed saved-decision continuation out of the user draft',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    const decision=await f.service.decisions.request({projectId,sessionId,operationId:'decision-draft-source'},{
      question:'Choose the next direction.',choices:[{id:'continue',label:'Continue'},{id:'adjust',label:'Adjust'}],
    })
    const service=f.service as unknown as {kickQueue(sessionId:string):void}
    const kickoff=vi.spyOn(service,'kickQueue').mockImplementation(()=>{})
    try{
      await f.service.request({type:'answerDecision',operationId:'decision-draft-answer',projectId,decisionId:decision.decisionId,expectedRevision:decision.revision,answer:'continue'})
      const queue=await (f.service as unknown as {queue(id:string):Promise<{origin?:string;text:string}[]>}).queue(sessionId)
      expect(queue).toHaveLength(1);expect(queue[0]).toMatchObject({origin:'decision_followup',text:'根据已保存的决定继续 / Continue with the saved decision'})
      f.setConnectionChanged(true)
    }finally{kickoff.mockRestore()}
    service.kickQueue(sessionId)
    await wait(async()=>(await f.projects.session(sessionId)).value.messages.some(message=>message.id==='error-decision-draft-answer:continue'))
    const input=await f.projects.get('operation','decision-draft-answer:continue'),session=await f.projects.session(sessionId)
    expect(input?.value).toMatchObject({phase:'failed_before_submit',decisionFollowup:{decisionId:decision.decisionId,revision:decision.revision+1}})
    expect(session.value.draft??'').toBe('')
    expect(session.value.draftContext??[]).toEqual([])
    expect(session.value.messages.filter(message=>message.role==='user')).toEqual([])
    expect(calls()).toHaveLength(0)
  })

  it('keeps a failed automatic goal repair out of the user draft',async()=>{
    const ref={kind:'chat_message' as const,id:'repair-saved-text',parentId:'repair-saved-chat',revision:1}
    const unavailable=async():Promise<never>=>{throw new Error('No native writes or supplier calls belong to this fixture.')}
    const reader:GoalNativeReader={
      resolveExisting:async()=>({ref}),created:unavailable,
      read:async()=>({kind:'text',ref,token:'repair-text-v1',text:'Incomplete original text.'}),
      delivery:unavailable,adoption:unavailable,observations:unavailable,
      versions:async(_scope,reads)=>Object.fromEntries(reads.map(read=>[read.key,read.token])),
    }
    const f=await setup(true,true,reader),sessionId=f.created.sessionId,projectId=f.created.projectId
    const calls=()=>runtime.instances.flatMap(instance=>instance.calls),rootId='repair-draft-root'
    await f.service.request({type:'send',operationId:rootId,sessionId,text:'Complete the existing saved text.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('The original work is saved.')
    await wait(async()=>(await f.projects.get('operation',rootId))?.value.phase==='completed')
    const proposal=await f.service.goals.proposeAutonomous({projectId,sessionId,operationId:'repair-draft-goal'},rootId,{
      purpose:'goal_proposal',intent:'native',slots:[{id:'saved-text',kind:'chat_message',source:'existing',ref}],
      requirements:[{id:'complete-text',kind:'text_exact',targetSlot:'saved-text',text:'The complete required text.'}],
    })
    expect(proposal.state).toBe('policy_admitted')
    f.setConnectionChanged(true)
    const root=(await f.projects.get('operation',rootId))!
    expect(await continueCreativeGoal({projects:f.projects,gates:f.service.gates,goals:f.service.goals,reader,continuations:f.service.continuations},root,await f.service.goals.evaluateRoot(projectId,rootId,true))).toBe('repair_queued')
    const repair=(await f.projects.list('operation',projectId)).find(input=>input.value.repairOf===rootId)!
    expect(JSON.parse(String(repair.value.text))).toMatchObject({kind:'Main_missing_conditions',rootTurnId:rootId})
    ;(f.service as unknown as {kickQueue(id:string):void}).kickQueue(sessionId)
    await wait(async()=>(await f.projects.session(sessionId)).value.messages.some(message=>message.id==='error-'+repair.id))
    expect((await f.projects.get('operation',repair.id))?.value).toMatchObject({phase:'failed_before_submit',repairOf:rootId})
    const session=await f.projects.session(sessionId)
    expect(session.value.draft??'').toBe('')
    expect(session.value.draftContext??[]).toEqual([])
    expect(session.value.messages.filter(message=>message.role==='user')).toHaveLength(1)
    expect(calls()).toHaveLength(1)
  })

  it('does not repopulate the composer from an answer-only request rejected before runtime dispatch',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'answer-before-failure',sessionId,text:'Already submitted, not a draft.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('Keep this answer.')
    await wait(async()=>(await f.projects.get('operation','answer-before-failure'))?.value.phase==='completed')
    const original=(await f.projects.session(sessionId)).value.messages.find(message=>message.role==='assistant')!
    const service=f.service as unknown as {kickQueue(sessionId:string):void}
    const kickoff=vi.spyOn(service,'kickQueue').mockImplementation(()=>{})
    try{
      await f.service.request({type:'continueAnswer',operationId:'answer-preflight-reject',sessionId,sourceAnswerId:original.id})
      f.setConnectionChanged(true)
    }finally{kickoff.mockRestore()}
    service.kickQueue(sessionId)
    await wait(async()=>(await f.projects.session(sessionId)).value.messages.some(message=>message.id==='error-answer-preflight-reject'))
    expect((await f.projects.get('operation','answer-preflight-reject'))?.value.phase).toBe('failed_before_submit')
    const current=(await f.projects.session(sessionId)).value
    expect(current.draft??'').toBe('')
    expect(current.messages.find(message=>message.id===original.id)).toEqual(original)
    expect(calls()).toHaveLength(1)
  })

  it('blocks both answer-only IPC actions on the exact accepted same-session effect without starting another input',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'case8-complete-source',sessionId,text:'Write the initial answer.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('Keep the original answer.')
    await wait(async()=>(await f.projects.get('operation','case8-complete-source'))?.value.phase==='completed')
    const sourceAnswer=(await f.projects.session(sessionId)).value.messages.find(message=>message.role==='assistant')!
    await f.service.request({type:'send',operationId:'case8-sibling-source',sessionId:f.other.sessionId,text:'Write an independent answer.'})
    await wait(()=>calls().length===2);calls()[1]!.finish('Independent answer.')
    await wait(async()=>(await f.projects.get('operation','case8-sibling-source'))?.value.phase==='completed')
    const operationId='case8-original-native-submit',scope={projectId,sessionId,operationId}
    await f.service.nativeScheduler.reserve(projectId,'media',operationId)
    await f.projects.commit('case8-saved-acceptance',{},[{kind:'operation',id:operationId,projectId,expectedRevision:0,value:{tool:'chat_text_generate',scope,phase:'completed',receipt:{operationId,projectId,sessionId,phase:'accepted',result:{runId:'fixture-run-1',messageId:'fixture-native-message'}}}}],null)
    const original=await f.projects.get('operation',operationId)
    expect((await readiness(f.service,sessionId)).run.answerEffectOperationIds).toEqual([operationId])
    expect((await readiness(f.service,f.other.sessionId)).run.answerEffectOperationIds).toBeUndefined()
    const actions=[{type:'reanswer' as const,operationId:'case8-blocked-reanswer',sessionId,sourceTurnId:'case8-complete-source'},{type:'continueAnswer' as const,operationId:'case8-blocked-continuation',sessionId,sourceAnswerId:sourceAnswer.id}]
    for(const request of actions){
      await expect(f.service.request(request)).rejects.toMatchObject({detail:{code:'creative_answer_original_effect_pending',retryable:false,action:'review_operation'}})
      expect(await f.projects.get('operation',request.operationId)).toBeUndefined()
    }
    expect(await f.projects.get('operation',operationId)).toEqual(original)
    expect(calls()).toHaveLength(2)
    await f.service.request({type:'reanswer',operationId:'case8-independent-reanswer',sessionId:f.other.sessionId,sourceTurnId:'case8-sibling-source'})
    await wait(()=>calls().length===3);calls()[2]!.finish('Independent branch.')
    await wait(async()=>(await f.projects.get('operation','case8-independent-reanswer'))?.value.phase==='completed')
    const accepted=original!.value.receipt as {phase:string;result:{runId:string;messageId:string}}
    await f.projects.commit('case8-settle-same-original',{},[{kind:'operation',id:operationId,projectId,expectedRevision:original!.revision,value:{...original!.value,receipt:{...accepted,phase:'succeeded'}}}],null)
    await f.service.nativeScheduler.settle(projectId,'media',operationId,'completed')
    expect((await readiness(f.service,sessionId)).run.answerEffectOperationIds).toBeUndefined()
    expect((await f.projects.get('operation',operationId))?.value.receipt).toMatchObject({phase:'succeeded',result:{runId:'fixture-run-1',messageId:'fixture-native-message'}})
    expect((await f.projects.session(sessionId)).value.messages.filter(message=>message.role==='assistant')).toEqual([sourceAnswer])
    expect(calls()).toHaveLength(3)

    // Without the proven reconciliation, absence of a reservation alone does
    // not make an active same-operation uncertainty disappear.
    await f.service.gates.recordUnknown({scope,tool:'chat_text_generate',reason:'response_lost'})
    expect((await readiness(f.service,sessionId)).run.answerEffectOperationIds).toEqual([operationId])
    expect((await readiness(f.service,f.other.sessionId)).run.answerEffectOperationIds).toBeUndefined()
    for(const request of actions)await expect(f.service.request(request)).rejects.toMatchObject({detail:{code:'creative_answer_original_effect_pending'}})
    expect(calls()).toHaveLength(3)
  })

  it('rechecks immediately before text-only dispatch when the original becomes pending after queue admission',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId,calls=()=>runtime.instances.flatMap(instance=>instance.calls)
    await f.service.request({type:'send',operationId:'case8-queue-source',sessionId,text:'Write the saved answer.'})
    await wait(()=>calls().length===1);calls()[0]!.finish('Already saved.')
    await wait(async()=>(await f.projects.get('operation','case8-queue-source'))?.value.phase==='completed')
    await f.service.request({type:'send',operationId:'case8-active-other-input',sessionId,text:'Do the active input first.'})
    await wait(()=>calls().length===2)
    const request={type:'reanswer' as const,operationId:'case8-admitted-before-hold',sessionId,sourceTurnId:'case8-queue-source'}
    expect((await f.service.request(request)).result).toMatchObject({accepted:true,queued:true})
    const operationId='case8-late-accepted-effect'
    await f.projects.commit('case8-original-turn-owned',{},[{kind:'operation',id:`tool-turn:${operationId}`,projectId,expectedRevision:0,value:{kind:'tool_turn',operationId,sessionId,turnId:'case8-active-other-input'}}],null)
    await f.service.nativeScheduler.reserve(projectId,'media',operationId)
    expect((await readiness(f.service,sessionId)).run.answerEffectOperationIds).toEqual([operationId])
    calls()[1]!.finish('The active input is complete.')
    await wait(async()=>(await f.projects.get('operation',request.operationId))?.value.phase==='failed_before_submit')
    expect((await f.projects.get('operation',request.operationId))?.value.error).toMatchObject({code:'creative_answer_original_effect_pending'})
    expect(calls()).toHaveLength(2)
  })

  it('keeps Main-frozen attachment metadata in user messages across paging and a SQLite reopen',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,actual:CreativeInputReference={kind:'library_entry',id:'original-kept',label:'Actual original label',revision:5,placementId:'actual-placement',placementRevision:2,contentKind:'image',inputSupport:'tool_reference',reasonZh:'原件只供工具使用',reasonEn:'The original is for native tools only.'}
    f.service.d.inputReferences=async()=>[actual]
    const prepare=vi.fn(async()=> 'A frozen original identity, without visual model input');f.service.d.prepareInputContext=prepare
    await f.service.request({type:'send',operationId:'metadata-preserved',sessionId,text:'Use this original later',context:[{...actual,label:'Client replacement',inputSupport:'text'}]})
    await wait(()=>runtime.instances.flatMap(instance=>instance.calls).length===1)
    const call=runtime.instances.flatMap(instance=>instance.calls)[0]!,message=(await f.projects.session(sessionId)).value.messages.find(message=>message.id==='user-metadata-preserved')!
    expect(message.inputReferences).toEqual([actual]);expect(message.refs).toEqual([{kind:'library_entry',id:actual.id,revision:actual.revision}])
    expect(prepare).toHaveBeenCalledExactlyOnceWith(f.created.projectId,[actual],expect.any(Function));expect((await f.projects.get('operation','metadata-preserved'))!.value).toMatchObject({context:[actual],frozenInput:{permissions:{context:[actual]}}})
    call.finish();await wait(async()=>(await f.projects.get('operation','metadata-preserved'))?.value.phase==='completed')
    await f.service.close();await f.repo.close()
    const reopened=new SqliteGenerationRepository(path.join(f.directory,'generation.sqlite'));cleanup.push(()=>reopened.close())
    const projects=new CreativeProjectService(reopened,new VideoToolDataStore(path.join(f.directory,'data.json'))),page=await projects.sessionMessages({sessionId,beforeId:`reply_${call.inputId}`,limit:1})
    expect(page.items).toHaveLength(1);expect(page.items[0]!.inputReferences).toEqual([actual]);expect((await projects.snapshot(f.created.projectId)).sessions.find(session=>session.id===sessionId)!.value.messages.find(message=>message.id==='user-metadata-preserved')!.inputReferences).toEqual([actual])
  })

  it('reads exact queue edit and withdrawal receipts without writes, guessing current content or crossing session scope',async()=>{
    const f=await setup(),sessionId=f.created.sessionId
    await f.service.request({type:'send',operationId:'receipt-active',sessionId,text:'Keep the first input active'})
    await wait(()=>runtime.instances.flatMap(instance=>instance.calls).length===1)
    await f.service.request({type:'send',operationId:'receipt-queued',sessionId,text:'Original pending text'})
    const queued=(await f.projects.get('operation','receipt-queued'))!,original={type:'updateQueuedInput' as const,operationId:'exact-queue-edit',sessionId,inputOperationId:queued.id,expectedRevision:queued.revision,text:'Exact edited text',remove:false},before=await f.projects.snapshot(f.created.projectId)
    expect((await f.service.request({type:'readQueuedInputChange',original})).result).toEqual({state:'not_recorded'});expect(await f.projects.snapshot(f.created.projectId)).toEqual(before)
    let entered=false,release!:()=>void,readCompleted=false;const held=new Promise<void>(resolve=>{release=resolve}),commit=f.projects.commit.bind(f.projects)
    const intercepted=vi.spyOn(f.projects,'commit').mockImplementation(async(...args)=>{if(args[0]===original.operationId){entered=true;await held}return commit(...args)})
    const editing=f.service.request(original);await wait(()=>entered)
    const reading=f.service.request({type:'readQueuedInputChange',original}).then(result=>{readCompleted=true;return result})
    await new Promise(resolve=>setTimeout(resolve,20));expect(readCompleted).toBe(false);release()
    const receipt=(await editing).result;expect((await reading).result).toEqual({state:'applied',receipt});intercepted.mockRestore()
    const edited=(await f.projects.get('operation',queued.id))!
    await f.service.request({...original,operationId:'later-queue-edit',expectedRevision:edited.revision,text:'A later deliberate edit'})
    const afterLater=await f.projects.snapshot(f.created.projectId)
    expect((await f.service.request({type:'readQueuedInputChange',original})).result).toEqual({state:'applied',receipt})
    expect(await f.projects.snapshot(f.created.projectId)).toEqual(afterLater)
    await expect(f.service.request({type:'readQueuedInputChange',original:{...original,text:'Changed original arguments'}})).rejects.toMatchObject({code:'operation_identity_conflict'})
    await expect(f.service.request({type:'readQueuedInputChange',original:{...original,sessionId:f.other.sessionId}})).rejects.toMatchObject({detail:{code:'input_queue_scope_invalid'}})
    await expect(f.service.request({...original,sessionId:f.other.sessionId})).rejects.toMatchObject({detail:{code:'input_queue_scope_invalid'}})
    const current=(await f.projects.get('operation',queued.id))!,withdraw={type:'updateQueuedInput' as const,operationId:'exact-queue-withdraw',sessionId,inputOperationId:queued.id,expectedRevision:current.revision,remove:true}
    await f.service.request(withdraw)
    const afterWithdraw=await f.projects.snapshot(f.created.projectId)
    expect((await f.service.request({type:'readQueuedInputChange',original:withdraw})).result).toEqual({state:'applied',receipt:{operationId:queued.id,state:'withdrawn'}})
    expect(await f.projects.snapshot(f.created.projectId)).toEqual(afterWithdraw);expect(runtime.instances.flatMap(instance=>instance.calls)).toHaveLength(1)
    expect((await f.service.request(original)).result).toEqual(receipt)
    expect((await f.projects.get('operation',queued.id))!.value).toMatchObject({phase:'cancelled',text:'A later deliberate edit'})
    runtime.instances.flatMap(instance=>instance.calls)[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','receipt-active'))?.value.phase==='completed')
    await f.service.close();await f.repo.close()
    const reopened=new SqliteGenerationRepository(path.join(f.directory,'generation.sqlite'));cleanup.push(()=>reopened.close())
    const projects=new CreativeProjectService(reopened,new VideoToolDataStore(path.join(f.directory,'data.json'))),service=new CreativeHarnessService({...f.service.d,projects,extensions:new CreativeExtensions({projects,root:path.join(f.directory,'extensions-reopened'),credentials:{get:async()=>undefined,set:async()=>{},delete:async()=>{}}})});cleanup.push(()=>service.close())
    const beforeRead=await projects.snapshot(f.created.projectId)
    expect((await service.request({type:'readQueuedInputChange',original:withdraw})).result).toEqual({state:'applied',receipt:{operationId:queued.id,state:'withdrawn'}})
    expect((await service.request({type:'readQueuedInputChange',original})).result).toEqual({state:'applied',receipt})
    expect(await projects.snapshot(f.created.projectId)).toEqual(beforeRead)
  })
  it('keeps queued input and completed reply pairs in their owning turns across durable snapshots and history pages',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,other=f.other.sessionId
    await f.service.request({type:'send',operationId:'ordered-first',sessionId,text:'Identical text across turns'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===1)
    await f.service.request({type:'send',operationId:'ordered-second',sessionId,text:'Identical text across turns'})
    const sibling=await f.projects.session(other)
    expect((await f.projects.session(sessionId)).value.messages.map(message=>message.id)).toEqual(['user-ordered-first','user-ordered-second'])
    const first=runtime.instances.flatMap(value=>value.calls)[0]!
    first.finish()
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===2)
    const second=runtime.instances.flatMap(value=>value.calls)[1]!
    expect((await f.projects.session(sessionId)).value.messages.map(message=>message.id)).toEqual(['user-ordered-first',`reply_${first.inputId}`,'user-ordered-second'])
    second.finish()
    await wait(async()=>(await f.projects.get('operation','ordered-second'))?.value.phase==='completed')
    const messages=(await f.projects.session(sessionId)).value.messages
    expect(messages.map(message=>[message.id,message.turnId])).toEqual([
      ['user-ordered-first','ordered-first'],[`reply_${first.inputId}`,'ordered-first'],
      ['user-ordered-second','ordered-second'],[`reply_${second.inputId}`,'ordered-second'],
    ])
    const snapshot=await f.projects.snapshot(f.created.projectId)
    expect(snapshot.sessions.find(session=>session.id===sessionId)!.value.messages).toEqual(messages)
    expect((await f.projects.sessionMessages({sessionId,beforeId:'user-ordered-second',limit:1})).items.map(message=>message.id)).toEqual([`reply_${first.inputId}`])
    expect(await f.projects.session(other)).toEqual(sibling)
    expect(runtime.instances.flatMap(value=>value.calls)).toHaveLength(2)
  })

  it('retains an environment-ready wake while the old installing readiness is suspended and rechecks unknown gates before dispatch',async()=>{
    const f=await setup(false),a=f.created.sessionId,b=f.other.sessionId
    const [,safe]=await admitQueued(f,[{operationId:'race-blocked-a',sessionId:a,text:'A remains behind the unknown gate'},{operationId:'race-safe-b',sessionId:b,text:'B dispatches after the readiness handoff'}])
    f.setRuntime('installing')
    await f.projects.commit('seed-preparation-race',{},[
      {kind:'operation',id:'race-unknown-a',projectId:f.created.projectId,expectedRevision:0,value:{phase:'reconciliation_required',sessionId:a,inputId:'unknown-input-a',text:'Unknown A must never be submitted again'}},
    ],null)
    const originalList=f.service.d.listModels!;let captured=0,release!:()=>void
    const suspended=new Promise<void>(resolve=>{release=resolve})
    f.service.d.listModels=async()=>{if(++captured<=2)await suspended;return originalList()}
    cleanup.push(async()=>release())
    await f.service.initialize();await wait(()=>captured===2)
    const unknown=await f.projects.get('operation','race-unknown-a')
    expect(runtime.instances).toHaveLength(0)
    f.setRuntime('ready');await f.service.resumeReadyQueues()
    expect(runtime.instances).toHaveLength(0)
    release();await wait(()=>runtime.instances.flatMap(instance=>instance.calls).length===1)
    const call=runtime.instances[0]!.calls[0]!
    expect(call.text).toContain('B dispatches after the readiness handoff');expect(call.inputId).toBe(safe!.value.inputId)
    expect(captured).toBeGreaterThan(2)
    expect(await f.projects.get('operation','race-unknown-a')).toEqual(unknown)
    expect((await f.projects.get('operation','race-blocked-a'))!.value.phase).toBe('queued')
    expect((await readiness(f.service,a)).run.state).toBe('reconciliation_required')
    call.finish();await wait(async()=>(await f.projects.get('operation','race-safe-b'))?.value.phase==='completed')
    expect(runtime.instances.flatMap(instance=>instance.calls)).toHaveLength(1)
  })

  it('wakes only safe persisted queued inputs after environment preparation and never replays an unknown turn',async()=>{
    const f=await setup(false),a=f.created.sessionId,b=f.other.sessionId
    const [,safe]=await admitQueued(f,[{operationId:'blocked-queued-a',sessionId:a,text:'A stays queued behind the unknown effect'},{operationId:'safe-queued-b',sessionId:b,text:'B resumes after offline preparation'}])
    f.setRuntime('missing')
    await f.projects.commit('seed-environment-recovery',{},[
      {kind:'operation',id:'prior-unknown',projectId:f.created.projectId,expectedRevision:0,value:{phase:'reconciliation_required',sessionId:a,inputId:'previous-input-a',text:'Never send this unknown turn again'}},
    ],null)
    await f.service.initialize();await new Promise(resolve=>setTimeout(resolve,30))
    expect(runtime.instances).toHaveLength(0)
    const unknown=await f.projects.get('operation','prior-unknown')
    expect(await readiness(f.service,a)).toMatchObject({run:{state:'reconciliation_required'},queue:[{operationId:'blocked-queued-a'}]})
    f.setRuntime('ready');await f.service.resumeReadyQueues()
    await wait(()=>runtime.instances.flatMap(instance=>instance.calls).length===1)
    const call=runtime.instances[0]!.calls[0]!
    expect(call.text).toContain('B resumes after offline preparation');expect(call.inputId).toBe(safe!.value.inputId)
    expect((await f.projects.get('operation','blocked-queued-a'))!.value.phase).toBe('queued')
    expect(await f.projects.get('operation','prior-unknown')).toEqual(unknown)
    call.finish();await wait(async()=>(await f.projects.get('operation','safe-queued-b'))?.value.phase==='completed')
    expect(runtime.instances.flatMap(instance=>instance.calls)).toHaveLength(1)
  })

  it('clears empty model overrides consistently, preserves admitted A and B models, and freezes the inherited model for the next input',async()=>{
    const f=await setup(true,false),a=f.created.sessionId,b=f.other.sessionId,projectId=f.created.projectId
    // Empty selection never manufactures a default runtime binding.
    f.service.d.resolveModel=async settings=>{
      if(!['default','next'].includes(settings.modelId))throw new Error('Select an Agent model in Settings → Creative Assistant.')
      return {configurationFingerprint:`strict-${settings.modelId}`,binding:{providerId:`provider-${settings.modelId}`,modelId:settings.modelId,protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:4096,contextTokens:32000},transport:async()=>{throw new Error('No real model transport is authorized by this SQLite regression.')}}
    }
    const defaults=(await f.service.settings()).settings
    await f.service.request({type:'saveSettings',operationId:'normal-default',expectedRevision:0,settings:{...defaults,modelId:' default '}})
    expect((await f.service.settings()).settings.modelId).toBe('default')
    let project=await f.projects.requireProject(projectId)
    await f.service.request({type:'updateProject',operationId:'project-model',projectId,expectedRevision:project.revision,modelId:' next '})
    expect((await f.projects.requireProject(projectId)).value.modelId).toBe('next')
    let current=await f.projects.session(a)
    await f.service.request({type:'updateSession',operationId:'a-inherit-project',sessionId:a,expectedRevision:current.revision,modelId:''})
    expect((await readiness(f.service,a)).effectiveModel).toMatchObject({modelConfigId:'next',source:'project'})
    expect(((await f.service.request({type:'readiness',sessionId:a,modelId:' \t '})).result as CreativeReadiness).effectiveModel).toMatchObject({modelConfigId:'next',source:'project'})
    current=await f.projects.session(a)
    await f.service.request({type:'updateSession',operationId:'a-explicit-next',sessionId:a,expectedRevision:current.revision,modelId:' next '})
    const sibling=await f.projects.session(b)
    await f.service.request({type:'updateSession',operationId:'b-explicit-next',sessionId:b,expectedRevision:sibling.revision,modelId:'next'})
    await f.service.request({type:'send',operationId:'normal-running-a',sessionId:a,text:'Keep admitted A on its selected model.'})
    await f.service.request({type:'send',operationId:'normal-running-b',sessionId:b,text:'B keeps its independent selected model.'})
    await wait(()=>runtime.instances.flatMap(instance=>instance.calls).length===2)
    const originalA=(await f.projects.get('operation','normal-running-a'))!,originalB=(await f.projects.get('operation','normal-running-b'))!
    expect(originalA.value.frozenInput).toMatchObject({modelConfigId:'next',configurationFingerprint:'strict-next'})
    const ar=runtime.instances.find(instance=>instance.calls.some(call=>call.text.includes('Keep admitted A')))!,br=runtime.instances.find(instance=>instance.calls.some(call=>call.text.includes('B keeps')))!;expect(ar).not.toBe(br)
    project=await f.projects.requireProject(projectId)
    await f.service.request({type:'updateProject',operationId:'clear-project-override',projectId,expectedRevision:project.revision,modelId:' \t '})
    current=await f.projects.session(a)
    await f.service.request({type:'updateSession',operationId:'clear-a-override',sessionId:a,expectedRevision:current.revision,modelId:' \t '})
    expect((await f.projects.requireProject(projectId)).value.modelId).toBe('');expect((await f.projects.session(a)).value.modelId).toBe('')
    const inherited=await readiness(f.service,a)
    expect(inherited).toMatchObject({canSubmit:true,effectiveModel:{modelConfigId:'default',label:'default',source:'settings'},run:{state:'running',turnId:'normal-running-a'}})
    expect((await readiness(f.service,b)).effectiveModel).toMatchObject({modelConfigId:'next',source:'session'})
    expect((await f.projects.get('operation','normal-running-a'))!.value).toEqual(originalA.value)
    expect((await f.projects.get('operation','normal-running-b'))!.value).toEqual(originalB.value)
    expect(ar.stopped).toEqual([]);expect(br.stopped).toEqual([])
    await f.service.request({type:'send',operationId:'normal-next-a',sessionId:a,text:'The next A input inherits the actual default.'})
    expect((await f.projects.get('operation','normal-next-a'))!.value).toMatchObject({phase:'queued',frozenInput:{modelConfigId:'default',configurationFingerprint:'strict-default',settings:{modelId:'default'}}})
    ar.calls[0]!.finish();await wait(()=>runtime.instances.some(instance=>instance.modelId==='default'&&instance.calls.length===1))
    expect((await f.projects.get('operation','normal-running-b'))!.value.phase).toBe('running');expect(br.stopped).toEqual([])
    const next=runtime.instances.find(instance=>instance.modelId==='default')!;expect(next.calls[0]!.text).toContain('next A input')
    next.calls[0]!.finish();br.calls[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','normal-next-a'))!.value.phase==='completed'&&(await f.projects.get('operation','normal-running-b'))!.value.phase==='completed')
    expect((await f.projects.get('operation','normal-running-a'))!.value.frozenInput).toMatchObject({modelConfigId:'next',configurationFingerprint:'strict-next'})
    const saved=await f.service.settings()
    await f.service.request({type:'saveSettings',operationId:'clear-real-default',expectedRevision:saved.revision,settings:{...saved.settings,modelId:' \t '}})
    expect(await readiness(f.service,a)).toMatchObject({canSubmit:true,effectiveModel:{modelConfigId:'default',source:'settings'}})
    expect((await f.service.settings()).settings.modelId).toBe('')
    f.service.d.listModels=async()=>[]
    const missing=await readiness(f.service,a)
    expect(missing).toMatchObject({canSubmit:false,model:{state:'missing'}});expect(missing.effectiveModel).toBeUndefined()
    expect(missing.blockers.some(blocker=>blocker.code==='model_missing')).toBe(true)
    await expect(f.service.request({type:'send',operationId:'no-selected-model',sessionId:a,text:'Do not invent a model configuration.'})).rejects.toMatchObject({detail:{code:'model_missing'}})
    expect(await f.projects.get('operation','no-selected-model')).toBeUndefined()
    expect(runtime.instances.flatMap(instance=>instance.calls)).toHaveLength(3)
  })

  it('uses a compatible automatic choice for new turns and retains a temporarily unavailable preference',async()=>{
    const f = await setup(), sessionId = f.created.sessionId
    const original = f.service.d.listModels!
    f.service.d.listModels = async () => [
      {modelConfigId:'default',label:'Offline',providerLabel:'local',state:'unavailable'},
      {modelConfigId:'next',label:'Next',providerLabel:'local',state:'untested'},
    ]
    expect(await readiness(f.service,sessionId)).toMatchObject({effectiveModel:{modelConfigId:'next'}})
    await f.service.request({type:'send',operationId:'automatic-model',sessionId,text:'Local test'})
    await wait(()=>runtime.instances.some(instance=>instance.calls.length===1))
    expect((await f.projects.get('operation','automatic-model'))!.value.frozenInput).toMatchObject({modelConfigId:'next'})
    expect((await f.service.settings()).settings.modelId).toBe('default')
    f.service.d.listModels=original
    expect(await readiness(f.service,sessionId)).toMatchObject({effectiveModel:{modelConfigId:'default'}})
    runtime.instances[0]!.calls[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','automatic-model'))?.value.phase==='completed')
  })

  it('admits ordinary text in a new project with an explicit default model and no brief without enumerating unrelated attachments',async()=>{
    const f=await setup(true,false),settings=(await f.service.settings()).settings
    await f.service.request({type:'saveSettings',operationId:'explicit-default-model',expectedRevision:0,settings:{...settings,modelId:'next'}})
    f.setReferenceFailure();expect((await f.projects.requireProject(f.created.projectId)).value.brief).toBeFalsy()
    expect((await f.service.request({type:'send',operationId:'ordinary-without-attachments',sessionId:f.created.sessionId,text:'Just discuss the idea'})).result).toMatchObject({accepted:true})
    await wait(()=>runtime.instances.flatMap(runtime=>runtime.calls).length===1)
    expect(runtime.instances[0]!.modelId).toBe('next');expect(f.getReferenceRequests()).toBe(0)
    runtime.instances[0]!.calls[0]!.finish();await wait(async()=>(await f.projects.get('operation','ordinary-without-attachments'))?.value.phase==='completed')
  })
  it('reads readiness without model submissions, distinguishes environment faults, and retains an unaccepted draft',async()=>{
    const f=await setup(),s=await f.projects.session(f.created.sessionId)
    await f.projects.saveDraft({operationId:'draft',sessionId:s.id,expectedRevision:s.revision,draft:'保留中文草稿'})
    for(const [state,code]of [['missing','runtime_missing'],['corrupt','runtime_corrupt']] as const){
      f.setRuntime(state);const status=await readiness(f.service,s.id);expect(status.canSubmit).toBe(false);expect(status.blockers[0]).toMatchObject({code,scope:'runtime',action:'install_runtime'})
      await expect(f.service.request({type:'send',operationId:`send-${state}`,sessionId:s.id,text:'保留中文草稿'})).rejects.toThrow(/environment/)
      expect((await f.projects.session(s.id)).value.draft).toBe('保留中文草稿');expect(await f.projects.get('operation',`send-${state}`)).toBeUndefined()
    }
    f.setRuntime('ready');f.setCapable(false);expect((await readiness(f.service,s.id)).model.state).toBe('untested')
    expect(f.getModelRequests()).toBe(0);expect(runtime.instances).toHaveLength(0)
  })

  it('admits a natural language generation request without a separate paid tool probe', async () => {
    const f = await setup(), sessionId = f.created.sessionId
    f.setCapable(false)
    expect(await readiness(f.service, sessionId)).toMatchObject({ model: { state: 'untested' }, canSubmit: true, controls: { canStart: true } })
    expect(f.getModelRequests()).toBe(0)
    const text = '我需要一张猫猫头像图'
    const response = await f.service.request({ type: 'send', operationId: 'cat-avatar', sessionId, text, productionMode: 'generation' })
    expect(response.result).toMatchObject({ accepted: true })
    await wait(() => runtime.instances.some(r => r.calls.some(call => call.text.includes(text) && call.text.includes('harness_delegate'))))
    expect((await f.projects.get('operation', 'cat-avatar'))?.value.frozenInput).toMatchObject({ nativeModelBinding: { toolCallingVerified: false } })
    await f.service.request({ type: 'control', operationId: 'stop-cat', projectId: f.created.projectId, scope: 'session', sessionId, action: 'stop' })
  })

  it('freezes each admitted model/reference, queues edits durably, and stops A without aborting B',async()=>{
    const f=await setup(),a=f.created.sessionId,b=f.other.sessionId
    const first={type:'send' as const,operationId:'input-a',sessionId:a,text:'Discuss this idea',context:[{kind:'object' as const,objectKind:'animation',id:'animation-reference',revision:3}]}
    expect((await f.service.request(first)).result).toMatchObject({accepted:true,turnId:'input-a'})
    await f.service.request({type:'send',operationId:'input-b',sessionId:b,text:'Independent discussion'})
    await wait(()=>runtime.instances.reduce((n,r)=>n+r.calls.length,0)===2)
    const ar=runtime.instances.find(r=>r.calls.some(c=>c.text.includes('Discuss this idea')))!,br=runtime.instances.find(r=>r.calls.some(c=>c.text.includes('Independent discussion')))!
    expect(ar).not.toBe(br)
    expect(ar.calls[0]!.text).not.toContain('delegate two workers');expect(ar.calls[0]!.text).not.toContain('Preferred host:')
    const current=await f.projects.session(a)
    await f.service.request({type:'updateSession',operationId:'new-model-a',sessionId:a,expectedRevision:current.revision,modelId:'next'})
    await f.service.request({type:'send',operationId:'queued-a',sessionId:a,text:'Next model request'})
    const queued=(await f.service.request({type:'inputQueue',sessionId:a})).result as {operationId:string;revision:number;text:string}[]
    expect(queued).toHaveLength(1);expect((await f.projects.get('operation','queued-a'))!.value.frozenInput).toMatchObject({modelConfigId:'next',configurationFingerprint:'model-next'})
    await f.service.request({type:'updateQueuedInput',operationId:'edit-queued',sessionId:a,inputOperationId:'queued-a',expectedRevision:queued[0]!.revision,text:'Edited next model request'})
    expect((await f.projects.session(a)).value.messages.find(message=>message.id==='user-queued-a')).toMatchObject({text:'Edited next model request',parts:[{type:'text',text:'Edited next model request'}],turnId:'queued-a'})
    await f.service.request({type:'control',operationId:'stop-only-a',projectId:f.created.projectId,scope:'session',sessionId:a,action:'stop'})
    expect(ar.stopped).toEqual([ar.calls[0]!.sessionId]);expect(br.stopped).toEqual([])
    await wait(async()=>(await f.projects.get('operation','input-a'))?.value.phase==='cancelled')
    expect((await f.projects.get('operation','input-b'))!.value.phase).toBe('running')
    expect(await readiness(f.service,a)).toMatchObject({run:{state:'paused'},queue:[],withdrawnInputs:[{operationId:'queued-a',text:'Edited next model request',state:'withdrawn',withdrawalReason:'session_stop'}]})
    const originalQueued=(await f.projects.get('operation','queued-a'))!
    expect(originalQueued.value).toMatchObject({phase:'cancelled',withdrawnBeforeStart:true,frozenInput:{modelConfigId:'next'}})
    await f.service.request({type:'control',operationId:'resume-only-a',projectId:f.created.projectId,scope:'session',sessionId:a,action:'resume'})
    await new Promise(resolve=>setTimeout(resolve,30));expect(runtime.instances.flatMap(r=>r.calls)).toHaveLength(2)
    expect((await readiness(f.service,a)).run.state).toBe('idle')
    const recoverySession=await f.projects.session(a)
    await f.service.request({type:'restoreQueuedDraft',operationId:'recover-withdrawn-a',sessionId:a,inputOperationId:'queued-a',expectedSessionRevision:recoverySession.revision,expectedInputRevision:originalQueued.revision})
    const recovered=await f.projects.session(a)
    expect(recovered.value.draft).toBe('Edited next model request');expect(runtime.instances.flatMap(r=>r.calls)).toHaveLength(2)
    expect((await f.projects.get('operation','queued-a'))!.value).toMatchObject({phase:'cancelled',inputId:originalQueued.value.inputId,frozenInput:originalQueued.value.frozenInput})
    await f.service.request({type:'send',operationId:'new-recovered-a',sessionId:a,text:recovered.value.draft,context:recovered.value.draftContext??[]})
    await wait(()=>runtime.instances.some(r=>r.modelId==='next'&&r.calls.some(c=>c.text.includes('Edited next model request'))))
    const next=runtime.instances.find(r=>r.modelId==='next')!;next.calls[0]!.finish();br.calls[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','input-b'))?.value.phase==='completed'&&(await f.projects.get('operation','new-recovered-a'))?.value.phase==='completed')
    expect((await f.projects.get('operation','queued-a'))!.value.phase).toBe('cancelled')
    expect((await f.projects.get('operation','input-a'))!.value.frozenInput).toMatchObject({modelConfigId:'default',configurationFingerprint:'model-default'})
    const answers=(await f.projects.session(a)).value.messages.filter(m=>m.role==='assistant')
    expect(answers.map(m=>m.text)).toEqual(['Reply from default','Reply from next']);expect(new Set(answers.map(m=>m.id)).size).toBe(2)
    await f.service.request(first)
    expect(runtime.instances.flatMap(r=>r.calls)).toHaveLength(3)
    const events=(await f.service.request({type:'conversationEvents',sessionId:a,afterSequence:0})).result as {events:{sessionId:string;turnId:string;type:string}[]}
    expect(events.events.length).toBeGreaterThan(0);expect(events.events.every(e=>e.sessionId===a&&e.turnId!=='input-b')).toBe(true)
  })

  it('pauses A with its original durable queue intact until explicit resume, without changing B',async()=>{
    const f=await setup(),a=f.created.sessionId,b=f.other.sessionId,projectId=f.created.projectId
    await f.service.request({type:'send',operationId:'pause-active-a',sessionId:a,text:'A running input'})
    await f.service.request({type:'send',operationId:'pause-active-b',sessionId:b,text:'B running input'})
    await wait(()=>runtime.instances.flatMap(r=>r.calls).length===2)
    await f.service.request({type:'send',operationId:'pause-pending-a',sessionId:a,text:'Preserve this pending A input'})
    const pending=(await f.projects.get('operation','pause-pending-a'))!
    await f.service.request({type:'control',operationId:'pause-just-a',projectId,scope:'session',sessionId:a,action:'pause'})
    await wait(async()=>(await f.projects.get('operation','pause-active-a'))?.value.phase==='cancelled')
    expect((await f.projects.get('operation','pause-pending-a'))!.value).toEqual(pending.value)
    expect(await readiness(f.service,a)).toMatchObject({run:{state:'paused'},queue:[{operationId:pending.id,state:'queued'}],withdrawnInputs:[]})
    expect((await f.projects.get('operation','pause-active-b'))!.value.phase).toBe('running')
    expect((await f.projects.session(b)).value.paused).not.toBe(true)
    await f.service.request({type:'control',operationId:'resume-preserved-a',projectId,scope:'session',sessionId:a,action:'resume'})
    await wait(()=>runtime.instances.flatMap(r=>r.calls).some(call=>call.text.includes('Preserve this pending A input')))
    expect((await f.projects.get('operation','pause-pending-a'))!.value.inputId).toBe(pending.value.inputId)
    for(const value of runtime.instances)for(const call of value.calls)call.finish()
    await wait(async()=>(await f.projects.get('operation','pause-pending-a'))?.value.phase==='completed')
  })

  it('withdraws a queued input during model preflight before any runtime/model dispatch',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId,original=f.service.d.resolveModel
    let entered=false,release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    f.service.d.resolveModel=async settings=>{const input=await f.projects.get('operation','stop-preflight');if(input?.value.phase==='queued'&&!entered){entered=true;await held}return original(settings)}
    await f.service.request({type:'send',operationId:'stop-preflight',sessionId,text:'This must never start after stop'})
    await wait(()=>entered)
    await f.service.request({type:'control',operationId:'stop-during-preflight',projectId,scope:'session',sessionId,action:'stop'})
    expect((await f.projects.get('operation','stop-preflight'))!.value).toMatchObject({phase:'cancelled',withdrawnBeforeStart:true})
    release();await new Promise(resolve=>setTimeout(resolve,50))
    expect(runtime.instances.flatMap(r=>r.calls)).toHaveLength(0)
    expect((await f.projects.get('operation','stop-preflight'))!.value.phase).toBe('cancelled')
    expect(await f.service.gates.list(projectId)).toEqual([])
    expect(await readiness(f.service,sessionId)).toMatchObject({queue:[],withdrawnInputs:[{operationId:'stop-preflight'}]})
  })

  it('revalidates current references and freezes the newly selected model only on explicit resubmission of a recovered draft',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId,reference={kind:'object' as const,objectKind:'animation',id:'animation-reference',revision:3}
    await f.service.request({type:'send',operationId:'reference-active',sessionId,text:'Hold while a reference input queues'})
    await wait(()=>runtime.instances.flatMap(r=>r.calls).length===1)
    await f.service.request({type:'send',operationId:'reference-pending',sessionId,text:'Use the saved animation',context:[reference]})
    await f.service.request({type:'control',operationId:'reference-stop',projectId,scope:'session',sessionId,action:'stop'})
    await wait(async()=>(await f.projects.get('operation','reference-active'))?.value.phase==='cancelled')
    const old=(await f.projects.get('operation','reference-pending'))!
    let session=await f.projects.session(sessionId)
    await f.service.request({type:'updateSession',operationId:'reference-next-model',sessionId,expectedRevision:session.revision,modelId:'next'})
    session=await f.projects.session(sessionId)
    await f.service.request({type:'restoreQueuedDraft',operationId:'reference-recover',sessionId,inputOperationId:old.id,expectedSessionRevision:session.revision,expectedInputRevision:old.revision})
    await f.service.request({type:'control',operationId:'reference-resume',projectId,scope:'session',sessionId,action:'resume'})
    f.service.d.inputReferences=async()=>[]
    await expect(f.service.request({type:'send',operationId:'reference-permission-revoked',sessionId,text:'Use the saved animation',context:[reference]})).rejects.toThrow('reference')
    f.service.d.inputReferences=async()=>[{...reference,revision:4}]
    await expect(f.service.request({type:'send',operationId:'reference-stale-version',sessionId,text:'Use the saved animation',context:[reference]})).rejects.toThrow('reference')
    expect((await f.projects.session(sessionId)).value.draft).toBe('Use the saved animation')
    expect(await f.projects.get('operation','reference-permission-revoked')).toBeUndefined();expect(await f.projects.get('operation','reference-stale-version')).toBeUndefined()
    await f.service.request({type:'send',operationId:'reference-new-turn',sessionId,text:'Use the saved animation',context:[{...reference,revision:4}]})
    await wait(()=>runtime.instances.some(r=>r.modelId==='next'&&r.calls.length===1))
    expect((await f.projects.get('operation','reference-new-turn'))!.value).toMatchObject({context:[{revision:4}],frozenInput:{modelConfigId:'next',configurationFingerprint:'model-next',permissions:{projectId,context:[{revision:4}]}}})
    expect((await f.projects.get('operation',old.id))!.value).toMatchObject({phase:'cancelled',context:[reference],inputId:old.value.inputId,frozenInput:old.value.frozenInput})
    runtime.instances.find(r=>r.modelId==='next')!.calls[0]!.finish()
    await wait(async()=>(await f.projects.get('operation','reference-new-turn'))?.value.phase==='completed')
  })

  it('finishes persisted stop withdrawal during initialization without starting a runtime or replaying an unknown turn',async()=>{
    const f=await setup(false),sessionId=f.created.sessionId,projectId=f.created.projectId,session=await f.projects.session(sessionId)
    await f.projects.commit('interrupted-stop-seed',{},[{kind:'session',id:sessionId,projectId,expectedRevision:session.revision,value:{...session.value,paused:true,queueStopPending:'interrupted-stop'}},{kind:'operation',id:'interrupted-stop-pending',projectId,expectedRevision:0,value:{phase:'queued',sessionId,inputId:'msg_pending_stop',text:'Keep this recoverable'}},{kind:'operation',id:'interrupted-stop-unknown',projectId,expectedRevision:0,value:{phase:'reconciliation_required',sessionId,inputId:'msg_unknown_stop',text:'Never replay this'}}],null)
    await f.service.initialize()
    expect(await readiness(f.service,sessionId)).toMatchObject({run:{state:'reconciliation_required'},queue:[],withdrawnInputs:[{operationId:'interrupted-stop-pending',state:'withdrawn'}]})
    expect((await f.projects.get('operation','interrupted-stop-unknown'))!.value.phase).toBe('reconciliation_required')
    expect(runtime.instances).toHaveLength(0);expect(f.getModelRequests()).toBe(0)
  })

  it('rejects stale and unauthorized explicit references without accepting or clearing the draft',async()=>{
    const f=await setup(),s=await f.projects.session(f.created.sessionId)
    await f.projects.saveDraft({operationId:'draft-ref',sessionId:s.id,expectedRevision:s.revision,draft:'Use this reference'})
    for(const ref of [{kind:'object' as const,objectKind:'animation',id:'animation-reference',revision:2},{kind:'extension' as const,id:'not-authorized',revision:1,version:'1',contentHash:'abc'}]){
      await expect(f.service.request({type:'send',operationId:`invalid-${ref.id}`,sessionId:s.id,text:'Use this reference',context:[ref]})).rejects.toThrow('reference')
      expect((await f.projects.session(s.id)).value.draft).toBe('Use this reference')
    }
    expect(runtime.instances).toHaveLength(0)
  })

  it('preserves restart FIFO entries and never automatically resubmits a running or unknown input',async()=>{
    const f=await setup(false),sessionId=f.created.sessionId,projectId=f.created.projectId
    const [queued]=await admitQueued(f,[{operationId:'restart-queue',sessionId,text:'Never started FIFO entry'}])
    await f.projects.commit('seed-restart',{},[
      {kind:'operation',id:'restart-unknown',projectId,expectedRevision:0,value:{phase:'running',sessionId,inputId:'msg_lost',text:'Unknown prior turn'}},
    ],null)
    await f.service.initialize()
    expect((await f.projects.get('operation','restart-unknown'))!.value.phase).toBe('reconciliation_required')
    expect((await readiness(f.service,sessionId)).canSubmit).toBe(false)
    expect((await f.service.request({type:'inputQueue',sessionId})).result).toMatchObject([{operationId:'restart-queue',text:'Never started FIFO entry'}])
    expect(runtime.instances).toHaveLength(0)
    const gate=(await f.service.gates.list(projectId))[0]!
    await f.service.request({type:'resolveEffectGate',operationId:'human-review',projectId,gateId:gate.id,expectedRevision:gate.revision,reason:'Verified saved objects; allow new work without repeating prior input.'})
    expect((await readiness(f.service,sessionId)).canSubmit).toBe(true)
    await f.service.request({type:'control',operationId:'resume-queue',projectId,scope:'session',sessionId,action:'resume'})
    await wait(()=>runtime.instances.flatMap(r=>r.calls).length===1)
    const resumed=runtime.instances.flatMap(value=>value.calls)[0]!
    expect(resumed.inputId).toBe(queued!.value.inputId)
    resumed.finish();await wait(async()=>(await f.projects.get('operation','restart-queue'))?.value.phase==='completed')
    expect((await f.projects.get('operation','restart-unknown'))!.value.phase).toBe('reconciliation_required')
  })

  it('persists a monotonic FIFO identity when admissions share a clock tick',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,now=vi.spyOn(Date,'now').mockReturnValue(1000)
    try{
      await f.service.request({type:'send',operationId:'first-turn',sessionId,text:'First input'})
      await wait(()=>runtime.instances.flatMap(runtime=>runtime.calls).length===1)
      await f.service.request({type:'send',operationId:'z-second-turn',sessionId,text:'Second input'})
      await f.service.request({type:'send',operationId:'a-third-turn',sessionId,text:'Third input'})
      const first=await f.projects.get('operation','first-turn'),second=await f.projects.get('operation','z-second-turn'),third=await f.projects.get('operation','a-third-turn')
      expect(Number(first!.value.queueOrder)).toBeLessThan(Number(second!.value.queueOrder));expect(Number(second!.value.queueOrder)).toBeLessThan(Number(third!.value.queueOrder))
      expect((await f.service.request({type:'inputQueue',sessionId})).result).toMatchObject([{operationId:'z-second-turn'},{operationId:'a-third-turn'}])
      runtime.instances[0]!.calls[0]!.finish();await wait(()=>runtime.instances[0]!.calls.length===2);expect(runtime.instances[0]!.calls[1]!.text).toContain('Second input')
      runtime.instances[0]!.calls[1]!.finish();await wait(()=>runtime.instances[0]!.calls.length===3);expect(runtime.instances[0]!.calls[2]!.text).toContain('Third input')
      runtime.instances[0]!.calls[2]!.finish();await wait(async()=>(await f.projects.get('operation','a-third-turn'))?.value.phase==='completed')
    }finally{now.mockRestore()}
  })

  it('pages only safe conversation projections and publishes tool summaries bound to the current turn',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId
    for(let n=0;n<205;n++)await f.projects.commit(`private-diagnostic-${n}`,{n},[],null,{projectId,sessionId,type:'runtime_activity',data:{payload:'private runtime data'}})
    await f.projects.commit('visible-projection',{},[],null,{projectId,sessionId,type:'conversation_projection',data:{type:'assistant_text',turnId:'saved-turn',messageId:'saved-answer',text:'Visible answer'}})
    const page=(await f.service.request({type:'conversationEvents',sessionId,limit:1})).result as {events:{text?:string}[]}
    expect(page.events).toMatchObject([{text:'Visible answer'}]);expect(JSON.stringify(page)).not.toContain('private runtime data')
    await f.service.request({type:'send',operationId:'summary-turn',sessionId,text:'Read this project'})
    await wait(()=>runtime.instances.flatMap(runtime=>runtime.calls).length===1)
    const internal=f.service as unknown as {projectRuntimes(projectId:string,sessionId:string):Promise<unknown[]>;executeAdmitted(projectId:string,context:unknown,invocation:{sessionId:string;messageId:string;callId:string;toolName:string;args:unknown},signal:AbortSignal):Promise<unknown>}
    const context=(await internal.projectRuntimes(projectId,sessionId))[0]!
    await internal.executeAdmitted(projectId,context,{sessionId:runtime.instances[0]!.calls[0]!.sessionId,messageId:'model-message',callId:'tool-call',toolName:'project_context',args:{}},new AbortController().signal)
    const projected=(await f.service.request({type:'conversationEvents',sessionId})).result as {events:{type:string;turnId:string;partId?:string;messageZh?:string;messageEn?:string;state?:string}[]}
    const summaries=projected.events.filter(event=>event.type==='tool_summary')
    expect(summaries).toHaveLength(2);expect(summaries.every(event=>event.turnId==='summary-turn'&&event.messageZh&&event.messageEn)).toBe(true);expect(summaries[0]!.partId).toBe(summaries[1]!.partId);expect(summaries[1]!.state).toBe('completed')
    runtime.instances[0]!.calls[0]!.finish();await wait(async()=>(await f.projects.get('operation','summary-turn'))?.value.phase==='completed')
  })

  it('combines the real recent message page with historical replay without appending old answers and retains finals after snapshot read',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId
    const append=async(index:number)=>{
      const turnId=`page-turn-${index}`
      await f.projects.appendMessage(sessionId,{id:`page-user-${index}`,turnId,role:'user',text:`Input ${index}`},`${turnId}:user`)
      await f.projects.appendMessage(sessionId,{id:`page-answer-${index}`,turnId,role:'assistant',text:`Durable answer ${index}`},`${turnId}:answer`)
      await f.projects.commit(`${turnId}:projection`,{},[],null,{projectId,sessionId,type:'conversation_projection',data:{type:'assistant_text',turnId,messageId:`page-answer-${index}`,text:`Durable answer ${index}`,final:true}})
    }
    for(let index=0;index<50;index++)await append(index)
    const initial=(await f.projects.snapshot(projectId)).sessions.find(session=>session.id===sessionId)!
    const replay=(await f.service.request({type:'conversationEvents',sessionId,afterSequence:0,limit:200})).result as {events:CreativeConversationEvent[];lastSequence:number}
    // A durable page retires the streamed payload. Its first sequence may
    // remain as position evidence, but can never revive text beyond that page.
    const formerlyLive=[replay.events.find(event=>event.messageId==='page-answer-0')!]
    const retired=retainCreativeTransientEvents(formerlyLive,initial.value.messages)
    expect(retired).toEqual([{projectId,sessionId,turnId:'page-turn-0',sequence:formerlyLive[0]!.sequence,type:'assistant_text',messageId:'page-answer-0',messageWindow:'history'}])
    for(const event of retired){expect(event).not.toHaveProperty('text');expect(event).not.toHaveProperty('final');expect(event).not.toHaveProperty('targetRefs')}
    expect(projectCreativeMessages(initial.value.messages,retired,sessionId)).toEqual(initial.value.messages)
    for(let index=50;index<54;index++)await append(index)
    const snapshot=(await f.projects.snapshot(projectId)).sessions.find(session=>session.id===sessionId)!
    expect(snapshot.value.messageCount).toBe(108);expect(snapshot.value.messages).toHaveLength(100)
    const rawBefore=await f.projects.store.workbench({type:'creativeEvents',input:{projectId,sessionId,eventType:'conversation_projection',afterSequence:0,limit:200}})
    const page=(await f.service.request({type:'conversationEvents',sessionId,afterSequence:0,limit:200})).result as {events:CreativeConversationEvent[];lastSequence:number}
    expect(page.events.filter(event=>event.messageWindow==='history').map(event=>event.messageId)).toEqual(['page-answer-0','page-answer-1','page-answer-2','page-answer-3'])
    expect(projectCreativeMessages(snapshot.value.messages,page.events,sessionId)).toEqual(snapshot.value.messages)
    expect(projectCreativeMessages(snapshot.value.messages,retired,sessionId)).toHaveLength(100)
    const earlier=await f.projects.sessionMessages({sessionId,beforeId:snapshot.value.messages[0]!.id,limit:100})
    expect(earlier.items).toHaveLength(8)
    const loaded=projectCreativeMessages([...earlier.items,...snapshot.value.messages],page.events,sessionId)
    expect(loaded).toHaveLength(108);expect(loaded[1]).toMatchObject({id:'page-answer-0',text:'Durable answer 0'})
    // The next final may become durable between reading the snapshot and
    // subscribing at cursor zero. It is current, so it remains visible.
    await append(54)
    const raced=(await f.service.request({type:'conversationEvents',sessionId,afterSequence:0,limit:200})).result as {events:CreativeConversationEvent[];lastSequence:number}
    expect(raced.events.find(event=>event.messageId==='page-answer-54')?.messageWindow).toBeUndefined()
    const visible=projectCreativeMessages(snapshot.value.messages,raced.events,sessionId)
    expect(visible).toHaveLength(101);expect(visible.at(-1)).toMatchObject({id:'page-answer-54',text:'Durable answer 54',turnId:'page-turn-54'})
    const after=(await f.projects.snapshot(projectId)).sessions.find(session=>session.id===sessionId)!
    const transient=retainCreativeTransientEvents(raced.events,snapshot.value.messages)
    expect(transient.filter(event=>event.messageWindow!=='history').map(event=>event.messageId)).toEqual(['page-answer-54'])
    const settled=retainCreativeTransientEvents(transient,after.value.messages)
    expect(settled.length).toBeGreaterThan(0)
    for(const event of settled){expect(event.messageWindow).toBe('history');expect(event).not.toHaveProperty('text');expect(event).not.toHaveProperty('final');expect(event).not.toHaveProperty('targetRefs')}
    expect(projectCreativeMessages(after.value.messages,settled,sessionId)).toEqual(after.value.messages)
    expect(projectCreativeMessages(after.value.messages,raced.events,sessionId)).toEqual(after.value.messages)
    const rawAfter=await f.projects.store.workbench({type:'creativeEvents',input:{projectId,sessionId,eventType:'conversation_projection',afterSequence:0,limit:200}})
    expect(rawAfter.slice(0,rawBefore.length)).toEqual(rawBefore)
    expect(rawAfter.every(event=>!Object.hasOwn(event.data as object,'messageWindow'))).toBe(true)
    expect(page.lastSequence).toBe(rawBefore.at(-1)!.sequence)
    expect(((await f.service.request({type:'conversationEvents',sessionId:f.other.sessionId,afterSequence:0})).result as {events:unknown[]}).events).toEqual([])
  })

  it('projects exact native tool receipt targets and versions without exposing runtime arguments or crossing sessions',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId
    await f.service.request({type:'send',operationId:'native-summary-turn',sessionId,text:'Save the actual script'})
    await wait(()=>runtime.instances.flatMap(runtime=>runtime.calls).length===1)
    const internal=f.service as unknown as {projectRuntimes(projectId:string,sessionId:string):Promise<unknown[]>;executeAdmitted(projectId:string,context:unknown,invocation:{sessionId:string;messageId:string;callId:string;toolName:string;args:unknown},signal:AbortSignal):Promise<unknown>}
    const context=(await internal.projectRuntimes(projectId,sessionId))[0]!
    await internal.executeAdmitted(projectId,context,{sessionId:runtime.instances[0]!.calls[0]!.sessionId,messageId:'native-message',callId:'native-save',toolName:'project_document',args:{documentId:'summary-native-document',expectedRevision:0,title:'Real saved script',text:'Private creative body belongs in the document, never the execution summary.'}},new AbortController().signal)
    const projected=(await f.service.request({type:'conversationEvents',sessionId})).result as {events:{type:string;turnId:string;sessionId:string;targetRefs?:unknown[]}[]}
    const summaries=projected.events.filter(event=>event.type==='tool_summary')
    expect(summaries).toHaveLength(2)
    expect(summaries[0]!.targetRefs).toBeUndefined()
    expect(summaries[1]).toMatchObject({turnId:'native-summary-turn',sessionId,targetRefs:[{kind:'document',id:'summary-native-document',revision:1}]})
    expect(JSON.stringify(summaries)).not.toContain('Private creative body')
    const sibling=(await f.service.request({type:'conversationEvents',sessionId:f.other.sessionId})).result
    expect(JSON.stringify(sibling)).not.toContain('summary-native-document')
    expect((await f.projects.get('document','summary-native-document'))?.revision).toBe(1)
    runtime.instances[0]!.calls[0]!.finish();await wait(async()=>(await f.projects.get('operation','native-summary-turn'))?.value.phase==='completed')
  })

  it('limits exhausted observation loss to its owning session while the sibling session keeps its write authority',async()=>{
    const f=await setup(),other=await f.projects.session(f.other.sessionId)
    await f.service.request({type:'updateSession',operationId:'different-sibling-model',sessionId:other.id,expectedRevision:other.revision,modelId:'next'})
    runtime.failObservationModel='default'
    await f.service.request({type:'send',operationId:'offline-observation-a',sessionId:f.created.sessionId,text:'A observation fails'})
    await f.service.request({type:'send',operationId:'online-observation-b',sessionId:f.other.sessionId,text:'B remains active'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===2)
    await vi.waitFor(async()=>expect((await f.service.gates.list(f.created.projectId)).length).toBeGreaterThan(0),{timeout:4000,interval:10})
    const gates=await f.service.gates.list(f.created.projectId)
    expect(gates.every(gate=>gate.value.level==='session'&&gate.value.targetId===f.created.sessionId)).toBe(true)
    await expect(f.service.gates.assertAllowed({projectId:f.created.projectId,sessionId:f.other.sessionId,operationId:'sibling-authority-after-disconnect'},'write')).resolves.toBeUndefined()
    expect((await f.projects.get('operation','online-observation-b'))?.value.phase).toBe('running')
    expect(runtime.instances.find(value=>value.modelId==='next')!.stopped).toEqual([])
  })
  it('calibrates reconnected runtime messages by persisted input identity without completing unknown execution or crossing turns',async()=>{
    const f=await setup(),sessionId=f.created.sessionId
    await f.service.request({type:'send',operationId:'reconnect-first',sessionId,text:'First exact input'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===1)
    runtime.instances[0]!.calls[0]!.finish();await wait(async()=>(await f.projects.get('operation','reconnect-first'))?.value.phase==='completed')
    await f.service.request({type:'send',operationId:'reconnect-second',sessionId,text:'Second exact input'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===2)
    const first=await f.projects.get('operation','reconnect-first'),second=await f.projects.get('operation','reconnect-second')
    await f.projects.commit('seed-reconnect-unknown',{},[{kind:'operation',id:second!.id,projectId:f.created.projectId,expectedRevision:second!.revision,value:{...second!.value,phase:'reconciliation_required'}}],null)
    await f.service.gates.recordUnknown({scope:{projectId:f.created.projectId,sessionId,operationId:second!.id},tool:'primary_input',reason:'runtime_interrupted'})
    const context=await [...(f.service as unknown as {runtimes:Map<string,Promise<unknown>>}).runtimes.values()][0]!
    ;(runtime.instances[0] as unknown as {messages:()=>Promise<readonly RuntimeMessage[]>}).messages=async()=>[
      {id:String(first!.value.inputId),role:'user',parts:[]},{id:'reconnected_old_answer',parentId:String(first!.value.inputId),role:'assistant',parts:[{id:'old_part',type:'text',text:'Old turn recovered'}],completed:true},
      {id:String(second!.value.inputId),role:'user',parts:[]},{id:'reconnected_current_answer',parentId:String(second!.value.inputId),role:'assistant',parts:[{id:'current_part',type:'text',text:'Current terminal body'}],completed:true},
      {id:'foreign_unmapped_input',role:'user',parts:[]},{id:'untrusted_answer',parentId:'foreign_unmapped_input',role:'assistant',parts:[{type:'text',text:'MUST NOT PROJECT'}],completed:true},
    ]
    await (f.service as unknown as {reconcileRuntimeConversation(context:unknown):Promise<void>}).reconcileRuntimeConversation(context)
    await (f.service as unknown as {acceptRuntimeConversationEvent(context:unknown,event:unknown,reconnected:boolean):Promise<void>}).acceptRuntimeConversationEvent(context,{type:'session.next.text.delta',sessionId:String(second!.value.runtimeSessionId),payload:{id:'unowned_replay_event',properties:{sessionID:second!.value.runtimeSessionId,assistantMessageID:'unowned_old_message',textID:'unowned_part',delta:'UNOWNED REPLAY MUST NOT PROJECT'}},reconciliationRequired:false},true)
    const page=(await f.service.request({type:'conversationEvents',sessionId,limit:200})).result as {events:{turnId:string;messageId?:string;text?:string}[]}
    expect(page.events.find(event=>event.messageId==='reconnected_old_answer')).toMatchObject({turnId:first!.id,text:'Old turn recovered'})
    expect(page.events.find(event=>event.messageId==='reconnected_current_answer')).toMatchObject({turnId:second!.id,text:'Current terminal body'})
    expect(JSON.stringify(page.events)).not.toContain('MUST NOT PROJECT')
    expect((await f.projects.get('operation',second!.id))?.value.phase).toBe('reconciliation_required')
    expect((await f.service.gates.list(f.created.projectId)).some(gate=>gate.value.active)).toBe(true)
    expect(runtime.instances.flatMap(value=>value.calls)).toHaveLength(2)
    expect(((await f.service.request({type:'conversationEvents',sessionId:f.other.sessionId,limit:200})).result as {events:unknown[]}).events).toEqual([])
  })
  it('attaches real document and native task receipts only to their owning answer and turn',async()=>{
    const f=await setup(),a=f.created.sessionId,b=f.other.sessionId,projectId=f.created.projectId
    await f.service.request({type:'send',operationId:'result-a1',sessionId:a,text:'Create my document and Canvas'})
    await f.service.request({type:'send',operationId:'result-b',sessionId:b,text:'Create an independent document'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===2)
    const internal=f.service as unknown as {projectRuntimes(projectId:string,sessionId:string):Promise<unknown[]>;executeAdmitted(projectId:string,context:unknown,invocation:{sessionId:string;messageId:string;callId:string;toolName:string;args:unknown},signal:AbortSignal):Promise<{targetRefs:readonly {kind:string;id:string;revision?:number}[]}>}
    const contextA=(await internal.projectRuntimes(projectId,a))[0]!,contextB=(await internal.projectRuntimes(projectId,b))[0]!
    const callA=runtime.instances.flatMap(value=>value.calls).find(call=>call.text.includes('Create my document'))!,callB=runtime.instances.flatMap(value=>value.calls).find(call=>call.text.includes('Create an independent'))!
    const execute=(context:unknown,sessionId:string,callId:string,toolName:string,args:unknown)=>internal.executeAdmitted(projectId,context,{sessionId,messageId:'model-'+callId,callId,toolName,args},new AbortController().signal)
    const documentA=await execute(contextA,callA.sessionId,'document-a','project_document',{title:'A script',text:'A real persisted script',expectedRevision:0})
    const canvasA=await execute(contextA,callA.sessionId,'canvas-a','project_create_task',{title:'A real native Canvas',kind:'canvas'})
    const documentB=await execute(contextB,callB.sessionId,'document-b','project_document',{title:'B script',text:'Other conversation',expectedRevision:0})
    await execute(contextA,callA.sessionId,'read-a','project_context',{})
    callA.finish();callB.finish()
    await wait(async()=>(await f.projects.get('operation','result-a1'))?.value.phase==='completed'&&(await f.projects.get('operation','result-b'))?.value.phase==='completed')
    const answerA=(await f.projects.session(a)).value.messages.find(message=>message.role==='assistant'&&message.turnId==='result-a1')!
    expect(answerA.refs).toEqual(expect.arrayContaining([...documentA.targetRefs,...canvasA.targetRefs]));expect(answerA.refs).toHaveLength(2)
    expect(await f.projects.get('document',documentA.targetRefs[0]!.id)).toMatchObject({revision:1,value:{text:'A real persisted script'}})
    expect((await f.projects.list('task',projectId)).some(task=>task.value.workspaceItemId===canvasA.targetRefs[0]!.id)).toBe(true)
    expect((await f.projects.session(b)).value.messages.find(message=>message.role==='assistant')?.refs).toEqual(documentB.targetRefs)
    expect(answerA.refs?.some(ref=>ref.id===documentB.targetRefs[0]!.id)).toBe(false)
    await f.service.request({type:'send',operationId:'result-a2',sessionId:a,text:'Just read existing context'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===3)
    const next=runtime.instances.flatMap(value=>value.calls).find(call=>call.text.includes('Just read existing context'))!
    await execute(contextA,next.sessionId,'read-next','project_context',{})
    // Replayed prior tool calls retain their original invocation/turn and cannot
    // promote an old object into this new answer.
    await execute(contextA,callA.sessionId,'document-a','project_document',{title:'A script',text:'A real persisted script',expectedRevision:0})
    next.finish();await wait(async()=>(await f.projects.get('operation','result-a2'))?.value.phase==='completed')
    expect((await f.projects.session(a)).value.messages.find(message=>message.role==='assistant'&&message.turnId==='result-a2')?.refs).toBeUndefined()
    expect((await f.projects.get('operation','result-a1'))!.value.artifactRefs).toEqual(answerA.refs)
  })

  it('binds a late worker delivery to its original turn rather than the next input in the same conversation',async()=>{
    const f=await setup(),sessionId=f.created.sessionId,projectId=f.created.projectId
    await f.service.request({type:'send',operationId:'delegating-turn',sessionId,text:'Delegate an independent document'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===1)
    const internal=f.service as unknown as {projectRuntimes(projectId:string,sessionId:string):Promise<unknown[]>;executeAdmitted(projectId:string,context:unknown,invocation:{sessionId:string;messageId:string;callId:string;toolName:string;args:unknown},signal:AbortSignal):Promise<{workItemId?:string;targetRefs:readonly {kind:string;id:string}[]}>}
    const context=(await internal.projectRuntimes(projectId,sessionId))[0]!,primary=runtime.instances[0]!.calls[0]!
    const execute=(runtimeSessionId:string,callId:string,toolName:string,args:unknown)=>internal.executeAdmitted(projectId,context,{sessionId:runtimeSessionId,messageId:'model-'+callId,callId,toolName,args},new AbortController().signal)
    const delegation=await execute(primary.sessionId,'delegate','harness_delegate',{objective:'Write the independent worker document'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===2)
    const worker=runtime.instances.flatMap(value=>value.calls).find(call=>call.sessionId!==primary.sessionId)!
    expect((await f.projects.get('operation',`delegate-turn:${delegation.workItemId}`))!.value).toMatchObject({phase:'running',turnId:'delegating-turn',sessionId})
    primary.finish();await wait(async()=>(await f.projects.get('operation','delegating-turn'))?.value.phase==='completed')
    await f.service.request({type:'send',operationId:'following-turn',sessionId,text:'Discuss another subject'})
    await wait(()=>runtime.instances.flatMap(value=>value.calls).length===3)
    const document=await execute(worker.sessionId,'late-document','project_document',{title:'Late real worker result',text:'Still belongs to the original request',expectedRevision:0})
    const next=runtime.instances.flatMap(value=>value.calls).find(call=>call.text.includes('Discuss another subject'))!
    next.finish();worker.finish();await wait(async()=>(await f.projects.get('operation','following-turn'))?.value.phase==='completed')
    const answers=(await f.projects.session(sessionId)).value.messages.filter(message=>message.role==='assistant')
    expect(answers.find(message=>message.turnId==='delegating-turn')?.refs).toEqual(document.targetRefs)
    expect(answers.find(message=>message.turnId==='following-turn')?.refs).toBeUndefined()
    await wait(async()=>(await f.projects.get('work',delegation.workItemId!))?.value.state==='succeeded')
    const project=await f.projects.requireProject(projectId)
    await f.projects.updateProject({operationId:'trash-completed-worker-project',projectId,expectedRevision:project.revision,lifecycle:'trashed'})
    const impact=await new CreativeProjectDeletionService({store:f.repo}).impact(projectId)
    expect(impact.blockers).toEqual([]);expect(impact.canDelete).toBe(true)
  })
})
