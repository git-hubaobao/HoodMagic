import { describe,expect,it,vi } from 'vitest'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { sanitizeWorkflowNodeValue } from '@hoodmagic/video-core'
const sanitizeWorkflowTextGenerationNode = (value: unknown) => { const result = sanitizeWorkflowNodeValue(value); return 'node' in result && result.node.type === 'text_generation' ? result.node : undefined }
import type { GenerationRun } from '@hoodmagic/generation-core'
import { OpenAiTextProviderGateway,type TextProviderBinding } from './TextProviderGateway'
import { TextRequestMapper,type PreparedTextGenerationRequest } from './TextRequestMapper'
const receipt='37f8e64e-0121-43d1-adef-427e912f02ed'
const request:PreparedTextGenerationRequest={runId:'run',providerId:'profile',model:'fixture-responses',messages:[{role:'user',content:'Explicit current instruction'}],
 runtimeBinding:{modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',adapterId:'openai.chat-completions',contractVersion:1,upstreamModel:'fixture-responses'},
 maxTokens:32,effectiveConfiguration:{}}
const binding:TextProviderBinding={modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',adapterId:'openai.chat-completions',contractVersion:1,upstreamModel:'fixture-responses',
 baseUrl:'https://api.openai.com/v1',apiKey:'fixture-secret',accountScope:'fixture',capabilities:{protocol:'responses',tokenParameter:'max_output_tokens',supportsTemperature:false}}
const fixture=(nextBinding=binding)=>{
 const call=vi.fn<ProviderHttpClient['request']>(async()=>({status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify({id:'resp_fixture',status:'completed',output_text:'Generated text'}))}))
 const resolve=vi.fn(async(_model:string,_receipt:string,_binding:TextProviderBinding)=>'conv_fixture')
 const gateway=new OpenAiTextProviderGateway({httpClient:{request:call},resolveBinding:async()=>nextBinding,resolveConversationReceipt:resolve})
 return {call,resolve,gateway}
}
describe('explicit OpenAI remote context consumption',()=>{
 it('keeps normal responses stateless and never resolves a remote resource implicitly',async()=>{
  const f=fixture();await f.gateway.generate(request,new AbortController().signal)
  const body=JSON.parse(String(f.call.mock.calls[0]?.[0].body));expect(body.store).toBe(false);expect(body).not.toHaveProperty('conversation');expect(f.resolve).not.toHaveBeenCalled()
 })
 it('resolves only the selected opaque receipt using the frozen binding and never sends the receipt itself',async()=>{
  const f=fixture();await f.gateway.generate({...request,remoteConversationReceipt:receipt},new AbortController().signal)
  expect(f.resolve).toHaveBeenCalledWith('model',receipt,binding)
  const wire=String(f.call.mock.calls[0]?.[0].body),body=JSON.parse(wire)
  expect(body).toMatchObject({conversation:'conv_fixture',store:false,input:[{role:'user',content:[{type:'input_text',text:'Explicit current instruction'}]}]})
  expect(wire).not.toContain(receipt);expect(wire).not.toContain('history')
 })
 it('refuses a non-Responses protocol before any network or resolver call',async()=>{
  const f=fixture({...binding,capabilities:{protocol:'chat-completions',tokenParameter:'max_tokens',supportsTemperature:false}})
  await expect(f.gateway.generate({...request,remoteConversationReceipt:receipt},new AbortController().signal)).rejects.toThrow('official OpenAI Responses')
  expect(f.call).not.toHaveBeenCalled();expect(f.resolve).not.toHaveBeenCalled()
 })
 it('does not submit a generation when resource scope validation fails',async()=>{
  const f=fixture();f.resolve.mockRejectedValue(new Error('account changed'))
  await expect(f.gateway.generate({...request,remoteConversationReceipt:receipt},new AbortController().signal)).rejects.toThrow('account changed')
  expect(f.call).not.toHaveBeenCalled()
 })
 it('preserves opaque references through a workflow roundtrip and clears explicit empty selections',()=>{
  const node={id:'text',type:'text_generation',position:{x:0,y:0},data:{label:'Text',prompt:'Prompt',temperature:1,maxTokens:32,modelConfigId:'model',providerId:'profile',model:'fixture-responses',remoteConversationReceipt:receipt}}
  expect(sanitizeWorkflowTextGenerationNode(JSON.parse(JSON.stringify(node)))?.data.remoteConversationReceipt).toBe(receipt)
  expect(sanitizeWorkflowTextGenerationNode({...node,data:{...node.data,remoteConversationReceipt:''}})?.data).not.toHaveProperty('remoteConversationReceipt')
  expect(sanitizeWorkflowTextGenerationNode({...node,data:{...node.data,remoteConversationReceipt:'conv_raw'}})).toBeUndefined()
 })
 it('maps only UUID receipts from a frozen run, rejecting raw remote IDs',()=>{
  const run={id:'run',mediaKind:'text',inputSnapshot:{prompt:'Prompt',remoteConversationReceipt:receipt},configurationSnapshot:{providerId:'profile',model:'fixture-responses',maxTokens:32}} as unknown as GenerationRun
  expect(new TextRequestMapper().map(run).remoteConversationReceipt).toBe(receipt)
  expect(()=>new TextRequestMapper().map({...run,inputSnapshot:{prompt:'Prompt',remoteConversationReceipt:'conv_raw'}})).toThrow('receipt')
 })
})
