import { describe, expect, it, vi } from 'vitest'
import { parseVideoOperationParameters, validateVideoGenerationRequest, type ProviderHttpClient } from '@hoodmagic/video-core'
import { buildKlingVideoRequestBody, createKlingVideoProvider } from './klingVideoProvider'
import type { OfficialVideoGenerationRequest } from './officialVideoMedia'
const request = (): OfficialVideoGenerationRequest => ({provider:'kling',model:'kling-3.0-omni',modelConfigId:'catalog',mode:'reference',content:[{type:'text',text:'@Hero dances'}],prompt:'@Hero dances',duration:5,resolution:'720p',ratio:'16:9',generateAudio:false,kling:{elements:[{receiptId:'opaque-a',alias:'Hero'}]}})
const elements = [{elementId:'829836802793406551',referenceType:'image_refer' as const}]
const video = {type:'video_url' as const,role:'reference_video' as const,video_url:{url:'https://fixture.invalid/base.mp4'}}
const videoFact = {kind:'video' as const,url:video.video_url.url,mimeType:'video/mp4',contentIdentity:'sha256:'+'a'.repeat(64),sizeBytes:1000,width:1280,height:720,durationSeconds:5,framesPerSecond:30}
describe('Kling scoped native video resources',()=>{
 it('accepts opaque input only and retains false/off',()=>{
  expect(parseVideoOperationParameters({kling:{multiShot:false,audio:'off',elements:[{receiptId:'opaque',alias:'Hero'}]}})?.kling).toEqual({multiShot:false,audio:'off',elements:[{receiptId:'opaque',alias:'Hero'}]})
  for(const bad of [{elements:[{elementId:'829836802793406551',alias:'Hero'}]},{elements:[{receiptId:'x',alias:'image_1'}]},{elements:[{receiptId:'x',alias:'Hero'},{receiptId:'y',alias:'HeroTwo'}]},{voiceId:'remote'},{audio:'yes'}]) expect(parseVideoOperationParameters({kling:bad})).toBeUndefined()
 })
 it('allows element-only reference admission but never an empty reference',()=>{
  expect(validateVideoGenerationRequest(request()).ok).toBe(true)
  expect(validateVideoGenerationRequest({...request(),kling:{}}).ok).toBe(false)
 })
 it('requires Main receipt resolution and keeps long IDs as strings',()=>{
  expect(()=>buildKlingVideoRequestBody(request())).toThrow('scoped')
  const body=buildKlingVideoRequestBody(request(),undefined,elements)
  expect(body.contents).toContainEqual({type:'element',element_id:'829836802793406551',id:'Hero'})
  expect(JSON.stringify(body)).not.toContain('receiptId')
  expect(JSON.stringify(body)).toContain('"element_id":"829836802793406551"')
 })
 it('does not inherit resource support into text-only or older models',()=>{
  for(const model of ['kling-2.6','kling-3.0-turbo']) expect(()=>buildKlingVideoRequestBody({...request(),model},undefined,elements)).toThrow()
  expect(()=>buildKlingVideoRequestBody({...request(),mode:'text_only'},undefined,elements)).toThrow()
 })
 it('enforces the combined image and video element limits',()=>{
  const many=(count:number,type:'image_refer'|'video_refer')=>Array.from({length:count},(_,i)=>({elementId:String(i+1),referenceType:type}))
  const selected=(count:number)=>Array.from({length:count},(_,i)=>({receiptId:'opaque-'+i,alias:['Alice','Bob','Carol','Dave','Eve','Frank','Grace'][i]!}))
  expect(()=>buildKlingVideoRequestBody({...request(),kling:{elements:selected(4)}},undefined,many(4,'video_refer'))).toThrow()
  const r={...request(),content:[...request().content,video],providerMedia:[videoFact],kling:{elements:selected(2)}}
  expect(()=>buildKlingVideoRequestBody(r,undefined,many(2,'video_refer'))).toThrow()
  expect(()=>buildKlingVideoRequestBody(r,undefined,[...many(1,'image_refer'),...many(1,'video_refer')])).toThrow()
 })
 it('pins edit single-shot and original sound without native audio',()=>{
  const r={...request(),mode:'edit' as const,content:[...request().content,video],providerMedia:[videoFact],kling:{audio:'original' as const}}
  expect(buildKlingVideoRequestBody(r).settings).toMatchObject({audio:'original',multi_shot:false})
  expect(()=>buildKlingVideoRequestBody({...r,kling:{audio:'native'}})).toThrow()
  expect(()=>buildKlingVideoRequestBody({...r,kling:{multiShot:true}})).toThrow()
 })
 it('pins feature video to multishot without sound',()=>{
  const r={...request(),content:[...request().content,video],providerMedia:[videoFact],kling:{}}
  expect(buildKlingVideoRequestBody(r).settings).toMatchObject({audio:'off',multi_shot:true})
  expect(()=>buildKlingVideoRequestBody({...r,kling:{audio:'native'}})).toThrow()
  expect(()=>buildKlingVideoRequestBody({...r,kling:{multiShot:false}})).toThrow()
 })
 it('never makes a generation POST when scope validation fails',async()=>{
  const http={request:vi.fn()} as unknown as ProviderHttpClient
  const resolveElements=vi.fn().mockRejectedValue(new Error('binding_changed'))
  const provider=createKlingVideoProvider(http,{resolveElements})
  await expect(provider.createTask(request(),{provider:'kling',defaultResolution:'720p',defaultRatio:'16:9',defaultDuration:5,generateAudio:false,enableWebSearch:false,apiKey:'synthetic',defaultModel:'kling-3.0-omni',models:[],baseUrl:'https://api-beijing.klingai.com',routingScope:'connection'})).rejects.toThrow('binding_changed')
  expect(http.request).not.toHaveBeenCalled()
 })
})
