import {describe,expect,it,vi} from 'vitest'
import {createPrimaryWorkflow,type WorkflowDocument} from '@hoodmagic/video-core'
import {captureCanvasVideoContext} from './captureCanvasVideoContext'
const fixture=():WorkflowDocument=>({...createPrimaryWorkflow('canvas'),nodes:[{id:'video',type:'video_generation',position:{x:0,y:0},data:{label:'Video',prompt:'Original'}}] as WorkflowDocument['nodes']})
describe('Canvas ContextIR save barrier',()=>{
 it('returns the acknowledged revision without starting a generation',async()=>{
  const current=fixture(),flush=vi.fn(async()=>({...current,revision:19}))
  expect(await captureCanvasVideoContext({nodeId:'video',read:()=>current,flush,assertAvailable:()=>{}})).toEqual({kind:'canvas',workflowId:current.id,nodeId:'video',expectedNodeRevision:19})
  expect(flush).toHaveBeenCalledExactlyOnceWith(current)
 })
 it('propagates save failures without providing a submission source',async()=>{
  const current=fixture()
  await expect(captureCanvasVideoContext({nodeId:'video',read:()=>current,flush:async()=>{throw Error('conflict')},assertAvailable:()=>{}})).rejects.toThrow('conflict')
 })
 it.each(['draft','workflow','acknowledgement','locked'] as const)('rejects a %s change while saving',async(change)=>{
  let current=fixture();let locked=false
  const flush=async(original:WorkflowDocument)=>{
   if(change==='workflow')current={...current,id:'another'}
   if(change==='draft')current={...current,nodes:[]}
   if(change==='locked')locked=true
   return{...original,revision:20,...(change==='acknowledgement'?{nodes:[]}: {})}
  }
  await expect(captureCanvasVideoContext({nodeId:'video',read:()=>current,flush,assertAvailable:()=>{if(locked)throw Error('locked')}})).rejects.toThrow()
 })
 it('rejects retained and live storyboard inputs before saving',async()=>{
  const current=fixture(),node=current.nodes[0]!,flush=vi.fn(async()=>current)
  const retained={...current,nodes:[{...node,data:{...node.data,storyboardInput:{overrides:{},retainedSnapshotId:'snapshot'}}}]} as WorkflowDocument
  await expect(captureCanvasVideoContext({nodeId:'video',read:()=>retained,flush,assertAvailable:()=>{}})).rejects.toThrow('storyboard')
  const live={...current,edges:[{id:'shot',sourceNodeId:'board',targetNodeId:'video',sourceHandle:'shot:one',targetHandle:'shotInput',order:0}]} as WorkflowDocument
  await expect(captureCanvasVideoContext({nodeId:'video',read:()=>live,flush,assertAvailable:()=>{}})).rejects.toThrow('storyboard')
  expect(flush).not.toHaveBeenCalled()
 })
})
