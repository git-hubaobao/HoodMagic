import { describe, expect, it, vi } from 'vitest'
import { createImageTask, markImageTaskRunning, type ImageTaskEvent, type ImageTaskOrigin } from '@hoodmagic/image-core'
import { ImageStreamingPreviewStore } from './imageStreamingPreviewStore'
import { reconcileImageTaskEvent } from './imageTaskEventModel'
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII='
const event=(sequence=1,origin:ImageTaskOrigin={kind:'chat',workspaceItemId:'chat'}):ImageTaskEvent=>({
 type:'preview',task:markImageTaskRunning(createImageTask({providerProfileId:'profile',modelConfigId:'model',upstreamModel:'gpt-image-2',configurationFingerprint:'fingerprint',prompt:'fixture',size:'1024x1024',quality:'auto',outputFormat:'png',count:1,origin},{taskId:'task'})),
 preview:{sequence,outputIndex:0,kind:'partial',partialIndex:0,dataUrl:png,width:1,height:1},
})
describe('ephemeral image streaming view',()=>{
 it('stores only the newest valid sequence for the exact task',()=>{
  const store=new ImageStreamingPreviewStore()
  store.accept(event(2));store.accept(event(1))
  expect(store.get({taskId:'task'})?.sequence).toBe(2)
  expect(store.get({taskId:'other'})).toBeUndefined()
  store.accept({...event(3),preview:{...event(3).preview!,dataUrl:'https://example.test/remote.png'}})
  expect(store.get({taskId:'task'})?.sequence).toBe(2)
 })
 it('scopes Canvas previews to exact workflow, node and run',()=>{
  const store=new ImageStreamingPreviewStore()
  store.accept(event(1,{kind:'workflow',workflowId:'workflow',nodeId:'node',runId:'run'}))
  expect(store.get({workflowId:'workflow',nodeId:'node',runId:'run'})).toBeDefined()
  for(const selector of [{workflowId:'other',nodeId:'node',runId:'run'},{workflowId:'workflow',nodeId:'other',runId:'run'},{workflowId:'workflow',nodeId:'node',runId:'old'}]) expect(store.get(selector)).toBeUndefined()
 })
 it.each(['succeeded','failed','cancelled','submission_unknown','deleted'] as const)('clears on %s and rejects late preview events',type=>{
  const store=new ImageStreamingPreviewStore()
  store.accept(event());store.accept({...event(),type});store.accept(event(2))
  expect(store.get({taskId:'task'})).toBeUndefined()
 })
 it('expires memory without persistence or background requests',()=>{
  let now=0;const store=new ImageStreamingPreviewStore(()=>now),notify=vi.fn();store.subscribe(notify);store.accept(event());now=120001;store.expire()
  expect(store.get({taskId:'task'})).toBeUndefined();expect(notify).toHaveBeenCalledTimes(2)
 })
 it('never reconciles a preview into tasks, artifacts or exports',async()=>{
  const dependencies={upsertTask:vi.fn(),listImageArtifacts:vi.fn(),replaceTaskArtifacts:vi.fn()}
  await reconcileImageTaskEvent(event(),dependencies)
  expect(dependencies.upsertTask).not.toHaveBeenCalled();expect(dependencies.listImageArtifacts).not.toHaveBeenCalled();expect(dependencies.replaceTaskArtifacts).not.toHaveBeenCalled()
 })
})
