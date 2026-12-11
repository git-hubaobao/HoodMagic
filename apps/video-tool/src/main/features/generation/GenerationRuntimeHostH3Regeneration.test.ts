import {afterEach,describe,expect,it,vi} from 'vitest'
import {mkdir,mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {createAcceptedGenerationRun,createGenerationArtifact,compileRetryStartCommand,type GenerationRun,type JsonObject} from '@hoodmagic/generation-core'
import {createPrimaryWorkflow,type WorkflowDocument} from '@hoodmagic/video-core'
import {SqliteGenerationRepository} from './sqlite/SqliteGenerationRepository'
import {registerAcceptedH3Regeneration} from './GenerationRuntimeHostH3Regeneration'
import {capturedCanvasH3RegenerationSource} from '../../../renderer/src/components/generation/H3RegenerationAction'
const dirs:string[]=[],stores:SqliteGenerationRepository[]=[]
afterEach(async()=>{for(const s of stores.splice(0))await s.close();for(const p of dirs.splice(0))await rm(p,{recursive:true,force:true})})
const now='2026-10-16T00:00:00.000Z'
const fixture=async(withOwner=true,workspaceItemId='canvas-one')=>{
 const temporary=resolve(process.cwd(),'../../tmp/h3-canvas-regeneration');await mkdir(temporary,{recursive:true})
 const dir=await mkdtemp(join(temporary,'case-'));dirs.push(dir)
 const store=new SqliteGenerationRepository(join(dir,'generation.db'),{now:()=>now});stores.push(store)
 const workflow:WorkflowDocument={...createPrimaryWorkflow('canvas-one'),nodes:[{id:'video-one',type:'video_generation',position:{x:0,y:0},data:{label:'Draft'}}] as WorkflowDocument['nodes']}
 let sequence=0
 const dependencies={store,clock:{now:()=>now},ids:{nextId:(scope:string)=>scope+'-'+(++sequence)},getWorkflow:async()=>workflow,assertAccepting:()=>{},notifyRunUpdated:vi.fn()}
 const model='MiniMax-H3' as const
 const accepted=createAcceptedGenerationRun({type:'start_generation',commandId:'draft-command',workflowId:workflow.id,nodeId:'video-one',mediaKind:'video',
  ...(withOwner ? {owner:{kind:'canvas' as const,workspaceItemId,workflowId:workflow.id,nodeId:'video-one'}} : {}),
  inputSnapshot:{version:2,prompt:'Frozen coast',references:[]},configurationSnapshot:{providerId:'profile-one',modelId:model,modelConfigId:'model-one',resolution:'768p',ratio:'16:9',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false,generationMode:'text_only',minimax:{promptExpansionMode:'quality'}},
  graphSnapshot:{version:1},submittedBy:'user',expectedNodeRevision:workflow.revision},0,dependencies)
 const artifact=createGenerationArtifact({run:accepted,role:'video_output',outputIndex:0,isPrimary:true,locator:{kind:'controlled_local',url:'hoodmagic-media://workbench/draft.mp4'},contentIdentity:'sha256:'+ 'a'.repeat(64),metadata:{}},dependencies)
 const source:GenerationRun={...accepted,status:'succeeded',completedAt:now,artifactIds:[artifact.id],providerBinding:{provider:'minimax',accountScope:'connection-one',providerTaskId:'remote-draft',boundAt:now}}
 const route:JsonObject={version:2,provider:'minimax',providerProfileId:'profile-one',providerConnectionId:'connection-one',adapterId:'minimax.h3',contractVersion:1,contract:'minimax.h3.v1',modelConfigId:'model-one',upstreamModel:model,capabilities:{supportedResolutions:['768p'],supportedRatios:['16:9'],durationMin:4,durationMax:15,supportsAudio:true,supportsWebSearch:false,supportsLastFrame:true,allowSmartDuration:false}}
 await store.transact(workflow.id,async u=>{await u.insertRun(source);await u.putArtifacts([artifact]);await u.putProviderTaskRoutingSnapshot(source.id,route)})
 const input={sourceRunId:source.id,commandId:'moyu-final:receipt-one',providerTaskId:'remote-final',providerConnectionId:'connection-one',modelConfigId:'model-one',upstreamModel:model,method:'source_task' as const,watermark:true}
 return {dir,store,workflow,dependencies,source,artifact,route,input}
}
describe('Canvas H3 accepted regeneration',()=>{
 it('resolves distinct visible task ownership and preserves it through real SQLite acceptance and restart replay',async()=>{
  const f=await fixture(true,'visible-canvas-task')
  const resolveCanvasWorkspaceItemId=vi.fn(async(ownerId:string)=>ownerId===f.workflow.projectId?'visible-canvas-task':undefined)
  const dependencies={...f.dependencies,resolveCanvasWorkspaceItemId}
  const run=await registerAcceptedH3Regeneration(f.input,dependencies)
  expect(resolveCanvasWorkspaceItemId).toHaveBeenCalledWith('canvas-one')
  expect(run.owner).toEqual({kind:'canvas',workspaceItemId:'visible-canvas-task',workflowId:f.workflow.id,nodeId:f.source.nodeId})
  expect(run.workflowId).toBe(f.workflow.id);expect(f.workflow.projectId).toBe('canvas-one')
  expect(run.providerBinding?.providerTaskId).toBe('remote-final')
  await f.store.close();stores.splice(stores.indexOf(f.store),1)
  const reopened=new SqliteGenerationRepository(join(f.dir,'generation.db'),{now:()=>now});stores.push(reopened)
  expect(await registerAcceptedH3Regeneration(f.input,{...dependencies,store:reopened})).toEqual(run)
  await expect(registerAcceptedH3Regeneration(f.input,{...dependencies,store:reopened,resolveCanvasWorkspaceItemId:async()=> 'other-visible-task'})).rejects.toThrow('binding is unavailable')
  expect((await reopened.transact(f.workflow.id,u=>u.listNodeRuns(f.workflow.id,f.source.nodeId))).items).toHaveLength(2)
 })
 it('assigns the authoritative visible task to an ownerless legacy source without changing the source record',async()=>{
  const f=await fixture(false)
  const run=await registerAcceptedH3Regeneration(f.input,{...f.dependencies,resolveCanvasWorkspaceItemId:async()=> 'visible-canvas-task'})
  expect(run.owner).toEqual({kind:'canvas',workspaceItemId:'visible-canvas-task',workflowId:f.workflow.id,nodeId:f.source.nodeId})
  expect((await f.store.transact(f.workflow.id,u=>u.getRun(f.source.id)))?.owner).toBeUndefined()
  expect((await f.store.transact(f.workflow.id,u=>u.listNodeRuns(f.workflow.id,f.source.nodeId))).items).toHaveLength(2)
 })
 it.each(['missing','ambiguous','invalid'] as const)('fails closed for %s task ownership instead of falling back to a native graph owner',async(kind)=>{
  const f=await fixture(false)
  const resolver=vi.fn(async()=>{if(kind==='ambiguous')throw new Error('Canvas task ownership is ambiguous.');return kind==='invalid'?' ':undefined})
  await expect(registerAcceptedH3Regeneration(f.input,{...f.dependencies,resolveCanvasWorkspaceItemId:resolver})).rejects.toThrow()
  expect(resolver).toHaveBeenCalledWith(f.workflow.projectId)
  expect((await f.store.transact(f.workflow.id,u=>u.listNodeRuns(f.workflow.id,f.source.nodeId))).items).toHaveLength(1)
  expect(await f.store.transact(f.workflow.id,u=>u.getCommandClaim(f.input.commandId))).toBeUndefined()
  expect(f.dependencies.notifyRunUpdated).not.toHaveBeenCalled()
 })
 it('rejects an existing graph-owner run when the authoritative visible task is different',async()=>{
  const f=await fixture()
  await expect(registerAcceptedH3Regeneration(f.input,{...f.dependencies,resolveCanvasWorkspaceItemId:async()=> 'visible-canvas-task'})).rejects.toThrow('binding is unavailable')
  expect((await f.store.transact(f.workflow.id,u=>u.listNodeRuns(f.workflow.id,f.source.nodeId))).items).toHaveLength(1)
  expect(await f.store.transact(f.workflow.id,u=>u.getCommandClaim(f.input.commandId))).toBeUndefined()
 })
 it('retains ownerless standalone same-ID compatibility only when no authoritative resolver is provided',async()=>{
  const f=await fixture(false),run=await registerAcceptedH3Regeneration(f.input,f.dependencies)
  expect(run.owner).toEqual({kind:'canvas',workspaceItemId:f.workflow.projectId,workflowId:f.workflow.id,nodeId:f.source.nodeId})
  expect((await registerAcceptedH3Regeneration(f.input,f.dependencies)).id).toBe(run.id)
 })
 it('adopts a distinct queued version with frozen route and no preparation or submit',async()=>{
  const f=await fixture(),run=await registerAcceptedH3Regeneration(f.input,f.dependencies)
  expect(run.id).not.toBe(f.source.id);expect(run.status).toBe('queued');expect(run.submissionSequence).toBe(1)
  expect(run.providerBinding).toMatchObject({providerTaskId:'remote-final',accountScope:'connection-one'})
  expect(run.configurationSnapshot).toMatchObject({resolution:'2k',watermark:true,minimax:{promptExpansionMode:'quality'},providerRegenerationSourceRunId:f.source.id,providerRegenerationMethod:'source_task'})
  await f.store.transact(f.workflow.id,async u=>{expect(await u.getRun(f.source.id)).toEqual(f.source);expect(await u.getProviderTaskRoutingSnapshot(run.id)).toEqual(f.route)})
  const replay=await registerAcceptedH3Regeneration(f.input,f.dependencies);expect(replay.id).toBe(run.id)
  await expect(registerAcceptedH3Regeneration({...f.input,providerTaskId:'another-task'},f.dependencies)).rejects.toThrow()
 })
 it('reopens durable acceptance after adoption and never converts normal retry into another paid submit',async()=>{
  const f=await fixture(),run=await registerAcceptedH3Regeneration(f.input,f.dependencies)
  await f.store.close();stores.splice(stores.indexOf(f.store),1)
  const reopened=new SqliteGenerationRepository(join(f.dir,'generation.db'),{now:()=>now});stores.push(reopened)
  expect((await registerAcceptedH3Regeneration(f.input,{...f.dependencies,store:reopened})).id).toBe(run.id)
  expect(()=>compileRetryStartCommand({type:'retry_generation',commandId:'retry-final',sourceRunId:run.id,mode:'same_snapshot'},{...run,status:'failed',completedAt:now})).toThrow(/cannot be resubmitted/)
 })
 it('rejects cross-account/model and missing target before creating any version',async()=>{
  const f=await fixture()
  await expect(registerAcceptedH3Regeneration({...f.input,providerConnectionId:'other-account'},f.dependencies)).rejects.toThrow()
  await expect(registerAcceptedH3Regeneration({...f.input,upstreamModel:'MiniMax-H3-Max' as never},f.dependencies)).rejects.toThrow()
  await expect(registerAcceptedH3Regeneration(f.input,{...f.dependencies,getWorkflow:async()=>({...f.workflow,nodes:[]})})).rejects.toThrow()
  expect((await f.store.transact(f.workflow.id,u=>u.listNodeRuns(f.workflow.id,'video-one'))).items).toHaveLength(1)
 })
 it('UI captures only exact owned successful H3 original IDs, never raw provider IDs',async()=>{
  const f=await fixture(),request=capturedCanvasH3RegenerationSource(f.source,f.artifact)
  expect(request).toEqual({kind:'generation_artifact',runId:f.source.id,artifactId:f.artifact.id,owner:f.source.owner})
  expect(JSON.stringify(request)).not.toContain('remote-draft')
  expect(capturedCanvasH3RegenerationSource({...f.source,status:'running'},f.artifact)).toBeUndefined()
  expect(capturedCanvasH3RegenerationSource({...f.source,configurationSnapshot:{...f.source.configurationSnapshot,resolution:'2k'}},f.artifact)).toBeUndefined()
  expect(capturedCanvasH3RegenerationSource(f.source,{...f.artifact,origin:'transferred_generation'})).toBeUndefined()
 })
})
