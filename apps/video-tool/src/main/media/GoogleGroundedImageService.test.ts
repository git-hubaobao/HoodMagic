import { afterEach,describe,expect,it,vi } from 'vitest'
import { mkdtemp,readFile,readdir,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding as Binding } from './mediaConfigurationV5Contracts'
import { GoogleGroundedImageService,googleGroundedImageBinding } from './GoogleGroundedImageService'
const id='37f8e64e-0121-43d1-adef-427e912f02ed'
const html='<div><a href="https://www.google.com/search?q=bird">Google Search: bird</a></div>'
const binding:Binding={modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',providerDefinitionId:'google',adapterId:'google.gemini-interactions',contractVersion:1,mediaKind:'image',upstreamModel:'gemini-3.1-flash-image',endpointSchemaId:'endpoint.google-gemini.v1',endpointConfig:{baseUrl:'https://generativelanguage.googleapis.com/v1beta'},credentials:{apiKey:'fixture-key'},capabilitySchemaId:'capability.google.gemini-interactions.v1',capabilityValues:{}}
const cleanups:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const cleanup of cleanups.splice(0))await cleanup()})
async function fixture(){
 const directory=await mkdtemp(join(tmpdir(),'grounded-image-')),png=(await sharp({create:{width:4,height:4,channels:4,background:'#336699'}}).png().toBuffer()).toString('base64')
 let current=binding,now=Date.now()
 const payload=()=>({status:'completed',usage:{total_tokens:50},steps:[{type:'google_search_result',result:[{search_suggestions:html}]},{type:'model_output',content:[{type:'text',text:'Original grounded result',annotations:[{type:'url_citation',url:'https://example.com/bird',title:'Source bird'}]},{type:'image',mime_type:'image/png',data:png}]}]})
 const request=vi.fn<ProviderHttpClient['request']>(async()=>({status:200,headers:{},elapsedMs:1,body:Buffer.from(JSON.stringify(payload()))}))
 const save=vi.fn(async(_bytes:Uint8Array,_mime:string)=>true),open=vi.fn(async(_url:string)=>{})
 const recordUsage=vi.fn(async(_directory:string,_input:Parameters<typeof import('../usage/ProviderResourceUsage').recordProviderResourceUsage>[1])=>{})
 const services:GoogleGroundedImageService[]=[]
 const create=()=>{const service=new GoogleGroundedImageService({dataDirectory:directory,httpClient:{request},resolveRuntimeBinding:async()=>current,saveImage:save,openSource:open,now:()=>now,recordUsage});services.push(service);return service}
 const service=create()
 cleanups.push(async()=>{services.forEach(service=>service.dispose());await rm(directory,{recursive:true,force:true})})
 const input=async()=>({...await service.prepare(7,'model'),requestId:id,prompt:'PRIVATE_PROMPT_SENT_EXPLICITLY',aspectRatio:'1:1' as const,search:'web_and_images' as const,confirmed:true as const})
 return {service,input,request,payload,png,save,open,directory,create,recordUsage,setBinding:(next:Binding)=>{current=next},advance:()=>{now+=16*60*1000}}
}
describe('transient-only search grounded image service',()=>{
 it('prepares locally, compiles one exact native request and persists no result content',async()=>{
  const f=await fixture(),input=await f.input();expect(f.request).not.toHaveBeenCalled()
  const result=await f.service.generate(7,input),wire=f.request.mock.calls[0]![0]
  expect(wire.url.toString()).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
  expect(JSON.parse(String(wire.body))).toEqual({model:'gemini-3.1-flash-image',input:input.prompt,tools:[{type:'google_search',search_types:['web_search','image_search']}],response_format:{type:'image',mime_type:'image/png',aspect_ratio:'1:1',image_size:'1K'},store:false})
  expect(result.suggestionsHtml).toBe(html);expect(result.imageDataUrl).toBe('data:image/png;base64,'+f.png)
  expect(await readdir(f.directory)).toEqual(['google-grounded-image-attempts.json'])
  const persisted=await readFile(join(f.directory,'google-grounded-image-attempts.json'),'utf8')
  for(const secret of [input.prompt,html,f.png,'Original grounded result','fixture-key','https://example.com'])expect(persisted).not.toContain(secret)
  expect(persisted).toContain('"total_tokens":50');expect(f.save).not.toHaveBeenCalled()
 })
 it('requires display acknowledgement, owner identity and explicit manual save; never saves twice',async()=>{
  const f=await fixture(),result=await f.service.generate(7,await f.input())
  await expect(f.service.save(7,result.resultId,true)).rejects.toThrow('Display')
  expect(()=>f.service.acknowledge(8,result.resultId)).toThrow()
  f.service.acknowledge(7,result.resultId)
  await expect(f.service.save(7,result.resultId,false)).rejects.toThrow()
  expect(await f.service.save(7,result.resultId,true)).toEqual({saved:true})
  await expect(f.service.save(7,result.resultId,true)).rejects.toThrow()
  expect(f.save).toHaveBeenCalledTimes(1);expect(Buffer.from(f.save.mock.calls[0]![0]).toString('base64')).toBe(f.png)
 })
 it('only opens sources explicitly displayed in this result, without recording link clicks',async()=>{
  const f=await fixture(),result=await f.service.generate(7,await f.input());f.service.acknowledge(7,result.resultId)
  const before=await readFile(join(f.directory,'google-grounded-image-attempts.json'),'utf8')
  await f.service.open(7,result.resultId,'https://example.com/bird');await expect(f.service.open(7,result.resultId,'https://other.example/x')).rejects.toThrow()
  expect(f.open).toHaveBeenCalledTimes(1);expect(await readFile(join(f.directory,'google-grounded-image-attempts.json'),'utf8')).toBe(before)
 })
 it('retains only a non-content unknown attempt across restart and never retries that request ID',async()=>{
  const f=await fixture(),input=await f.input();f.request.mockRejectedValue(new Error('connection lost'))
  await expect(f.service.generate(7,input)).rejects.toThrow('may have been accepted')
  await expect(f.service.generate(7,input)).rejects.toThrow('cannot be submitted again')
  const restarted=f.create(),session=await restarted.prepare(7,'model')
  await expect(restarted.generate(7,{...input,...session})).rejects.toThrow('already recorded')
  expect(f.request).toHaveBeenCalledTimes(1)
 })
 it('fails closed on missing or active attribution instead of persisting an unattributed image',async()=>{
  const f=await fixture(),payload=f.payload();payload.steps[0]={type:'google_search_result',result:[{search_suggestions:'<script>steal()</script>'}]}
  f.request.mockResolvedValue({status:200,headers:{},elapsedMs:1,body:Buffer.from(JSON.stringify(payload))})
  await expect(f.service.generate(7,await f.input())).rejects.toThrow('Unsupported attribution')
  expect(f.save).not.toHaveBeenCalled()
 })
 it('rejects rotated accounts and unreviewed model/protocol/endpoint combinations before HTTP',async()=>{
  const f=await fixture(),input=await f.input();f.setBinding({...binding,credentials:{apiKey:'other'}})
  await expect(f.service.generate(7,input)).rejects.toThrow('account changed');expect(f.request).not.toHaveBeenCalled()
  for(const patch of [{providerDefinitionId:'moyu'},{adapterId:'google.gemini-images'},{upstreamModel:'gemini-3.1-flash-lite-image'},{endpointConfig:{baseUrl:'https://other.example/v1beta'}}])expect(()=>googleGroundedImageBinding({...binding,...patch})).toThrow()
 })
 it('releases expired and explicitly closed results and disallows later saves or source opens',async()=>{
  const f=await fixture(),input=await f.input(),result=await f.service.generate(7,input)
  f.service.acknowledge(7,result.resultId);f.advance()
  await expect(f.service.save(7,result.resultId,true)).rejects.toThrow('expired')
  const second=f.create(),session=await second.prepare(7,'model');second.release(7,session.contextId)
  await expect(second.generate(7,{...input,...session,requestId:'47f8e64e-0121-43d1-adef-427e912f02ed'})).rejects.toThrow('expired')
  expect(f.save).not.toHaveBeenCalled()
 })
 it('does not publish an output from a session closed while HTTP was running',async()=>{
  const f=await fixture(),input=await f.input();let release:((value:Awaited<ReturnType<ProviderHttpClient['request']>>)=>void)|undefined
  f.request.mockImplementation(()=>new Promise(resolve=>{release=resolve}))
  const pending=f.service.generate(7,input)
  await vi.waitFor(()=>expect(release).toBeDefined());f.service.release(7,input.contextId)
  release!({status:200,headers:{},elapsedMs:1,body:Buffer.from(JSON.stringify(f.payload()))})
  await expect(pending).rejects.toThrow('may have been accepted');expect(f.save).not.toHaveBeenCalled()
 })
})

