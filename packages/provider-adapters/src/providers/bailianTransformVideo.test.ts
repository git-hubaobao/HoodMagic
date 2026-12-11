import { assertWorkflowVideoGenerationModeInputs, isVideoContentCompatibleWithMode } from '@hoodmagic/video-core/src/workflowVideoGenerationMode'
import { describe, expect, it, vi } from 'vitest'
import { validateVideoGenerationRequest, type VideoContentItem, type VideoProviderConfig, type ProviderHttpClient } from '@hoodmagic/video-core'
import { buildBailianWanRequestBody, createBailianWanVideoProvider, mapBailianWanTaskResponse } from './bailianWanVideoProvider'
import type { OfficialVideoGenerationRequest, OfficialVideoMedia } from './officialVideoMedia'
const image=(i=0,role:'reference_image'|'first_frame'|'last_frame'='reference_image'):VideoContentItem=>({type:'image_url',image_url:{url:'https://fixture.invalid/i'+i+'.png'},role})
const video=(i=0):VideoContentItem=>({type:'video_url',video_url:{url:'https://fixture.invalid/v'+i+'.mp4'},role:'reference_video'})
const audio:VideoContentItem={type:'audio_url',audio_url:{url:'https://fixture.invalid/a.mp3'},role:'reference_audio'}
const request=(model:string,items:VideoContentItem[],extra:{[K in keyof OfficialVideoGenerationRequest]?:OfficialVideoGenerationRequest[K]|undefined}={}):OfficialVideoGenerationRequest=>({
  modelConfigId:'fixture',model,prompt:'Synthetic bird',mode:model==='videoretalk'?'lip_sync':'edit',resolution:'720p',ratio:'adaptive',duration:5,generateAudio:false,
  primarySource:{kind:'asset',assetId:'source'},content:[{type:'text',text:'Synthetic bird'},...items],
  providerMedia:items.filter(item=>item.type!=='text').map(item=>{const kind=item.type==='image_url'?'image':item.type==='video_url'?'video':'audio';return {kind,
    url:item.type==='image_url'?item.image_url.url:item.type==='video_url'?item.video_url.url:item.audio_url.url,contentIdentity:'sha256:'+'a'.repeat(64),sizeBytes:100,
    mimeType:kind==='image'?'image/png':kind==='video'?'video/mp4':'audio/mpeg',...(kind==='audio'?{durationSeconds:3}:{width:1280,height:720,...(kind==='video'?{durationSeconds:3,framesPerSecond:24,codec:'avc1'}:{})})} satisfies OfficialVideoMedia}),...extra} as OfficialVideoGenerationRequest)
