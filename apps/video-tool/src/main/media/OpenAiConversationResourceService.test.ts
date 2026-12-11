import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach,describe,expect,it,vi } from 'vitest'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { MainOnlyResolvedProviderRuntimeBinding } from './mediaConfigurationV5Contracts'
import { OpenAiConversationResourceService,openAiConversationBinding } from './OpenAiConversationResourceService'
import { OpenAiConversationProvider,openAiConversationMetadata } from './OpenAiConversationProvider'
const folders:string[]=[]
afterEach(async()=>{await Promise.all(folders.splice(0).map(path=>rm(path,{recursive:true,force:true})))})
const binding:MainOnlyResolvedProviderRuntimeBinding={
 providerDefinitionId:'openai',modelConfigId:'model',providerProfileId:'profile',providerConnectionId:'connection',upstreamModel:'fixture-responses',
 adapterId:'openai.chat-completions',contractVersion:1,mediaKind:'text',endpointSchemaId:'endpoint.openai-compatible.v1',
 endpointConfig:{baseUrl:'https://api.openai.com/v1',textProtocol:'responses'},credentialBindingId:'fixture-version',credentials:{apiKey:'fixture-secret'},
 capabilitySchemaId:'capability.openai.chat-completions.v1',capabilityValues:{textToText:true,supportsTemperature:false},
}
const requestId='37f8e64e-0121-43d1-adef-427e912f02ed',remoteId='conv_fixture123'
const remote=(metadata:Record<string,string>={hoodmagic_label:'Explicit context',hoodmagic_request_id:requestId})=>({id:remoteId,object:'conversation',created_at:1,metadata})
const fixture=async()=>{
 const directory=await mkdtemp(join(tmpdir(),'openai-context-'));folders.push(directory)
 let current=binding;const replies:unknown[]=[]
 const request=vi.fn<ProviderHttpClient['request']>(async()=>{const next=replies.shift();if(next instanceof Error)throw next;return {status:200,headers:{},elapsedMs:1,body:new TextEncoder().encode(JSON.stringify(next))}})
 const restart=()=>new OpenAiConversationResourceService({dataDirectory:directory,httpClient:{request},resolveRuntimeBinding:async()=>current})
 const service=restart()
 const input=async()=>({modelConfigId:'model',expectedScope:(await service.list('model')).scope,requestId,purpose:'responses-context' as const,label:'Explicit context',initialText:'Only this manually entered text',confirmed:true as const})
 return {directory,replies,request,restart,service,input,setBinding:(next:typeof binding)=>{current=next}}
}
describe('explicit scoped OpenAI conversation resources',()=>{
 it('local listing does not call a provider and exposes no credential fingerprint',async()=>{
  const f=await fixture(),list=await f.service.list('model');expect(list.resources).toEqual([]);expect(list.scope).not.toBe(openAiConversationBinding(binding).scope);expect(f.request).not.toHaveBeenCalled()
 })
 it('sends only the explicit initial text and stores opaque receipts without persisting that text',async()=>{
  const f=await fixture();f.replies.push(remote());const list=await f.service.create(await f.input())
  expect(JSON.parse(String(f.request.mock.calls[0]?.[0].body))).toEqual({metadata:{hoodmagic_purpose:'responses-context',hoodmagic_label:'Explicit context',hoodmagic_request_id:requestId},items:[{type:'message',role:'user',content:'Only this manually entered text'}]})
  expect(JSON.stringify(list)).not.toContain(remoteId);expect(JSON.stringify(list)).not.toContain('fixture-secret')
  const stored=await readFile(join(f.directory,'openai-conversation-resources.json'),'utf8');expect(stored).toContain(remoteId);expect(stored).not.toContain('Only this manually entered text')
 })
 it('never retries an unknown create and reconciles by an explicitly attached known ID',async()=>{
  const f=await fixture(),input=await f.input();f.replies.push(new Error('network'))
  await expect(f.service.create(input)).rejects.toThrow('Do not repeat')
  await f.service.create(input);expect(f.request).toHaveBeenCalledTimes(1)
  const restarted=f.restart(),list=await restarted.list('model');f.replies.push(remote())
  const restored=await restarted.attach({modelConfigId:'model',expectedScope:list.scope,conversationId:remoteId,confirmed:true})
  expect(restored.resources).toHaveLength(1);expect(restored.resources[0]?.state).toBe('ready');expect(f.request.mock.calls.map(call=>call[0].method)).toEqual(['POST','GET'])
 })
 it('rejects changed keys, org headers, nonofficial providers and non-Responses protocols before submission',async()=>{
  const f=await fixture(),input=await f.input()
  f.setBinding({...binding,credentials:{apiKey:'rotated'}});await expect(f.service.create(input)).rejects.toThrow('account changed')
  f.setBinding({...binding,providerDefinitionId:'third-party-compatible'});await expect(f.service.list('model')).rejects.toThrow('official')
  f.setBinding({...binding,endpointConfig:{...binding.endpointConfig,textProtocol:'chat-completions'}});await expect(f.service.list('model')).rejects.toThrow('Responses')
  expect(f.request).not.toHaveBeenCalled()
  const base=openAiConversationBinding(binding).scope
  expect(openAiConversationBinding({...binding,transport:{endpoint:'https://api.openai.com/v1',headers:{Authorization:'Bearer fixture-secret','OpenAI-Project':'project-2'},endpointResolverId:'endpoint.openai.fixture',authenticationStrategyId:'auth.openai.fixture'}}).scope).not.toBe(base)
 })
 it('refreshes scoped receipts before generation and refuses a frozen account mismatch',async()=>{
  const f=await fixture();f.replies.push(remote());const list=await f.service.create(await f.input()),receipt=list.resources[0]!.receiptId
  await expect(f.service.resolveReceipt('model',receipt,{providerConnectionId:'other',apiKey:'fixture-secret',baseUrl:'https://api.openai.com'})).rejects.toThrow('account changed')
  f.replies.push(remote());expect(await f.service.resolveReceipt('model',receipt,{providerConnectionId:'connection',apiKey:'fixture-secret',baseUrl:'https://api.openai.com'})).toBe(remoteId)
  await expect(f.service.resolveReceipt('model',remoteId,{providerConnectionId:'connection',apiKey:'fixture-secret',baseUrl:'https://api.openai.com'})).rejects.toThrow('local')
  expect(f.request.mock.calls.map(call=>call[0].method)).toEqual(['POST','GET'])
 })
 it('updates only metadata, preserves other fields and explicitly deletes the object without any item deletion',async()=>{
  const f=await fixture();f.replies.push(remote());let list=await f.service.create(await f.input()),receipt=list.resources[0]!.receiptId
  f.replies.push(remote({custom:'keep'}),remote({custom:'keep',hoodmagic_label:'Renamed'}))
  list=await f.service.update('model',list.scope,receipt,'Renamed',true)
  expect(JSON.parse(String(f.request.mock.calls[2]?.[0].body))).toEqual({metadata:{custom:'keep',hoodmagic_label:'Renamed'}})
  f.replies.push({id:remoteId,object:'conversation.deleted',deleted:true});list=await f.service.deleteRemote('model',list.scope,receipt,true)
  expect(list.resources[0]?.state).toBe('deleted');expect(f.request.mock.calls.at(-1)?.[0].method).toBe('DELETE')
  expect(f.request.mock.calls.every(call=>!call[0].url.pathname.includes('/items'))).toBe(true)
  await expect(f.service.resolveReceipt('model',receipt,{providerConnectionId:'connection',apiKey:'fixture-secret',baseUrl:'https://api.openai.com'})).rejects.toThrow('unavailable')
 })
 it('retains uncertain deletion and does not automatically repeat it',async()=>{
  const f=await fixture();f.replies.push(remote());let list=await f.service.create(await f.input()),receipt=list.resources[0]!.receiptId
  f.replies.push(new Error('disconnect'));list=await f.service.deleteRemote('model',list.scope,receipt,true)
  expect(list.resources[0]?.state).toBe('deletion_unknown')
  await expect(f.service.deleteRemote('model',list.scope,receipt,true)).rejects.toThrow('unavailable');expect(f.request).toHaveBeenCalledTimes(2)
 })
 it('rejects initial payload and metadata excess, injected endpoints and response ID mismatches',async()=>{
  const f=await fixture(),provider=new OpenAiConversationProvider({request:f.request})
  await expect(provider.create('https://api.openai.com.evil.test',{},{})).rejects.toThrow('official')
  await expect(provider.create('https://api.openai.com/v1',{}, {},'x'.repeat(100001))).rejects.toThrow('invalid')
  expect(()=>openAiConversationMetadata(Object.fromEntries(Array.from({length:17},(_,i)=>['key'+i,'v'])))).toThrow()
  expect(f.request).not.toHaveBeenCalled();f.replies.push({...remote(),id:'conv_other'})
  await expect(provider.retrieve('https://api.openai.com/v1',{},remoteId)).rejects.toThrow('another')
 })
})
