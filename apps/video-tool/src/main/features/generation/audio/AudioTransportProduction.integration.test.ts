import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { describe, expect, it } from 'vitest'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'
import { execution, bailianResponse } from './AudioProtocolTestFixtures'
import { MiniMaxMusicAdapter } from './MiniMaxMusicAdapter'
import { MUSIC_JSON_MAX_BYTES, materializeBailianAudioResult, minimaxAudioResult, bailianAudioResult } from './AudioProtocolTransport'
import { AudioBinaryValidator } from './AudioBinaryValidator'

const musicRequest = () => execution('minimax.music','music-3.0','minimax_music_v1',{prompt:'A peaceful instrumental',creation:{intent:'music',instrumental:true,musicInputMode:'description'}})
const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
const bytes = execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=60','-c:a','libmp3lame','-b:a','256k','-f','mp3','pipe:1'],{maxBuffer:4*1024*1024,windowsHide:true})
const response = () => new Response(JSON.stringify({base_resp:{status_code:0},data:{status:2,audio:bytes.toString('hex')}}),{headers:{'content-type':'application/json'}})

describe('audio real production HTTP and network policy',()=> {
 it('accepts a playable one minute 1.9 MB Music response exceeding the old JSON budget',async()=> {
   const policy = new MainProviderHttpTransportPolicy({lookup:async()=>[{address:'8.8.8.8',family:4}],fetchImpl:async()=>response()})
   const adapter = new MiniMaxMusicAdapter({httpClient:new FetchProviderHttpClient({fetch:policy.fetch})})
   const result = await adapter.execute(musicRequest())
   expect(result.mode).toBe('immediate')
   if(result.mode!=='immediate') throw new Error('audio')
   expect(Buffer.from(result.audio).equals(bytes)).toBe(true)
   const validator = new AudioBinaryValidator({format:'mp3',contentType:result.contentType,correlationId:'test'})
   validator.update(result.audio)
   expect(validator.finish().format).toBe('mp3')
   const decoded=execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-i','pipe:0','-f','s16le','pipe:1'],{input:result.audio,maxBuffer:8*1024*1024,windowsHide:true})
   expect(decoded.byteLength).toBeGreaterThan(59*44100*2)
   expect(result.audio.byteLength).toBeGreaterThan(1_200_000)
 })
 it.each(['http:','https:'])('downloads official %s receipt with original query and no headers',async(protocol)=>{
   const urls:string[]=[]
   const policy = new MainProviderHttpTransportPolicy({lookup:async()=>[{address:'8.8.8.8',family:4}],fetchImpl:async(url,init)=>{
     urls.push(String(url));expect([...new Headers(init?.headers)]).toEqual([])
     return new Response(bytes,{headers:{'content-type':'audio/mpeg'}})
   }})
   const request=musicRequest()
   const url=protocol+'//dashscope-result-bj.oss-cn-beijing.aliyuncs.com/a%2Fb.mp3?signature=a%2Bb%3D&x=1'
   const remote=await bailianAudioResult(new FetchProviderHttpClient(),request,{...bailianResponse,output:{finish_reason:'stop',audio:{url}}},'mp3')
   if(remote.mode!=='remote_audio') throw new Error('receipt')
   const result=await materializeBailianAudioResult(new FetchProviderHttpClient({fetch:policy.fetchBailianAudioResult,maxRedirects:0}),request,remote)
   expect(Buffer.from(result.audio).equals(bytes)).toBe(true);expect(urls).toEqual([url])
   if(protocol==='http:') await expect(policy.fetch(url)).rejects.toBeDefined()
 })
 it('rejects private DNS, credentials, headers, disguised host, redirect and non GET',async()=>{
   const policy=new MainProviderHttpTransportPolicy({lookup:async()=>[{address:'127.0.0.1',family:4}],fetchImpl:async()=>new Response(bytes)})
   await expect(policy.fetchBailianAudioResult('http://bucket.oss-cn-beijing.aliyuncs.com/a')).rejects.toBeDefined()
   for(const [url,init] of [
    ['http://bucket.oss-cn-beijing.aliyuncs.com/a',{headers:{Authorization:'secret'}}],
    ['http://bucket.oss-cn-beijing.aliyuncs.com/a',{method:'POST'}],
    ['http://bucket.oss-cn-beijing.aliyuncs.com.evil.test/a',{}],
    ['http://user:secret@bucket.oss-cn-beijing.aliyuncs.com/a',{}],
   ] as const) await expect(policy.fetchBailianAudioResult(url,init)).rejects.toBeDefined()
   const redirect=new MainProviderHttpTransportPolicy({lookup:async()=>[{address:'8.8.8.8',family:4}],fetchImpl:async()=>new Response(null,{status:302,headers:{location:'https://evil.test'}})})
   await expect(redirect.fetchBailianAudioResult('http://bucket.oss-cn-beijing.aliyuncs.com/a')).rejects.toBeDefined()
 })
 it('keeps non 2xx errors bounded at 64 KiB even for music',async()=>{
  const client=new FetchProviderHttpClient({fetch:async()=>new Response('x'.repeat(65537),{status:403})})
  await expect(client.request({url:new URL('https://api.minimax.cn'),method:'POST',timeoutMs:1000,correlationId:'error',expectedContent:'json',maxResponseBytes:MUSIC_JSON_MAX_BYTES})).rejects.toMatchObject({messageKey:'provider.response_too_large'})
 })
 it('retains unknown business code and safe trace without retaining raw message',()=>{
  let caught:unknown
  try{minimaxAudioResult(musicRequest(),{base_resp:{status_code:29999,status_msg:'SECRET PRIVATE LYRICS'},trace_id:'trace-1'},'mp3')}catch(error){caught=error}
  expect(caught).toMatchObject({diagnostic:{stage:'response',businessCode:29999},providerRequestId:'trace-1'})
  expect(JSON.stringify(caught)).not.toContain('PRIVATE')
 })
 it.each([true,false])('enforces actual and declared response budgets (content length %s)',async(declared)=>{
   let canceled=false
   const client=new FetchProviderHttpClient({fetch:async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(1025))},cancel(){canceled=true}}),{headers:{'content-type':'application/json',...(declared?{'content-length':'1025'}:{})}})})
   await expect(client.request({url:new URL('https://api.minimax.cn'),method:'POST',timeoutMs:1000,correlationId:'limit',expectedContent:'json',maxResponseBytes:1024})).rejects.toMatchObject({messageKey:'provider.response_too_large'})
   expect(canceled).toBe(true)
 })
 it.each(['timeout','cancel'] as const)('aborts a stalled body reader on %s',async(mode)=>{
   let canceled=false
   const controller=new AbortController()
   const client=new FetchProviderHttpClient({fetch:async()=>new Response(new ReadableStream({cancel(){canceled=true}}),{headers:{'content-type':'application/json'}})})
   const pending=client.request({url:new URL('https://api.minimax.cn'),method:'POST',timeoutMs:mode==='timeout'?15:1000,signal:controller.signal,correlationId:'cancel',expectedContent:'json',maxResponseBytes:MUSIC_JSON_MAX_BYTES})
   if(mode==='cancel') setTimeout(()=>controller.abort(),10)
   await expect(pending).rejects.toMatchObject({code:mode==='timeout'?'PROVIDER_TIMEOUT':'CANCELED'})
   expect(canceled).toBe(true)
 })
 it.each(['0','xx','0g','abcd1'])('rejects malformed hex %s',audio=>{
   expect(()=>minimaxAudioResult(musicRequest(),{base_resp:{status_code:0},data:{status:2,audio}},'mp3')).toThrow()
 })
 it('executes simultaneous independent music responses without contamination',async()=>{
   const client=new FetchProviderHttpClient({fetch:async()=>response()})
   const adapter=new MiniMaxMusicAdapter({httpClient:client})
   const results=await Promise.all([adapter.execute(musicRequest()),adapter.execute(musicRequest())])
   for(const result of results){expect(result.mode).toBe('immediate');if(result.mode==='immediate')expect(Buffer.from(result.audio).equals(bytes)).toBe(true)}
 })

 it('preserves MiniMax non 2xx business detail using a bounded safe diagnostic',async()=>{
   const client=new FetchProviderHttpClient({fetch:async()=>new Response(JSON.stringify({base_resp:{status_code:29999,status_msg:'private prompt'},trace_id:'trace-safe'}),{status:403,headers:{'content-type':'application/json'}})})
   await expect(new MiniMaxMusicAdapter({httpClient:client}).execute(musicRequest())).rejects.toMatchObject({diagnostic:{stage:'response',businessCode:29999,httpStatus:403},providerRequestId:'trace-safe'})
 })

})

it.each(['1', '9999999', 'invalid'])('rejects a completed result whose HTTP content length is %s before WAV processing', async (length) => {
 const policy = new MainProviderHttpTransportPolicy({
  lookup: async () => [{address: '8.8.8.8', family: 4}],
  fetchImpl: async () => new Response(bytes, {headers: {'content-type': 'audio/mpeg', 'content-length': length}}),
 })
 try {
  const client = new FetchProviderHttpClient({fetch: policy.fetchBailianAudioResult, maxRedirects: 0})
  const request = musicRequest()
  const remote = await bailianAudioResult(client, request, bailianResponse, 'mp3')
  if (remote.mode !== 'remote_audio') throw new Error('Expected receipt')
  await expect(materializeBailianAudioResult(client, request, remote)).rejects.toMatchObject({
   messageKey: 'audio_result_download_failed', diagnostic: {stage: 'download'},
  })
 } finally { await policy.dispose() }
})
