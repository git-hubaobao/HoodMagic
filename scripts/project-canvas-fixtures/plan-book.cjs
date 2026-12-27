'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { prompts } = require('./plan-shots.cjs')

async function prepareBook(driver,creative,graph,scope,trace,onImages) {
  const images=await driver.evaluate(async()=>{
    const api=window.videoTool, images=[]
    for (const i of [0,1,2]) {
      const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720
      const ctx=canvas.getContext('2d');ctx.fillStyle=['#5643ab','#38abdc','#632427'][i];ctx.fillRect(0,0,1280,720)
      ctx.fillStyle='#fff';ctx.fillRect(100+200*i,200,200,200)
      const bytes=await (await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))).arrayBuffer()
      const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
      const name=`Uploaded shot ${i+1}`
      const {asset}=await api.uploadLocalAssetFile({targetLibrary:'local',assetType:'Image',name,fileName:`shot-${i+1}.png`,mimeType:'image/png',bytes})
      images.push({sha256,data:{assetId:asset.id,assetUrl:asset.assetUrl,name:asset.name,status:asset.status,namespace:'hoodmagic'}})
    }
    return images
  })
  const g=await graph()
  const added=await driver.evaluate(input=>window.videoTool.applyCanvasCommand(input),{workflowId:g.id,commandId:randomUUID(),expectedGraphRevision:g.revision,
    operations:[{type:'add_nodes',nodes:images.map(({data},i)=>({id:`upload-${i}`,type:'image_asset',position:{x:0,y:500+i*350},data}))}]})
  assert(added.ok,JSON.stringify(added))
  const current=await graph()
  trace.uploads=images.map(({data,sha256})=>({nodeId:current.nodes.find(n=>n.data.assetId===data.assetId).id,kind:'image',original:{sha256}}))
  assert.equal(new Set(trace.uploads.map(i=>i.original.sha256)).size,3)
  if (onImages) await onImages()
  const plugin = input => creative({ type:'canvasPlugin', pluginId:'storyboard',operationId:randomUUID(),...input })
  const {id} = await plugin({action:'create',title:'Three shots'})
  const {revision,rows} = await driver.evaluate(async (bookId,prompts)=>{
    const api = window.videoTool
    const change = (operation,guard)=>api.applyStoryboardCommand({commandId:crypto.randomUUID(),clientId:'shot-project-test',bookId,operation,guard})
    let doc = await api.getStoryboardBook(bookId)
    if(doc.rows.length<3){
      await change({kind:'insertRows',count:3-doc.rows.length},{structureRevision:doc.book.structureRevision})
      doc = await api.getStoryboardBook(bookId)
    }
    const rows = doc.rows.slice(0,3).map(r=>r.rowId)
    const column = doc.columns.find(c=>c.kind==='text'&&c.binding.kind==='prompt')
    for(const [i,rowId] of rows.entries()) {
      const cell = doc.cells.find(c=>c.rowId===rowId&&c.columnId===column.columnId)
      await change({kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:prompts[i]}},{cells:[{cellId:cell.cellId,expectedValueRevision:cell.valueRevision}]})
    }
    return {revision:(await api.getStoryboardBook(bookId)).book.revision,rows}
  },id,prompts)
  if(onImages){trace.book={id,revision,rows};return}
  await plugin({action:'attach',id,expectedRevision:revision,boardId:scope.boardId,expectedGraphRevision:(await graph()).revision})
  const attached=await graph()
  trace.book={id,revision,rows,sourceNodeId:attached.nodes.find(n=>n.data.bookId===id).id}
}
async function connectBook(creative,scope,trace,modelConfigId,agent) {
  const request=input=>creative({type:'storyboardPlan',...scope,...input})
  const list=trace.choices=await request({action:'list'})
  if(agent){
    const choice=list.sources.find(s=>s.bookId===trace.book.id && s.attachSource===true)
    assert(choice,'unattached original must be offered by Main')
    trace.book.sourceNodeId=choice.sourceNodeId
  }
  const {id,revision,rows,sourceNodeId}=trace.book
  assert(list.sources.some(s=>s.bookId===id&&s.revision===revision&&s.sourceNodeId===sourceNodeId))
  assert(list.models.some(m=>m.id===modelConfigId))
  trace.shotInputs=trace.uploads.map((upload,i)=>i===1?[upload,trace.references[1]]:[upload])
  const shots=rows.map((rowId,i)=>({rowId,referenceNodeIds:trace.shotInputs[i].map(n=>n.nodeId)}))
  assert(shots.every(s=>s.referenceNodeIds.every(id=>list.references.some(n=>n.nodeId===id))))
  const command={operationId:randomUUID(),sourceNodeId,...(agent?{attachSource:true}:{}),bookId:id,boardId:scope.boardId,expectedGraphRevision:list.workflowRevision,expectedBookRevision:revision,shots,modelConfigId}
  if(agent)return require('./plan-worker.cjs').bind(creative,scope,trace,command)
  const receipt=trace.bound=await request({action:'create',command})
  assert(receipt.current && !receipt.duplicate); assert.equal(receipt.nodeIds.length,3); assert.equal(receipt.edgeIds.length,7)
  assert.deepEqual(await request({action:'create',command}),{...receipt,duplicate:true})
  return receipt.nodeIds
}
module.exports={prepareBook,connectBook}

