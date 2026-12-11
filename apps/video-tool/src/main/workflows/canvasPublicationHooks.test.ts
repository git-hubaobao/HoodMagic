import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkflowRepository } from './workflowRepository'
import { CanvasCommandRejectedError } from './canvasCommandOutcome'

const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive:true, force:true }))) })
async function fixture() {
 const parent=resolve(process.cwd(),'../../tmp/canvas-publication-hooks');await mkdir(parent,{recursive:true})
 const dataDirectory=await mkdtemp(join(parent,'case-'));roots.push(dataDirectory)
 const repository=new WorkflowRepository({dataDirectory});const workflow=await repository.getPrimaryWorkflow('publication-hooks')
 const command={commandId:'project-import:hooks',workflowId:workflow.id,expectedGraphRevision:workflow.revision,operations:[{type:'move_nodes' as const,positions:{[workflow.nodes[0]!.id]:{x:50,y:60}}}]}
 return {repository,workflow,command}
}
it('holds one graph lock across prepare, graph write and final publication before allowing later edits',async()=>{
 const {repository,workflow,command}=await fixture(),order:string[]=[]
 let entered!:()=>void,release!:()=>void
 const ready=new Promise<void>(resolve=>{entered=resolve}),gate=new Promise<void>(resolve=>{release=resolve})
 const first=repository.applyCanvasCommand(command,{notify:false,preparePublication:async()=>{order.push('prepare');entered();await gate},finishPublication:async saved=>{expect(saved.revision).toBe(workflow.revision+1);order.push('finish')}})
 await ready
 const second=repository.applyCanvasCommand({...command,commandId:'later-edit',expectedGraphRevision:workflow.revision+1,operations:[{type:'move_nodes',positions:{[workflow.nodes[0]!.id]:{x:70,y:80}}}]}).then(value=>{order.push('later');return value})
 release();await first;await second
 expect(order).toEqual(['prepare','finish','later'])
})
it('checks stale revision and invalid graph before preparing any publication data',async()=>{
 const {repository,workflow,command}=await fixture(),preparePublication=vi.fn(async()=>{})
 await expect(repository.applyCanvasCommand({...command,expectedGraphRevision:workflow.revision+1},{notify:false,preparePublication})).rejects.toThrow()
 await expect(repository.applyCanvasCommand({...command,operations:[{type:'move_nodes',positions:{'missing':{x:1,y:2}}}]},{notify:false,preparePublication})).rejects.toThrow()
 expect(preparePublication).not.toHaveBeenCalled()
})
it('keeps post-commit failure unknown and resumes only final publication on the same command identity',async()=>{
 const {repository,workflow,command}=await fixture(),preparePublication=vi.fn(async()=>{})
 const failure=new Error('Receipt write interrupted'),finishPublication=vi.fn(async()=>{throw failure})
 const caught=await repository.applyCanvasCommand(command,{notify:false,preparePublication,finishPublication}).catch(error=>error)
 expect(caught).toBe(failure);expect(caught).not.toBeInstanceOf(CanvasCommandRejectedError)
 expect((await repository.getWorkflow(workflow.id)).revision).toBe(workflow.revision+1)
 const resumed=vi.fn(async()=>{})
 const receipt=await repository.applyCanvasCommand(command,{notify:false,preparePublication,finishPublication:resumed})
 expect(receipt.duplicate).toBe(true);expect(preparePublication).toHaveBeenCalledOnce();expect(resumed).toHaveBeenCalledOnce()
 expect(receipt.workflow.revision).toBe(workflow.revision+1)
})
