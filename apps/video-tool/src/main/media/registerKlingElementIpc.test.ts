import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({handlers:new Map<string,(event:unknown,value?:unknown)=>unknown>(),open:vi.fn(),source:vi.fn()}))
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(event:unknown,value?:unknown)=>unknown)=>{mocks.handlers.set(channel,handler)}},dialog:{showOpenDialog:mocks.open}}))
vi.mock('./KlingElementSource',()=>({readKlingElementSource:mocks.source}))
import { registerKlingElementIpc } from './registerKlingElementIpc'
import { KLING_ELEMENT_IPC_CHANNELS } from '../../shared/ipc/klingElements'
import type { KlingElementResourceService } from './KlingElementResourceService'
const scope='a'.repeat(64)
const request={modelConfigId:'model',expectedScope:scope,requestId:'1fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80',name:'Subject',description:'Authorized subject',referenceType:'image_refer',tags:[],consentConfirmed:true}
const list={scope,resources:[]}
const create=vi.fn(async(_request:unknown,prepare:()=>Promise<unknown>)=>{await prepare();return list})
const service={list:vi.fn(async()=>list),create,sync:vi.fn(),refresh:vi.fn(),deleteRemote:vi.fn()} as unknown as KlingElementResourceService
const call=(channel:string,value:unknown)=>Promise.resolve().then(()=>mocks.handlers.get(channel)!({},value))
beforeEach(()=>{vi.clearAllMocks();mocks.handlers.clear();mocks.source.mockResolvedValue({images:['AQ==','Ag==']});registerKlingElementIpc(service)})
describe('Kling element IPC admission',()=>{
 it('rejects injected paths or missing consent before a picker or provider action',async()=>{
  await expect(call(KLING_ELEMENT_IPC_CHANNELS.create,{...request,filePath:'C:/private.png'})).rejects.toThrow()
  await expect(call(KLING_ELEMENT_IPC_CHANNELS.create,{...request,consentConfirmed:false})).rejects.toThrow()
  expect(mocks.open).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled()
 })
 it('uses Main-selected frontal/extra paths in order and never accepts paths from Renderer',async()=>{
  mocks.open.mockResolvedValueOnce({canceled:false,filePaths:['C:/fixture/front.png']}).mockResolvedValueOnce({canceled:false,filePaths:['C:/fixture/side.png']})
  await call(KLING_ELEMENT_IPC_CHANNELS.create,request)
  expect(mocks.source).toHaveBeenCalledWith(['C:/fixture/front.png','C:/fixture/side.png'],'image_refer',undefined)
  expect(create).toHaveBeenCalledTimes(1)
 })
 it('does not create anything when the second dialog is cancelled',async()=>{
  mocks.open.mockResolvedValueOnce({canceled:false,filePaths:['C:/fixture/front.png']}).mockResolvedValueOnce({canceled:true,filePaths:[]})
  await expect(call(KLING_ELEMENT_IPC_CHANNELS.create,request)).resolves.toEqual(list)
  expect(create).not.toHaveBeenCalled();expect(mocks.source).not.toHaveBeenCalled()
 })
 it('rejects changed account scope before opening a file',async()=>{
  await expect(call(KLING_ELEMENT_IPC_CHANNELS.create,{...request,expectedScope:'b'.repeat(64)})).rejects.toThrow('account changed')
  expect(mocks.open).not.toHaveBeenCalled()
 })
 it('requires explicit deletion confirmation and does not expose arbitrary method dispatch',async()=>{
  await expect(call(KLING_ELEMENT_IPC_CHANNELS.delete,{modelConfigId:'model',expectedScope:scope,receiptId:'receipt',confirmed:false})).rejects.toThrow()
  expect(service.deleteRemote).not.toHaveBeenCalled();expect(mocks.handlers.size).toBe(6)
 })
})