describe('native Bailian transformation and VACE services',()=>{
  it('retalk accepts an optional scoped reference image, not Kling face fields',()=>{
    const value=request('videoretalk',[video(),audio,image()],{primarySource:undefined,bailian:{retalk:{extendVideo:true,faceMatchThreshold:150}}})
    expect(validateVideoGenerationRequest(value)).toEqual({ok:true})
    expect(()=>assertWorkflowVideoGenerationModeInputs('lip_sync',1,1,1,'videoretalk')).not.toThrow()
    expect(isVideoContentCompatibleWithMode('lip_sync',value.content,'videoretalk')).toBe(true)
    expect(buildBailianWanRequestBody(value)).toEqual({model:'videoretalk',input:{video_url:'https://fixture.invalid/v0.mp4',audio_url:'https://fixture.invalid/a.mp3',ref_image_url:'https://fixture.invalid/i0.png'},parameters:{video_extension:true,query_face_threshold:150}})
    expect(()=>assertWorkflowVideoGenerationModeInputs('lip_sync',1,1,1,'kling-lip-sync')).toThrow()
    expect(()=>buildBailianWanRequestBody({...value,lipSync:{faceId:'untrusted'}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...value,bailian:{retalk:{faceMatchThreshold:119}}})).toThrow()
  })
  it('style omits preserved prompt and emits only documented output selectors',()=>{
    const value=request('video-style-transform',[video()],{resolution:'540p',bailian:{style:{id:7,framesPerSecond:20,animateEmotion:false,superResolution:true}}})
    expect(buildBailianWanRequestBody(value)).toEqual({model:'video-style-transform',input:{video_url:'https://fixture.invalid/v0.mp4'},parameters:{min_len:540,style:7,video_fps:20,animate_emotion:false,use_SR:true}})
    expect(validateVideoGenerationRequest({...value,prompt:'',content:[video()]})).toEqual({ok:true})
    expect(()=>buildBailianWanRequestBody({...value,bailian:{style:{id:8}}})).toThrow()
    const mapped=mapBailianWanTaskResponse({output:{task_id:'t',task_status:'SUCCEEDED',output_video_url:'https://fixture.invalid/out.mp4'}},{id:'t',providerTaskId:'t',model:value.model,provider:'bailian',status:'running',createdAt:'now',updatedAt:'now'})
    expect(mapped).toMatchObject({status:'succeeded',videoUrl:'https://fixture.invalid/out.mp4'})
  })
  it('videoedit preserves source length unless an explicit valid leading edit range was selected',()=>{
    const value=request('wan2.7-videoedit',[video(),image()],{bailian:{audioSetting:'origin',promptExtend:false,negativePrompt:'blur'}})
    expect(buildBailianWanRequestBody(value)).toMatchObject({input:{media:[{type:'video'},{type:'reference_image'}]},parameters:{audio_setting:'origin',prompt_extend:false}})
    expect((buildBailianWanRequestBody(value).parameters as Record<string,unknown>)).not.toHaveProperty('duration')
    expect(buildBailianWanRequestBody({...value,editRange:{startSeconds:0,endSeconds:2}})).toMatchObject({parameters:{duration:2}})
    expect(()=>buildBailianWanRequestBody({...value,editRange:{startSeconds:1,endSeconds:3}})).toThrow()
  })
  it('VACE multiple image subjects require explicit object/background assignments',()=>{
    const value=request('wan2.1-vace-plus',[image(),image(1)],{mode:'reference',primarySource:undefined,ratio:'16:9',bailian:{vace:{function:'image_reference',imageRoles:['obj','bg']}}})
    expect(buildBailianWanRequestBody(value)).toMatchObject({input:{function:'image_reference',ref_images_url:['https://fixture.invalid/i0.png','https://fixture.invalid/i1.png']},parameters:{obj_or_bg:['obj','bg'],duration:5,size:'1280*720'}})
    expect(()=>buildBailianWanRequestBody({...value,bailian:{vace:{function:'image_reference'}}})).toThrow()
  })
  it('VACE repainting consumes explicit control and refuses inactive fields',()=>{
    const value=request('wan2.1-vace-plus',[video(),image()],{bailian:{vace:{function:'video_repainting',controlCondition:'scribble',strength:0.6}}})
    expect(buildBailianWanRequestBody(value)).toMatchObject({input:{function:'video_repainting'},parameters:{control_condition:'scribble',strength:0.6}})
    expect(()=>buildBailianWanRequestBody({...value,bailian:{vace:{function:'video_repainting'}}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...value,bailian:{vace:{function:'video_repainting',controlCondition:'depth',outpaint:{top:2}}}})).toThrow()
  })
  it('VACE image mask is selected by frozen index and checked against source pixels/frame count',()=>{
    const value=request('wan2.1-vace-plus',[video(),image(),image(1)],{bailian:{vace:{function:'video_edit',mask:{kind:'image',referenceIndex:1,frameId:20},maskType:'tracking',expandRatio:0.1,expandMode:'bbox'}}})
    expect(buildBailianWanRequestBody(value)).toMatchObject({input:{mask_image_url:'https://fixture.invalid/i1.png',mask_frame_id:20,ref_images_url:['https://fixture.invalid/i0.png']},parameters:{mask_type:'tracking',expand_ratio:0.1,expand_mode:'bbox'}})
    expect(()=>buildBailianWanRequestBody({...value,bailian:{vace:{function:'video_edit',mask:{kind:'image',referenceIndex:1,frameId:100}}}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...value,providerMedia:value.providerMedia?.map(f=>f.kind==='image'?{...f,width:800}:f)} as OfficialVideoGenerationRequest)).toThrow()
  })
  it('VACE mask video matches exact format, dimensions, duration and fps and never becomes primary',()=>{
    const value=request('wan2.1-vace-plus',[video(),video(1)],{bailian:{vace:{function:'video_edit',mask:{kind:'video',referenceIndex:0}}}})
    expect(buildBailianWanRequestBody(value)).toMatchObject({input:{video_url:'https://fixture.invalid/v1.mp4',mask_video_url:'https://fixture.invalid/v0.mp4'}})
    expect(()=>buildBailianWanRequestBody({...value,providerMedia:value.providerMedia?.map((f,i)=>i===0?{...f,framesPerSecond:30}:f)} as OfficialVideoGenerationRequest)).toThrow()
  })
  it('VACE outpainting has independent bounded scale fields and no hidden style parameters',()=>{
    expect(buildBailianWanRequestBody(request('wanx2.1-vace-plus',[video()],{bailian:{vace:{function:'video_outpainting',outpaint:{top:1.5,right:2}}}}))).toMatchObject({input:{function:'video_outpainting'},parameters:{top_scale:1.5,right_scale:2}})
    expect(()=>buildBailianWanRequestBody(request('wan2.1-vace-plus',[video()],{bailian:{vace:{function:'video_outpainting',outpaint:{top:2.1}}}}))).toThrow()
  })
  it('VACE extension supports frame-only and explicit clips; total output is five, not five more seconds',()=>{
    const frame=request('wan2.1-vace-plus',[image(0,'first_frame')],{mode:'first_frame',primarySource:undefined,bailian:{vace:{function:'video_extension'}}})
    expect(buildBailianWanRequestBody(frame)).toMatchObject({input:{first_frame_url:'https://fixture.invalid/i0.png'},parameters:{duration:5}})
    const clip=request('wan2.1-vace-plus',[video(),image()],{mode:'extend',extendDirection:'forward',bailian:{vace:{function:'video_extension',extensionFrames:[{kind:'last_frame',referenceIndex:0}],extensionMedia:[{kind:'first_clip',referenceIndex:0}]}}})
    expect(buildBailianWanRequestBody(clip)).toMatchObject({input:{first_clip_url:'https://fixture.invalid/v0.mp4',last_frame_url:'https://fixture.invalid/i0.png'},parameters:{duration:5}})
    expect(()=>buildBailianWanRequestBody({...clip,duration:8})).toThrow()
    expect(()=>buildBailianWanRequestBody({...clip,bailian:{vace:{function:'video_extension'}}})).toThrow()
  })
  it('wrong Beijing-only region and absent trusted media fail before any HTTP',async()=>{
    const http=vi.fn<ProviderHttpClient['request']>(),provider=createBailianWanVideoProvider({request:http})
    const config:VideoProviderConfig={provider:'bailian',baseUrl:'https://dashscope-intl.aliyuncs.com',apiKey:'fixture',defaultModel:'videoretalk',defaultResolution:'720p',defaultRatio:'adaptive',defaultDuration:5,generateAudio:false,enableWebSearch:false,models:[]}
    await expect(provider.createTask(request('videoretalk',[video(),audio],{primarySource:undefined}),config)).rejects.toMatchObject({code:'bailian_model_region_invalid'})
    await expect(provider.createTask(request('wanx2.1-vace-plus',[image()],{mode:'reference',primarySource:undefined,ratio:'16:9',bailian:{vace:{function:'image_reference'}}}),config)).rejects.toMatchObject({code:'bailian_model_region_invalid'})
    expect(http).not.toHaveBeenCalled()
    expect(()=>buildBailianWanRequestBody(request('video-style-transform',[video()],{providerMedia:undefined}))).toThrow()
  })
})
