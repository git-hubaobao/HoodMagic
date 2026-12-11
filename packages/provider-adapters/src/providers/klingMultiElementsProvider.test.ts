import {describe,it,expect,vi} from 'vitest'
import type {ProviderHttpClient,VideoProviderConfig} from '@hoodmagic/video-core'
import {assertKlingSelectionVideo,buildKlingMultiElementsBody,createKlingMultiElementsProvider} from './klingMultiElementsProvider'
import {createKlingVideoProvider} from './klingVideoProvider'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from './officialVideoMedia'
const config:VideoProviderConfig={provider:'kling',defaultResolution:'720p',defaultRatio:'adaptive',defaultDuration:5,generateAudio:false,enableWebSearch:false,apiKey:'synthetic-only',defaultModel:'kling-multi-elements',models:[],baseUrl:'https://api-beijing.klingai.com',routingScope:'connection'}
const video:OfficialVideoMedia={kind:'video',url:'https://fixture.invalid/original.mp4',contentIdentity:'sha256:'+'a'.repeat(64),mimeType:'video/mp4',sizeBytes:1000,width:1280,height:720,durationSeconds:5,framesPerSecond:30}
const proof={sessionId:'remote-session',sourceIdentity:video.contentIdentity,selectionRevision:2,selected:true,previewed:true}
const request=():OfficialVideoGenerationRequest=>({provider:'kling',model:'kling-multi-elements',modelConfigId:'model',mode:'edit',prompt:'Remove the selected bird',content:[{type:'text',text:'编辑主源@视频1。\nRemove the selected bird'},{type:'video_url',role:'reference_video',video_url:{url:video.url}}],providerMedia:[video],duration:5,resolution:'720p',ratio:'adaptive',generateAudio:false,kling:{editSession:{receiptId:'local-receipt',selectionRevision:2,editMode:'removal',quality:'std'}},editSessionOwner:'chat:one',editSessionSubmissionId:'accepted-1'})
const response=(data:unknown)=>({status:200,elapsedMs:0,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify({code:0,data}))})
describe('official Kling model-less multimodal edit contract',()=>{
 it('builds the exact native removal body and aliases, without a fictional upstream model',()=>{
  expect(buildKlingMultiElementsBody(request(),proof)).toEqual({session_id:'remote-session',edit_mode:'removal',prompt:'编辑主源<<<video_1>>>。\nRemove the selected bird',mode:'std',duration:'5'})
 })
 it.each([0,1,2,3])('enforces addition reference image count %s',count=>{
  const r=request();r.kling={editSession:{...r.kling!.editSession!,editMode:'addition',quality:'pro'}}
  for(let i=1;i<=count;i++){const url='https://fixture.invalid/'+i+'.png';r.content.push({type:'image_url',image_url:{url},role:'reference_image'});r.providerMedia=[...r.providerMedia!,{kind:'image',url,contentIdentity:'sha256:'+'b'.repeat(64),mimeType:'image/png',sizeBytes:100,width:300,height:300}];(r.content[0] as {text:string}).text+=' @图片'+i}
  if(count===1||count===2)expect(buildKlingMultiElementsBody(r,proof)).toMatchObject({edit_mode:'addition',mode:'pro',image_list:Array.from({length:count},(_,i)=>({image:'https://fixture.invalid/'+(i+1)+'.png'}))})
  else expect(()=>buildKlingMultiElementsBody(r,proof)).toThrow()
 })
 it.each([{durationSeconds:6},{durationSeconds:10.1},{framesPerSecond:29.97},{width:719},{height:2161},{mimeType:'video/webm'},{contentIdentity:'renderer-supplied'}])('rejects actual source facts %j',change=>expect(()=>assertKlingSelectionVideo({...video,...change})).toThrow())
 it('enforces session proof, ownership identity, preview, settings and duration couplings',()=>{
  const r=request()
  for(const bad of [undefined,{...proof,previewed:false},{...proof,selected:false},{...proof,sourceIdentity:'sha256:'+'b'.repeat(64)},{...proof,selectionRevision:1}])expect(()=>buildKlingMultiElementsBody(r,bad)).toThrow()
  expect(()=>buildKlingMultiElementsBody({...r,kling:{...r.kling,multiShot:false}},proof)).toThrow()
  expect(()=>buildKlingMultiElementsBody({...r,content:[{type:'text',text:'Edit <<<video_1>>> with <<<image_3>>>'},...r.content.filter(c=>c.type!=='text')]},proof)).toThrow()
  for(const change of [{duration:10},{generateAudio:true},{seed:1},{editRange:{startSeconds:0,endSeconds:1}},{model:'kling-3.0-omni'},{mode:'reference' as const}])expect(()=>buildKlingMultiElementsBody({...r,...change},proof)).toThrow()
 })
 it('uses documented init/add/delete/clear/preview endpoints and rejects remote identity mismatches',async()=>{
  const calls:{url:URL;body?:string}[]=[]
  const client={request:vi.fn(async(r)=>{calls.push(r);const path=r.url.pathname;return response(path.endsWith('init-selection')?{status:0,session_id:'remote-session',normalized_video:'https://fixture.invalid/normalized.mp4',fps:30,original_duration:5000,width:1280,height:720,total_frame:150}:path.endsWith('preview-selection')?{status:0,session_id:'remote-session',res:{video:'https://fixture.invalid/preview.mp4'}}:{status:0,session_id:'remote-session',res:{frame_index:5}})})} as ProviderHttpClient
  const provider=createKlingMultiElementsProvider(client),session=await provider.initialize(video,config)
  expect(session).toMatchObject({sessionId:'remote-session',fps:30,totalFrames:150})
  await provider.selection('add',session.sessionId,5,[{x:.25,y:.75}],config)
  await provider.selection('delete',session.sessionId,5,[{x:.25,y:.75}],config)
  await provider.clear(session.sessionId,config);await provider.preview(session.sessionId,config)
  expect(calls.map(r=>r.url.pathname)).toEqual(['init-selection','add-selection','delete-selection','clear-selection','preview-selection'].map(s=>'/v1/videos/multi-elements/'+s))
  expect(JSON.parse(calls[1]!.body!)).toEqual({session_id:'remote-session',frame_index:5,points:[{x:.25,y:.75}]})
  vi.mocked(client.request).mockResolvedValueOnce(response({status:0,session_id:'foreign',res:{frame_index:5}}))
  await expect(provider.selection('add',session.sessionId,5,[{x:.25,y:.75}],config)).rejects.toThrow()
 })
 it('creates and queries the accepted task with safe results and no default menu-side submission',async()=>{
  const client={request:vi.fn(async r=>response(r.method==='POST'?{task_id:'task-1',task_status:'submitted'}:{task_id:'task-1',task_status:'succeed',task_result:{videos:[{url:'https://fixture.invalid/result.mp4'}]}}))} as ProviderHttpClient
  const withMultiElements=vi.fn(async(_r,_c,submit)=>submit(proof)),provider=createKlingVideoProvider(client,{withMultiElements})
  expect(client.request).not.toHaveBeenCalled()
  const task=await provider.createTask(request(),config)
  const post=vi.mocked(client.request).mock.calls[0]![0]
  expect(post.url.pathname).toBe('/v1/videos/multi-elements');expect(JSON.parse(typeof post.body==='string'?post.body:new TextDecoder().decode(post.body))).toMatchObject({external_task_id:'hm-accepted-1'})
  expect(JSON.stringify(task)).not.toMatch(/session_id|remote-session|editSessionOwner|synthetic-only/)
  expect(task.request).toBeUndefined()
  await expect(provider.getTask('task-1',config,task)).resolves.toMatchObject({status:'succeeded',videoUrl:'https://fixture.invalid/result.mp4'})
  expect(vi.mocked(client.request).mock.calls[1]![0].url.pathname).toBe('/v1/videos/multi-elements/task-1')
  expect(vi.mocked(client.request).mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
 })
})
