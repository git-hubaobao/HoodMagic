import {describe,it,expect,vi} from 'vitest'
import {parseVideoOperationParameters,validateVideoGenerationRequest,type ProviderHttpRequest,type VideoGenerationRequest} from '@hoodmagic/video-core'
import {createMiniMaxH3ContextProvider,buildMiniMaxH3ContextRequestBody,decodeMiniMaxH3ContextTask} from './minimaxH3ContextProvider'
import {buildMiniMaxH3RequestBody} from './minimaxH3VideoProvider'
import type {OfficialVideoGenerationRequest} from './officialVideoMedia'
const request:VideoGenerationRequest={provider:'minimax',model:'MiniMax-H3',mode:'text_only',prompt:'A synthetic scene',content:[{type:'text',text:'A synthetic scene'}],duration:5,resolution:'768p',ratio:'16:9',generateAudio:false}
const config={baseUrl:'https://api.minimax.io',apiKey:'synthetic-only'}
const response=(value:unknown)=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(value))})
const completed={task:{id:'context-1',model:'MiniMax-H3',status:'succeeded',task_type:'h3_context_ir',modality:'text',content:{prompt:'Expanded synthetic scene'},usage:{total_tokens:100,prompt_tokens:30,completion_tokens:70}}}
describe('H3 exact current generation and independent ContextIR',()=>{
 it('creates one text task then queries prompt and token usage, never creates a video',async()=>{
  const http=vi.fn(async(r:ProviderHttpRequest)=>response(r.method==='POST'?{task_id:'context-1'}:completed))
  const provider=createMiniMaxH3ContextProvider({request:http})
  await expect(provider.createTask(request,config)).resolves.toEqual({taskId:'context-1'})
  await expect(provider.getTask('context-1',config)).resolves.toMatchObject({taskId:'context-1',status:'succeeded',prompt:'Expanded synthetic scene',usage:{totalTokens:100,promptTokens:30,completionTokens:70}})
  expect(http.mock.calls.map(([r])=>r.url.pathname)).toEqual(['/v2/h3_context_ir','/v2/query/video_generation/context-1'])
  expect(JSON.parse(String(http.mock.calls[0]![0].body))).toEqual({model:'MiniMax-H3',content:request.content,duration:5,ratio:'16:9'})
 })
 it('does not replay uncertain create and does not regenerate on malformed query',async()=>{
  const create=vi.fn(async()=>{throw new Error('uncertain')})
  await expect(createMiniMaxH3ContextProvider({request:create}).createTask(request,config)).rejects.toThrow()
  expect(create).toHaveBeenCalledTimes(1)
  expect(()=>decodeMiniMaxH3ContextTask({...completed,task:{...completed.task,task_type:'generation',modality:'video'}},'context-1')).toThrow()
  expect(()=>decodeMiniMaxH3ContextTask(completed,'other-task')).toThrow()
  expect(()=>decodeMiniMaxH3ContextTask({task:{...completed.task,content:{url:'https://fixture.invalid/video'}}},'context-1')).toThrow()
 })
 it('requires authoritative source facts before context POST and accepts audio-only reference',()=>{
  const media:OfficialVideoGenerationRequest={...request,mode:'reference',ratio:'adaptive',content:[...request.content,{type:'audio_url',audio_url:{url:'https://fixture.invalid/audio'},role:'reference_audio'}]}
  expect(()=>buildMiniMaxH3ContextRequestBody(media)).toThrow()
  media.providerMedia=[{kind:'audio',url:'https://fixture.invalid/audio',contentIdentity:'sha256:'+ 'a'.repeat(64),mimeType:'audio/mpeg',sizeBytes:100,durationSeconds:4}]
  expect(buildMiniMaxH3ContextRequestBody(media)).toMatchObject({ratio:'adaptive',duration:5})
  const invalidMedia:OfficialVideoGenerationRequest={...media,providerMedia:[{...media.providerMedia![0]!,durationSeconds:16}]}
  expect(()=>buildMiniMaxH3ContextRequestBody(invalidMedia)).toThrow()
 })
 it.each(['MiniMax-H3','MiniMax-H3-Max'])('%s supports documented last frame and audio-only references',model=>{
  const tail:VideoGenerationRequest={...request,model,mode:'last_frame',ratio:'adaptive',content:[...request.content,{type:'image_url',image_url:{url:'https://fixture.invalid/tail'},role:'last_frame'}]}
  expect(validateVideoGenerationRequest(tail)).toEqual({ok:true})
  expect(buildMiniMaxH3RequestBody(tail)).toMatchObject({ratio:'adaptive'})
  const audio:VideoGenerationRequest={...request,model,mode:'reference',content:[...request.content,{type:'audio_url',audio_url:{url:'https://fixture.invalid/audio'},role:'reference_audio'}]}
  expect(validateVideoGenerationRequest(audio)).toEqual({ok:true})
  expect(buildMiniMaxH3RequestBody(audio)).toHaveProperty('content')
 })
 it('strictly preserves Max prompt expansion options and rejects cross-model settings',()=>{
  for(const promptExpansionMode of ['disabled','balanced','quality'] as const){
   expect(buildMiniMaxH3RequestBody({...request,model:'MiniMax-H3-Max',minimax:{promptExpansionMode}})).toHaveProperty('extra',{prompt_expansion_mode:promptExpansionMode})
   expect(()=>buildMiniMaxH3RequestBody({...request,minimax:{promptExpansionMode}})).toThrow()
  }
  expect(parseVideoOperationParameters({minimax:{promptExpansionMode:['quality']}})).toBeUndefined()
  expect(parseVideoOperationParameters({minimax:{promptExpansionMode:'balance'}})).toBeUndefined()
  expect(parseVideoOperationParameters({minimax:{source_task_id:'remote'}})).toBeUndefined()
  expect(()=>buildMiniMaxH3ContextRequestBody({...request,model:'MiniMax-H3-Max'})).toThrow()
 })
 it('does not expose racy cancellation which could permanently delete a finished record',()=>{
  const http=vi.fn()
  expect(createMiniMaxH3ContextProvider({request:http})).not.toHaveProperty('cancelQueuedTask')
  expect(http).not.toHaveBeenCalled()
 })
})
