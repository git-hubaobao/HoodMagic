import {describe,it,expect,vi} from 'vitest'
import {createAcceptedGenerationRun,type GenerationRun,type GenerationArtifact,type GenerationOwner} from '@hoodmagic/generation-core'
import {getReviewedVideoModelCapabilities,type VideoTask} from '@hoodmagic/video-core'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../../../media/mediaConfigurationV5Service'
import {MiniMaxH3RegenerationSourceResolver,miniMaxH3PrivateScopeFingerprint} from './MiniMaxH3RegenerationSourceResolver'
import {resolveVideoV5GatewayBinding} from './VideoV5RuntimeBinding'
const now='2026-10-16T12:00:00Z',hash='sha256:'+'a'.repeat(64)
const owner:GenerationOwner={kind:'canvas',workspaceItemId:'workspace-1',workflowId:'workflow-1',nodeId:'node-1'}
const runtime:MainOnlyResolvedProviderRuntimeBinding={modelConfigId:'model-1',providerProfileId:'profile-1',providerConnectionId:'connection-1',providerDefinitionId:'minimax',adapterId:'minimax.h3',contractVersion:1,mediaKind:'video',upstreamModel:'MiniMax-H3',endpointSchemaId:'endpoint.minimax-h3.v1',endpointConfig:{baseUrl:'https://api.minimax.io'},credentials:{apiKey:'synthetic-only'},capabilitySchemaId:'capability.minimax.h3.v1',capabilityValues:getReviewedVideoModelCapabilities('MiniMax-H3')!}
const accepted=createAcceptedGenerationRun({type:'start_generation',commandId:'command-1',workflowId:'workflow-1',nodeId:'node-1',mediaKind:'video',owner,inputSnapshot:{prompt:'Frozen scene',references:[]},configurationSnapshot:{providerId:'profile-1',modelId:'MiniMax-H3',modelConfigId:'model-1',resolution:'768p',ratio:'16:9',duration:5,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false,generationMode:'text_only'},submittedBy:'user',expectedNodeRevision:1},1,{clock:{now:()=>now},ids:{nextId:()=> 'run-1'}})
const run:GenerationRun={...accepted,status:'succeeded',artifactIds:['artifact-1'],providerBinding:{provider:'minimax',accountScope:'connection-1',providerTaskId:'upstream-1',boundAt:now}}
const artifact:GenerationArtifact={id:'artifact-1',runId:'run-1',workflowId:'workflow-1',nodeId:'node-1',mediaKind:'video',origin:'provider_generation',role:'primary',outputIndex:0,isPrimary:true,availability:'available',locator:{kind:'controlled_local',url:'hoodmagic-media://generation/artifact-1'},contentIdentity:hash,metadata:{},createdAt:now}
const selection={kind:'generation_artifact' as const,runId:'run-1',artifactId:'artifact-1',owner}
const task:VideoTask={id:'task-1',conversationId:'chat-1',provider:'minimax',providerProfileId:'profile-1',providerConnectionId:'connection-1',adapterId:'minimax.h3',contractVersion:1,upstreamModel:'MiniMax-H3',modelConfigId:'model-1',providerTaskId:'upstream-1',model:'MiniMax-H3',mode:'text_only',status:'succeeded',createdAt:now,updatedAt:now,acceptedRecipe:{version:1,inputSnapshot:{prompt:'Frozen final scene',references:[]},configurationSnapshot:{provider:'minimax',model:'MiniMax-H3',modelConfigId:'model-1',resolution:'768p',ratio:'16:9',duration:5,generationMode:'text_only',generateAudio:false}}}
const fixture=()=>{
 const deps={getRun:vi.fn(async()=>run),getArtifacts:vi.fn(async()=>[artifact]),getLegacyTask:vi.fn(async()=>task),boundTasks:{prepare:vi.fn(async()=>({binding:resolveVideoV5GatewayBinding(runtime),providerTaskId:'upstream-1',model:'MiniMax-H3'}))},resolveRuntimeBinding:vi.fn(async()=>runtime),inspectOwnedOutput:vi.fn(async()=>({contentIdentity:hash,mediaFacts:{mimeType:'video/mp4',sizeBytes:100,width:1024,height:768,frameCount:124,framesPerSecond:24,hasAudio:true,codec:'avc1'}}))}
 return{deps,resolver:new MiniMaxH3RegenerationSourceResolver(deps)}
}
describe('Main original H3 source ownership and frozen request',()=>{
 it('resolves exact Canvas output with fresh account, private task ID and frozen input',async()=>{
  const {resolver,deps}=fixture(),result=await resolver.resolve(selection)
  expect(result.source).toMatchObject({localSourceId:'run-1',providerTaskId:'upstream-1',providerConnectionId:'connection-1',contentIdentity:hash,resolution:'768p'})
  expect(result.frozenInputs.kind).toBe('generation_run')
  expect(deps.inspectOwnedOutput).toHaveBeenCalledWith({kind:'generation_artifact',run,artifact},undefined)
  expect(result.scopeFingerprint).toMatch(/^[a-f0-9]{64}$/u)
 })
 it.each<Partial<GenerationRun>>([
  {status:'failed' as const},
  {owner:{...owner,nodeId:'other'}},
  {configurationSnapshot:{...run.configurationSnapshot,modelId:'MiniMax-H3-Max'}},
  {configurationSnapshot:{...run.configurationSnapshot,resolution:'2k'}},
  {configurationSnapshot:{...run.configurationSnapshot,generationMode:'edit'}},
  {providerBinding:{provider:'minimax',accountScope:'other',providerTaskId:'upstream-1',boundAt:now}},
 ])('rejects non-original or foreign source run %j before inspecting bytes',async change=>{
  const {resolver,deps}=fixture()
  deps.getRun.mockResolvedValue({...run,...change})
  await expect(resolver.resolve(selection)).rejects.toThrow()
  expect(deps.inspectOwnedOutput).not.toHaveBeenCalled()
 })
 it('rejects transferred, unavailable, remote, or replaced bytes',async()=>{
  for(const change of [{origin:'transferred_generation' as const},{availability:'missing' as const},{locator:{kind:'remote_reference' as const,url:'https://fixture.invalid/arbitrary.mp4'}},{runId:'other'}]){
   const {resolver,deps}=fixture();deps.getArtifacts.mockResolvedValue([{...artifact,...change}])
   await expect(resolver.resolve(selection)).rejects.toThrow()
  }
  const {resolver,deps}=fixture();deps.inspectOwnedOutput.mockResolvedValue({contentIdentity:'sha256:'+'b'.repeat(64),mediaFacts:{mimeType:'video/mp4',sizeBytes:100,width:1024,height:768,frameCount:124,framesPerSecond:24,hasAudio:true,codec:'avc1'}})
  await expect(resolver.resolve(selection)).rejects.toThrow()
 })
 it('rejects credential rotation during preparation and same-name third-party binding',async()=>{
  for(const change of [{credentials:{apiKey:'rotated'}},{providerDefinitionId:'third-party-compatible'}]){
   const {resolver,deps}=fixture();deps.resolveRuntimeBinding.mockResolvedValue({...runtime,...change})
   await expect(resolver.resolve(selection)).rejects.toThrow()
   expect(deps.inspectOwnedOutput).not.toHaveBeenCalled()
  }
 })
 it('keeps scope fingerprint private and separates endpoint/account/key',()=>{
  const binding=resolveVideoV5GatewayBinding(runtime),base=miniMaxH3PrivateScopeFingerprint(binding)
  for(const changed of [{...binding,accountScope:'other'},{...binding,config:{...binding.config,apiKey:'other'}},{...binding,config:{...binding.config,baseUrl:'https://api.minimax.cn'}}])expect(miniMaxH3PrivateScopeFingerprint(changed)).not.toBe(base)
 })
 it('resolves legacy Chat only from its exact conversation and accepted recipe',async()=>{
  const {resolver,deps}=fixture()
  const input={kind:'video_task' as const,taskId:'task-1',conversationId:'chat-1'}
  const result=await resolver.resolve(input)
  expect(result.frozenInputs).toMatchObject({kind:'video_task',recipe:{inputSnapshot:{prompt:'Frozen final scene'}}})
  await expect(resolver.resolve({...input,conversationId:'other'})).rejects.toThrow()
  const {acceptedRecipe:_omitted,...withoutRecipe}=task
  deps.getLegacyTask.mockResolvedValue(withoutRecipe)
  await expect(resolver.resolve(input)).rejects.toThrow()
 })
 it('rejects a credential rotation while owned file inspection is pending',async()=>{
  const {resolver,deps}=fixture()
  deps.resolveRuntimeBinding.mockResolvedValueOnce(runtime).mockResolvedValueOnce({...runtime,credentials:{apiKey:'rotated'}})
  await expect(resolver.resolve(selection)).rejects.toThrow()
  expect(deps.inspectOwnedOutput).toHaveBeenCalledOnce()
 })
 it('copies frozen source snapshots before yielding to another repository operation',async()=>{
  const {resolver,deps}=fixture()
  let mutable=structuredClone(run)
  const originalSnapshot=mutable
  deps.getRun.mockImplementation(async()=>mutable)
  deps.getArtifacts.mockImplementation(async()=>{mutable={...mutable,inputSnapshot:{...mutable.inputSnapshot,prompt:'Changed current draft'}};return [artifact]})
  const result=await resolver.resolve(selection)
  expect(result.frozenInputs.kind==='generation_run'&&result.frozenInputs.run.inputSnapshot.prompt).toBe('Frozen scene')
  expect(result.frozenInputs.kind==='generation_run'&&result.frozenInputs.run).not.toBe(originalSnapshot)
  mutable={...mutable,configurationSnapshot:{...mutable.configurationSnapshot,resolution:'2k'}}
  expect(result.frozenInputs.kind==='generation_run'&&result.frozenInputs.run.configurationSnapshot.resolution).toBe('768p')
 })
 it('aborts without touching sources or credentials',async()=>{
  const {resolver,deps}=fixture(),controller=new AbortController();controller.abort()
  await expect(resolver.resolve(selection,controller.signal)).rejects.toThrow()
  expect(deps.getRun).not.toHaveBeenCalled();expect(deps.resolveRuntimeBinding).not.toHaveBeenCalled()
 })
})
