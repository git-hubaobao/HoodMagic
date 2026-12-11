import {describe,it,expect,vi} from 'vitest'
import {parseVideoOperationParameters,type ProviderHttpRequest,type VideoProviderConfig} from '@hoodmagic/video-core'
import {createBailianWanVideoProvider} from './bailianWanVideoProvider'
import {buildAnimateAnyonePlan} from './bailianAnimateAnyoneVideo'
import type {OfficialVideoGenerationRequest} from './officialVideoMedia'
const request=():OfficialVideoGenerationRequest=>({provider:'bailian',model:'animate-anyone-gen2',mode:'first_frame',prompt:'Preserved inactive draft',duration:5,resolution:'720p',ratio:'16:9',generateAudio:false,
content:[{type:'text',text:'Preserved inactive draft'},{type:'image_url',image_url:{url:'https://fixture.invalid/image'},role:'first_frame'}],
bailian:{animateAnyone:{templateReceiptId:'opaque-template',useReferenceImageBackground:false}},
providerMedia:[{kind:'image',url:'https://fixture.invalid/image',contentIdentity:'sha256:'+ 'a'.repeat(64),mimeType:'image/png',sizeBytes:100,width:1000,height:1000}]})
const template={templateId:'private-template',durationSeconds:37,sourceContentIdentity:'sha256:'+ 'b'.repeat(64)}
const config={baseUrl:'https://dashscope.aliyuncs.com',apiKey:'synthetic-only',defaultModel:'animate-anyone-gen2',models:[]} as unknown as VideoProviderConfig
const response=(value:unknown)=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(value))})
describe('AnimateAnyone generation consumer',()=>{
it('uses scoped template, required detection, then one generation; source duration is never clamped or sent',async()=>{
 const http=vi.fn(async(r:ProviderHttpRequest)=>response(r.url.pathname.endsWith('/aa-detect')?{output:{check_pass:true,bodystyle:'full'}}:{output:{task_id:'accepted',task_status:r.method==='GET'?'SUCCEEDED':'PENDING',...(r.method==='GET'?{video_url:'https://fixture.invalid/output'}:{})}}))
 const resolve=vi.fn(async()=>template), provider=createBailianWanVideoProvider({request:http},{resolveAnimateAnyoneTemplate:resolve})
 const accepted=await provider.createTask(request(),config)
 await provider.getTask('accepted',config,accepted)
 expect(resolve).toHaveBeenCalledTimes(1)
 expect(http.mock.calls.map(([r])=>r.method)).toEqual(['POST','POST','GET'])
 const body=JSON.parse(String(http.mock.calls[1]![0].body))
 expect(body).toEqual({model:'animate-anyone-gen2',input:{image_url:'https://fixture.invalid/image',template_id:'private-template'},parameters:{use_ref_img_bg:false}})
 expect(accepted.request?.bailian?.animateAnyone?.templateReceiptId).toBe('opaque-template')
 expect(JSON.stringify(body)).not.toMatch(/Preserved|duration|opaque-template|sourceContentIdentity/)
})
it.each([{check_pass:false,bodystyle:'full'},{check_pass:true,bodystyle:'unknown'},{check_pass:true}])('failed or malformed detection cannot submit generation',async output=>{
 const http=vi.fn(async()=>response({output}))
 await expect(createBailianWanVideoProvider({request:http},{resolveAnimateAnyoneTemplate:async()=>template}).createTask(request(),config)).rejects.toThrow()
 expect(http).toHaveBeenCalledTimes(1)
})
it('unknown or cross-account templates fail before any HTTP',async()=>{
 const http=vi.fn()
 for(const resolver of [undefined,async()=>{throw new Error('scope changed')},async()=>({...template,durationSeconds:61})]){
  const provider=createBailianWanVideoProvider({request:http},resolver?{resolveAnimateAnyoneTemplate:resolver}:{})
  await expect(provider.createTask(request(),config)).rejects.toThrow()
 }
 expect(http).not.toHaveBeenCalled()
})
it('rejects untrusted resource IDs, incompatible background ratio, missing facts and wrong region',()=>{
 expect(parseVideoOperationParameters({bailian:{animateAnyone:{template_id:'private'}}})).toBeUndefined()
 expect(parseVideoOperationParameters({bailian:{animateAnyone:{templateReceiptId:'opaque',videoRatio:'3:4'}}})).toBeUndefined()
 const {providerMedia:_facts,...untrusted}=request()
 expect(()=>buildAnimateAnyonePlan(untrusted,template,config.baseUrl)).toThrow()
 expect(()=>buildAnimateAnyonePlan(request(),template,'https://dashscope-intl.aliyuncs.com')).toThrow()
})
it('does not replay uncertain generation or detection requests',async()=>{
 for(const failAt of [1,2]){
  let count=0
  const http=vi.fn(async()=>{if(++count===failAt)throw new Error('uncertain');return response({output:{check_pass:true,bodystyle:'half'}})})
  await expect(createBailianWanVideoProvider({request:http},{resolveAnimateAnyoneTemplate:async()=>template}).createTask(request(),config)).rejects.toThrow()
  expect(http).toHaveBeenCalledTimes(failAt)
 }
})
})
