import { describe, expect, it, vi } from 'vitest'
import { MINIMAX_VIDEO_AGENT_CN_TEMPLATES, MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES, miniMaxVideoAgentTemplatesForEndpoint, parseVideoOperationParameters, type MiniMaxVideoAgentTemplate, type ProviderHttpClient, type ProviderHttpRequest, type VideoProviderConfig } from '@hoodmagic/video-core'
import { buildMiniMaxVideoAgentBody, createMiniMaxVideoAgentProvider } from './minimaxVideoAgentProvider'
import type { OfficialVideoGenerationRequest } from './officialVideoMedia'
const make=(template:MiniMaxVideoAgentTemplate):OfficialVideoGenerationRequest=>({
 provider:'minimax',model:'minimax-video-agent',modelConfigId:'catalog',mode:template.requiresImage?'first_frame':'text_only',prompt:'A synthetic paper bird',
 content:[{type:'text',text:'A synthetic paper bird'},...(template.requiresImage?[{type:'image_url' as const,role:'first_frame' as const,image_url:{url:'https://fixture.invalid/paper.png'}}]:[])],
 providerMedia:template.requiresImage?[{kind:'image',url:'https://fixture.invalid/paper.png',contentIdentity:'sha256:'+'a'.repeat(64),mimeType:'image/png',sizeBytes:100,width:720,height:720}]:[],
 duration:5,resolution:'720p',ratio:template.requiresImage?'adaptive':'16:9',generateAudio:false,minimax:{videoAgent:{templateId:template.id}}
})
const config=(baseUrl='https://api.minimax.cn'):VideoProviderConfig=>({provider:'minimax',apiKey:'test-local-key',baseUrl,defaultModel:'minimax-video-agent',models:[],defaultDuration:5,defaultRatio:'16:9',defaultResolution:'720p',generateAudio:false,enableWebSearch:false})
const response=(data:unknown)=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(data))})
describe('exact regional MiniMax Video Agent template protocol',()=>{
 it.each([...MINIMAX_VIDEO_AGENT_CN_TEMPLATES.map(template=>['https://api.minimax.cn',template] as const),...MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES.map(template=>['https://api.minimax.io',template] as const)])('%s %j builds only documented template inputs',(endpoint,template)=>{
  const body=buildMiniMaxVideoAgentBody(make(template),endpoint)
  expect(body).toEqual({template_id:template.id,...(template.requiresImage?{media_inputs:[{value:'https://fixture.invalid/paper.png'}]}:{}),...(template.requiresText?{text_inputs:[{value:'A synthetic paper bird'}]}:{})})
  for(const key of ['model','duration','resolution','ratio','prompt','extra']) expect(body).not.toHaveProperty(key)
 })
 it('does not infer region from a legacy host or accept lookalikes',()=>{
  for(const endpoint of ['https://api.minimaxi.com','https://api.minimax.cn.evil.invalid','http://api.minimax.cn','https://api.minimax.cn/private'])expect(miniMaxVideoAgentTemplatesForEndpoint(endpoint)).toEqual([])
  expect(()=>buildMiniMaxVideoAgentBody(make(MINIMAX_VIDEO_AGENT_CN_TEMPLATES[0]!), 'https://api.minimax.io')).toThrow()
  expect(()=>buildMiniMaxVideoAgentBody({...make(MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES[0]!),minimax:{videoAgent:{templateId:'393853165953970178'}}},'https://api.minimax.io')).toThrow()
 })
 it('keeps exact opaque public parameters through strict parsing and JSON round trip',()=>{
  const value={minimax:{videoAgent:{templateId:MINIMAX_VIDEO_AGENT_CN_TEMPLATES[0]!.id}}}
  expect(parseVideoOperationParameters(JSON.parse(JSON.stringify(value)))).toMatchObject(value)
  for(const videoAgent of [{templateId:1},{templateId:'../x'},{templateId:'1',remoteUrl:'https://fixture.invalid'},{templateId:'1',model:'H3'}])expect(parseVideoOperationParameters({minimax:{videoAgent}})).toBeUndefined()
 })
 it('rejects foreign parameters, mode mismatch, missing image facts and missing required text',()=>{
  const template=MINIMAX_VIDEO_AGENT_CN_TEMPLATES[0]!,r=make(template),endpoint='https://api.minimax.cn'
  for(const bad of [{...r,mode:'text_only' as const},{...r,providerMedia:[]},{...r,generateAudio:true},{...r,minimax:{...r.minimax,promptExpansionMode:'quality' as const}},{...r,kling:{audio:'off' as const}}])expect(()=>buildMiniMaxVideoAgentBody(bad,endpoint)).toThrow()
  const text=make(MINIMAX_VIDEO_AGENT_CN_TEMPLATES.find(t=>!t.requiresImage)!)
  expect(()=>buildMiniMaxVideoAgentBody({...text,prompt:'',content:[]},endpoint)).toThrow()
  expect(buildMiniMaxVideoAgentBody({...r,prompt:'retained draft',content:r.content.filter(i=>i.type!=='text')},endpoint)).not.toHaveProperty('text_inputs')
 })
 it('posts once and recovers only by the exact known task/file IDs',async()=>{
  const calls:ProviderHttpRequest[]=[]
  const client:ProviderHttpClient={request:vi.fn(async input=>{calls.push(input);return response(input.method==='POST'?{task_id:'agent_task_1',base_resp:{status_code:0}}:input.url.pathname==='/v1/files/retrieve'?{base_resp:{status_code:0},file:{download_url:'https://fixture.invalid/output.mp4'}}:{task_id:'agent_task_1',status:'Success',file_id:'123456',base_resp:{status_code:0}})})}
  const provider=createMiniMaxVideoAgentProvider(client),accepted=await provider.createTask(make(MINIMAX_VIDEO_AGENT_CN_TEMPLATES[0]!),config())
  expect(accepted).not.toHaveProperty('request')
  expect((await provider.getTask('agent_task_1',config(),accepted)).videoUrl).toBe('https://fixture.invalid/output.mp4')
  expect(calls.map(c=>[c.method,c.url.pathname+c.url.search])).toEqual([['POST','/v1/video_template_generation'],['GET','/v1/query/video_generation?task_id=agent_task_1'],['GET','/v1/files/retrieve?file_id=123456']])
 })
 it('unknown acceptance is never internally re-submitted',async()=>{
  const request=vi.fn(async()=>{throw new Error('synthetic timeout')})
  await expect(createMiniMaxVideoAgentProvider({request}).createTask(make(MINIMAX_VIDEO_AGENT_CN_TEMPLATES[0]!),config())).rejects.toThrow('synthetic timeout')
  expect(request).toHaveBeenCalledOnce()
 })
 it('mismatched polling identity cannot adopt an unrelated result',async()=>{
  const request=vi.fn(async()=>response({task_id:'other',status:'Success',file_id:'4',base_resp:{status_code:0}}))
  await expect(createMiniMaxVideoAgentProvider({request}).getTask('agent_task_1',config())).rejects.toMatchObject({code:'minimax_classic_task_mismatch'})
  expect(request).toHaveBeenCalledOnce()
 })
})
