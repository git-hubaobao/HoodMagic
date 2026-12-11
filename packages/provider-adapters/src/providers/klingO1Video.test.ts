import { describe,expect,it,vi } from 'vitest'
import { validateVideoGenerationRequest,type ProviderHttpClient,type VideoProviderConfig,type VideoGenerationMode } from '@hoodmagic/video-core'
import { buildKlingVideoRequestBody,createKlingVideoProvider } from './klingVideoProvider'
import type { OfficialVideoGenerationRequest } from './officialVideoMedia'
const element={elementId:'829836802793406551',referenceType:'image_refer' as const}
const video={type:'video_url' as const,role:'reference_video' as const,video_url:{url:'https://fixture.invalid/video.mp4'}}
const videoFact={kind:'video' as const,url:video.video_url.url,contentIdentity:'sha256:'+'a'.repeat(64),mimeType:'video/mp4',sizeBytes:100,width:1280,height:720,durationSeconds:5,framesPerSecond:24}
const make=(mode:VideoGenerationMode='reference'):OfficialVideoGenerationRequest=>({provider:'kling',model:'kling-video-o1',modelConfigId:'catalog',mode,prompt:'@Hero dances',content:[{type:'text',text:'@Hero dances'},...(['edit','extend'].includes(mode)?[video]:[])],providerMedia:[videoFact],duration:5,resolution:'720p',ratio:mode==='edit'?'adaptive':'16:9',generateAudio:false,kling:{elements:[{receiptId:'opaque',alias:'Hero'}]},...(['edit','extend'].includes(mode)?{primarySource:{kind:'asset',assetId:'source'}}:{}),...(mode==='extend'?{extendDirection:'forward'}:{})})
const config:VideoProviderConfig={provider:'kling',apiKey:'test-local-key',baseUrl:'https://api-beijing.klingai.com',defaultModel:'kling-video-o1',models:[],defaultDuration:5,defaultResolution:'720p',defaultRatio:'16:9',generateAudio:false,enableWebSearch:false}
describe('Kling O1 independently verified legacy element contract',()=>{
 it.each(['reference','edit','extend'] as const)('%s admits only reviewed image elements',mode=>{
  const request=make(mode)
  expect(validateVideoGenerationRequest(request).ok).toBe(true)
  const body=buildKlingVideoRequestBody(request,undefined,[element])
  expect(body).toMatchObject({model_name:'kling-video-o1',prompt:'<<<element_1>>> dances',element_list:[{element_id:element.elementId}]})
  if(mode==='edit'){expect(body).not.toHaveProperty('duration');expect(body).not.toHaveProperty('aspect_ratio');expect(body.video_list).toMatchObject([{refer_type:'base'}])}
  else expect(body).toMatchObject({duration:'5',aspect_ratio:'16:9'})
 })
 it('never inherits video elements, audio, multishot, or first/end frame mixing',()=>{
  expect(()=>buildKlingVideoRequestBody(make(),undefined,[{...element,referenceType:'video_refer'}])).toThrow()
  for(const mode of ['text_only','first_frame','first_last_frame'] as const)expect(()=>buildKlingVideoRequestBody({...make(),mode},undefined,[element])).toThrow()
  for(const kling of [{...make().kling,audio:'off' as const},{...make().kling,multiShot:false}])expect(()=>buildKlingVideoRequestBody({...make(),kling},undefined,[element])).toThrow()
 })
 it('enforces image plus element joint limits independently for feature videos',()=>{
  const aliases=['A','B','C','D','E','F','G','H']
  const build=(count:number,withVideo:boolean)=>buildKlingVideoRequestBody({...make(),content:[{type:'text',text:'Synthetic scene'},...(withVideo?[video]:[])],kling:{elements:aliases.slice(0,count).map(alias=>({receiptId:'opaque-'+alias,alias}))}},undefined,aliases.slice(0,count).map((_,index)=>({...element,elementId:String(index+1)})))
  expect(build(7,false).element_list).toHaveLength(7)
  expect(()=>build(8,false)).toThrow()
  expect(build(4,true).element_list).toHaveLength(4)
  expect(()=>build(5,true)).toThrow()
 })
 it('checks indexed tokens against frozen inputs',()=>{
  expect(()=>buildKlingVideoRequestBody({...make(),content:[{type:'text',text:'<<<element_2>>> dances'}]},undefined,[element])).toThrow()
  const request:OfficialVideoGenerationRequest={...make('extend'),content:[{type:'text',text:'Continue @视频1 with @Hero'},video]}
  expect(buildKlingVideoRequestBody(request,undefined,[element]).prompt).toBe('Continue <<<video_1>>> with <<<element_1>>>')
 })
 it('serializes the exact int64 ID without Number rounding and performs only one POST',async()=>{
  const http=vi.fn<ProviderHttpClient['request']>(async input=>{
   expect(input.url.pathname).toBe('/v1/videos/omni-video')
   const body=typeof input.body==='string'?input.body:new TextDecoder().decode(input.body)
   expect(body).toContain('"element_id":829836802793406551')
   expect(body).not.toContain('"element_id":"')
   expect(body).not.toContain('opaque')
   return{status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify({code:0,data:{task_id:'known_task',task_status:'submitted'}}))}
  })
  const provider=createKlingVideoProvider({request:http},{resolveElements:async()=>[element]})
  expect((await provider.createTask(make(),config)).providerTaskId).toBe('known_task')
  expect(http).toHaveBeenCalledOnce()
 })
 it('does not call HTTP when the current account no longer owns a receipt',async()=>{
  const http=vi.fn<ProviderHttpClient['request']>()
  const provider=createKlingVideoProvider({request:http},{resolveElements:async()=>{throw Error('scope changed')}})
  await expect(provider.createTask(make(),config)).rejects.toThrow('scope changed')
  expect(http).not.toHaveBeenCalled()
 })
})
