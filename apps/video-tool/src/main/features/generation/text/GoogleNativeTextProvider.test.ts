import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { GOOGLE_TEXT_MODELS, googleTextEndpoint } from '../../../media/registry/googleNativeTextContract'
import { compileGoogleNativeText, executeGoogleNativeText } from './GoogleNativeTextProvider'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
import type { TextProviderBinding } from './TextProviderGateway'
const bytes = new Uint8Array([1,2,3]), contentHash = createHash('sha256').update(bytes).digest('hex')
const binding: TextProviderBinding = { baseUrl:'https://generativelanguage.googleapis.com/v1beta',apiKey:'test-google-key',
 accountScope:'synthetic-account',capabilities:{tokenParameter:'max_tokens',supportsTemperature:true,supportsImageInput:true} }
const request = (model: string): PreparedTextGenerationRequest => ({
 runId:'run',providerId:'profile',model,maxTokens:128,messages:[{role:'system',content:'Only describe.'},{role:'user',content:'Describe.'}],effectiveConfiguration:{},
 runtimeBinding:{modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',adapterId:'google.gemini-text',contractVersion:1,upstreamModel:model},
})
describe('official Google native text, independent from relay contracts',()=>{
 it.each(GOOGLE_TEXT_MODELS)('%s compiles text, image, native video and native audio to native wire fields',model=>{
  for(const kind of ['video','audio'] as const){
   const input={...request(model),content:[{type:'text' as const,text:'Describe.'},{type:'image_url' as const,image_url:{url:'data:image/png;base64,AQID'}}],
    nativeMedia:[{kind,mimeType:kind==='audio'?'audio/wav':'video/mp4',bytes,contentHash}]}
   const wire=compileGoogleNativeText(input,binding),body=JSON.parse(wire.body)
   expect(wire.url.toString()).toBe('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent')
   expect(body.contents[0].parts).toEqual([{text:'Describe.'},{inline_data:{mime_type:'image/png',data:'AQID'}},{inline_data:{mime_type:kind==='audio'?'audio/wav':'video/mp4',data:'AQID'}}])
   expect(body.systemInstruction.parts[0].text).toBe('Only describe.')
   expect(body.generationConfig).toEqual({maxOutputTokens:128,candidateCount:1})
   expect(body).not.toHaveProperty('model');expect(body).not.toHaveProperty('messages')
  }
 })
 it.each(['https://relay.invalid/v1beta','http://generativelanguage.googleapis.com','https://generativelanguage.googleapis.com/v1beta?key=abc',
  'https://generativelanguage.googleapis.com/v1beta/models/fake'])('rejects non-owned roots %s before submission',root=>{
  expect(()=>googleTextEndpoint(root,'gemini-3.8-flash')).toThrow()
 })
 it('rejects unreviewed/retired models, public media URLs, foreign files, byte substitution and parameter overflow',()=>{
  expect(()=>compileGoogleNativeText(request('gemini-3-pro-preview'),binding)).toThrow()
  expect(()=>compileGoogleNativeText({...request('gemini-3.8-flash'),maxTokens:65537},binding)).toThrow()
  expect(()=>compileGoogleNativeText({...request('gemini-3.8-flash'),temperature:2.1},binding)).toThrow()
  expect(()=>compileGoogleNativeText({...request('gemini-3.8-flash'),content:[{type:'image_url',image_url:{url:'https://remote.test/image'}}]},binding)).toThrow()
  expect(()=>compileGoogleNativeText({...request('gemini-3.8-flash'),nativeMedia:[{kind:'audio',mimeType:'audio/wav',bytes,contentHash:'0'.repeat(64)}]},binding)).toThrow()
 })
 it('keeps native originals on the last user turn without collapsing conversation roles',()=>{
  const input={...request('gemini-3.8-flash'),messages:[{role:'user' as const,content:'First'},{role:'assistant' as const,content:'Answer'},{role:'user' as const,content:'Now'}],
   nativeMedia:[{kind:'video' as const,mimeType:'video/mp4',bytes,contentHash}]}
  expect(JSON.parse(compileGoogleNativeText(input,binding).body).contents).toEqual([{role:'user',parts:[{text:'First'}]},{role:'model',parts:[{text:'Answer'}]},
   {role:'user',parts:[{text:'Now'},{inline_data:{mime_type:'video/mp4',data:'AQID'}}]}])
 })
 it('submits once with native header and ignores hidden thought text, never uploading Files',async()=>{
  const post=vi.fn(async()=>({status:200,elapsedMs:1,headers:{},body:Buffer.from(JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'hidden'},{text:'Visible'}]}}],usageMetadata:{promptTokenCount:4,candidatesTokenCount:2,totalTokenCount:9,thoughtsTokenCount:3}}))}))
  const submit=vi.fn(),result=await executeGoogleNativeText(request('gemini-3.8-flash'),binding,{request:post},new AbortController().signal,submit)
  expect(result.text).toBe('Visible');expect(post).toHaveBeenCalledTimes(1);expect(submit).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith(expect.objectContaining({headers:{'x-goog-api-key':'test-google-key','Content-Type':'application/json'}}))
 })
 it.each(['MAX_TOKENS','SAFETY'])('rejects %s without fallback or billable resubmission',async finishReason=>{
  const post=vi.fn(async()=>({status:200,elapsedMs:1,headers:{},body:Buffer.from(JSON.stringify({candidates:[{finishReason,content:{parts:[{text:'partial'}]}}]}))}))
  await expect(executeGoogleNativeText(request('gemini-3.8-flash'),binding,{request:post},new AbortController().signal,()=>{})).rejects.toThrow(/incomplete/)
  expect(post).toHaveBeenCalledTimes(1)
 })
})
