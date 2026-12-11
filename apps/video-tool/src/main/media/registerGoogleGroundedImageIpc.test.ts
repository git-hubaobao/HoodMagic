import { beforeEach,describe,expect,it,vi } from 'vitest'
const handlers=vi.hoisted(()=>new Map<string,(event:unknown,input?:unknown)=>unknown>())
vi.mock('electron',()=>({ipcMain:{handle:(name:string,handler:(event:unknown,input?:unknown)=>unknown)=>handlers.set(name,handler)}}))
import { registerGoogleGroundedImageIpc } from './registerGoogleGroundedImageIpc'
import { GOOGLE_GROUNDED_IMAGE_CHANNELS as channels } from '../../shared/ipc/googleGroundedImages'
import type { GoogleGroundedImageService } from './GoogleGroundedImageService'
const event={sender:{id:7,once:vi.fn()}}
const service={prepare:vi.fn(),generate:vi.fn(),acknowledge:vi.fn(),save:vi.fn(),release:vi.fn(),open:vi.fn(),releaseOwner:vi.fn()}
beforeEach(()=>{handlers.clear();vi.clearAllMocks();registerGoogleGroundedImageIpc(service as unknown as GoogleGroundedImageService,async()=>[])})
describe('strict transient image IPC',()=>{
 it('rejects file paths, history, arbitrary body and missing confirmation before service calls',()=>{
  const input={contextId:'context',requestId:'request',prompt:'Manual prompt',aspectRatio:'1:1',search:'web',confirmed:true}
  for(const patch of [{history:['private']},{path:'C:/private'},{body:{}},{confirmed:false}])expect(()=>handlers.get(channels.generate)!(event,{...input,...patch})).toThrow()
  expect(service.generate).not.toHaveBeenCalled()
 })
 it('binds each operation to the IPC sender and releases memory on window destruction',()=>{
  handlers.get(channels.prepare)!(event,{modelConfigId:'model'})
  expect(service.prepare).toHaveBeenCalledWith(7,'model');expect(event.sender.once).toHaveBeenCalledWith('destroyed',expect.any(Function))
  const dispose=event.sender.once.mock.calls[0]![1] as ()=>void;dispose();expect(service.releaseOwner).toHaveBeenCalledWith(7)
 })
 it('allows only opaque result handles and confirmed save without a renderer filesystem path',()=>{
  expect(()=>handlers.get(channels.save)!(event,{resultId:'opaque',confirmed:true,path:'C:/secret'})).toThrow()
  handlers.get(channels.save)!(event,{resultId:'opaque',confirmed:true})
  expect(service.save).toHaveBeenCalledWith(7,'opaque',true)
 })
 it('never registers task/artifact/history endpoints for the transient operation',()=>{
  expect(handlers.size).toBe(7);expect([...handlers.keys()].every(key=>key.startsWith('video-tool:google-grounded-image:'))).toBe(true)
 })
})
