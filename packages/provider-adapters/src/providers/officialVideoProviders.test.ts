import {buildMiniMaxClassicVideoBody,createMiniMaxClassicVideoProvider} from './minimaxClassicVideoProvider'
import {describe,it,expect,vi} from 'vitest'
import type {ProviderHttpClient,VideoProviderConfig,VideoGenerationRequest} from '@hoodmagic/video-core'
import {buildKlingVideoRequestBody,createKlingVideoProvider,klingVideoCreatePath} from './klingVideoProvider'
import {buildGoogleVideoBody,createGoogleVideoProvider} from './googleVideoProvider'
import {buildBailianSpecialVideoBody} from './bailianSpecialVideo'
import type {OfficialVideoGenerationRequest} from './officialVideoMedia'
const base:VideoGenerationRequest={model:'kling-3.0',prompt:'A paper bird',mode:'text_only',content:[{type:'text',text:'A paper bird'}],resolution:'720p',ratio:'16:9',duration:5,generateAudio:false}
const config=(provider:'kling'|'google',model:string):VideoProviderConfig=>({provider,baseUrl:provider==='kling'?'https://api-beijing.klingai.com':'https://generativelanguage.googleapis.com',apiKey:'fixture-key',defaultModel:model,defaultResolution:'720p',defaultRatio:'16:9',defaultDuration:5,generateAudio:false,enableWebSearch:false,models:[]})
const response=(body:unknown)=>({status:200,headers:{},body:new TextEncoder().encode(JSON.stringify(body))})
describe('reviewed official video protocols, fake HTTP only',()=>{
  it('covers classic MiniMax operation-specific create, query and file retrieval without resubmitting',async()=>{
    expect(()=>buildMiniMaxClassicVideoBody({...base,model:'MiniMax-Hailuo-2.3-Fast',duration:6,resolution:'768p'})).toThrow()
    const request=vi.fn().mockResolvedValueOnce(response({base_resp:{status_code:0},task_id:'fixture_1'})).mockResolvedValueOnce(response({base_resp:{status_code:0},task_id:'fixture_1',status:'Success',file_id:'123'})).mockResolvedValueOnce(response({base_resp:{status_code:0},file:{download_url:'https://fixture.invalid/output.mp4'}}))
    const adapter=createMiniMaxClassicVideoProvider({request}),cfg:VideoProviderConfig={...config('google','T2V-01'),provider:'minimax',baseUrl:'https://api.minimaxi.com'}
    const created=await adapter.createTask({...base,model:'T2V-01',duration:6},cfg)
    const done=await adapter.getTask('fixture_1',cfg,created)
    expect(done.status).toBe('succeeded')
    expect(request.mock.calls.map(c=>[c[0].method,c[0].url.pathname])).toEqual([['POST','/v1/video_generation'],['GET','/v1/query/video_generation'],['GET','/v1/files/retrieve']])
  })

  it('selects an exact operation, not avatar as text-to-video',()=>{
    expect(()=>klingVideoCreatePath('kling-avatar','text_only')).toThrow()
    expect(klingVideoCreatePath('kling-avatar','avatar')).toBe('/v1/videos/avatar/image2video')
    expect(buildKlingVideoRequestBody(base)).toMatchObject({prompt:'A paper bird',settings:{duration:5,resolution:'720p',audio:'off'}})
    expect(()=>buildKlingVideoRequestBody({...base,model:'kling-future'})).toThrow()
  })
  it('requires authoritative portrait/audio facts and excludes video',()=>{
    const request:OfficialVideoGenerationRequest={...base,model:'kling-avatar',mode:'avatar',content:[{type:'image_url',image_url:{url:'https://fixture.invalid/image.png'},role:'first_frame'},{type:'audio_url',audio_url:{url:'https://fixture.invalid/audio.mp3'},role:'reference_audio'}]}
    expect(()=>buildKlingVideoRequestBody(request)).toThrow()
    request.providerMedia=[{kind:'image',url:'https://fixture.invalid/image.png',contentIdentity:'sha256:image',mimeType:'image/png',sizeBytes:100,width:720,height:720},{kind:'audio',url:'https://fixture.invalid/audio.mp3',contentIdentity:'sha256:audio',mimeType:'audio/mpeg',sizeBytes:100,durationSeconds:5}]
    expect(buildKlingVideoRequestBody(request)).toMatchObject({image:'https://fixture.invalid/image.png',sound_file:'https://fixture.invalid/audio.mp3',mode:'std'})
  })
  it('submits once and polls a known task ID',async()=>{
    const request=vi.fn().mockResolvedValueOnce(response({code:0,data:{id:'task_1',status:'submitted'}})).mockResolvedValueOnce(response({code:0,data:[{id:'task_1',status:'succeeded',outputs:[{type:'video',url:'https://fixture.invalid/result.mp4'}]}]}))
    const adapter=createKlingVideoProvider({request} as ProviderHttpClient),cfg=config('kling','kling-3.0')
    const task=await adapter.createTask(base,cfg)
    expect(task.providerTaskId).toBe('task_1')
    expect((await adapter.getTask('task_1',cfg,task)).videoUrl).toBe('https://fixture.invalid/result.mp4')
    expect(request.mock.calls[1]?.[0].url.pathname).toBe('/tasks')
    expect(request.mock.calls[1]?.[0].url.search).toBe('?task_ids=task_1')
    expect(request.mock.calls.filter(call=>call[0].method==='POST')).toHaveLength(1)
  })
  it('rejects unsupported Veo duration and model-specific modes',()=>{
    const veo={...base,model:'veo-3.1-generate-preview',duration:8,resolution:'1080p' as const}
    expect(buildGoogleVideoBody(veo)).toMatchObject({parameters:{durationSeconds:8,resolution:'1080p'}})
    expect(()=>buildGoogleVideoBody({...veo,duration:6})).toThrow()
    expect(()=>buildGoogleVideoBody({...veo,model:'veo-3.1-lite-generate-preview',mode:'extend'})).toThrow()
  })
  it('supports recoverable inline Omni output without exposing authenticated URL',async()=>{
    const request=vi.fn().mockResolvedValueOnce(response({id:'interaction_1',status:'in_progress'})).mockResolvedValueOnce(response({id:'interaction_1',status:'completed',steps:[{type:'model_output',content:[{type:'video',mime_type:'video/mp4',data:'AAAAAGZ0eXBpc29t'}]}]}))
    const adapter=createGoogleVideoProvider({request} as ProviderHttpClient),cfg=config('google','gemini-omni-1.1-flash')
    const task=await adapter.createTask({...base,model:cfg.defaultModel},cfg)
    const done=await adapter.getTask('interaction_1',cfg,task)
    expect(done.status).toBe('succeeded');expect(done.videoBase64).toBe('AAAAAGZ0eXBpc29t');expect(done.videoUrl).toBeUndefined()
    const payload=JSON.parse(request.mock.calls[0]?.[0].body)
    expect(payload.input).toEqual([{type:'text',text:'A paper bird'}])
    expect(payload.previous_interaction_id).toBeUndefined()
  })
  it('maps terminal Veo error without resubmitting',async()=>{
    const request=vi.fn().mockResolvedValue(response({name:'models/veo-3.1-generate-preview/operations/op1',done:true,error:{code:3,message:'unsafe upstream diagnostic'}}))
    const cfg=config('google','veo-3.1-generate-preview')
    const task=await createGoogleVideoProvider({request} as ProviderHttpClient).getTask('models/veo-3.1-generate-preview/operations/op1',cfg)
    expect(task.status).toBe('failed');expect(task.error?.message).not.toContain('unsafe')
    expect(request).toHaveBeenCalledTimes(1);expect(request.mock.calls[0]?.[0].method).toBe('GET')
  })
  it('keeps HappyHorse operation-specific models closed',()=>{
    expect(()=>buildBailianSpecialVideoBody({...base,model:'happyhorse-1.0-i2v'})).toThrow()
    expect(buildBailianSpecialVideoBody({...base,model:'happyhorse-1.1-t2v'})).toMatchObject({model:'happyhorse-1.1-t2v',input:{prompt:'A paper bird'}})
  })
})

