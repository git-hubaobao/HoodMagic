import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {afterEach,expect,it,vi} from 'vitest'
import type {CanvasNodeGenerationStartRequest} from '../../shared/ipc/canvasNodeGeneration'
import type {ProviderRuntimeCatalogPublicDto} from '../../shared/providerConfigurationV5Contracts'
import {listProductionCanvasTasks} from './tools/createProductionBusinessPorts'
import {nativeCanvasTestCatalog} from './tools/NativeCanvasTestFixtures'
import {createNativeCanvasNodes,verifyNativeCanvasCreationReceipt} from './tools/NativeCanvasCreation'
import {createCanvasPrimaryWorkflow,type CanvasCommandResult,type WorkflowDocument} from '@hoodmagic/video-core'
import type {AnimationApi} from '../../shared/animation/contracts'
import {createAnimationContent} from '../../shared/animation/model'
import {walkingDuck} from '../../shared/animation/walkingDuck'
import sharp from 'sharp'
import {AnimationService} from '../animation/AnimationService'
import {templateServiceTestFixture} from '../workbench/templates/templateServiceTestFixture'
import {startLocalAssistant} from './LocalAssistant'
import {CreativeProjectService} from './CreativeProjectService'
import {CreativeHarnessService} from './CreativeHarnessService'
import {CreativeExtensions} from './CreativeExtensions'
import {CreativeDeliveryVerifier} from './tools/CreativeDeliveryVerifier'
import type {CreativeHarnessRuntimeAdapter,RuntimeToolPort} from './runtime/contracts'
import {assertProductionScope} from './ProductionAgent'
import {openToolAgent,visibleSnapshot} from './HomeToolAgent'
import {editingAgentDefinitions} from './tools/NativeEditingAgent'
import type {CreativeToolApproval} from '../../shared/creative/approvals'
import {assessCreativeInputDelivery} from './CreativeInputDeliveryAssessment'

const release:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const done of release.splice(0))await done()})
const avatarCatalog:ProviderRuntimeCatalogPublicDto={...nativeCanvasTestCatalog,models:nativeCanvasTestCatalog.models.map(model=>
  model.mediaKind!=='image'?model:{...model,capabilities:{...model.capabilities,
    defaultSize2k:'2048x1152',supportedSizes:['2048x1152','2048x2048'],
    sizeSelections:[
      {aspectRatio:'smart',resolutionTier:'2k',size:'2048x1152',width:2048,height:1152,available:true,experimental:false},
      {aspectRatio:'1:1',resolutionTier:'2k',size:'2048x2048',width:2048,height:2048,available:true,experimental:false},
    ],
  }})}
