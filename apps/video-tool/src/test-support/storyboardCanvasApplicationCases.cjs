'use strict'
// Real-App IPC facts; native Canvas geometry is audited separately.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto')
module.exports=async({ev,check,get,apply,wait,requests,bookId,result,config})=>{
 const base=result.checks.find(c=>c.id==='real-shot-to-canvas-link-and-preview');assert(base?.workspaceItemId)
 const target={workflowId:base.workflowId,nodeId:base.videoNodeId},graph=()=>ev(id=>window.videoTool.getWorkflowForCanvasItem(id),base.workspaceItemId),preview=t=>ev(t=>window.videoTool.previewCanvasStoryboardInput(t),t)
 const command=async operations=>{const current=await graph(),request={commandId:randomUUID(),workflowId:base.workflowId,expectedGraphRevision:current.revision,operations},response=await ev(r=>window.videoTool.applyCanvasCommand(r),request);assert.equal(response.ok,true,JSON.stringify(response));return response.result}
 let added,sourceRowId
 await check('canvas-shared-row-independent-overrides-and-order',async()=>{
  let document=await get();sourceRowId=document.rows[0].rowId
  await apply({kind:'copyRows',rowIds:[sourceRowId]},{structureRevision:document.book.structureRevision})
  document=await get();const rowIds=document.rows.map(r=>r.rowId),before=await graph(),request={commandId:randomUUID(),bookId,workspaceItemId:base.workspaceItemId,expectedGraphRevision:before.revision,rowIds,createVideoNodes:true}
  added=await ev(r=>window.videoTool.addStoryboardToCanvas(r),request);assert.equal(added.createdVideoNodeIds.length,2)
  assert.deepEqual(await ev(r=>window.videoTool.addStoryboardToCanvas(r),request),added)
  const current=await graph(),second=current.nodes.find(n=>n.id===added.createdVideoNodeIds[0])
  await command([{type:'replace_nodes',nodes:[{...second,data:{...second.data,storyboardInput:{...second.data.storyboardInput,overrides:{configuration:{seed:7,generateAudio:false},prompt:{mode:'append',text:'Independent second target'}}}}}]}])
  const firstPreview=await preview(target),secondTarget={workflowId:base.workflowId,nodeId:second.id},secondPreview=await preview(secondTarget)
  assert.equal(firstPreview.configuration.seed,0);assert.equal(secondPreview.configuration.seed,7);assert.equal(secondPreview.configuration.generateAudio,false)
  assert(secondPreview.prompt.endsWith('Independent second target'));assert(!firstPreview.prompt.includes('Independent second target'))
  document=await get();const originalDefaults=document.book.defaults
  await apply({kind:'setDefaults',defaults:{...originalDefaults,configuration:{...originalDefaults.configuration,seed:9}},globalContext:document.book.globalContext},{defaultsRevision:document.book.defaultsRevision})
  assert.equal((await preview(target)).configuration.seed,9);assert.equal((await preview(secondTarget)).configuration.seed,7);assert.equal((await get()).book.defaults.configuration.seed,9)
  document=await get();await apply({kind:'setDefaults',defaults:originalDefaults,globalContext:document.book.globalContext},{defaultsRevision:document.book.defaultsRevision})
  document=await get();await apply({kind:'moveRows',rowIds:rowIds.slice().reverse()},{structureRevision:document.book.structureRevision})
  assert.equal((await preview(target)).rowId,sourceRowId);assert.equal((await preview(target)).prompt,firstPreview.prompt);assert.equal((await preview(secondTarget)).rowId,sourceRowId)
  assert.equal(requests().filter(r=>r.method==='POST').length,4)
  return{evidence:'Real App IPC/persisted graph: shared row, independent prompt/false/seed overrides, stable row after reorder; no implicit generation'}
 })
 await check('canvas-rejects-second-row-without-partial-graph',async()=>{
  const before=await graph(),document=await get(),other=document.rows.find(r=>r.rowId!==sourceRowId)
  const request={commandId:randomUUID(),workflowId:before.id,expectedGraphRevision:before.revision,operations:[{type:'connect_edges',edges:[{id:randomUUID(),sourceNodeId:added.nodeId,sourceHandle:'shot:'+other.rowId,targetNodeId:target.nodeId,targetHandle:'shotInput',order:0,binding:{mode:'storyboard_row',sourceNodeId:added.nodeId,bookId,rowId:other.rowId,policy:'follow_latest'}}]}]}
  const rejected=await ev(r=>window.videoTool.applyCanvasCommand(r),request);assert.equal(rejected.ok,false);assert.equal(rejected.rejected?.code,'canvas_reference_invalid',JSON.stringify(rejected));assert.equal(rejected.rejected.stage,'reference_validation');assert.equal(rejected.rejected.committed,false);assert.equal(rejected.rejected.retryable,false);assert.equal(rejected.rejected.nodeId,target.nodeId);assert.equal(rejected.rejected.edgeId,request.operations[0].edges[0].id);assert.deepEqual(await graph(),before)
  assert.equal(requests().filter(r=>r.method==='POST').length,4)
  return{evidence:'Second-row conflict rejects atomically; existing nodes/edges/local data/revision unchanged'}
 })
 await check('canvas-source-delete-restore-preserves-history',async()=>{
  const before=await graph(),source=before.nodes.find(n=>n.id===base.sourceNodeId),edges=before.edges.filter(e=>e.sourceNodeId===source.id||e.targetNodeId===source.id)
  await command([{type:'remove_nodes',nodeIds:[source.id]}])
  const removed=await graph(),survivor=removed.nodes.find(n=>n.id===target.nodeId)
  assert.deepEqual(survivor.data.storyboardInput.source,{bookId,rowId:sourceRowId});assert.equal((await get()).book.bookId,bookId)
  const view=await ev(t=>window.videoTool.getVideoGenerationNodeView(t),target);assert(view.runs.some(r=>r.id===base.runId&&r.status==='succeeded'))
  await assert.rejects(()=>preview(target));await command([{type:'restore_nodes',nodes:[source]},{type:'connect_edges',edges}])
  assert.equal((await preview(target)).rowId,sourceRowId);assert.equal(requests().filter(r=>r.method==='POST').length,4)
  return{evidence:'Source deletion preserves non-executing hint and readable history, not book deletion; semantic inverse restores IDs, not a native Ctrl+Z claim'}
 })
 await check('canvas-retained-recipe-runs-independently-after-source-edit',async()=>{
  const before=await graph(),frozen=await preview(target),request={commandId:randomUUID(),...target,expectedGraphRevision:before.revision,mode:'retain_effective'}
  const detached=await ev(r=>window.videoTool.detachStoryboardInput(r),request);assert.deepEqual(await ev(r=>window.videoTool.detachStoryboardInput(r),request),detached)
  assert(!(await graph()).edges.some(e=>e.targetNodeId===target.nodeId&&e.binding?.mode==='storyboard_row'))
  const document=await get(),cell=document.cells.find(c=>c.rowId===sourceRowId&&document.columns.some(col=>col.columnId===c.columnId&&col.binding.kind==='prompt'&&col.kind==='text'));assert(cell)
  await apply({kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'New live source after retained detach.'}},{cells:[{cellId:cell.cellId,expectedValueRevision:cell.valueRevision}]})
  assert.equal((await preview(target)).prompt,frozen.prompt)
  assert((await preview({workflowId:target.workflowId,nodeId:added.createdVideoNodeIds[0]})).prompt.includes('New live source after retained detach.'))
  const current=await graph(),identity={...target,expectedWorkflowRevision:current.revision},preflight=await ev(r=>window.videoTool.preflightCanvasNodeGeneration(r),identity);assert.equal(preflight.ok,true,JSON.stringify(preflight))
  const start={commandId:randomUUID(),...identity},accepted=await ev(r=>window.videoTool.startCanvasNodeGeneration(r),start)
  const final=await wait(async()=>{const view=await ev(t=>window.videoTool.getVideoGenerationNodeView(t),target),run=view.runs.find(r=>r.id===accepted.id);if(run&&['failed','cancelled','interrupted','submission_unknown'].includes(run.status))throw Error(JSON.stringify(run));return run?.status==='succeeded'&&view.artifacts.some(a=>a.runId===run.id&&a.availability==='available')?{run,view}:null},'retained independent video')
  const posts=requests().filter(r=>r.method==='POST'&&r.host==='dashscope.aliyuncs.com');assert.equal(posts.length,2);assert.equal(posts[1].nativeBody.input.prompt,frozen.prompt)
  assert.equal(final.run.graphSnapshot.storyboard.rowId,sourceRowId);assert.equal(final.run.graphSnapshot.references[0].contentHash,config.syntheticMedia.imageSha256)
  assert(final.view.runs.some(r=>r.id===base.runId&&r.status==='succeeded'))
  assert.equal((await ev(r=>window.videoTool.startCanvasNodeGeneration(r),start)).id,accepted.id);assert.equal(requests().filter(r=>r.method==='POST').length,5)
  return{evidence:'Retain freezes recipe and originals; changed live source affects sibling only; explicit retained run materializes through native adapter with exactly one new synthetic POST',runId:accepted.id,snapshotId:final.run.graphSnapshot.storyboard.snapshotId}
 })
}
