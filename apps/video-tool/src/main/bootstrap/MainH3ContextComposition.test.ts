import {afterEach,describe,it,expect,vi} from 'vitest'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {getReviewedVideoModelCapabilities} from '@hoodmagic/video-core'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../media/mediaConfigurationV5Service'
import type {MainCoreRuntime} from './MainCoreRuntime'
import type {MainWorkflowRuntime} from './MainWorkflowRuntime'
import type {H3ContextReceiptDto,H3ContextChatSource} from '../../shared/ipc/miniMaxContext'
import {parseH3ContextRequest} from '../../shared/ipc/miniMaxContext'
import {createMainH3ContextComposition} from './MainH3ContextComposition'
vi.mock('electron',()=>({ipcMain:{handle:vi.fn(),removeHandler:vi.fn()}}))
const dirs:string[]=[]
afterEach(async()=>{for(const p of dirs.splice(0))await rm(p,{recursive:true,force:true})})
const source:H3ContextChatSource={kind:'chat',conversationId:'chat-1',modelConfigId:'model-1',prompt:'Original prompt',mode:'text_only',duration:5,ratio:'16:9',references:[]}
const fixture=async()=>{
 const dir=await mkdtemp(join(tmpdir(),'h3-context-composition-'));dirs.push(dir)
 let runtime:MainOnlyResolvedProviderRuntimeBinding={modelConfigId:'model-1',providerProfileId:'profile-1',providerConnectionId:'connection-1',providerDefinitionId:'minimax',adapterId:'minimax.h3',contractVersion:1,mediaKind:'video',upstreamModel:'MiniMax-H3',endpointSchemaId:'endpoint.minimax-h3.v1',endpointConfig:{baseUrl:'https://api.minimax.io'},credentials:{apiKey:'synthetic-only'},capabilitySchemaId:'capability.minimax.h3.v1',capabilityValues:getReviewedVideoModelCapabilities('MiniMax-H3')!}
 const fetch=vi.fn(async(_input:RequestInfo|URL,init?:RequestInit)=>new Response(JSON.stringify(init?.method==='POST'?{task_id:'context-1'}:{task:{id:'context-1',model:'MiniMax-H3',status:'succeeded',task_type:'h3_context_ir',modality:'text',content:{prompt:'Enhanced frozen prompt'},usage:{total_tokens:25,prompt_tokens:10,completion_tokens:15}}}),{status:200,headers:{'content-type':'application/json'}}))
 const references=vi.fn(async()=>({availability:'available',url:'https://fixture.invalid/verified.png',contentIdentity:'sha256:'+'a'.repeat(64),mediaFacts:{mimeType:'image/png',sizeBytes:100,width:512,height:512}}))
 const prepareRun=vi.fn(async()=>({request:{provider:'minimax',model:'MiniMax-H3',mode:'text_only',prompt:'Frozen Canvas prompt',content:[{type:'text',text:'Frozen Canvas prompt'}],resolution:'768p',ratio:'16:9',duration:5,generateAudio:false}}))
 const captureMainAuthoredVideoCommand=vi.fn(async(input:{expectedNodeRevision:number})=>{
  if(input.expectedNodeRevision!==4)throw Error('stale revision')
  return{type:'start_generation',commandId:'capture-only',workflowId:'workflow-1',nodeId:'node-1',mediaKind:'video',owner:{kind:'canvas',workspaceItemId:'canvas-1',workflowId:'workflow-1',nodeId:'node-1'},inputSnapshot:{prompt:'Frozen Canvas prompt',references:[]},configurationSnapshot:{providerId:'profile-1',modelConfigId:'model-1',modelId:'MiniMax-H3',generationMode:'text_only',resolution:'768p',ratio:'16:9',duration:5,generateAudio:false},submittedBy:'user',expectedNodeRevision:4}
 })
 const start=vi.fn(),host={captureMainAuthoredVideoCommand,start}
 const data={workspaceItems:[{kind:'chat',id:'chat-1'}],assetCache:{items:[{id:'asset-1',assetType:'Image',status:'Active',contentHash:'a'.repeat(64)}]}}
 const core={getVideoToolDataDir:()=>dir,readVideoToolData:async()=>data,getVideoAuxiliaryPreparation:()=>({resolveReference:references,prepareRun}),getMediaConfigurationV5Service:()=>({resolveRuntimeBinding:async()=>runtime}),getProviderGenerationAdapterRegistry:()=>({assertRuntimeBinding:vi.fn()}),getProviderHttpFetch:()=>fetch} as unknown as MainCoreRuntime
 const workflows={getGenerationRuntimeHost:()=>host} as unknown as MainWorkflowRuntime
 return{core,workflows,fetch,references,prepareRun,captureMainAuthoredVideoCommand,start,rotate:()=>{runtime={...runtime,credentials:{apiKey:'rotated'}}},service:createMainH3ContextComposition(core,workflows)}
}
describe('production ContextIR composition and durable recovery',()=>{
 it('is explicit and text-only, persists results/usage and never creates video or repeats POST after restart',async()=>{
  const f=await fixture()
  await expect(f.service.operate({operation:'inspect',source})).resolves.toEqual({kind:'inspection',receipts:[]})
  expect(f.fetch).not.toHaveBeenCalled();expect(f.references).not.toHaveBeenCalled()
  const receipt=await f.service.operate({operation:'interpret',source}) as H3ContextReceiptDto
  expect(String(f.fetch.mock.calls[0]![0])).toBe('https://api.minimax.io/v2/h3_context_ir')
  const reopened=createMainH3ContextComposition(f.core,f.workflows)
  await reopened.operate({operation:'interpret',source})
  await expect(reopened.operate({operation:'refresh',receiptId:receipt.receiptId})).resolves.toMatchObject({prompt:'Enhanced frozen prompt',usage:{totalTokens:25}})
  await reopened.operate({operation:'refresh',receiptId:receipt.receiptId})
  expect(f.fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1);expect(f.start).not.toHaveBeenCalled()
 })
 it('uses authoritative asset hashes/roles only after explicit interpretation',async()=>{
  const f=await fixture(),input={...source,mode:'first_frame' as const,references:[{assetId:'asset-1',role:'first_frame' as const}]}
  await f.service.operate({operation:'inspect',source:input});expect(f.references).not.toHaveBeenCalled()
  await f.service.operate({operation:'interpret',source:input})
  expect(f.references.mock.calls).toHaveLength(1)
  expect(JSON.parse(String(f.fetch.mock.calls[0]![1]?.body))).toMatchObject({ratio:'adaptive',content:[{type:'text',text:'Original prompt'},{type:'image_url',image_url:{url:'https://fixture.invalid/verified.png'},role:'first_frame'}]})
 })
 it('freezes a Canvas command without inserting a video run and rejects stale revision',async()=>{
  const f=await fixture(),input={kind:'canvas' as const,workflowId:'workflow-1',nodeId:'node-1',expectedNodeRevision:4}
  await f.service.operate({operation:'inspect',source:input});expect(f.prepareRun).not.toHaveBeenCalled();expect(f.start).not.toHaveBeenCalled()
  await f.service.operate({operation:'interpret',source:input})
  expect(f.prepareRun).toHaveBeenCalledOnce();expect(f.start).not.toHaveBeenCalled()
  expect(JSON.parse(String(f.fetch.mock.calls[0]![1]?.body))).toMatchObject({content:[{type:'text',text:'Frozen Canvas prompt'}]})
  await expect(f.service.operate({operation:'interpret',source:{...input,expectedNodeRevision:3}})).rejects.toThrow(/stale/)
 })
 it('retains an unknown tombstone instead of retrying on reopening',async()=>{
  const f=await fixture();f.fetch.mockRejectedValue(Error('synthetic lost response'))
  await expect(f.service.operate({operation:'interpret',source})).rejects.toThrow()
  await expect(createMainH3ContextComposition(f.core,f.workflows).operate({operation:'interpret',source})).resolves.toMatchObject({state:'submission_unknown'})
  expect(f.fetch).toHaveBeenCalledOnce()
 })
 it('rejects foreign Chat, account rotation and arbitrary renderer transport',async()=>{
  const f=await fixture();await expect(f.service.operate({operation:'inspect',source:{...source,conversationId:'other'}})).rejects.toThrow()
  const receipt=await f.service.operate({operation:'interpret',source}) as H3ContextReceiptDto
  f.rotate();await expect(f.service.operate({operation:'refresh',receiptId:receipt.receiptId})).rejects.toThrow(/account changed/)
  for(const extra of [{url:'https://fixture.invalid/x'},{providerMedia:[]},{taskId:'remote'},{apiKey:'injected'}])expect(()=>parseH3ContextRequest({operation:'interpret',source:{...source,...extra}})).toThrow()
 })
})