const smartDefaults={imageAspect:'smart',imageResolution:'2k'} as const
async function fixture(mediaKind:'image'|'video'='image',home=false,emptyBoard=false,distinctRuns=false){
  const f=await templateServiceTestFixture()
  const projects=new CreativeProjectService(f.store,f.data)
  const {projectId,sessionId}=home ? await startLocalAssistant(projects,f.repository,{type:'startLocalAssistant',operationId:'home'},false) : await projects.createProject({operationId:'create',title:'Production',creationMode:'canvas'}) as {projectId:string;sessionId:string}
  const {workspaceItemId:boardId}=home ? (await projects.snapshot(projectId)).tasks[0]!.value : await projects.createTask({projectId,sessionId,operationId:'board',kind:'canvas',title:'Film'}) as {workspaceItemId:string}
  const initial=await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId),createCanvasPrimaryWorkflow)
  if(!emptyBoard)await f.repository.applyCanvasCommand({workflowId:initial.id,commandId:'seed',expectedGraphRevision:initial.revision,operations:[{type:'add_nodes',nodes:[{id:'source',type:'photocraft_source',position:{x:0,y:0},data:{documentId:'photo',sourceRevision:1,label:'Photo'}},createNativeCanvasNodes({models:[],defaults:{}} as never,[{key:'background',kind:mediaKind,prompt:home?'猫猫头像':'blue sky',position:{x:200,y:0}}])[0]!]}]})
  const graph=await f.repository.getWorkflow(initial.id),nodeId=graph.nodes.find(n=>n.type==='photocraft_source')?.id??''
  const mediaNode=graph.nodes.find(n=>n.type===mediaKind+'_generation')?.id??''
  const start=vi.fn(async({workflowId,nodeId,expectedWorkflowRevision,commandId}:CanvasNodeGenerationStartRequest)=>({id:distinctRuns?'run-'+nodeId:'run',commandId,commandFingerprint:'fixture',submissionSequence:1,inputSnapshot:{},configurationSnapshot:{},submittedBy:'user',artifactIds:[],acceptedAt:'2026-12-19T00:00:00Z',updatedAt:'2026-12-19T00:00:00Z',status:'running',mediaKind,workflowId,nodeId,expectedNodeRevision:expectedWorkflowRevision,revision:1}))
  let version=1
  let seq=0,counter=0,readable=true
  const tools=new Map<string,RuntimeToolPort>()
  const stop=vi.fn<CreativeHarnessRuntimeAdapter['stop']>(async()=>{})
  const send=vi.fn<CreativeHarnessRuntimeAdapter['send']>()
  const verifier=new CreativeDeliveryVerifier({projects,inspect:async source=>source.artifacts.filter(ref=>source.tool!=='canvas_generate'||ref.kind==='generation_run').map(ref=>({ref,state:readable?'completed':'unavailable',originals:[{id:distinctRuns?'file-'+ref.id:'file',sha256:distinctRuns?createHash('sha256').update(ref.id).digest('hex'):'a'.repeat(64),sizeBytes:4}]}))})
  const getWorkflow=vi.fn((id:string)=>f.repository.getWorkflow(id))
  const publishPhoto=vi.fn(async()=>({id:'photo',revision:1,placementId:'placement',placementRevision:1,entryId:'image',entryRevision:1,contentId:'file',sha256:'a'.repeat(64),previewUrl:'preview',width:16,height:16}))
  const cut='edit-'+'a'.repeat(64),previewId='c'.repeat(64)
  const edit=vi.fn(async(tool:string,_args:Record<string,unknown>,_scope:unknown,_signal:AbortSignal,admission?:{manualApproved:boolean})=>{
    const phase=tool==='editing_render'?'final':'preview'
    if(phase==='final'&&!admission?.manualApproved)throw new Error('Unapproved export')
    return {artifacts:[{kind:'edit_project' as const,id:cut,revision:1}],result:{editProjectId:cut,revision:1,phase,state:'published',previewId,report:{decoded:true}}}
  })
  const harness=new CreativeHarnessService({projects,independentTools:home,directory:f.dataDirectory,animation:{} as AnimationApi,
    editingAgent:{definitions:editingAgentDefinitions,execute:edit},
    photoEditor:{assertProject:()=>{},get:async()=>({title:'Poster'})} as never,deliveryVerifier:verifier,ports:{getWorkflow,listTasks:async({scope})=>listProductionCanvasTasks(projects,scope.projectId,(await f.data.read()).workspaceItems),
      createCanvasNodes:async input=>{
        const nodes=createNativeCanvasNodes(avatarCatalog,input.nodes,smartDefaults)
        const {workflowId,expectedGraphRevision,commandId}=input
        const result=await f.repository.applyCanvasCommand({workflowId,expectedGraphRevision,commandId,operations:[{type:'add_nodes',nodes}]})
        return verifyNativeCanvasCreationReceipt(result,input,nodes)
      },
      preflightCanvasNodeGeneration:async({workflowId,nodeId,expectedWorkflowRevision})=>{
        const saved=await getWorkflow(workflowId)
        return {ok:saved.revision===expectedWorkflowRevision&&saved.nodes.some(n=>n.id===nodeId),workflowId,nodeId,workflowRevision:saved.revision,mediaKind,diagnostics:[]}
      },
      startCanvasNodeGeneration:start as never,collectCreativeDelivery:input=>verifier.collect(input)},publishPhoto,
    toolbox:{execute:async()=>({pluginId:'photocraft',id:'photo',title:'Poster',nodeId,boardId,revision:version})} as never,
    extensions:new CreativeExtensions({projects,root:join(f.dataDirectory,'extensions'),credentials:{get:async()=>undefined,set:async()=>{},delete:async()=>{}}}),
    runtimeFactory:options=>{
      return {start:async()=>{},health:async()=>({healthy:true,version:'fixture'}),createSession:async()=>{
        const id='session-'+(++seq)
        tools.set(id,options.tools)
        return id
      },listSessions:async()=>[],messages:async()=>[],send,stop,close:async()=>{},
        async *events(signal){if(!signal.aborted)await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}))},selectNativeModules:()=>[],nativeToolSelection:()=>undefined}
    },resolveModel:async()=>({binding:{providerId:'fixture',modelId:'text',protocol:'chat_completions',toolCallingVerified:true,maxOutputTokens:4096,contextTokens:32000},transport:async()=>{throw new Error('Network disabled')}}),runtimeExecutable:async()=>'',runtimeCheck:async()=>({installed:true,state:'ready'})})
  release.push(async()=>{await harness.close();await f.close()})
  await harness.initialize()
  const settings=await harness.settings()
  await harness.request({type:'saveSettings',operationId:'settings',expectedRevision:settings.revision,settings:{...settings.settings,modelId:'text',inferenceConcurrency:1,reviewPolicy:'automatic'}})
  return {fixedTools:(id:string)=>tools.get(id)!.fixedToolNames?.(id),mediaNode,start,stop,manual:()=>{version++},edit,cut,previewId,projects,projectId,sessionId,harness,send,graph,nodeId,boardId,verifier,getWorkflow,publishPhoto,removeMedia:()=>{readable=false},call:(sessionId:string,inputId:string,toolName:string,args:unknown)=>tools.get(sessionId)!.execute({sessionId,inputId,toolName,args,messageId:'message',callId:'call-'+(++counter)},new AbortController().signal)}
}
const answer=(id:string)=>[{id,role:'user',parts:[]},{id:'reply-'+id,role:'assistant',parentId:id,completed:true,parts:[{type:'text',text:'Acknowledged'}]}]
it('hands a board to Canvas, runs one bound PhotoEditor worker with a single slot, and checks the original on re-read',async()=>{
  const f=await fixture(),errors:unknown[]=[]
  f.send.mockImplementation(async(session,prompt,id)=>{
    try{
      const call=(tool:string,args:unknown)=>f.call(session,id!,tool,args)
      if(session==='session-1'){
        expect(prompt).toContain('canvas_production')
        await call('harness_delegate',{role:'canvas_production',objective:'Publish the photo',targetRefs:[f.boardId]})
      }else if(session==='session-2'){
        expect(prompt).toContain('canvas_production_plan')
        expect(prompt).toContain(f.graph.id)
        await call('canvas_production_plan',{workflowId:f.graph.id,boardId:f.boardId,expectedGraphRevision:f.graph.revision,targets:[f.nodeId],nodes:[{nodeId:f.nodeId,goal:'Publish',action:'render'}]})
      }else{
        expect(prompt).toContain('photocraft_publish')
        await call('photocraft_publish',{photoId:'photo',expectedRevision:1})
      }
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await f.harness.request({type:'send',operationId:'request',sessionId:f.sessionId,productionMode:'generation',text:'Publish'})
  await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    const works=await f.projects.list('work',f.projectId)
    if(works.some(w=>w.value.state==='failed'))throw new Error(JSON.stringify(works.map(w=>w.value)))
    expect(works.map(w=>[w.value.role,w.value.state]).sort()).toEqual([['canvas_production','succeeded'],['photocraft','succeeded']])
  },{timeout:7000})
  expect(f.publishPhoto).toHaveBeenCalledOnce()
  const turn=(await f.projects.get('operation','request'))!
  expect(turn.value.artifactRefs).toContainEqual(expect.objectContaining({kind:'library_entry',id:'image'}))
  const check=()=>assessCreativeInputDelivery({...f,turn})
  expect((await check()).delivery).toBe('ready')
  f.removeMedia()
  expect((await check()).delivery).toBe('blocked')
},15000)
it('renders only after approval in a Vibe Motion turn with unavailable Canvas and Director services',async()=>{
  const f=await fixture(),errors:unknown[]=[]
  f.getWorkflow.mockImplementation(async()=>{throw new Error('Canvas unavailable')})
  f.send.mockImplementation(async(session,prompt,id)=>{
    try{
      const call=(tool:string,args:unknown)=>f.call(session,id!,tool,args)
      expect(prompt).toContain('Vibe Motion')
      await expect(call('canvas_read',{workflowId:'canvas'})).rejects.toMatchObject({code:'production_scope_denied'})
      await call('editing_create',{name:'Test cut'})
      await call('editing_preview',{editProjectId:f.cut,expectedRevision:1})
      await call('editing_render',{editProjectId:f.cut,expectedRevision:1,previewId:f.previewId})
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  const actor={projectId:f.projectId,sessionId:f.sessionId}
  await f.harness.request({type:'send',operationId:'vibe',sessionId:f.sessionId,productionMode:'vibe_motion',text:'Make a cut'})
  const approvals=async()=>(await f.harness.request({type:'toolApprovals',...actor})).result as CreativeToolApproval[]
  await vi.waitFor(async()=>{if(errors.length)throw errors[0];expect(await approvals()).toHaveLength(1)},{timeout:4000})
  expect(f.edit.mock.calls.map(c=>c[0])).toEqual(['editing_create','editing_preview'])
  const [approval]=await approvals()
  expect(approval!.summary.zh).toContain(f.previewId)
  await f.harness.request({type:'resolveToolApproval',...actor,operationId:'ok-preview',approvalId:approval!.id,expectedRevision:approval!.revision,decision:'approve'})
  await vi.waitFor(async()=>{if(errors.length)throw errors[0];expect((await f.projects.get('operation','vibe'))?.value.phase).toBe('completed')},{timeout:4000})
  expect(f.edit.mock.calls.at(-1)?.[4]).toEqual({manualApproved:true})
  expect(f.getWorkflow).not.toHaveBeenCalled()
  expect((await f.projects.session(f.sessionId)).value.productionMode).toBe('vibe_motion')
},12000)

it('reuses only the saved independent work, authorizes edits and keeps it in the home toolbox',async()=>{
  const f=await fixture(), errors:unknown[]=[]
  f.harness.d.independentTools=true
  const target={kind:'photocraft',id:'photo',revision:1} as const
  const open=()=>openToolAgent(f.projects,f.harness.d.toolbox!,target)
  const [scope,other]=await Promise.all([open(),open()])
  expect(other).toEqual(scope)
  expect(visibleSnapshot(await f.projects.snapshot()).projects.map(p=>p.id)).toEqual([f.projectId])
  expect(visibleSnapshot(await f.projects.snapshot(scope.projectId),scope.projectId).sessions.map(s=>s.id)).toEqual([scope.sessionId])
  const send=(sessionId:string,toolTarget?:typeof target|{kind:'photocraft';id:string;revision:number})=>f.harness.request({type:'send',operationId:'local-'+sessionId+'-'+toolTarget?.id,sessionId,text:'Publish this work',...(toolTarget?{toolTarget}:{})})
  await expect(send(f.sessionId,target)).rejects.toMatchObject({code:'creative_object_not_granted'})
  await expect(send(scope.sessionId)).rejects.toMatchObject({code:'creative_object_not_granted'})
  await expect(send(scope.sessionId,{...target,id:'other'})).rejects.toMatchObject({code:'creative_object_not_granted'})
  f.send.mockImplementation(async(session,_prompt,id)=>{
    try{ await f.call(session,id!,'photocraft_publish',{photoId:target.id,expectedRevision:1}) }
    catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await send(scope.sessionId,target)
  await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    expect(f.publishPhoto).toHaveBeenCalledOnce()
    expect((await f.projects.session(scope.sessionId)).value.messages.some(m=>m.role==='assistant')).toBe(true)
  },{timeout:5000})
  expect((await f.projects.list('link')).some(l=>l.value.objectId===target.id)).toBe(false)
  f.manual()
  await expect(open()).rejects.toMatchObject({code:'tool_target_changed'})
  expect(await openToolAgent(f.projects,f.harness.d.toolbox!,{...target,revision:2})).toEqual(scope)
},12000)

it('refuses to retarget an open editor or overwrite a manual revision during inference',async()=>{
  const f=await fixture(), errors:unknown[]=[]
  let checked=false
  f.send.mockImplementation(async(session,prompt,id)=>{
    try{
      expect(prompt).toContain('exact saved work')
      const publish=(photoId:string,expectedRevision:number)=>f.call(session,id!,'photocraft_publish',{photoId,expectedRevision})
      await expect(publish('other',1)).rejects.toMatchObject({code:'production_scope_denied'})
      await publish('photo',1)
      f.manual()
      await expect(publish('photo',2)).rejects.toMatchObject({code:'tool_target_changed'})
      checked=true
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await f.harness.request({type:'send',operationId:'direct',sessionId:f.sessionId,toolTarget:{kind:'photocraft',id:'photo',revision:1},text:'Publish the saved work'})
  await vi.waitFor(()=>{if(errors.length)throw errors[0];expect(checked).toBe(true)},{timeout:5000})
  expect(f.publishPhoto).toHaveBeenCalledOnce()
},12000)

it.each([
  {mediaKind:'image',explicit:true,text:'我需要一张蓝天头像图'},
  {mediaKind:'image',explicit:false,text:'我需要一张蓝天头像图'},
  {mediaKind:'video',explicit:true,text:'帮我做一段蓝天的视频'},
] as const)('verifies one $mediaKind generation without resubmission, explicit collection $explicit',async({mediaKind,explicit,text})=>{
  await checkGeneration(await fixture(mediaKind),mediaKind,explicit,text)
},14000)

it('keeps home generation and both agent jobs in the active local chat without an editor grant',async()=>{
  const f=await fixture('image',true)
  const sibling=await f.projects.createSession({operationId:'other',projectId:f.projectId,title:'Other chat'}) as {sessionId:string}
  await checkGeneration(f,'image',true,'我需要一张猫猫头像图')
  const snapshot=visibleSnapshot(await f.projects.snapshot())
  expect(snapshot.projects.map(p=>p.id)).toEqual([f.projectId])
  expect(snapshot.tasks.map(t=>t.value.workspaceItemId)).toEqual([f.boardId])
  expect(snapshot.work).toHaveLength(2)
  for(const work of snapshot.work)expect(work).toMatchObject({projectId:f.projectId,value:{sessionId:f.sessionId,state:'succeeded'}})
  expect(snapshot.sessions.find(s=>s.id===sibling.sessionId)?.value.messages).toEqual([])
},14000)

it('runs two saved square nodes through the embedded Canvas agent after a read-only stop, once per node', async () => {
  const f = await fixture('image',true,true,true)
  delete f.harness.d.runtimeFactory
  const workflowId = f.graph.id, text = '生成两张独立的方形图，一张圆形，一张三角形'
  const steps = new Map<string, number>(), calls:string[] = [], errors:string[] = []
  const settings = await f.harness.settings()
  await f.harness.request({type:'saveSettings',operationId:'concurrent',expectedRevision:settings.revision,settings:{...settings.settings,inferenceConcurrency:2}})
  f.harness.d.resolveModel = async () => ({
    binding:{providerId:'fixture',modelId:'text',protocol:'responses',toolCallingVerified:true,maxOutputTokens:8192,contextTokens:128000},
    transport:async({body,runtimeInput})=>{
      const session = runtimeInput!.sessionId, step = steps.get(session) ?? 0
      steps.set(session,step+1)
      const names=(body.tools as {name:string}[]).map(t=>t.name)
      const wire=JSON.stringify(body.input)
      const call=(name:string,input:object)=>{
        if(!names.includes(name)) errors.push('missing '+name)
        calls.push(name)
        return Response.json({status:'completed',output:[{type:'function_call',call_id:'call_'+calls.length,name,arguments:JSON.stringify({input})}]})
      }
      if(names.includes('canvas_production_plan')){
        if(step===0 || step===2)return call('canvas_read',{workflowId})
        if(step===1)return call('canvas_create_nodes',{workflowId,expectedGraphRevision:0,nodes:['circle','triangle'].map((prompt,i)=>({
          key:'draft-'+i,kind:'image',position:{x:400*i,y:80},prompt,aspectRatio:'1:1',resolutionTier:null,modelConfigId:null,
        }))})
        if(step===4){
          if(!wire.includes('Main has no canvas_production_plan receipt'))errors.push('missing correction')
          const saved=await f.getWorkflow(workflowId),targets=saved.nodes.map(n=>n.id)
          if(targets.some(id=>!wire.includes(id)))errors.push('model lacks permanent ids')
          return call('canvas_production_plan',{workflowId,boardId:f.boardId,expectedGraphRevision:saved.revision,targets,
            nodes:targets.map(nodeId=>({nodeId,goal:text,action:'generate',inputs:null})),continueAfter:null,repairNodeIds:null,previousExecutionId:null})
        }
      }else if(names.includes('canvas_generate')){
        const saved=await f.getWorkflow(workflowId)
        const job = /Job data: (\{.*\})/u.exec(String((body.input as {content:string}[])[0]?.content))
        if (!job) errors.push('missing generation job')
        else if(step<2)return call(step===0?'canvas_preflight':'canvas_generate',{workflowId,nodeId:JSON.parse(job[1]!).nodeId,expectedWorkflowRevision:saved.revision})
      }else{
        if(step===0)return call('native_load_modules',{modules:[],toolNames:['harness_delegate']})
        if(step===1)return call('harness_delegate',{role:'canvas_production',objective:text,targetRefs:[f.boardId]})
      }
      return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'Check the saved result.'}]}]})
    },
  })
  await f.harness.request({type:'send',operationId:'pair',sessionId:f.sessionId,productionMode:'generation',text})
  await vi.waitFor(async()=>{
    expect(errors).toEqual([])
    const works=await f.projects.list('work',f.projectId)
    expect(works.map(w=>[w.value.role,w.value.state,w.value.error]).sort(),calls.join(',')).toEqual([
      ['canvas_production','succeeded',undefined],['generation','succeeded',undefined],['generation','succeeded',undefined],
    ])
  },{timeout:8000})
  const saved=await f.getWorkflow(workflowId)
  expect(saved.nodes).toMatchObject(['circle','triangle'].map(prompt=>({data:{prompt,aspectRatio:'1:1',count:1}})))
  expect(f.start.mock.calls.map(([arg])=>arg.nodeId).sort()).toEqual(saved.nodes.map(n=>n.id).sort())
  expect(calls.filter(name=>name==='canvas_production_plan')).toHaveLength(1)
},15000)

it('creates one square avatar on an empty home board and submits its saved generation node exactly once',async()=>{
  const f=await fixture('image',true,true),errors:unknown[]=[]
  const workflowId=f.graph.id,text='我需要一张猫猫头像图'
  const draft={key:'avatar',kind:'image',prompt:'猫猫头像',position:{x:100,y:100}} as const
  expect(createNativeCanvasNodes(avatarCatalog,[draft],smartDefaults)[0]?.data).toMatchObject({size:'2048x1152',aspectRatio:'smart'})
  let nodeId='',revision=-1
  f.send.mockImplementation(async(session,prompt,id)=>{
    const call=(tool:string,args:unknown)=>f.call(session,id!,tool,args)
    try{
      if(session==='session-1'){
        expect(prompt).toContain(text)
        await call('harness_delegate',{role:'canvas_production',objective:text,targetRefs:[f.boardId]})
      }else if(session==='session-2'){
        const before=(await call('canvas_read',{workflowId})).result as WorkflowDocument
        expect(before.nodes).toHaveLength(0)
        const created=(await call('canvas_create_nodes',{workflowId,expectedGraphRevision:before.revision,nodes:[{...draft,aspectRatio:'1:1'}]})).result as CanvasCommandResult
        nodeId=created.nodeIdentityAssignments.find(a=>a.draftNodeId===draft.key)!.permanentNodeId
        const saved=(await call('canvas_read',{workflowId})).result as WorkflowDocument
        revision=saved.revision
        expect(revision).toBe(before.revision+1)
        expect(saved.nodes).toMatchObject([{id:nodeId,type:'image_generation',data:{prompt:draft.prompt,modelConfigId:'image',aspectRatio:'1:1',size:'2048x2048',count:1}}])
        await call('canvas_production_plan',{workflowId,boardId:f.boardId,expectedGraphRevision:revision,targets:[nodeId],nodes:[{nodeId,goal:text,action:'generate'}]})
      }else{
        expect(f.fixedTools(session)).toEqual(expect.arrayContaining(['canvas_preflight','canvas_generate','delivery_collect']))
        expect(prompt).toContain(nodeId)
        const args={workflowId,nodeId,expectedWorkflowRevision:revision}
        expect((await call('canvas_preflight',args)).result).toMatchObject({ok:true,nodeId,workflowRevision:revision})
        const source=await call('canvas_generate',args)
        await call('delivery_collect',{sourceOperationId:source.operationId})
      }
    }catch(e){errors.push(e);throw e}
    return answer(id!)
  })
  await f.harness.request({type:'send',operationId:'empty-avatar',sessionId:f.sessionId,productionMode:'generation',text})
  await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    const works=await f.projects.list('work',f.projectId)
    expect(works.filter(w=>w.value.state==='succeeded').map(w=>w.value.role).sort()).toEqual(['canvas_production','generation'])
  },{timeout:6000})
  expect(f.start).toHaveBeenCalledOnce()
  expect(f.start.mock.calls[0]![0]).toMatchObject({workflowId,nodeId,expectedWorkflowRevision:revision})
  expect((await f.getWorkflow(workflowId)).nodes).toMatchObject([{id:nodeId,data:{size:'2048x2048',aspectRatio:'1:1'}}])
},14000)