async function copyProject(driver,creative,ctx,trace) {
  const {run,stage,passed}=ctx
  stage('save another independently writable file with fresh identities')
  const path=require('node:path')
  await driver.main(file=>{
    const audit=globalThis.__mediaInAppAudit
    audit.previousSave=audit.electron.dialog.showSaveDialog
    audit.electron.dialog.showSaveDialog=async options=>{
      if(options.filters?.[0]?.extensions?.[0]!=='hoodcreative')throw Error('Wrong file type')
      return {canceled:false,filePath:file}
    }
  },path.join(run,'duplicate.hoodcreative'))
  try {
    trace.copy=await creative({type:'copyProjectFile',operationId:randomUUID(),projectId:trace.scope.projectId})
    assert.notEqual(trace.copy.projectId,trace.scope.projectId)
  } finally {
    await driver.main(()=>{const audit=globalThis.__mediaInAppAudit; audit.electron.dialog.showSaveDialog=audit.previousSave;delete audit.previousSave})
  }
  passed('Independent copy verified before publication')
}
async function checkCopy(ctx) {
  const {launch,fileHash}=require('./plan-electron.cjs'), {save}=require('./reopen.cjs')
  const path=require('node:path'),{report,run,stage,passed}=ctx,source=report.source
  stage('cold open the copy, check exact bindings and resave separately')
  const master=path.join(run,'shots.hoodcreative'), prior=fileHash(master)
  await launch(ctx,'duplicate',path.join(run,'duplicate.hoodcreative'),[],async (driver,trace)=>{
    const snapshot=await driver.evaluate(async()=> (await window.videoTool.creative({type:'snapshot'})).snapshot)
    const projectId=snapshot.projects[0].id,sessionId=snapshot.sessions[0].id,boardId=snapshot.tasks[0].value.workspaceItemId
    assert.equal(projectId,source.copy.projectId)
    for (const [key,val] of Object.entries({projectId,sessionId,boardId}))assert.notEqual(val,source.scope[key])
    const graph=await driver.evaluate(id=>window.videoTool.getWorkflowForCanvasItem(id),boardId)
    const book=graph.nodes.find(n=>n.type==='storyboard_source'),cut=graph.nodes.find(n=>n.type==='edit_sequence')
    assert.notEqual(book.data.bookId,source.book.id);assert.notEqual(cut.data.editProjectId,source.edit.editProjectId)
    const doc=await driver.evaluate(id=>window.videoTool.getStoryboardBook(id),book.data.bookId)
    const bindings=graph.edges.filter(e=>e.binding?.mode==='storyboard_row')
    assert.equal(bindings.length,3)
    for (const {binding:b,sourceNodeId,targetNodeId} of bindings){
      assert.equal(sourceNodeId,book.id);assert.equal(b.bookId,doc.book.bookId);assert(!source.book.rows.includes(b.rowId))
      assert(doc.rows.some(r=>r.rowId===b.rowId));assert(!source.targets.includes(targetNodeId))
    }
    const scope={projectId,sessionId,boardId,selectionRevision:0}
    const result=await driver.evaluate(async scope=>(await window.videoTool.creative({type:'canvasPlan',action:'list',...scope})).result,scope)
    assert.equal(result.deliveries.length,1);assert.equal(result.deliveries[0].editProjectId,cut.data.editProjectId)
    assert.equal(result.deliveries[0].contentId,source.export.sha256+'.mp4')
    assert.equal(result.plans[0].historical,true);assert.equal(result.plans[0].state,source.terminal.state)
    trace.save=await save(driver,projectId)
  })
  assert.equal(fileHash(master),prior)
  passed('Fresh copy: remapped storyboard rows, edit and output, history inert, independent resave')
}
module.exports.copyProject=copyProject
module.exports.checkCopy=checkCopy
