import {describe,it,expect,vi,afterEach} from 'vitest'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,rm,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {getReviewedVideoModelCapabilities} from '@hoodmagic/video-core'
import {createKlingVideoProvider,type OfficialVideoGenerationRequest} from '@hoodmagic/provider-adapters'
import {createMainKlingEditSessionComposition} from './MainKlingEditSessionComposition'
import {createOfficialVideoHttpClient} from './OfficialVideoTaskService'
import {resolveVideoV5GatewayBinding} from '../features/generation/video/VideoV5RuntimeBinding'
import {VideoResultStore} from '../videos/videoResultStore'
import {inspectVideoInputFile} from '../assets/VideoInputMediaFacts'
import {createKlingEditSessionMedia} from '../../test-support/klingEditSessionMedia'
import type {MainCoreRuntime} from './MainCoreRuntime'
import type {MainWorkflowRuntime} from './MainWorkflowRuntime'
import type {MainOnlyResolvedProviderRuntimeBinding} from '../media/mediaConfigurationV5Service'
import type {KlingEditSessionDto,KlingEditSessionSource} from '../../shared/ipc/klingEditSession'
vi.mock('electron',()=>({ipcMain:{handle:vi.fn(),removeHandler:vi.fn()}}))
const dirs:string[]=[];afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true})})
const fixture=async()=>{
 const root=join(process.cwd(),'../../tmp/kling-edit-composition');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'case-'));dirs.push(dir)
 const media=await createKlingEditSessionMedia(dir),hash=createHash('sha256').update(media.sourceBytes).digest('hex'),facts=await inspectVideoInputFile(media.source,'Video')
 let runtime:MainOnlyResolvedProviderRuntimeBinding={providerDefinitionId:'kling',modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',adapterId:'kling.video',contractVersion:1,mediaKind:'video',upstreamModel:'kling-multi-elements',endpointSchemaId:'endpoint.kling.v1',endpointConfig:{baseUrl:'https://api-beijing.klingai.com'},credentials:{apiKey:'fixture-only'},capabilitySchemaId:'capability.kling.video.v1',capabilityValues:getReviewedVideoModelCapabilities('kling-multi-elements')!}
 const fetch=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=new URL(String(input)),body=init?.body?JSON.parse(String(init.body)):{}
  const data=url.pathname.endsWith('init-selection')?{status:0,session_id:'remote-session',normalized_video:'https://fixture.invalid/normalized.mp4?secret=one',fps:24,original_duration:2000,width:720,height:720,total_frame:48}
   :url.pathname.endsWith('preview-selection')?{status:0,session_id:'remote-session',res:{video:'https://fixture.invalid/selection.mp4?secret=two'}}
   :url.pathname.endsWith('-selection')?{status:0,session_id:'remote-session',res:{frame_index:body.frame_index}}
   :init?.method==='POST'?{task_id:'edited-task',task_status:'submitted'}:{task_id:'edited-task',task_status:'succeed',task_result:{videos:[{url:'https://fixture.invalid/output.mp4'}]}}
  return new Response(JSON.stringify({code:0,data}),{status:200,headers:{'content-type':'application/json'}})
 })
 const download=vi.fn(async(input:URL|string)=>new Response(new Uint8Array(String(input).includes('output')?media.resultBytes:media.sourceBytes),{status:200,headers:{'content-type':'video/mp4'}}))
 const storage={headObject:vi.fn(async()=>({exists:false})),uploadFile:vi.fn(async()=>({publicUrl:'https://fixture.invalid/source.mp4'}))}
 const data={workspaceItems:[{kind:'chat',id:'chat'}],tasks:[],assetCache:{items:[{id:'asset',assetType:'Video',status:'Active',libraryKind:'local',localFilePath:media.source,contentHash:hash}]},settings:{objectStorage:{}}}
 const ref={kind:'asset',origin:'uploaded_asset',assetId:'asset',contentHash:hash,contentIdentity:'sha256:'+hash,mediaKind:'video',role:'reference_video',order:0}
 const captureMainAuthoredVideoCommand=vi.fn(async(input:{expectedNodeRevision:number})=>{if(input.expectedNodeRevision!==4)throw Error('stale');return{configurationSnapshot:{modelId:'kling-multi-elements',modelConfigId:'model',generationMode:'edit'},inputSnapshot:{prompt:'Remove selected shape',references:[ref]}}})
 const core={getVideoToolDataDir:()=>dir,readVideoToolData:async()=>data,getMediaConfigurationV5Service:()=>({resolveRuntimeBinding:async()=>runtime}),getProviderGenerationAdapterRegistry:()=>({assertRuntimeBinding:vi.fn()}),getProviderHttpFetch:()=>fetch,getExternalNetworkTransport:()=>({fetch:download}),objectStorageService:storage} as unknown as MainCoreRuntime
 const workflows={getGenerationRuntimeHost:()=>({captureMainAuthoredVideoCommand})} as unknown as MainWorkflowRuntime
 return{core,workflows,media,hash,facts,dir,fetch,download,storage,captureMainAuthoredVideoCommand,service:createMainKlingEditSessionComposition(core,workflows),binding:()=>resolveVideoV5GatewayBinding(runtime),rotate:()=>{runtime={...runtime,credentials:{apiKey:'rotated'}}}}
}
const chat:KlingEditSessionSource={kind:'chat',conversationId:'chat',modelConfigId:'model',video:{kind:'asset',assetId:'asset'}}
describe('production Kling edit-session Main composition with actual synthetic bytes',()=>{
 it('inspects without upload/POST, explicitly prepares once, keeps previews local and preserves original',async()=>{
  const f=await fixture()
  expect(await f.service.operate({operation:'inspect',source:chat})).toEqual({kind:'inspection'})
  expect(f.storage.uploadFile).not.toHaveBeenCalled();expect(f.fetch).not.toHaveBeenCalled()
  const receipt=await f.service.operate({operation:'initialize',source:chat}) as KlingEditSessionDto
  expect(f.storage.uploadFile).toHaveBeenCalledOnce();expect(f.download).toHaveBeenCalledOnce()
  expect(receipt.sourcePreview).toBe('data:video/mp4;base64,'+f.media.sourceBytes.toString('base64'))
  expect(JSON.stringify(receipt)).not.toMatch(/secret=|remote-session|fixture-only|fixture.invalid/)
  await createMainKlingEditSessionComposition(f.core,f.workflows).operate({operation:'initialize',source:chat})
  expect(f.fetch).toHaveBeenCalledOnce()
  expect(await readFile(f.media.source)).toEqual(f.media.sourceBytes)
 })
 it('uses actual source hashes, saved Canvas revision and original owner/account, never renderer metadata',async()=>{
  const f=await fixture(),canvas={kind:'canvas' as const,workflowId:'workflow',nodeId:'node',expectedNodeRevision:4}
  await expect(f.service.operate({operation:'inspect',source:{...canvas,expectedNodeRevision:3}})).rejects.toThrow('stale')
  const r=await f.service.operate({operation:'initialize',source:canvas}) as KlingEditSessionDto
  expect(f.captureMainAuthoredVideoCommand).toHaveBeenCalled()
  await expect(f.service.operate({operation:'clear',source:chat,receiptId:r.receiptId,actionId:'cross-owner',expectedRevision:0})).rejects.toThrow('changed')
  await writeFile(f.media.source,f.media.resultBytes)
  await expect(f.service.operate({operation:'inspect',source:chat})).rejects.toThrow('bytes changed')
  expect(f.fetch).toHaveBeenCalledOnce()
 })
 it('roundtrips native selection, accepted generation/query and safe local result without a second POST',async()=>{
  const f=await fixture(),initial=await f.service.operate({operation:'initialize',source:chat}) as KlingEditSessionDto
  const selected=await f.service.operate({operation:'add',source:chat,receiptId:initial.receiptId,actionId:'add',expectedRevision:0,frameIndex:12,points:[{x:.5,y:.5}]}) as KlingEditSessionDto
  await f.service.operate({operation:'preview',source:chat,receiptId:initial.receiptId,actionId:'preview',expectedRevision:1})
  const request:OfficialVideoGenerationRequest={provider:'kling',model:'kling-multi-elements',modelConfigId:'model',mode:'edit',prompt:'Remove shape',duration:5,resolution:'720p',ratio:'adaptive',generateAudio:false,content:[{type:'text',text:'Remove shape from <<<video_1>>>'},{type:'video_url',role:'reference_video',video_url:{url:'https://fixture.invalid/source.mp4'}}],providerMedia:[{kind:'video',url:'https://fixture.invalid/source.mp4',contentIdentity:'sha256:'+f.hash,...f.facts}],kling:{editSession:{receiptId:selected.receiptId,selectionRevision:1,editMode:'removal',quality:'std'}},editSessionOwner:'chat:chat',editSessionSubmissionId:'persisted-chat-task'}
  const provider=createKlingVideoProvider(createOfficialVideoHttpClient(f.fetch),{withMultiElements:(r,c,submit)=>f.service.withSubmission(r,c,submit)})
  const accepted=await provider.createTask(request,f.binding().config)
  expect(accepted.providerTaskId).toBe('edited-task')
  await provider.createTask(request,f.binding().config)
  const result=await provider.getTask('edited-task',f.binding().config,accepted)
  expect(result.status).toBe('succeeded')
  const store=new VideoResultStore({directory:join(f.dir,'owned-result'),networkTransport:f.core.getExternalNetworkTransport()})
  const saved=await store.persist('accepted-result',result.videoUrl!)
  expect(saved.fileUrl).toBe('hoodmagic-media://artifact/accepted-result');expect(await readFile(saved.filePath)).toEqual(f.media.resultBytes)
  expect(await readFile(f.media.source)).toEqual(f.media.sourceBytes)
  const generations=f.fetch.mock.calls.filter(([u,init])=>new URL(String(u)).pathname==='/v1/videos/multi-elements'&&init?.method==='POST')
  expect(generations).toHaveLength(1);expect(JSON.parse(String(generations[0]![1]!.body))).toMatchObject({external_task_id:'hm-persisted-chat-task',session_id:'remote-session',edit_mode:'removal'})
  f.rotate();await expect(f.service.withSubmission({...request,editSessionSubmissionId:'new'},f.binding().config,vi.fn())).rejects.toThrow()
 })
})
