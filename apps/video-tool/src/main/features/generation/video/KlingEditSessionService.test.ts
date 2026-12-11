import {describe,it,expect,vi,afterEach} from 'vitest'
import {mkdir,mkdtemp,rm,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {ProviderHttpClient,VideoProviderConfig,VideoTask} from '@hoodmagic/video-core'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from '@hoodmagic/provider-adapters'
import {KlingEditSessionService,klingEditScope,type KlingEditCapture} from './KlingEditSessionService'
import type {VideoProviderGatewayBinding} from './VideoProviderGateway'
import {parseKlingEditSessionRequest,type KlingEditSessionDto,type KlingEditSessionSource} from '../../../../shared/ipc/klingEditSession'
const directories:string[]=[];afterEach(async()=>{for(const path of directories.splice(0))await rm(path,{recursive:true,force:true})})
const video:OfficialVideoMedia={kind:'video',url:'https://fixture.invalid/video.mp4',contentIdentity:'sha256:'+'a'.repeat(64),mimeType:'video/mp4',sizeBytes:1000,width:720,height:720,durationSeconds:5,framesPerSecond:30}
const source:KlingEditSessionSource={kind:'chat',conversationId:'one',modelConfigId:'model',video:{kind:'asset',assetId:'source'}}
const configuration:VideoProviderConfig={provider:'kling',defaultResolution:'720p',defaultRatio:'adaptive',defaultDuration:5,generateAudio:false,enableWebSearch:false,apiKey:'synthetic-only',defaultModel:'kling-multi-elements',models:[],baseUrl:'https://api-beijing.klingai.com',routingScope:'connection'}
const fixture=async()=>{
 const root=join(process.cwd(),'../../tmp/kling-edit-tests');await mkdir(root,{recursive:true});const dir=await mkdtemp(join(root,'case-'));directories.push(dir)
 let now=1_800_000_000_000,binding:VideoProviderGatewayBinding={provider:'kling',accountScope:'connection',providerProfileId:'profile',modelConfigId:'model',adapterId:'kling.video',contractVersion:1,contract:'kling.video.v1',config:configuration},identity=video.contentIdentity
 const http={request:vi.fn(async r=>{const body=JSON.parse(r.body!),path=r.url.pathname;return{status:200,elapsedMs:0,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify({code:0,data:path.endsWith('init-selection')?{status:0,session_id:'remote-session-secret',normalized_video:'https://fixture.invalid/normalized.mp4?signature=secret',fps:30,original_duration:5000,width:720,height:720,total_frame:150}:path.endsWith('preview-selection')?{status:0,session_id:'remote-session-secret',res:{video:'https://fixture.invalid/mask.mp4?signature=secret'}}:{status:0,session_id:'remote-session-secret',res:{frame_index:body.frame_index}}}))}})} as ProviderHttpClient
 const prepare=vi.fn(async()=>({...video,contentIdentity:identity})),capture=vi.fn(async(input:KlingEditSessionSource):Promise<KlingEditCapture>=>({binding,owner:input.kind==='chat'?'chat:'+input.conversationId:'canvas:'+input.workflowId+':'+input.nodeId,sourceIdentity:identity,video:{...video,contentIdentity:identity},prepare}))
 const materialize=vi.fn(async(_url,key)=>({key:key+'.mp4',mimeType:'video/mp4'}))
 const readCache=vi.fn(async()=> 'data:video/mp4;base64,AAAA')
 const deps={dataDirectory:dir,httpClient:http,capture,resolveBinding:async()=>binding,materialize,readCache,now:()=>now}
 const create=()=>new KlingEditSessionService(deps)
 return{dir,http,prepare,materialize,readCache,service:create(),create,expire:()=>{now+=24*60*60*1000},rotate:()=>{binding={...binding,config:{...binding.config,apiKey:'rotated'}}},changeSource:()=>{identity='sha256:'+'b'.repeat(64)},config:configuration}
}
const initialize=async(f:Awaited<ReturnType<typeof fixture>>)=>await f.service.operate({operation:'initialize',source}) as KlingEditSessionDto
const add=async(f:Awaited<ReturnType<typeof fixture>>,r:KlingEditSessionDto,actionId='add-1',frameIndex=0,points=[{x:.25,y:.75}])=>await f.service.operate({operation:'add',source,receiptId:r.receiptId,expectedRevision:r.selectionRevision,actionId,frameIndex,points}) as KlingEditSessionDto
const generation=(r:KlingEditSessionDto):OfficialVideoGenerationRequest=>({provider:'kling',model:'kling-multi-elements',modelConfigId:'model',mode:'edit',prompt:'Remove bird',content:[{type:'text',text:'Remove bird from <<<video_1>>>'},{type:'video_url',role:'reference_video',video_url:{url:video.url}}],providerMedia:[video],duration:5,resolution:'720p',ratio:'adaptive',generateAudio:false,kling:{editSession:{receiptId:r.receiptId,selectionRevision:r.selectionRevision,editMode:'removal',quality:'std'}},editSessionOwner:'chat:one',editSessionSubmissionId:'accepted-1'})
describe('Main scoped durable Kling edit sessions',()=>{
 it('inspection is read-only and initialization never repeats across restart; renderer sees neither remote IDs nor URLs',async()=>{
  const f=await fixture();expect(await f.service.operate({operation:'inspect',source})).toEqual({kind:'inspection'})
  expect(f.prepare).not.toHaveBeenCalled();expect(f.http.request).not.toHaveBeenCalled()
  const receipt=await initialize(f);await f.create().operate({operation:'initialize',source})
  expect(f.http.request).toHaveBeenCalledOnce()
  expect(JSON.stringify(receipt)).not.toMatch(/remote-session|signature|fixture.invalid|synthetic-only/)
  expect(receipt).toMatchObject({state:'ready',sourcePreview:'data:video/mp4;base64,AAAA'})
 })
 it('retains unknown initialization instead of resubmitting after restart',async()=>{
  const f=await fixture();vi.mocked(f.http.request).mockRejectedValueOnce(Error('lost response'))
  await expect(initialize(f)).rejects.toThrow()
  expect(await f.create().operate({operation:'initialize',source})).toMatchObject({state:'initialization_unknown'})
  expect(f.http.request).toHaveBeenCalledOnce()
 })
 it('tracks exact points/revisions, dedupes actions and requires preview again after changes',async()=>{
  const f=await fixture(),initial=await initialize(f),selected=await add(f,initial)
  await add(f,initial);expect(f.http.request).toHaveBeenCalledTimes(2)
  await expect(f.service.operate({operation:'delete',source,receiptId:selected.receiptId,expectedRevision:1,actionId:'delete-bad',frameIndex:0,points:[{x:.25001,y:.75}]})).rejects.toThrow(/exact/)
  const preview=await f.service.operate({operation:'preview',source,receiptId:selected.receiptId,expectedRevision:1,actionId:'preview-1'}) as KlingEditSessionDto
  expect(preview.previewRevision).toBe(1)
  const deleted=await f.service.operate({operation:'delete',source,receiptId:selected.receiptId,expectedRevision:1,actionId:'delete-1',frameIndex:0,points:[{x:.25,y:.75}]}) as KlingEditSessionDto
  expect(deleted).toMatchObject({selectionRevision:2,selections:[]});expect(deleted.selectionPreview).toBeUndefined()
  await expect(add(f,initial,'stale')).rejects.toThrow(/revision/)
 })
 it('enforces ten frames and ten points, fixed expiry, owner, bytes and account boundaries',async()=>{
  const f=await fixture();let r=await initialize(f)
  for(let frame=0;frame<10;frame++)r=await add(f,r,'frame-'+frame,frame)
  r=await add(f,r,'fill-frame',0,Array.from({length:9},(_,i)=>({x:(i+1)/10,y:.5})))
  await expect(add(f,r,'too-many-points',0,[{x:.01,y:.01}])).rejects.toThrow(/ten points/)
  const count=vi.mocked(f.http.request).mock.calls.length
  await expect(add(f,r,'too-many',10)).rejects.toThrow(/ten/)
  await expect(add(f,r,'frame-out',150)).rejects.toThrow(/outside/)
  await expect(f.service.operate({operation:'clear',source:{...source,conversationId:'other'},receiptId:r.receiptId,expectedRevision:r.selectionRevision,actionId:'foreign'})).rejects.toThrow(/changed/)
  expect(f.http.request).toHaveBeenCalledTimes(count)
  f.expire();await expect(add(f,r,'expired')).rejects.toThrow(/expired/)
  expect(await f.service.operate({operation:'inspect',source})).toMatchObject({receipt:{state:'expired'}})
  const g=await fixture(),other=await initialize(g);g.rotate();await expect(add(g,other)).rejects.toThrow(/changed/)
  const h=await fixture(),changed=await initialize(h);h.changeSource();await expect(add(h,changed)).rejects.toThrow(/changed/)
 })
 it('unknown mutation stays blocked after restart and never silently replays',async()=>{
  const f=await fixture(),r=await initialize(f);vi.mocked(f.http.request).mockRejectedValueOnce(Error('lost response'))
  await expect(add(f,r)).rejects.toThrow()
  const reopened=f.create();expect(await reopened.operate({operation:'add',source,receiptId:r.receiptId,expectedRevision:0,actionId:'add-1',frameIndex:0,points:[{x:.25,y:.75}]})).toMatchObject({state:'operation_unknown'})
  await expect(reopened.operate({operation:'clear',source,receiptId:r.receiptId,expectedRevision:0,actionId:'new-action'})).rejects.toThrow()
  expect(f.http.request).toHaveBeenCalledTimes(2)
 })
 it('holds the selection lock through generation, records accepted IDs and never duplicates known or unknown POST',async()=>{
  const f=await fixture(),r=await add(f,await initialize(f))
  await f.service.operate({operation:'preview',source,receiptId:r.receiptId,expectedRevision:1,actionId:'preview'})
  const task:VideoTask={id:'remote-task',providerTaskId:'remote-task',provider:'kling',model:'kling-multi-elements',mode:'edit',status:'queued',createdAt:'2026-10-16T00:00:00Z',updatedAt:'2026-10-16T00:00:00Z'}
  const submit=vi.fn(async()=>task),request=generation(r)
  await expect(f.service.withSubmission({...request,editSessionOwner:'chat:other'},f.config,submit)).rejects.toMatchObject({code:'kling_edit_preparation_invalid'});expect(submit).not.toHaveBeenCalled()
  await expect(f.service.withSubmission(request,f.config,submit)).resolves.toMatchObject(task)
  await f.create().withSubmission(request,f.config,submit);expect(submit).toHaveBeenCalledOnce()
  const fail=vi.fn(async()=>{throw Error('acceptance unknown')})
  await expect(f.service.withSubmission({...request,editSessionSubmissionId:'accepted-2'},f.config,fail)).rejects.toThrow()
  await expect(f.create().withSubmission({...request,editSessionSubmissionId:'accepted-2'},f.config,fail)).rejects.toThrow(/unknown/)
  expect(fail).toHaveBeenCalledOnce()
  expect(await readFile(join(f.dir,'kling-edit-sessions.json'),'utf8')).not.toContain('synthetic-only')
 })
 it('binds the complete endpoint root and repairs only local preview caches without repeating POST',async()=>{
  expect(klingEditScope(configuration,'connection')).toBe(klingEditScope({...configuration,baseUrl:configuration.baseUrl+'/'},'connection'))
  expect(klingEditScope(configuration,'connection')).not.toBe(klingEditScope({...configuration,baseUrl:configuration.baseUrl+'/other-root'},'connection'))
  const f=await fixture();await initialize(f);f.readCache.mockRejectedValueOnce(Error('local cache removed'))
  await f.service.operate({operation:'initialize',source})
  expect(f.http.request).toHaveBeenCalledOnce();expect(f.materialize).toHaveBeenCalledTimes(2)
 })
 it('strict public IPC rejects raw transports, secrets, remote IDs, nonfinite coordinates and cross-scope extras',()=>{
  for(const input of [{operation:'initialize',source,sessionId:'remote'},{operation:'initialize',source:{...source,url:'https://evil.invalid'}},{operation:'add',source,receiptId:'local',actionId:'action',expectedRevision:0,frameIndex:0,points:[{x:NaN,y:.5}]},{operation:'clear',source,receiptId:'local',actionId:'action',expectedRevision:0,apiKey:'secret'}])expect(()=>parseKlingEditSessionRequest(input)).toThrow()
 })
})
