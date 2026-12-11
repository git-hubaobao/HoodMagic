import {describe,it,expect,vi} from 'vitest'
import type {ProviderHttpRequest,VideoProviderConfig} from '@hoodmagic/video-core'
import {buildMiniMaxH3RegenerationBody,createMiniMaxH3RegenerationProvider,type MiniMaxH3RegenerationInput,type MiniMaxH3RegenerationSource} from './minimaxH3RegenerationProvider'
import type {OfficialVideoGenerationRequest,OfficialVideoMedia} from './officialVideoMedia'
const hash='sha256:'+'a'.repeat(64)
const source:MiniMaxH3RegenerationSource={localSourceId:'run-1',providerTaskId:'source-1',providerConnectionId:'connection-1',model:'MiniMax-H3',resolution:'768p',createdAt:new Date(Date.now()-60000).toISOString(),contentIdentity:hash}
const config:VideoProviderConfig={provider:'minimax',baseUrl:'https://api.minimax.io',apiKey:'synthetic-only',routingScope:'connection-1',defaultModel:'MiniMax-H3',models:[],defaultResolution:'768p',defaultRatio:'16:9',defaultDuration:5,generateAudio:false,enableWebSearch:false}
const originalRequest:OfficialVideoGenerationRequest={provider:'minimax',model:'MiniMax-H3',mode:'text_only',prompt:'Frozen final context',content:[{type:'text',text:'Frozen final context'}],duration:5,resolution:'768p',ratio:'16:9',generateAudio:false}
const baseVideo:OfficialVideoMedia={kind:'video',url:'https://fixture.invalid/owned-source.mp4',contentIdentity:hash,mimeType:'video/mp4',sizeBytes:10000,width:1024,height:768,framesPerSecond:24,frameCount:124,hasAudio:true,codec:'avc1'}
const base:MiniMaxH3RegenerationInput={method:'base_video',source,originalRequest,baseVideo}
const response=(value:unknown,status=200)=>({status,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(value))})
const sourceTask={id:'source-1',model:'MiniMax-H3',status:'succeeded',created_at:Math.floor(Date.now()/1000)-60,resolution:'768P',task_type:'generation',modality:'video'}
const resultTask={...sourceTask,id:'regen-1',resolution:'2K',task_type:'regeneration',content:{url:'https://fixture.invalid/result.mp4'}}
describe('H3 original-request regeneration is not arbitrary video editing',()=>{
 it('verifies original accepted task before a single whitelisted source-task POST',async()=>{
  const http=vi.fn(async(r:ProviderHttpRequest)=>response(r.method==='POST'?{task_id:'regen-1'}:{task:sourceTask}))
  await expect(createMiniMaxH3RegenerationProvider({request:http}).createTask({method:'source_task',source},config)).resolves.toMatchObject({providerTaskId:'regen-1',status:'queued'})
  expect(http.mock.calls.map(([r])=>[r.method,r.url.pathname])).toEqual([['GET','/v2/query/video_generation/source-1'],['POST','/v2/video_regeneration']])
  expect(JSON.parse(String(http.mock.calls[1]![0].body))).toEqual({model:'MiniMax-H3',source_task_id:'source-1',resolution:'2K'})
 })
 it('never falls back to base-video or replays a POST when whitelist or response fails',async()=>{
  for(const uncertainty of [false,true]){
   const http=vi.fn(async(r:ProviderHttpRequest)=>{if(r.method==='GET')return response({task:sourceTask});if(uncertainty)throw Error('unknown acceptance');return response({error:{message:'not whitelisted'}},403)})
   await expect(createMiniMaxH3RegenerationProvider({request:http}).createTask({method:'source_task',source},config)).rejects.toThrow()
   expect(http.mock.calls.filter(([r])=>r.method==='POST')).toHaveLength(1)
  }
 })
 it('rejects expired, changed-account, different-model, or non-generation sources before POST',async()=>{
  expect(()=>buildMiniMaxH3RegenerationBody({method:'source_task',source:{...source,createdAt:new Date(Date.now()-7*86400000).toISOString()}},config)).toThrow()
  expect(()=>buildMiniMaxH3RegenerationBody(base,{...config,routingScope:'other'})).toThrow()
  for(const change of [{model:'MiniMax-H3-Max'},{resolution:'2K'},{status:'running'},{task_type:'regeneration'},{modality:'text'},{id:'other'}]){
   const http=vi.fn(async()=>response({task:{...sourceTask,...change}}))
   await expect(createMiniMaxH3RegenerationProvider({request:http}).createTask({method:'source_task',source},config)).rejects.toThrow()
   expect(http).toHaveBeenCalledTimes(1)
  }
 })
 it('uses exact frozen final prompt, original references, and one owned base video',()=>{
  const body=buildMiniMaxH3RegenerationBody({...base,watermark:true},config)
  expect(body).toEqual({model:'MiniMax-H3',resolution:'2K',aigc_watermark:true,content:[...originalRequest.content,{type:'video_url',video_url:{url:baseVideo.url},role:'base_video'}]})
  expect(body).not.toHaveProperty('source_task_id')
  expect(body).not.toHaveProperty('duration')
  expect(buildMiniMaxH3RegenerationBody({...base,source:{...source,createdAt:'2020-01-01T00:00:00Z'}},config)).toHaveProperty('content')
 })
 it('allows the documented final expanded prompt up to 40000, not a new arbitrary request',()=>{
  const prompt='x'.repeat(40000)
  expect(()=>buildMiniMaxH3RegenerationBody({...base,originalRequest:{...originalRequest,content:[{type:'text',text:prompt}]}},config)).not.toThrow()
  expect(()=>buildMiniMaxH3RegenerationBody({...base,originalRequest:{...originalRequest,content:[{type:'text',text:prompt+'x'}]}},config)).toThrow()
  expect(()=>buildMiniMaxH3RegenerationBody({...base,originalRequest:{...originalRequest,mode:'reference'}},config)).toThrow()
 })
 it.each([{hasAudio:false},{framesPerSecond:30},{frameCount:120},{frameCount:106},{frameCount:363},{width:1000},{width:256},{width:2048},{contentIdentity:'sha256:'+'b'.repeat(64)},{codec:'vp09'}])('rejects invalid base-video facts %j',change=>{
  expect(()=>buildMiniMaxH3RegenerationBody({...base,baseVideo:{...baseVideo,...change}},config)).toThrow()
 })
 it('revalidates original media, counts, and roles instead of trusting renderer metadata',()=>{
  const image={type:'image_url' as const,image_url:{url:'https://fixture.invalid/reference.png'},role:'reference_image' as const}
  expect(()=>buildMiniMaxH3RegenerationBody({...base,originalRequest:{...originalRequest,mode:'reference',content:[...originalRequest.content,image]}},config)).toThrow()
  const reference:OfficialVideoGenerationRequest={...originalRequest,mode:'reference',content:[...originalRequest.content,image],providerMedia:[{kind:'image',url:image.image_url.url,contentIdentity:hash,mimeType:'image/png',sizeBytes:100,width:512,height:512}]}
  expect(()=>buildMiniMaxH3RegenerationBody({...base,originalRequest:reference},config)).not.toThrow()
  expect(()=>buildMiniMaxH3RegenerationBody({...base,originalRequest:{...reference,content:[...reference.content,...Array.from({length:9},()=>image)]}},config)).toThrow()
 })
 it('only reconciles the returned regeneration task and never submits on malformed query',async()=>{
  const http=vi.fn(async()=>response({task:resultTask}))
  await expect(createMiniMaxH3RegenerationProvider({request:http}).getTask('regen-1',config)).resolves.toMatchObject({status:'succeeded',videoUrl:resultTask.content.url})
  for(const change of [{task_type:'generation'},{modality:'text'},{id:'other'},{model:'MiniMax-H3-Max'}]){
   const query=vi.fn(async()=>response({task:{...resultTask,...change}}))
   await expect(createMiniMaxH3RegenerationProvider({request:query}).getTask('regen-1',config)).rejects.toThrow()
   expect(query).toHaveBeenCalledTimes(1)
  }
 })
})