describe('content-free grounding usage publication',()=>{
 it('records unknown before POST and replays an accepted terminal receipt locally with stable identity',async()=>{
  const f=await fixture();f.recordUsage.mockImplementationOnce(async()=>{}).mockRejectedValueOnce(new Error('journal unavailable'))
  const result=await f.service.generate(7,await f.input());expect(result.resultId).toBeTruthy()
  const first=f.recordUsage.mock.calls[0]![1],terminal=f.recordUsage.mock.calls[1]![1]
  expect(first).toMatchObject({id,operation:'google_grounded_image_generate',sequence:0,status:'submission_unknown'})
  expect(terminal).toMatchObject({id,sequence:1,status:'succeeded',reportedTokens:{total:50}})
  expect(JSON.stringify(terminal)).not.toContain('PRIVATE_PROMPT')
  await f.create().prepare(7,'model');expect(f.request).toHaveBeenCalledTimes(1)
  expect(f.recordUsage.mock.calls[2]![1]).toEqual(terminal)
 })
 it('does not submit when the pre-request usage journal cannot record the attempt',async()=>{
  const f=await fixture();f.recordUsage.mockRejectedValue(new Error('journal unavailable'))
  await expect(f.service.generate(7,await f.input())).rejects.toThrow('journal unavailable');expect(f.request).not.toHaveBeenCalled()
 })
})
