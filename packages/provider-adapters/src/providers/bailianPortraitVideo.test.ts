import { describe,expect,it,vi } from 'vitest'
import { parseVideoOperationParameters,validateVideoGenerationRequest,type ProviderHttpRequest,type VideoProviderConfig } from '@hoodmagic/video-core'
import { createBailianWanVideoProvider } from './bailianWanVideoProvider'
import { buildBailianPortraitPlan } from './bailianPortraitVideo'
import type { OfficialVideoGenerationRequest } from './officialVideoMedia'
const request=(model='emoji-v1'):OfficialVideoGenerationRequest=>({
 provider:'bailian',model,mode:model==='emoji-v1'?'first_frame':'avatar',prompt:'Preserved inactive draft',duration:5,resolution:model==='liveportrait'?'720p':'512p',ratio:'1:1',generateAudio:false,
 content:[{type:'text',text:'Preserved inactive draft'},{type:'image_url',image_url:{url:'https://fixture.invalid/image'},role:'first_frame'},...(model==='emoji-v1'?[]:[{type:'audio_url' as const,audio_url:{url:'https://fixture.invalid/audio'},role:'reference_audio' as const}])],
 ...(model==='emoji-v1'?{bailian:{emojiPreset:'mengwa_kaixin'}}:{}),
 providerMedia:[{kind:'image',url:'https://fixture.invalid/image',contentIdentity:'sha256:'+ 'a'.repeat(64),mimeType:'image/png',sizeBytes:100,width:1000,height:1000},...(model==='emoji-v1'?[]:[{kind:'audio' as const,url:'https://fixture.invalid/audio',contentIdentity:'sha256:'+ 'b'.repeat(64),mimeType:'audio/mpeg',sizeBytes:100,durationSeconds:5}])]
})
const config={baseUrl:'https://dashscope.aliyuncs.com',apiKey:'synthetic-only',defaultModel:'emoji-v1',models:[]} as unknown as VideoProviderConfig
describe('official portrait detected generation',()=>{
 it.each(['emoji-v1','emo-v1','liveportrait'])('%s validates and runs detection then one submit and only GET recovery',async model=>{
  const req=request(model)
  expect(validateVideoGenerationRequest(req)).toEqual({ok:true})
  const http=vi.fn(async(r:ProviderHttpRequest)=>{
   const detect=r.url.pathname.endsWith('/face-detect')
   const data=detect?{output:model==='emoji-v1'?{bbox_face:[100,100,400,400],ext_bbox_face:[0,0,900,900]}:model==='emo-v1'?{check_pass:true,face_bbox:[100,100,400,400],ext_bbox:[0,0,900,900]}:{pass:true}}:
    {output:{task_id:'task1',task_status:r.method==='GET'?'SUCCEEDED':'PENDING',...(r.method==='GET'?{results:{video_url:'https://fixture.invalid/output.mp4'}}:{})}}
   return {status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(data))}
  })
  const provider=createBailianWanVideoProvider({request:http})
  const created=await provider.createTask(req,config)
  const done=await provider.getTask('task1',config,created)
  expect(done).toMatchObject({status:'succeeded',videoUrl:'https://fixture.invalid/output.mp4'})
  expect(http.mock.calls.map(([r])=>r.method)).toEqual(['POST','POST','GET'])
  expect(http.mock.calls[0]![0].headers).not.toHaveProperty('X-DashScope-Async')
  const payload=JSON.parse(String(http.mock.calls[1]![0].body))
  expect(payload.input).not.toHaveProperty('prompt')
  expect(payload.input).not.toHaveProperty('providerMedia')
  if(model!=='liveportrait')expect(payload.input.face_bbox).toEqual([100,100,400,400])
  expect(http.mock.calls[1]![0].headers?.['X-DashScope-Async']).toBe('enable')
 })
 it.each(['emoji-v1','emo-v1','liveportrait'])('%s failed detection cannot generate',async model=>{
  const http=vi.fn(async()=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify({output:{pass:false,check_pass:false,code:'bad_image'}}))}))
  await expect(createBailianWanVideoProvider({request:http}).createTask(request(model),config)).rejects.toThrow()
  expect(http).toHaveBeenCalledTimes(1)
 })
 it('rejects non-Beijing, invalid templates, missing facts and foreign operation controls before POST',async()=>{
  const http=vi.fn(),provider=createBailianWanVideoProvider({request:http})
  await expect(provider.createTask(request(),{...config,baseUrl:'https://dashscope-intl.aliyuncs.com'})).rejects.toThrow()
  for(const req of [{...request(),bailian:{emojiPreset:'unknown'}},{...request(),bailian:{}},{...request(),avatar:{quality:'pro' as const}}]){
   expect(()=>buildBailianPortraitPlan(req)).toThrow()
  }
  const {providerMedia:_facts,...untrusted}=request()
  expect(()=>buildBailianPortraitPlan(untrusted)).toThrow()
  expect(http).not.toHaveBeenCalled()
 })
 it('rejects malformed detection boxes and never replays uncertain detection POST',async()=>{
  for(const output of [{bbox_face:[100,100,400,400],ext_bbox_face:[0,0,1100,900]},{bbox_face:[-1,2,3,4],ext_bbox_face:[0,0,900,900]}]){
   const http=vi.fn(async()=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify({output}))}))
   await expect(createBailianWanVideoProvider({request:http}).createTask(request(),config)).rejects.toThrow()
   expect(http).toHaveBeenCalledTimes(1)
  }
  const http=vi.fn(async()=>{throw new Error('uncertain')})
  await expect(createBailianWanVideoProvider({request:http}).createTask(request(),config)).rejects.toThrow()
  expect(http).toHaveBeenCalledTimes(1)
 })
 it('preserves explicit zero/false live portrait options and validates public parameter boundaries',()=>{
  const req={...request('liveportrait'),bailian:{livePortrait:{template:'calm' as const,eyeMoveFrequency:0,framesPerSecond:15,mouthMoveStrength:0,pasteBack:false,headMoveStrength:0}}}
  expect(buildBailianPortraitPlan(req).payload.parameters).toEqual({template_id:'calm',eye_move_freq:0,video_fps:15,mouth_move_strength:0,paste_back:false,head_move_strength:0})
  expect(parseVideoOperationParameters({bailian:{livePortrait:{framesPerSecond:31}}})).toBeUndefined()
  expect(parseVideoOperationParameters({bailian:{emo:{face_bbox:[1,2,3,4]}}})).toBeUndefined()
  expect(parseVideoOperationParameters({bailian:{emojiPreset:'mengwa_kaixin'}})).toBeTruthy()
 })
})
