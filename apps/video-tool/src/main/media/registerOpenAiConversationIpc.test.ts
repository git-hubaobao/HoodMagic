import { beforeEach,describe,expect,it,vi } from 'vitest'
import type { OpenAiConversationResourceService } from './OpenAiConversationResourceService'
import { OPENAI_CONVERSATION_IPC_CHANNELS as channels } from '../../shared/ipc/openAiConversations'
const mocks=vi.hoisted(()=>({handlers:new Map<string,(_event:unknown,value?:unknown)=>unknown>()}))
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(_event:unknown,value?:unknown)=>unknown)=>mocks.handlers.set(channel,handler)}}))
import { registerOpenAiConversationIpc } from './registerOpenAiConversationIpc'
const scope='a'.repeat(64),receipt='37f8e64e-0121-43d1-adef-427e912f02ed'
const fixture=()=>{
 const service={list:vi.fn(async()=>({scope,resources:[]})),create:vi.fn(async()=>({scope,resources:[]})),attach:vi.fn(async()=>({scope,resources:[]})),
 refresh:vi.fn(async()=>({scope,resources:[]})),update:vi.fn(async()=>({scope,resources:[]})),deleteRemote:vi.fn(async()=>({scope,resources:[]}))}
 registerOpenAiConversationIpc(service as unknown as OpenAiConversationResourceService,async()=>[{id:'model',label:'Fixture'}])
 const call=(key:keyof typeof channels,value?:unknown)=>Promise.resolve().then(()=>mocks.handlers.get(channels[key])!(undefined,value))
 return {service,call}
}
beforeEach(()=>mocks.handlers.clear())
describe('remote conversation IPC boundaries',()=>{
 it('rejects arbitrary history, payload and path fields before service access',async()=>{
  const f=fixture()
  await expect(f.call('create',{modelConfigId:'model',expectedScope:scope,requestId:receipt,purpose:'responses-context',label:'Purpose',confirmed:true,history:['private'],initialText:'Explicit'})).rejects.toThrow('Invalid')
  await expect(f.call('list',{modelConfigId:'model',path:'C:/private'})).rejects.toThrow('Invalid')
  expect(f.service.create).not.toHaveBeenCalled();expect(f.service.list).not.toHaveBeenCalled()
 })
 it('requires explicit confirmation for creation and deletion',async()=>{
  const f=fixture()
  await expect(f.call('create',{modelConfigId:'model',expectedScope:scope,requestId:receipt,purpose:'responses-context',label:'Purpose',confirmed:false})).rejects.toThrow('Invalid')
  await expect(f.call('delete',{modelConfigId:'model',expectedScope:scope,receiptId:receipt,confirmed:false})).rejects.toThrow('Invalid')
  expect(f.service.create).not.toHaveBeenCalled();expect(f.service.deleteRemote).not.toHaveBeenCalled()
 })
 it('preserves the exact explicit payload and does not derive local history',async()=>{
  const f=fixture(),input={modelConfigId:'model',expectedScope:scope,requestId:receipt,purpose:'responses-context',label:'Purpose',confirmed:true,initialText:'Explicit only'}
  await f.call('create',input);expect(f.service.create).toHaveBeenCalledWith(input)
  expect(mocks.handlers.size).toBe(7)
 })
 it('redacts provider errors while preserving the unknown-acceptance warning',async()=>{
  const f=fixture();f.service.create.mockRejectedValue(Error('fixture-secret or prompt'))
  await expect(f.call('create',{modelConfigId:'model',expectedScope:scope,requestId:receipt,purpose:'responses-context',label:'Purpose',confirmed:true})).rejects.toThrow('acceptance is unknown')
 })
})
