import { beforeEach, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({handlers:new Map<string,(_event:unknown,value:unknown)=>unknown>(),dialog:vi.fn(),read:vi.fn()}))
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(_event:unknown,value:unknown)=>unknown)=>mocks.handlers.set(channel,handler)},dialog:{showOpenDialog:mocks.dialog}}))
vi.mock('./AnimateAnyoneTemplateSource',()=>({readAnimateAnyoneTemplateSource:mocks.read}))
import { registerAnimateAnyoneResourceIpc } from './registerAnimateAnyoneResourceIpc'
import { ANIMATE_ANYONE_RESOURCE_IPC } from '../../shared/ipc/animateAnyoneResources'
import type { AnimateAnyoneTemplateResourceService } from './AnimateAnyoneTemplateResourceService'
const scope='a'.repeat(64)
const request={modelConfigId:'m',expectedScope:scope,requestId:'11111111-1111-4111-8111-111111111111',name:'Motion',consentConfirmed:true}
beforeEach(()=>{mocks.handlers.clear();mocks.dialog.mockReset();mocks.read.mockReset()})
const setup=()=>{
  const view={scope,resources:[]},upload=vi.fn(async()=> 'https://media.example.com/video.mp4')
  const service={list:vi.fn(async()=>view),create:vi.fn(async(_r: unknown,_s: unknown,prepare: () => Promise<string>)=>{await prepare();return view}),refresh:vi.fn(async()=>view),forget:vi.fn(async()=>view)}
  registerAnimateAnyoneResourceIpc(service as unknown as AnimateAnyoneTemplateResourceService,upload)
  const invoke=(action:keyof typeof ANIMATE_ANYONE_RESOURCE_IPC,value:unknown)=>mocks.handlers.get(ANIMATE_ANYONE_RESOURCE_IPC[action])!({},value)
  return {invoke,service,upload}
}
it('rejects renderer URL/path/task fields and missing consent before a file dialog or creation',async()=>{
  const f=setup()
  for(const value of [{...request,videoUrl:'https://evil.example/video.mp4'},{...request,filePath:'C:/private/file.mp4'},
    {...request,templateId:'AACT.remote'},{...request,consentConfirmed:false},{...request,requestId:'task-a'}])
    await expect(f.invoke('create',value)).rejects.toThrow('request_invalid')
  expect(mocks.dialog).not.toHaveBeenCalled();expect(f.service.create).not.toHaveBeenCalled()
})
it('does nothing on registration/list and cancellation, and uses only native-selected bytes on explicit creation',async()=>{
  const f=setup()
  expect(f.service.list).not.toHaveBeenCalled()
  await f.invoke('list',{modelConfigId:'m'});expect(mocks.dialog).not.toHaveBeenCalled()
  mocks.dialog.mockResolvedValueOnce({canceled:true,filePaths:[]})
  await f.invoke('create',request)
  expect(f.service.create).not.toHaveBeenCalled();expect(f.upload).not.toHaveBeenCalled()
  mocks.dialog.mockResolvedValueOnce({canceled:false,filePaths:['native-selection.avi']})
  const source={bytes:Buffer.from('fixture')};mocks.read.mockResolvedValue(source)
  await f.invoke('create',request)
  expect(mocks.read).toHaveBeenCalledWith('native-selection.avi')
  expect(f.service.create).toHaveBeenCalledWith(request,source,expect.any(Function))
  expect(f.upload).toHaveBeenCalledWith(source)
})
it('blocks stale account scopes and concurrent double-click dialogs',async()=>{
  const f=setup()
  await expect(f.invoke('create',{...request,expectedScope:'b'.repeat(64)})).rejects.toThrow('account_changed')
  let finish!:(value:unknown)=>void
  mocks.dialog.mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
  const first=f.invoke('create',request)
  await vi.waitFor(()=>expect(mocks.dialog).toHaveBeenCalledTimes(1))
  await expect(f.invoke('create',request)).rejects.toThrow('creation_in_progress')
  finish({canceled:true,filePaths:[]});await first
  expect(f.upload).not.toHaveBeenCalled()
})
