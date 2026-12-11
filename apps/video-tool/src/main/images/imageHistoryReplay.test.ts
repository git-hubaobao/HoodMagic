import { describe, expect, it, vi } from 'vitest'
import type { ImageTask } from '@hoodmagic/image-core'
import { IMAGE_IPC_CHANNELS } from '../../shared/video'
import { registerImageDomainIpcHandlers } from './registerImageIpcImageHandlers'

const source: ImageTask = {id:'source',type:'image_generation',status:'succeeded',createdAt:'2026-10-03T00:00:00Z',updatedAt:'2026-10-03T00:00:00Z',request:{providerProfileId:'provider',modelConfigId:'original-model',prompt:'Original prompt',size:'1024x1024',quality:'high',outputFormat:'png',count:1,upstreamModelSnapshot:'model',configurationFingerprint:'private-fingerprint',origin:{kind:'chat',workspaceItemId:'chat'}}}
function fixture(task=source) {
 const tasks=[structuredClone(task)], handlers=new Map<string,Function>()
 const create=vi.fn(async(request,identity)=>{const next={...structuredClone(task),id:identity.taskId,request:{...task.request,...request}};tasks.push(next);return next})
 registerImageDomainIpcHandlers({handle:(channel,handler)=>{handlers.set(channel,handler)}},{taskCoordinator:{list:async()=>tasks,create},stagingService:{release:vi.fn()}} as never)
 return {tasks,create,invoke:(channel:string,input:unknown)=>handlers.get(channel)!({},input)}
}
describe('Main-owned historical image replay',()=>{
 it('projects a safe recipe and creates a separate task once across duplicate intents and registrar restart',async()=>{
  const f=fixture(), target={workspaceItemId:'chat',taskId:'source'}
  const recipe=await f.invoke(IMAGE_IPC_CHANNELS.taskRecipe,target)
  expect(recipe.request.modelConfigId).toBe('original-model');expect(recipe.request).not.toHaveProperty('configurationFingerprint')
  const request={...target,commandId:'one-click'}
  const [a,b]=await Promise.all([f.invoke(IMAGE_IPC_CHANNELS.regenerateTask,request),f.invoke(IMAGE_IPC_CHANNELS.regenerateTask,request)])
  expect(a.id).not.toBe('source');expect(a.id).toBe(b.id);expect(f.create).toHaveBeenCalledOnce()
  await f.invoke(IMAGE_IPC_CHANNELS.regenerateTask,request);expect(f.create).toHaveBeenCalledOnce()
  expect(f.create.mock.calls[0]![0]).toMatchObject({modelConfigId:'original-model',origin:{kind:'chat',workspaceItemId:'chat'}})
  await expect(f.invoke(IMAGE_IPC_CHANNELS.regenerateTask,{...request,workspaceItemId:'other'})).rejects.toThrow()
 })
 it('does not repeat unknown outcomes or silently omit missing historical references',async()=>{
  for(const task of [{...source,status:'submission_unknown' as const},{...source,request:{...source.request,referenceImageCount:1}}]) {
   const f=fixture(task)
   await expect(f.invoke(IMAGE_IPC_CHANNELS.regenerateTask,{workspaceItemId:'chat',taskId:'source',commandId:'retry'})).rejects.toThrow()
   expect(f.create).not.toHaveBeenCalled()
  }
 })
})
