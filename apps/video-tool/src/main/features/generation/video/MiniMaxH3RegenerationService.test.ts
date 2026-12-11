import {afterEach,describe,expect,it,vi} from 'vitest'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {getReviewedVideoModelCapabilities,type ProviderHttpRequest,type VideoTask} from '@hoodmagic/video-core'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../../../media/mediaConfigurationV5Service'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import {MiniMaxH3RegenerationService} from './MiniMaxH3RegenerationService'
import {miniMaxH3PrivateScopeFingerprint,type MiniMaxH3ResolvedRegenerationSource} from './MiniMaxH3RegenerationSourceResolver'
import {resolveVideoV5GatewayBinding} from './VideoV5RuntimeBinding'
import {parseH3RegenerationRequest,type H3RegenerationReceiptDto} from '../../../../shared/ipc/miniMaxRegeneration'
const dirs:string[]=[]
afterEach(async()=>{for(const path of dirs.splice(0))await rm(path,{recursive:true,force:true})})
const hash='sha256:'+'a'.repeat(64),now=Date.now(),createdAt=new Date(now-60000).toISOString()
const runtime:MainOnlyResolvedProviderRuntimeBinding={modelConfigId:'model-1',providerProfileId:'profile-1',providerConnectionId:'connection-1',providerDefinitionId:'minimax',adapterId:'minimax.h3',contractVersion:1,mediaKind:'video',upstreamModel:'MiniMax-H3',endpointSchemaId:'endpoint.minimax-h3.v1',endpointConfig:{baseUrl:'https://api.minimax.io'},credentials:{apiKey:'synthetic-only'},capabilitySchemaId:'capability.minimax.h3.v1',capabilityValues:getReviewedVideoModelCapabilities('MiniMax-H3')!}
const binding=resolveVideoV5GatewayBinding(runtime)
const originalRequest:OfficialVideoGenerationRequest={provider:'minimax',model:'MiniMax-H3',mode:'text_only',prompt:'Frozen scene',content:[{type:'text',text:'Frozen scene'}],duration:5,resolution:'768p',ratio:'16:9',generateAudio:false}
const baseVideo:OfficialVideoMedia={kind:'video',url:'https://fixture.invalid/owned.mp4',contentIdentity:hash,mimeType:'video/mp4',sizeBytes:10000,width:1024,height:768,framesPerSecond:24,frameCount:124,hasAudio:true,codec:'avc1'}
const recipe={version:1 as const,inputSnapshot:{prompt:'Frozen scene',references:[]},configurationSnapshot:{provider:'minimax' as const,model:'MiniMax-H3',modelConfigId:'model-1',generationMode:'text_only' as const,resolution:'768p' as const,ratio:'16:9' as const,duration:5,generateAudio:false}}
const task:VideoTask={id:'task-1',conversationId:'chat-1',provider:'minimax',model:'MiniMax-H3',mode:'text_only',status:'succeeded',createdAt,updatedAt:createdAt,acceptedRecipe:recipe}
const source:MiniMaxH3ResolvedRegenerationSource={source:{localSourceId:'task-1',providerTaskId:'original-1',providerConnectionId:'connection-1',model:'MiniMax-H3',resolution:'768p',createdAt,contentIdentity:hash},binding,scopeFingerprint:miniMaxH3PrivateScopeFingerprint(binding),output:{kind:'video_task',task},mediaFacts:baseVideo,frozenInputs:{kind:'video_task',task,recipe}}
const selection={kind:'video_task' as const,taskId:'task-1',conversationId:'chat-1'}
const response=(value:unknown)=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(value))})
const fixture=async()=>{
 const dir=await mkdtemp(join(tmpdir(),'h3-regeneration-service-'));dirs.push(dir)
 const http=vi.fn(async(r:ProviderHttpRequest)=>response(r.method==='POST'?{task_id:'regeneration-1'}:{task:r.url.pathname.endsWith('original-1')?{id:'original-1',model:'MiniMax-H3',status:'succeeded',task_type:'generation',modality:'video',resolution:'768P',created_at:Math.floor(now/1000)-60}:{id:'regeneration-1',model:'MiniMax-H3',status:'succeeded',task_type:'regeneration',modality:'video',resolution:'2K',created_at:Math.floor(now/1000),content:{url:'https://fixture.invalid/result.mp4'}}}))
 const deps={dataDirectory:dir,httpClient:{request:http},sourceResolver:{resolve:vi.fn(async()=>source)},resolveBinding:vi.fn(async()=>binding),prepareBase:vi.fn(async()=>({originalRequest,baseVideo})),adopt:vi.fn(async()=>({kind:'video_task' as const,taskId:'adopted-1',conversationId:'chat-1'})),now:()=>now}
 return{dir,http,deps,service:new MiniMaxH3RegenerationService(deps)}
}
describe('durable original-request H3 regeneration lifecycle',()=>{
 it('inspection never prepares transport or calls the provider and never exposes private IDs',async()=>{
  const f=await fixture(),result=await f.service.operate({operation:'inspect',source:selection})
  expect(result).toEqual({kind:'inspection',sourceTaskEligible:true,baseVideoEligible:true,receipts:[]})
  expect(f.http).not.toHaveBeenCalled();expect(f.deps.prepareBase).not.toHaveBeenCalled();expect(JSON.stringify(result)).not.toContain('original-1')
 })
 it('creates once under concurrent clicks, recovers by known GET after restart and adopts once',async()=>{
  const f=await fixture(),request={operation:'start' as const,source:selection,method:'source_task' as const,watermark:false}
  const [a,b]=await Promise.all([f.service.operate(request),f.service.operate(request)])
  expect(a).toEqual(b);expect(f.http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
  const receipt=a as H3RegenerationReceiptDto,reopened=new MiniMaxH3RegenerationService(f.deps)
  expect(await reopened.operate({operation:'refresh',receiptId:receipt.receiptId})).toMatchObject({state:'succeeded',result:{taskId:'adopted-1'}})
  await reopened.operate({operation:'refresh',receiptId:receipt.receiptId})
  expect(f.deps.adopt).toHaveBeenCalledOnce();expect(f.http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
  expect(f.deps.prepareBase).not.toHaveBeenCalled()
 })
 it('persists the unknown boundary before POST and never falls back after transport uncertainty',async()=>{
  const f=await fixture()
  f.http.mockImplementation(async r=>{
   if(r.method==='POST'){const ledger=JSON.parse(await readFile(join(f.dir,'minimax-h3-regeneration.json'),'utf8'));expect(ledger.rows[0].state).toBe('submission_unknown');throw new Error('synthetic lost response')}
   return response({task:{id:'original-1',model:'MiniMax-H3',status:'succeeded',task_type:'generation',modality:'video',resolution:'768P',created_at:Math.floor(now/1000)-60}})
  })
  await expect(f.service.operate({operation:'start',source:selection,method:'source_task',watermark:false})).rejects.toThrow()
  const reopened=new MiniMaxH3RegenerationService(f.deps)
  const result=await reopened.operate({operation:'start',source:{conversationId:'chat-1',taskId:'task-1',kind:'video_task'},method:'base_video',watermark:true}) as H3RegenerationReceiptDto
  expect(result.state).toBe('submission_unknown');await reopened.operate({operation:'refresh',receiptId:result.receiptId})
  expect(f.http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1);expect(f.deps.prepareBase).not.toHaveBeenCalled()
 })
 it('base-video action uses the frozen recipe and only prepares after explicit start',async()=>{
  const f=await fixture();await f.service.operate({operation:'inspect',source:selection})
  await f.service.operate({operation:'start',source:selection,method:'base_video',watermark:true})
  expect(f.deps.prepareBase).toHaveBeenCalledOnce();expect(f.http).toHaveBeenCalledOnce()
  expect(JSON.parse(String(f.http.mock.calls[0]![0].body))).toEqual({model:'MiniMax-H3',resolution:'2K',aigc_watermark:true,content:[{type:'text',text:'Frozen scene'},{type:'video_url',video_url:{url:baseVideo.url},role:'base_video'}]})
 })
 it('rejects account rotation after preparation, before any provider call',async()=>{
  const f=await fixture();f.deps.resolveBinding.mockResolvedValue({...binding,config:{...binding.config,apiKey:'rotated'}})
  await expect(f.service.operate({operation:'start',source:selection,method:'base_video',watermark:false})).rejects.toThrow(/account changed/)
  expect(f.http).not.toHaveBeenCalled()
 })
 it('rejects changed account and changed owned bytes during known-ID recovery',async()=>{
  const f=await fixture(),receipt=await f.service.operate({operation:'start',source:selection,method:'source_task',watermark:false}) as H3RegenerationReceiptDto
  f.deps.resolveBinding.mockResolvedValue({...binding,config:{...binding.config,apiKey:'rotated'}})
  await expect(f.service.operate({operation:'refresh',receiptId:receipt.receiptId})).rejects.toThrow()
  f.deps.resolveBinding.mockResolvedValue(binding);f.deps.sourceResolver.resolve.mockResolvedValue({...source,source:{...source.source,contentIdentity:'sha256:'+'b'.repeat(64)}})
  await expect(f.service.operate({operation:'refresh',receiptId:receipt.receiptId})).rejects.toThrow(/source changed/)
  expect(f.deps.adopt).not.toHaveBeenCalled();expect(f.http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
 })
 it('recovers local adoption failure with GET only, never with a new paid generation',async()=>{
  const f=await fixture(),receipt=await f.service.operate({operation:'start',source:selection,method:'source_task',watermark:false}) as H3RegenerationReceiptDto
  f.deps.adopt.mockRejectedValueOnce(Error('synthetic local save failure'))
  await expect(f.service.operate({operation:'refresh',receiptId:receipt.receiptId})).rejects.toThrow()
  await expect(new MiniMaxH3RegenerationService(f.deps).operate({operation:'refresh',receiptId:receipt.receiptId})).resolves.toMatchObject({result:{taskId:'adopted-1'}})
  expect(f.http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
 })
 it('strict public payloads accept local ownership only and reject remote IDs, URLs and new prompts',()=>{
  const request={operation:'start',source:selection,method:'source_task',watermark:false}
  expect(parseH3RegenerationRequest(request)).toEqual(request)
  for(const extra of [{providerTaskId:'remote'},{baseVideo:'https://fixture.invalid/x.mp4'},{prompt:'changed'},{apiKey:'injected'}])expect(()=>parseH3RegenerationRequest({...request,...extra})).toThrow()
  expect(()=>parseH3RegenerationRequest({...request,source:{...selection,url:'https://fixture.invalid/x'}})).toThrow()
 })
})