it('preserves O1 legacy protocol and polls its own accepted task without switching routes',async()=>{
 const request=vi.fn().mockResolvedValueOnce(response({code:0,data:{task_id:'o1_1',task_status:'submitted'}})).mockResolvedValueOnce(response({code:0,data:{task_id:'o1_1',task_status:'succeed',task_result:{videos:[{url:'https://fixture.invalid/o1.mp4'}]}}}))
 const adapter=createKlingVideoProvider({request}),cfg=config('kling','kling-video-o1'),input={...base,model:'kling-video-o1',duration:7}
 const created=await adapter.createTask(input,cfg)
 const done=await adapter.getTask('o1_1',cfg,created)
 expect(done.status).toBe('succeeded')
 expect(JSON.parse(request.mock.calls[0]![0].body)).toMatchObject({model_name:'kling-video-o1',duration:'7',mode:'std'})
 expect(request.mock.calls.map(call=>call[0].url.pathname)).toEqual(['/v1/videos/omni-video','/v1/videos/omni-video/o1_1'])
 expect(()=>buildKlingVideoRequestBody({...input,generateAudio:true})).toThrow()
})

it('Veo extension accepts only recent Main-proven Veo output from the same connection',async()=>{
 const url='data:video/mp4;base64,AAAAAGZ0eXBpc29t'
 const generatedBy={provider:'google',model:'veo-3.1-generate-preview',accountScope:'connection',generatedAt:new Date(Date.now()-60000).toISOString()}
 const media={kind:'video' as const,url,contentIdentity:'sha256:'+ 'a'.repeat(64),mimeType:'video/mp4',sizeBytes:12,durationSeconds:100,width:1280,height:720,generatedBy}
 const input:OfficialVideoGenerationRequest={...base,model:generatedBy.model,mode:'extend',extendDirection:'forward',duration:8,content:[{type:'text',text:'Continue the synthetic scene'},{type:'video_url',video_url:{url},role:'reference_video'}],providerMedia:[media]}
 expect(buildGoogleVideoBody(input)).toMatchObject({instances:[{video:{inlineData:{mimeType:'video/mp4',data:'AAAAAGZ0eXBpc29t'}}}],parameters:{resolution:'720p'}})
 expect((buildGoogleVideoBody(input).parameters as Record<string,unknown>).durationSeconds).toBeUndefined()
 for(const patch of [{generatedBy:undefined},{generatedBy:{...generatedBy,provider:'moyu'}},{generatedBy:{...generatedBy,model:'gemini-omni-1.1-flash'}},{generatedBy:{...generatedBy,generatedAt:new Date(Date.now()-49*3600000).toISOString()}},{durationSeconds:142},{height:1080}]){
   expect(()=>buildGoogleVideoBody({...input,providerMedia:[{...media,...patch}]} as OfficialVideoGenerationRequest)).toThrow()
 }
 const request=vi.fn().mockResolvedValue(response({name:'models/'+input.model+'/operations/op_1'}))
 const adapter=createGoogleVideoProvider({request}),cfg={...config('google',input.model),routingScope:'other-account'}
 await expect(adapter.createTask(input,cfg)).rejects.toMatchObject({code:'google_veo_source_account_mismatch'})
 expect(request).not.toHaveBeenCalled()
 await adapter.createTask(input,{...cfg,routingScope:'connection'})
 expect(request).toHaveBeenCalledOnce()
})
it('Kling 2.6 and 2.5 preserve native duration and first/last frame audio couplings',()=>{
 for(const model of ['kling-2.6','kling-2.5-turbo']){
   expect(buildKlingVideoRequestBody({...base,model,duration:10})).toMatchObject({settings:{duration:10,resolution:'720p'}})
   expect(()=>buildKlingVideoRequestBody({...base,model,duration:7})).toThrow()
 }
 expect(()=>buildKlingVideoRequestBody({...base,model:'kling-2.6',generateAudio:true})).toThrow()
 expect(buildKlingVideoRequestBody({...base,model:'kling-2.6',resolution:'1080p',generateAudio:true})).toMatchObject({settings:{audio:'native'}})
 expect(()=>buildKlingVideoRequestBody({...base,model:'kling-2.5-turbo',resolution:'1080p',generateAudio:true})).toThrow()
})
