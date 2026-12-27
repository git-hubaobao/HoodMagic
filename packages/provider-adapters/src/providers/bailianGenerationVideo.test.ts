import { describe, expect, it, vi } from 'vitest'
import { WAN_GENERATION_CONTRACTS, type ProviderHttpClient, type VideoContentItem, type VideoGenerationMode, type VideoProviderConfig } from '@hoodmagic/video-core'
import { buildBailianWanRequestBody, createBailianWanVideoProvider } from './bailianWanVideoProvider'
import type { OfficialVideoGenerationRequest, OfficialVideoMedia } from './officialVideoMedia'

const image = (index = 0, role: 'first_frame'|'last_frame'|'reference_image' = 'reference_image'): VideoContentItem => ({type:'image_url',image_url:{url:'https://fixture.invalid/image'+index+'.png'},role})
const video = (index = 0): VideoContentItem => ({type:'video_url',video_url:{url:'https://fixture.invalid/video'+index+'.mp4'},role:'reference_video'})
const audio = (): VideoContentItem => ({type:'audio_url',audio_url:{url:'https://fixture.invalid/audio.mp3'},role:'reference_audio'})
const withMedia = (request: OfficialVideoGenerationRequest, content: VideoContentItem[]): OfficialVideoGenerationRequest => ({...request,content:[{type:'text',text:'Synthetic bird'},...content],providerMedia:content.filter(item=>item.type!=='text').map(item=>{
  const kind = item.type==='image_url'?'image':item.type==='video_url'?'video':'audio'
  return {kind,url:item.type==='image_url'?item.image_url.url:item.type==='video_url'?item.video_url.url:item.audio_url.url,
    contentIdentity:'sha256:'+'a'.repeat(64),mimeType:kind==='image'?'image/png':kind==='video'?'video/mp4':'audio/mpeg',sizeBytes:100,
    ...(kind==='audio'?{durationSeconds:5}:{width:1280,height:720,...(kind==='video'?{durationSeconds:3}:{})})} satisfies OfficialVideoMedia
})})
const requestFor = (model:string):OfficialVideoGenerationRequest => {
  const spec=WAN_GENERATION_CONTRACTS[model]!
  const mode = spec.modes[0]!
  const request:OfficialVideoGenerationRequest={modelConfigId:'fixture',model,prompt:'Synthetic bird',mode,resolution:spec.resolutions[0]!,ratio:['first','frames','image27'].includes(spec.kind)?'adaptive':'16:9',duration:spec.durationOptions?.[0]??5,generateAudio:spec.audio==='toggle',content:[]}
  return withMedia(request,spec.kind==='text'?[]:spec.kind==='frames'?[image(0,'first_frame'),image(1,'last_frame')]:spec.kind==='first'||spec.kind==='image27'?[image(0,'first_frame')]:[video(),image()])
}
describe('literal native Wan generation contracts',()=>{
  it('accepts only matching, measured inline images on Wan 2.7 reference generation', () => {
    const make = (url: string) => withMedia(requestFor('wan2.7-r2v'), [
      { type: 'image_url', image_url: { url }, role: 'reference_image' },
    ])
    const url = 'data:image/png;base64,' + 'A'.repeat(134) + '=='
    expect(buildBailianWanRequestBody(make(url))).toMatchObject({ input: { media: [{ type: 'reference_image', url }] } })
    expect(() => buildBailianWanRequestBody(make(url.replace('png','jpeg')))).toThrow()
    expect(() => buildBailianWanRequestBody(make(url.slice(0,-4)))).toThrow()
    expect(() => buildBailianWanRequestBody({...make(url),model:'wan2.6-r2v-flash'})).toThrow()
  })
  it.each(Object.keys(WAN_GENERATION_CONTRACTS))('%s compiles its exact native request and never substitutes a model alias',(model)=>{
    const body=buildBailianWanRequestBody(requestFor(model)) as {model:string;input:Record<string,unknown>;parameters:Record<string,unknown>}
    const spec=WAN_GENERATION_CONTRACTS[model]!
    expect(body.model).toBe(model)
    expect(body.parameters).toHaveProperty('duration')
    expect(body).not.toHaveProperty('content')
    expect(body.parameters).not.toHaveProperty('generate_audio')
    if(spec.audio==='toggle')expect(body.parameters.audio).toBe(true)
    else expect(body.parameters).not.toHaveProperty('audio')
    if(spec.kind==='frames')expect(body.input).toHaveProperty('last_frame_url')
    if(spec.kind==='first')expect(body.input).toHaveProperty('img_url')
    if(spec.kind==='reference26')expect(body.input.reference_urls).toEqual(['https://fixture.invalid/video0.mp4','https://fixture.invalid/image0.png'])
    if(spec.kind==='reference27')expect(body.input.media).toEqual([{type:'reference_video',url:'https://fixture.invalid/video0.mp4'},{type:'reference_image',url:'https://fixture.invalid/image0.png'}])
  })
  it('supports driving audio only on documented models and uses reference mode without weakening text-only',()=>{
    const text=withMedia({...requestFor('wan2.7-t2v'),mode:'reference'},[audio()])
    expect(buildBailianWanRequestBody(text)).toMatchObject({input:{audio_url:'https://fixture.invalid/audio.mp3'}})
    expect(()=>buildBailianWanRequestBody({...text,mode:'text_only'})).toThrow()
    const first=withMedia({...requestFor('wan2.6-i2v'),mode:'reference'},[image(),audio()])
    expect(buildBailianWanRequestBody(first)).toMatchObject({input:{img_url:'https://fixture.invalid/image0.png',audio_url:'https://fixture.invalid/audio.mp3'}})
    expect(()=>buildBailianWanRequestBody({...first,model:'wan2.1-i2v-plus'})).toThrow()
  })
  it('supports 2.7 first/last/driving audio and validates extension total duration against authoritative source',()=>{
    const driven=withMedia({...requestFor('wan2.7-i2v'),mode:'reference'},[image(),image(1),audio()])
    expect(buildBailianWanRequestBody(driven)).toMatchObject({input:{media:[{type:'first_frame'},{type:'last_frame'},{type:'driving_audio'}]}})
    const extended=withMedia({...requestFor('wan2.7-i2v'),mode:'extend',duration:5},[video(),image()])
    expect(buildBailianWanRequestBody(extended)).toMatchObject({input:{media:[{type:'first_clip'},{type:'last_frame'}]}})
    expect(()=>buildBailianWanRequestBody({...extended,duration:3})).toThrow()
  })
  it('rejects absent Main media facts and excessive reference counts before native submission',()=>{
    const request=requestFor('wan2.7-r2v')
    const {providerMedia:_facts,...withoutFacts}=request
    expect(()=>buildBailianWanRequestBody(withoutFacts)).toThrow()
    expect(()=>buildBailianWanRequestBody(withMedia(request,[video(),...Array.from({length:5},(_,i)=>image(i))]))).toThrow()
    expect(()=>buildBailianWanRequestBody({...request,duration:15})).toThrow()
    expect(()=>buildBailianWanRequestBody({...requestFor('wan2.5-t2v-preview'),duration:6})).toThrow()
  })
  it('maps only supported optional fields and rejects silently ignored/inactive fields',()=>{
    expect(buildBailianWanRequestBody({...requestFor('wan2.6-t2v'),bailian:{promptExtend:true,negativePrompt:'blur',shotType:'multi'}})).toMatchObject({input:{negative_prompt:'blur'},parameters:{prompt_extend:true,shot_type:'multi'}})
    expect(()=>buildBailianWanRequestBody({...requestFor('wan2.6-t2v'),bailian:{promptExtend:false,shotType:'multi'}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...requestFor('wan2.7-t2v'),bailian:{shotType:'multi'}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...requestFor('wan2.6-r2v'),bailian:{promptExtend:true}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...requestFor('wan2.6-t2v'),bailian:{style:{id:0}}})).toThrow()
  })
  it('binds each Wan 2.7 reference voice to its frozen visual target and reserves an optional first frame',()=>{
    const base=withMedia({...requestFor('wan2.7-r2v'),ratio:'adaptive',bailian:{reference:{firstFrameImageIndex:1,voices:[{mediaKind:'image',referenceIndex:0,audioIndex:0}]}}},[image(),image(1),audio()])
    expect(buildBailianWanRequestBody(base)).toMatchObject({input:{media:[{type:'reference_image',url:'https://fixture.invalid/image0.png',reference_voice:'https://fixture.invalid/audio.mp3'},{type:'first_frame',url:'https://fixture.invalid/image1.png'}]}})
    expect(buildBailianWanRequestBody(base).parameters).not.toHaveProperty('ratio')
    expect(()=>buildBailianWanRequestBody({...base,bailian:{reference:{firstFrameImageIndex:1}}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...base,bailian:{reference:{firstFrameImageIndex:1,voices:[{mediaKind:'image',referenceIndex:1,audioIndex:0}]}}})).toThrow()
    expect(()=>buildBailianWanRequestBody({...base,ratio:'16:9'})).toThrow()
    expect(()=>buildBailianWanRequestBody({...base,providerMedia:base.providerMedia?.map(f=>f.kind==='audio'?{...f,durationSeconds:11}:f)} as OfficialVideoGenerationRequest)).toThrow()
    const six=withMedia({...base,bailian:{reference:{firstFrameImageIndex:5}}},Array.from({length:6},(_,i)=>image(i)))
    expect((buildBailianWanRequestBody(six).input as {media:unknown[]}).media).toHaveLength(6)
  })
  it('retains literal Beijing-only wanx IDs and rejects wrong region before any HTTP',async()=>{
    const http=vi.fn<ProviderHttpClient['request']>(),provider=createBailianWanVideoProvider({request:http})
    const config:VideoProviderConfig={provider:'bailian',baseUrl:'https://dashscope-intl.aliyuncs.com',apiKey:'fixture',defaultModel:'wanx2.1-t2v-plus',defaultResolution:'720p',defaultRatio:'16:9',defaultDuration:5,generateAudio:false,enableWebSearch:false,models:[]}
    await expect(provider.createTask(requestFor('wanx2.1-t2v-plus'),config)).rejects.toMatchObject({code:'bailian_model_region_invalid'})
    expect(http).not.toHaveBeenCalled()
  })
})
