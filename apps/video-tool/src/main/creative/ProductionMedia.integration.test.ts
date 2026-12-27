import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { managedContentPreviewUrl } from '../../shared/workbench/managedContentLocator'
import { EditProjectAssets } from '../editProjects/EditProjectAssets'
import { PhotoEditorEngine } from '../photo-editor/PhotoEditorEngine'
import { PhotoEditorService } from '../photo-editor/PhotoEditorService'
import { readDirectorExportSnapshot } from '../workbench/director/readDirectorExportSnapshot'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import type { CanvasProductionJob, CanvasProductionOutput } from '../workflows/CanvasProductionPlan'
import { CreativeProjectService } from './CreativeProjectService'
import { createProductionMediaAdapter } from './ProductionMedia'

vi.mock('../workbench/director/readDirectorExportSnapshot',()=>({readDirectorExportSnapshot:vi.fn()}))
const cleanup:(()=>Promise<void>)[]=[]
afterEach(async()=>{for(const close of cleanup.splice(0))await close()})

it.each(['generation_run','animation','director_export'] as const)('routes verified %s originals to an exact selection for native editing',async kind=>{
  const f=await templateServiceTestFixture()
  cleanup.push(f.close)
  const projects=new CreativeProjectService(f.store,f.data)
  const actor=await projects.createProject({operationId:'project',title:'Test',creationMode:'canvas'}) as {projectId:string;sessionId:string}
  const {workspaceItemId:boardId}=await projects.createTask({...actor,kind:'canvas',title:'Board',operationId:'board'}) as {workspaceItemId:string}
  const workflowId=(await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId))).id
  const path=join(f.root,'generated.png')
  await sharp({create:{width:72,height:48,channels:3,background:'#ffaacc'}}).png().toFile(path)
  await f.library.initialize()
  const {content}=await f.library.managed.importFile(path)
  const artifactId=kind==='generation_run'?'artifact':content.id
  const sourceTool={generation_run:'canvas_generate',animation:'animation_render',director_export:'director_render'}[kind]
  const ref={kind,id:'upstream',revision:1}, nodeId='producer', workId='source-work'
  const scope={...actor,workItemId:workId}
  const proof={ref,state:'completed',originals:[{id:artifactId,sha256:content.sha256,sizeBytes:content.sizeBytes}]}
  const receipts=[{...scope,tool:sourceTool,operationId:'submit',phase:'accepted',result:{id:ref.id,sceneId:'scene',animationId:ref.id}},
    {...scope,tool:'delivery_collect',operationId:'collect',phase:'completed',artifacts:[ref],result:{sourceOperationId:'submit',sourceTool,proofs:[proof]}}]
  await projects.commit('proof',scope,receipts.map(receipt=>({kind:'operation',id:receipt.operationId,projectId:actor.projectId,expectedRevision:0,
    value:{phase:'completed',tool:receipt.tool,scope:{...scope,operationId:receipt.operationId},receipt}})),null)
  const input:CanvasProductionOutput={nodeId,workId,operationId:'collect',port:'image',ref,artifactId,contentHash:content.sha256}
  const job:CanvasProductionJob={...actor,operationId:'plan',workItemId:'parent',workId:'consumer',target:{kind:'photocraft',id:'photo'},
    workflowId,boardId,expectedGraphRevision:0,nodeId:'photo-node',role:'photocraft',action:'render',goal:'place',inputs:[input]}
  const host={queries:{requireRun:async()=>({id:ref.id,status:'succeeded',commandId:'submit',nodeId,workflowId,artifactIds:[artifactId],mediaKind:'image'})},
    getArtifact:async()=>({id:artifactId,runId:ref.id,nodeId,workflowId,mediaKind:'image',availability:'available',contentIdentity:'sha256:'+content.sha256,
      locator:{kind:'controlled_local',url:managedContentPreviewUrl(content.id)},metadata:{...content,contentId:content.id}})}
  vi.mocked(readDirectorExportSnapshot).mockResolvedValue({export:{id:ref.id,state:'completed',sceneId:'scene',contentId:content.id}} as never)
  const animation={renders:async()=>[{id:ref.id,animationId:ref.id,sourceRevision:1,state:'succeeded',entryId:'entry',contentId:content.id}]}
  const prepare=createProductionMediaAdapter({library:f.library,projects,host:host as never,animation:animation as never})
  await expect(prepare({...job,inputs:[{...input,contentHash:'a'.repeat(64)}]})).rejects.toThrow()
  await expect(prepare({...job,inputs:[{...input,workId:'other'}]})).rejects.toThrow()
  await expect(prepare({...job,boardId:'other'})).rejects.toThrow()
  const handoff=(await prepare(job)).inputs[0]!
  expect(handoff).toMatchObject({artifactId:content.id,ref:{kind:'library_entry'},placementRevision:expect.any(Number)})
  expect((await prepare({...job,role:'editing'})).inputs[0]).toEqual(handoff)
  const selection={entryId:handoff.ref.id,placementId:handoff.ref.parentId!,expectedEntryRevision:handoff.ref.revision!,expectedPlacementRevision:handoff.placementRevision!}
  const assets=new EditProjectAssets({directory:f.dataDirectory,library:async()=>f.library,chooseFiles:f.notCalled})
  expect(await assets.referenceLibrary({selection})).toMatchObject({id:content.id,kind:'image'})
  if(kind==='generation_run') {
    const photo=new PhotoEditorService({projects,library:f.library,data:f.dataDirectory,projectId:actor.projectId,engine:new PhotoEditorEngine(),dialog:{} as never,publish:f.notCalled})
    const blank=await photo.create({title:'Poster',width:120,height:120,operationId:'new'})
    const placed=await photo.importLibrary({id:blank.id,expectedRevision:1,operationId:'place',mode:'place',...selection})
    expect(placed.layers).toHaveLength(blank.layers.length+1)
    expect(placed.width).toBe(120)
  }
  expect(f.notCalled).not.toHaveBeenCalled()
},60000)