it.each(['image','video'] as const)('creates and verifies a single %s directly in the primary chat without scheduling workers',async kind=>{
  const f=await fixture(kind,true,true),errors:unknown[]=[]
  const text=kind==='image'?'我需要一张猫猫头像图':'做一个小猫玩毛线的视频'
  const draft={key:'cat',kind,prompt:text,position:{x:100,y:100},...(kind==='image'?{aspectRatio:'1:1'}:{})}
  let collected=false
  f.send.mockImplementation(async(session,prompt,id)=>{
    const call=(tool:string,args:unknown)=>f.call(session,id!,tool,args)
    try{
      expect(session).toBe('session-1')
      expect(prompt).toContain(text)
      expect(prompt).toContain('For one standalone image or video')
      const boards=(await call('project_list_tasks',{})).result as {workflowId:string}[]
      expect(boards).toMatchObject([{workflowId:f.graph.id,value:{workspaceItemId:f.boardId}}])
      const workflowId=boards[0]!.workflowId
      const before=(await call('canvas_read',{workflowId})).result as WorkflowDocument
      expect(before.nodes).toHaveLength(0)
      const created=(await call('canvas_create_nodes',{workflowId,expectedGraphRevision:before.revision,nodes:[draft]})).result as CanvasCommandResult
      const nodeId=created.nodeIdentityAssignments.find(a=>a.draftNodeId===draft.key)!.permanentNodeId
      const saved=(await call('canvas_read',{workflowId})).result as WorkflowDocument
      expect(saved.nodes).toMatchObject([{id:nodeId,type:kind+'_generation',data:{prompt:text,modelConfigId:kind,...(kind==='image'?{size:'2048x2048',aspectRatio:'1:1'}:{})}}])
      const args={workflowId,nodeId,expectedWorkflowRevision:saved.revision}
      expect((await call('canvas_preflight',args)).result).toMatchObject({ok:true,nodeId,workflowRevision:saved.revision})
      const source=await call('canvas_generate',args)
      expect(f.start.mock.calls[0]![0]).toMatchObject(args)
      await expect(call('canvas_generate',args)).rejects.toMatchObject({code:'production_already_submitted'})
      const receipt=await call('delivery_collect',{sourceOperationId:source.operationId})
      expect(receipt.state).toBe('completed')
      collected=true
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await f.harness.request({type:'send',operationId:'direct-media',sessionId:f.sessionId,productionMode:'generation',text})
  await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    expect(collected).toBe(true)
    expect((await f.projects.get('operation','direct-media'))?.value.phase).toBe('completed')
  },{timeout:5000})
  expect(f.start).toHaveBeenCalledOnce()
  expect(f.send).toHaveBeenCalledOnce()
  expect(await f.projects.list('work',f.projectId)).toEqual([])
},12000)

it('retains manual approval before direct submission and honours rejection',async()=>{
  const f=await fixture('image',true),errors:unknown[]=[]
  const {settings,revision}=await f.harness.settings()
  await f.harness.request({type:'saveSettings',operationId:'manual-review',expectedRevision:revision,settings:{...settings,reviewPolicy:'manual'}})
  const actor={projectId:f.projectId,sessionId:f.sessionId}
  let rejected=false
  f.send.mockImplementation(async(session,_prompt,id)=>{
    const args={workflowId:f.graph.id,nodeId:f.mediaNode,expectedWorkflowRevision:f.graph.revision}
    try{
      await f.call(session,id!,'canvas_preflight',args)
      await expect(f.call(session,id!,'canvas_generate',args)).rejects.toBeDefined()
      rejected=true
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await f.harness.request({type:'send',operationId:'manual-media',sessionId:f.sessionId,productionMode:'generation',text:'用已有的猫猫头像节点生成图片'})
  const approval=await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    const rows=(await f.harness.request({type:'toolApprovals',...actor})).result as CreativeToolApproval[]
    expect(rows).toMatchObject([{toolName:'canvas_generate',status:'pending',turnId:'manual-media'}])
    return rows[0]!
  },{timeout:5000})
  expect(f.start).not.toHaveBeenCalled()
  await f.harness.request({type:'resolveToolApproval',...actor,operationId:'reject-media',approvalId:approval.id,expectedRevision:approval.revision,decision:'reject'})
  await vi.waitFor(()=>{if(errors.length)throw errors[0];expect(rejected).toBe(true)},{timeout:4000})
  expect(f.start).not.toHaveBeenCalled()
},12000)

it('stops only the selected home chat while another Canvas agent continues to generation',async()=>{
  const f=await fixture('image',true)
  const {projectId,sessionId:a}=f
  const {sessionId:b}=await f.projects.createSession({operationId:'sibling',projectId,title:'Second chat'}) as {sessionId:string}
  const errors:unknown[]=[], waiting=new Map<string,()=>void>()
  f.stop.mockImplementation(async id=>waiting.get(id)?.())
  f.send.mockImplementation(async(session,prompt,id)=>{
    const call=(tool:string,args:unknown)=>f.call(session,id!,tool,args)
    try{
      if(prompt.includes('You own Canvas scheduling')){
        await new Promise<void>(resolve=>waiting.set(session,resolve))
        if(f.stop.mock.calls.some(([stopped])=>stopped===session))return []
        await call('canvas_production_plan',{workflowId:f.graph.id,boardId:f.boardId,expectedGraphRevision:f.graph.revision,targets:[f.mediaNode],nodes:[{nodeId:f.mediaNode,goal:'猫猫头像',action:'generate'}]})
      }else if(prompt.includes('Execute only the assigned generation node')){
        const args={workflowId:f.graph.id,nodeId:f.mediaNode,expectedWorkflowRevision:f.graph.revision}
        await call('canvas_preflight',args)
        await call('canvas_generate',args)
      }else{
        await call('harness_delegate',{role:'canvas_production',objective:'猫猫头像',targetRefs:[f.boardId]})
      }
    }catch(e){errors.push(e);throw e}
    return answer(id!)
  })
  try{
    await Promise.all([a,b].map(sessionId=>f.harness.request({type:'send',operationId:'input-'+sessionId,sessionId,productionMode:'generation',text:'画一张猫猫头像'})))
    const works=()=>f.projects.list('work',projectId)
    await vi.waitFor(async()=>{
      if(errors.length)throw errors[0]
      expect(waiting.size).toBe(2)
      expect((await works()).filter(w=>w.value.state==='running')).toHaveLength(2)
    },{timeout:6000})
    const active=await works()
    const worker=(sessionId:string)=>String(active.find(w=>w.value.sessionId===sessionId)!.value.runtimeSessionId)
    expect(worker(a)).not.toBe(worker(b))
    await f.harness.request({type:'control',operationId:'stop-first',projectId,scope:'session',sessionId:a,action:'stop'})
    expect(f.stop).toHaveBeenCalledWith(worker(a))
    expect(f.stop).not.toHaveBeenCalledWith(worker(b))
    expect(f.stop).not.toHaveBeenCalledWith((await f.projects.session(b)).value.runtimeSessionId)
    // Once a worker entered the runtime, stop cannot prove that no remote effect occurred.
    expect((await works()).find(w=>w.value.sessionId===a)?.value).toMatchObject({state:'reconciliation_required',error:'cancel_requested_remote_effect_unknown'})
    expect((await works()).find(w=>w.value.sessionId===b)?.value.state).toBe('running')
    waiting.get(worker(b))!()
    await vi.waitFor(async()=>{
      if(errors.length)throw errors[0]
      const saved=await works()
      expect(saved.filter(w=>w.value.sessionId===b&&w.value.state==='succeeded').map(w=>w.value.role).sort()).toEqual(['canvas_production','generation'])
      expect(saved.filter(w=>w.value.sessionId===a)).toHaveLength(1)
    },{timeout:6000})
    expect(f.start).toHaveBeenCalledOnce()
  }finally{for(const resume of waiting.values())resume()}
},18000)

async function checkGeneration(f:Awaited<ReturnType<typeof fixture>>,mediaKind:'image'|'video',explicit:boolean,text:string){
  const errors:unknown[]=[]
  f.send.mockImplementation(async(session,prompt,id)=>{
    const call=(tool:string,args:unknown)=>f.call(session,id!,tool,args)
    try{
      if(session==='session-1'){
        expect(prompt).toContain(text)
        expect(prompt).toContain('project_list_tasks')
        const {result}=await call('project_list_tasks',{})
        expect(result).toMatchObject([{value:{workspaceItemId:f.boardId,phase:'committed'}}])
        const [board]=result as {value:{workspaceItemId:string}}[]
        await call('harness_delegate',{role:'canvas_production',objective:text,targetRefs:[explicit?board!.value.workspaceItemId:f.graph.id]})
      }
      else if(session==='session-2')await call('canvas_production_plan',{workflowId:f.graph.id,boardId:f.boardId,expectedGraphRevision:f.graph.revision,targets:[f.mediaNode],nodes:[{nodeId:f.mediaNode,goal:text,action:'generate'}]})
      else {
        expect(prompt).toContain('canvas_preflight')
        const args={workflowId:f.graph.id,nodeId:f.mediaNode,expectedWorkflowRevision:f.graph.revision}
        expect((await call('canvas_preflight',args)).result).toMatchObject({ok:true,nodeId:f.mediaNode,mediaKind})
        const source=await call('canvas_generate',args)
        await expect(call('canvas_generate',args)).rejects.toMatchObject({code:'production_already_submitted'})
        if(explicit)await call('delivery_collect',{sourceOperationId:source.operationId})
      }
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await f.harness.request({type:'send',operationId:'poster',sessionId:f.sessionId,productionMode:'generation',text})
  await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    const works=await f.projects.list('work',f.projectId)
    if(works.some(w=>w.value.state==='failed'))throw new Error(JSON.stringify(works.map(w=>[w.value.role,w.value.state,w.value.error])))
    expect(works.map(w=>[w.value.role,w.value.state,w.value.error]).sort()).toEqual([['canvas_production','succeeded',undefined],['generation','succeeded',undefined]])
  },{timeout:6000})
  expect(f.start).toHaveBeenCalledOnce()
}

it('keeps mode boundaries even if a model requests a tool directly',()=>{
  const call=(mode:'generation'|'vibe_motion',name:string,role?:string)=>assertProductionScope({productionMode:mode},role,undefined,name,{},false)
  const create=(nodes:unknown[])=>assertProductionScope({productionMode:'generation'},undefined,undefined,'canvas_create_nodes',{nodes},false)
  expect(()=>create([{kind:'image'},{kind:'video'}])).toThrow()
  expect(()=>create([{kind:'audio'}])).toThrow()
  expect(()=>call('generation','canvas_apply')).toThrow()
  expect(()=>call('generation','canvas_production_plan')).toThrow()
  expect(()=>call('generation','editing_create')).toThrow()
  expect(()=>call('generation','canvas_edit_project_patch','canvas_production')).toThrow()
  expect(()=>call('generation','canvas_generate','canvas_production')).toThrow()
  expect(()=>call('vibe_motion','canvas_production_plan')).toThrow()
  expect(()=>call('vibe_motion','editing_create')).not.toThrow()
})

it.each([
  {protocol:'chat_completions', supportsImages:true},
  {protocol:'responses', supportsImages:true},
  {protocol:'chat_completions', supportsImages:false},
] as const)('reviews and corrects the saved duck in the embedded agent ($protocol, images=$supportsImages)',async ({protocol,supportsImages})=>{
  const f=await fixture(), wires:string[]=[], frames:number[]=[]
  const store=f.projects.store
  const animation=new AnimationService({directory:f.harness.d.directory,assets:{} as never,
    persistence:{execute:input=>store.workbench({type:'animationCall',input})},
    // Synthetic pixels only. Exercise real compilation, native saves, sampling and model protocol.
    createFrames:async content=>({dispose:async()=>{},frame:async frame=>{
      frames.push(frame)
      const rgba=Buffer.alloc(16*16*4,255)
      if(content.source.includes('function Foot'))rgba.fill(frame,0,3)
      return {rgba,png:await sharp(rgba,{raw:{width:16,height:16,channels:4}}).png().toBuffer()}
    }}),
  })
  const doc=await animation.create({operationId:'seed',template:'blank',title:'Duck',frameCount:90})
  const target={kind:'animation',id:doc.id,revision:1} as const
  f.harness.d.independentTools=true
  f.harness.d.animation=animation
  delete f.harness.d.runtimeFactory
  Object.assign(f.harness.d.toolbox!,{execute:async()=>({pluginId:'animation',id:doc.id,title:'Duck',revision:(await animation.get(doc.id)).revision})})
  const scope=await openToolAgent(f.projects,f.harness.d.toolbox!,target,f.projectId)
  const toolNames=['animation_get','animation_save']
  const save=(expectedRevision:number,tsx:string)=>({name:'animation_save',input:{animationId:doc.id,expectedRevision,edit:{type:'set_remotion_scene',tsx}}})
  f.harness.d.resolveModel=async()=>({
    binding:{providerId:'fixture',modelId:'text',protocol,toolCallingVerified:true,maxOutputTokens:8192,contextTokens:128000,supportsImages},
    transport:async({body})=>{
      const step=wires.length, wire=JSON.stringify(body)
      wires.push(wire)
      const call=[
        {name:'native_load_modules',input:{modules:['animation'],toolNames}},
        {name:'animation_get',input:{animationId:doc.id}},
        save(1,'function Scene(){return <AbsoluteFill/>}'),
        wire.includes('No visible change')?save(2,walkingDuck):undefined,
        {name:'animation_get',input:{animationId:doc.id}},
      ][step]
      const id='call_'+step, args=JSON.stringify({input:call?.input}), text='已检查抽样画面'
      if(protocol==='responses')return Response.json({status:'completed',output:call?
        [{type:'function_call',call_id:id,name:call.name,arguments:args}]:[{type:'message',content:[{type:'output_text',text}]}]})
      return Response.json({choices:[call?
        {message:{tool_calls:[{id,type:'function',function:{name:call.name,arguments:args}}]},finish_reason:'tool_calls'}:
        {message:{content:text},finish_reason:'stop'}]})
    },
  })
  await f.harness.request({type:'send',sessionId:scope.sessionId,operationId:'walk',toolTarget:target,text:'制作一只走路的小鸭子'})
  await vi.waitFor(async()=>expect((await f.projects.get('operation','walk'))?.value.phase).toBe('completed'),{timeout:17000})
  expect(wires[0]).toContain('制作一只走路的小鸭子')
  expect(wires.map(w=>w.includes('data:image/'))).toEqual([false,false,false,supportsImages,supportsImages,false])
  expect(wires[3]).toContain('All sampled frames are flat')
  expect(wires[4]).toContain('distinctFrames\\"' + ':9')
  expect(wires[4]).toContain(supportsImages?'actually attached':'No image supplied')
  const samples=[0,9,25,35,45,54,64,80,89]
  expect(frames).toEqual([...samples,...samples])
  expect((await animation.get(doc.id)).content.source).toContain('function Foot')
  expect((await f.projects.session(f.sessionId)).value.messages).toHaveLength(0)
},22000)

it.each(['sequential','before-save','after-save'])('keeps two Remotion edits on the same private animation and refuses a stale third request (%s)',async timing=>{
  const queued=timing!=='sequential'
  const f=await fixture(), errors:unknown[]=[]
  const original=createAnimationContent('Duck','remotion-title',id=>id)
  const assets=[{id:'sound',name:'Beat',mimeType:'audio/wav',sha256:'a'.repeat(64),contentId:'file'}]
  const audio=[{id:'track',assetId:'sound',startFrame:0,durationFrames:30,trimStartSeconds:0,volume:1}]
  const store=f.projects.store
  await store.workbench({type:'putManagedContent',input:{content:{id:'file',sha256:'a'.repeat(64),relativePath:'blobs/'+'a'.repeat(64)+'.wav',mimeType:'audio/wav',sizeBytes:44,contentKind:'audio',originalName:'beat.wav',createdAt:new Date().toISOString()}}})
  const animation=new AnimationService({directory:f.harness.d.directory,assets:{} as never,
    persistence:{execute:input=>store.workbench({type:'animationCall',input})}})
  await store.workbench({type:'animationCall',input:{type:'create',input:{animationId:'duck',operationId:'seed-duck',content:{...original,source:'',audio,assets}}}})
  const doc=await animation.get('duck')
  f.harness.d.independentTools=true
  await f.harness.d.extensions.initialize()
  Object.assign(f.harness.d.toolbox!,{execute:async()=>({pluginId:'animation',id:doc.id,title:'Duck',revision:(await animation.get(doc.id)).revision})})
  f.harness.d.animation=animation
  const target={kind:'animation',id:doc.id,revision:1} as const
  const scope=await openToolAgent(f.projects,f.harness.d.toolbox!,target,f.projectId)
  let releaseFirst!:()=>void
  const firstMayWrite=new Promise<void>(resolve=>{releaseFirst=resolve})
  f.send.mockImplementation(async(session,prompt,id)=>{
    try{
      expect(prompt).toContain('builtin-animation')
      expect(prompt).toContain('Design the shot before coding')
      expect(prompt).toContain('plant contacts in world space')
      expect(prompt).toContain('Review the saved revision')
      if(timing==='before-save' && f.send.mock.calls.length===1)await firstMayWrite
      const doc=await animation.get('duck')
      const tsx='function Scene(){return <AbsoluteFill>{useCurrentFrame()*'+doc.revision+'}</AbsoluteFill>}'
      await f.call(session,id!,'animation_save',{animationId:doc.id,expectedRevision:doc.revision,edit:{type:'set_remotion_scene',tsx}})
      if(timing==='after-save' && f.send.mock.calls.length===1)await firstMayWrite
    }catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  const send=(revision:number)=>f.harness.request({type:'send',sessionId:scope.sessionId,operationId:'edit-'+revision,toolTarget:{...target,revision:queued && revision===2?1:revision},text:revision===1?'制作一只走路的小鸭子':'让它走快一点'})
  if(queued){
    await send(1)
    try {
      await vi.waitFor(()=>expect(f.send).toHaveBeenCalledOnce())
      if(timing==='after-save')await vi.waitFor(async()=>expect((await f.projects.get('operation','edit-1'))?.value.artifactRefs).toContainEqual({...target,revision:2}),{timeout:4000})
      expect(await send(2)).toMatchObject({result:{queued:true}})
    } finally {releaseFirst()}
  }
  for(const revision of [1,2]){
    if(!queued)await send(revision)
    await vi.waitFor(async()=>{
      if(errors.length)throw errors[0]
      const message=(await f.projects.session(scope.sessionId)).value.messages.find(m=>m.role==='assistant'&&m.turnId==='edit-'+revision)
      expect(message?.role).toBe('assistant')
      expect(message?.refs).toContainEqual({...target,revision:revision+1})
    },{timeout:6000})
  }
  const {content}=await animation.get(doc.id)
  expect(content.layers.slice(1)).toEqual(original.layers)
  expect(content.audio).toEqual(audio)
  expect(content.layers.filter(l=>l.kind==='code')).toHaveLength(1)
  await animation.save({animationId:doc.id,operationId:'manual',expectedRevision:3,content:{...content,title:'Manual edit'}})
  await expect(send(3)).rejects.toMatchObject({code:'tool_target_changed'})
  expect((await f.projects.session(f.sessionId)).value.messages).toHaveLength(0)
},18000)

it('executes a project tool request privately with the enabled tool Skill and no primary chat input',async()=>{
  const f=await fixture(), errors:unknown[]=[]
  f.harness.d.independentTools=true
  await f.harness.d.extensions.initialize()
  const target={kind:'photocraft',id:'photo',revision:1} as const
  const open=()=>openToolAgent(f.projects,f.harness.d.toolbox!,target,f.projectId)
  const scope=await open()
  expect(scope).toEqual(await open())
  expect(scope.sessionId).not.toBe(f.sessionId)
  const snapshot=await f.projects.snapshot()
  expect(visibleSnapshot(snapshot).sessions.map(s=>s.id)).not.toContain(scope.sessionId)
  expect(visibleSnapshot(snapshot,f.projectId,scope.sessionId).sessions.map(s=>s.id)).toEqual([scope.sessionId])
  f.send.mockImplementation(async(session,prompt,id)=>{
    try {
      expect(prompt).toContain('builtin-photocraft')
      await f.call(session,id!,'photocraft_publish',{photoId:target.id,expectedRevision:1})
    } catch(error){errors.push(error);throw error}
    return answer(id!)
  })
  await f.harness.request({type:'send',sessionId:scope.sessionId,operationId:'private-photo',toolTarget:target,text:'Publish this work'})
  await vi.waitFor(async()=>{
    if(errors.length)throw errors[0]
    expect(f.publishPhoto).toHaveBeenCalledOnce()
    expect((await f.projects.session(scope.sessionId)).value.messages.some(m=>m.role==='assistant')).toBe(true)
  },{timeout:5000})
  expect((await f.projects.session(f.sessionId)).value.messages).toHaveLength(0)
  await expect(f.harness.request({type:'send',sessionId:scope.sessionId,operationId:'retarget',toolTarget:{...target,id:'other'},text:'Publish'})).rejects.toMatchObject({code:'creative_object_not_granted'})
},12000)
