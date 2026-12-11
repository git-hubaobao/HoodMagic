import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { assertBailianTextRequest, compileBailianAlternateText, executeBailianAlternateText } from './BailianAlternateTextProvider'
import { bailianTextModels, BAILIAN_ALTERNATE_ADAPTERS, bailianAlternateTextPresets } from '../../../media/registry/bailianAlternateTextContract'
import type { PreparedTextGenerationRequest, TextRuntimeAdapterId } from './TextRequestMapper'
import type { TextProviderBinding } from './TextProviderGateway'
const binding: TextProviderBinding = { baseUrl:'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey:'fixture-only', accountScope:'fixture-account',
 capabilities:{protocol:'chat-completions', tokenParameter:'max_tokens',supportsTemperature:true,supportsImageInput:true} }
const bytes = new Uint8Array([1,2,3]), contentHash = createHash('sha256').update(bytes).digest('hex')
function request(adapter: TextRuntimeAdapterId, model='qwen3.7-plus'): PreparedTextGenerationRequest {
 return {runId:'run',providerId:'profile',model,maxTokens:256,effectiveConfiguration:{},messages:[{role:'user',content:'Describe'}],
 runtimeBinding:{adapterId:adapter,contractVersion:1,upstreamModel:model,modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection'}}
}
describe('Bailian separate protocol contracts',()=>{
 it.each(BAILIAN_ALTERNATE_ADAPTERS)('has unique exact preset identities for %s',adapter=>{
  const presets=bailianAlternateTextPresets().filter(p=>p.adapterId===adapter)
  expect(presets.map(p=>p.upstreamModel)).toEqual(bailianTextModels(adapter))
  expect(new Set(presets.map(p=>p.id)).size).toBe(presets.length)
  for(const model of bailianTextModels(adapter)){
   const input=request(adapter,model)
   const modelBinding = model === 'qwen-plus-character-ja' ? {...binding,baseUrl:'https://dashscope-intl.aliyuncs.com'} : binding
   if(adapter==='bailian.responses') expect(assertBailianTextRequest(input,{...binding,capabilities:{...binding.capabilities,protocol:'responses',tokenParameter:'max_output_tokens'}}).pathname).toBe('/compatible-mode/v1/responses')
   else if(!model.startsWith('qwen-audio-'))expect(compileBailianAlternateText(input,modelBinding).url.pathname).toContain(adapter==='bailian.anthropic'?'/apps/anthropic/':'/api/v1/services/aigc/')
  }
 })
 it.each(['bailian.anthropic','bailian.dashscope'] as const)('preserves native video for %s without raw filesystem paths',adapter=>{
  const input={...request(adapter),nativeMedia:[{kind:'video' as const,mimeType:'video/mp4',bytes,contentHash,durationSeconds:3}]}
  const payload=JSON.parse(compileBailianAlternateText(input,binding).body)
  const content=adapter==='bailian.anthropic'?payload.messages[0].content:payload.input.messages[0].content
  expect(content[1]).toEqual(adapter==='bailian.anthropic'?{type:'video',source:{type:'base64',media_type:'video/mp4',data:'AQID'}}:{video:'data:video/mp4;base64,AQID'})
 })
 it('restricts Qwen Audio to Beijing, one ≤30s original, and provider output-token maximum',()=>{
  const input={...request('bailian.dashscope','qwen-audio-turbo'),nativeMedia:[{kind:'audio' as const,mimeType:'audio/wav',bytes,contentHash,durationSeconds:30}]}
  const payload=JSON.parse(compileBailianAlternateText(input,binding).body)
  expect(payload.input.messages[0].content[1]).toEqual({audio:'data:;base64,AQID'})
  expect(()=>compileBailianAlternateText(input,{...binding,baseUrl:'https://dashscope-intl.aliyuncs.com'})).toThrow(/Beijing/)
  expect(()=>compileBailianAlternateText({...input,maxTokens:1501},binding)).toThrow(/token/)
  expect(()=>compileBailianAlternateText({...input,nativeMedia:input.nativeMedia.map(p=>({...p,durationSeconds:31}))},binding)).toThrow()
 })
 it('enforces exact model output bounds and Japanese-character region before transport',()=>{
  for (const model of ['qwen3.5-397b-a17b','qwen3.5-122b-a10b','qwen3.5-27b','qwen3.5-35b-a3b']) {
   expect(()=>compileBailianAlternateText({...request('bailian.dashscope',model),maxTokens:8192},binding)).not.toThrow()
   expect(()=>compileBailianAlternateText({...request('bailian.dashscope',model),maxTokens:8193},binding)).toThrow(/token/)
  }
  for(const adapter of ['bailian.chat-completions','bailian.dashscope'] as const){
   const input=request(adapter,'qwen-plus-character-ja')
   expect(()=>assertBailianTextRequest(input,binding)).toThrow(/Singapore/)
   expect(()=>assertBailianTextRequest(input,{...binding,baseUrl:'https://dashscope-intl.aliyuncs.com'})).not.toThrow()
  }
 })
 it('refuses native media on Responses and prevents cross-protocol binding substitution',()=>{
  const input={...request('bailian.responses'),nativeMedia:[{kind:'video' as const,mimeType:'video/mp4',bytes,contentHash,durationSeconds:3}]}
  expect(()=>assertBailianTextRequest(input,{...binding,capabilities:{...binding.capabilities,protocol:'responses',tokenParameter:'max_output_tokens'}})).toThrow(/Chat or DashScope/)
  expect(()=>assertBailianTextRequest(request('bailian.anthropic'),{...binding,capabilities:{...binding.capabilities,protocol:'responses',tokenParameter:'max_output_tokens'}})).toThrow(/protocol/)
 })
 it.each(['bailian.anthropic','bailian.dashscope'] as const)('executes %s mock once and rejects incomplete/tool output without fallback',async adapter=>{
  const payload=adapter==='bailian.anthropic'?{stop_reason:'end_turn',content:[{type:'text',text:'answer'}],usage:{input_tokens:3,output_tokens:2}}:
   {output:{choices:[{finish_reason:'stop',message:{content:[{text:'answer'}]}}]},usage:{input_tokens:3,output_tokens:2}}
  const post=vi.fn(async()=>({status:200,elapsedMs:1,headers:{},body:Buffer.from(JSON.stringify(payload))})),submit=vi.fn()
  expect((await executeBailianAlternateText(request(adapter),binding,{request:post},new AbortController().signal,submit)).text).toBe('answer')
  expect(post).toHaveBeenCalledTimes(1);expect(submit).toHaveBeenCalledTimes(1)
  const bad=vi.fn(async()=>({status:200,elapsedMs:1,headers:{},body:Buffer.from(JSON.stringify(adapter==='bailian.anthropic'?{stop_reason:'max_tokens',content:[]}:{output:{choices:[{finish_reason:'length',message:{content:'partial'}}]}}))}))
  await expect(executeBailianAlternateText(request(adapter),binding,{request:bad},new AbortController().signal,()=>{})).rejects.toThrow(/incomplete/)
  expect(bad).toHaveBeenCalledTimes(1)
 })
})
