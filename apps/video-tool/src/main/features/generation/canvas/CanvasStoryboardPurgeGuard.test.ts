import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { expect, it, vi } from 'vitest'
import { createCanvasStoryboardPurgeGuard } from './CanvasStoryboardPurgeGuard'
import type { WorkflowRepository } from '../../../workflows/workflowRepository'

it.each(['canvas-a', 'legacy-owner-a'])('checks unloaded source nodes and edge bindings under graph locks with owner %s before deleting',async owner=>{
 const data=createDefaultVideoToolData()
 data.workspaceItems=[{id:'canvas-a',kind:'canvas',workflowOwnerId:owner,title:'Canvas',createdAt:'2026-10-18',updatedAt:'2026-10-18',sortOrder:0}]
 const workflow=createPrimaryWorkflow(owner),activeLocks:string[]=[]
 const withWorkflowLock=vi.fn(async(id:string,action:(current:typeof workflow)=>Promise<unknown>)=>{
  expect(id).toBe(workflow.id)
  activeLocks.push(id);try{return await action(workflow)}finally{activeLocks.pop()}
 })
 const guard=createCanvasStoryboardPurgeGuard({readData:async()=>data,workflows:{withWorkflowLock} as unknown as Pick<WorkflowRepository,'withWorkflowLock'>})
 const remove=vi.fn(async()=>{expect(activeLocks).toEqual([workflow.id]);return 'removed'})
 workflow.nodes=[{id:'source',type:'storyboard_source',position:{x:0,y:0},data:{bookId:'book',rowScope:{kind:'all'}}}]
 await expect(guard('book',remove)).rejects.toMatchObject({code:'storyboard_purge_canvas_referenced'});expect(remove).not.toHaveBeenCalled()
 workflow.nodes=[]
 workflow.edges=[{id:'edge',sourceNodeId:'source',targetNodeId:'target',sourcePort:'row',targetPort:'input',binding:{mode:'storyboard_row',bookId:'book',rowId:'row'}} as never]
 await expect(guard('book',remove)).rejects.toMatchObject({code:'storyboard_purge_canvas_referenced'});expect(remove).not.toHaveBeenCalled()
 workflow.edges=[]
 await expect(guard('book',remove)).resolves.toBe('removed');expect(activeLocks).toEqual([])
})
