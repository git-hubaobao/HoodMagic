'use strict'
// Compact production Main/Renderer audit. Synthetic model setup is separate from native interactions.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const {randomUUID} = require('node:crypto')
const {DatabaseSync} = require('node:sqlite')
const {dialog} = require('electron')

module.exports = async function compilerCases(ctx) {
  const {ev,check,get,apply,wait,click,capture,window,result,config,requests,bookId,delay} = ctx
  const base = result.checks.find(item => item.id === 'real-shot-to-canvas-link-and-preview')
  assert(base); assert(!config.extendedCanvas && !config.extendedMedia && !config.extendedEditor)
  const posts = () => requests().filter(request => request.method === 'POST').length
  const initialPosts = posts(), target = {workflowId:base.workflowId,nodeId:base.videoNodeId}
  const sourceGraph = () => ev(id => window.videoTool.getWorkflowForCanvasItem(id),base.workspaceItemId)
  const preview = identity => ev(r => window.videoTool.previewCanvasStoryboardInput(r),identity)
  const key = async (keyCode,modifiers=[]) => { for(const type of ['keyDown','keyUp'])window.webContents.sendInputEvent({type,keyCode,modifiers}); result.uiActions.push({type:'native-key',key:keyCode,modifiers}); await delay(60) }
  const close = async () => { if(await ev(() => !!document.querySelector('.storyboard-cell-composer')))await click('.storyboard-cell-composer header button') }
  const reload = async () => { await new Promise(resolve => {window.webContents.once('did-finish-load',resolve);window.webContents.reload()});await wait(() => ev(() => !!(window.videoTool&&document.querySelector('.nav-list'))),'reloaded real renderer') }
  const db = new DatabaseSync(path.join(config.profile,'video-tool','generation-storage','generation-runtime.sqlite'),{readOnly:true})
  const record = id => { const row=db.prepare('SELECT snapshot_json FROM storyboard_shot_snapshots WHERE id=?').get(id);assert(row);return JSON.parse(row.snapshot_json) }
  let model, frozen, sourceSlot, sourceSnapshotId, imported, importedNode, importedSnapshotId
  const ownedControl = async (selector,textPattern) => {
    let observed
    const point=await wait(async()=>{
      observed=await ev((selector,textPattern,nodeId)=>{
        const owner=document.querySelector('.canvas-node-composer[data-node-id='+JSON.stringify(nodeId)+']'),recipe=owner?.querySelector('.canvas-storyboard-recipe'),region=owner?.querySelector('.canvas-node-composer__prompt-region')
        const e=[...document.querySelectorAll(selector)].find(e=>!e.disabled&&(!textPattern||new RegExp(textPattern).test(e.textContent||e.getAttribute('aria-label')||'')))
        if(!owner||!recipe||!region||!e)return null
        e.scrollIntoView({block:'nearest'})
        const r=e.getBoundingClientRect(),o=owner.getBoundingClientRect(),p=region.getBoundingClientRect(),v=recipe.getBoundingClientRect(),point={x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}
        const hit=document.elementFromPoint(point.x,point.y),selected=document.querySelector('.react-flow__node[data-id='+JSON.stringify(nodeId)+'] .workflow-node')?.dataset.selected==='true'
        return {point,owned:e===hit||e.contains(hit),selected,owner:{width:o.width,height:o.height,left:o.left,right:o.right,top:o.top,bottom:o.bottom},region:{width:p.width,height:p.height},recipe:{width:v.width,height:v.height,scrollWidth:recipe.scrollWidth,clientWidth:recipe.clientWidth,overflowY:getComputedStyle(recipe).overflowY},viewport:{width:innerWidth,height:innerHeight},hit:hit?.className}
      },selector,textPattern,importedNode.id)
      return observed?.owned&&observed.selected&&observed.owner.height>0&&observed.region.height>0&&observed.recipe.height>0?observed.point:null
    },'visible owned storyboard control '+selector)
    assert(observed.owner.left>=0&&observed.owner.right<=observed.viewport.width+1,JSON.stringify(observed))
    assert(observed.recipe.scrollWidth<=observed.recipe.clientWidth+1,JSON.stringify(observed))
    assert(observed.recipe.height<=observed.viewport.height*.65+1,JSON.stringify(observed))
    ;(result.compilerControlGeometry??=[]).push({selector,...observed})
    return point
  }
  const clickOwned = async (selector,textPattern) => {
    const p=await ownedControl(selector,textPattern)
    window.webContents.sendInputEvent({type:'mouseMove',...p});await delay(60)
    const current=await ownedControl(selector,textPattern)
    assert(Math.abs(current.x-p.x)<=1&&Math.abs(current.y-p.y)<=1,'Control moved before native click')
    for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,...current,button:'left',clickCount:1})
    result.uiActions.push({type:'native-click',selector,textPattern,point:current,hitTested:true});await delay(180)
  }
  const savedDialog={save:dialog.showSaveDialog,open:dialog.showOpenDialog}
  try {
    await check('native-adopted-shot-mention-stable-identity',async()=>{
      // Existing reviewed manifest, synthetic credential and transport; no generation.
      model=await ev(async()=>{
        const api=window.videoTool,{registryFingerprint}=await api.listProviderInstallationDefinitions()
        const installation=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'bailian',connectionKind:'official',connectionScope:'bailian.video',url:'https://dashscope.aliyuncs.com/api/v1',apiKey:'test-provider-chain-synthetic-storyboard',displayName:'Synthetic storyboard mentions'})
        return api.addManagedProviderModel({registryFingerprint,providerInstallationId:installation.id,upstreamModel:'wan2.7-r2v'})
      })
      let d=await get(), rowId=d.rows[0].rowId
      const image=d.cells.find(c=>c.rowId===rowId&&d.columns.find(col=>col.columnId===c.columnId)?.kind==='image')
      const prompt=d.cells.find(c=>c.rowId===rowId&&d.columns.find(col=>col.columnId===c.columnId)?.kind==='text')
      assert(image&&prompt);sourceSlot=image.value.slots[0].slotId
      await apply({kind:'setCellValue',cellId:image.cellId,value:{kind:'media',slots:image.value.slots.map(slot=>({...slot,role:'reference_image',includedInVideoInput:true}))}},{cells:[{cellId:image.cellId,expectedValueRevision:image.valueRevision}]})
      await apply({kind:'setCellValue',cellId:prompt.cellId,value:{kind:'text',text:'Frozen original follows, literal 图片1: '}},{cells:[{cellId:prompt.cellId,expectedValueRevision:prompt.valueRevision}]})
      d=await get()
      await apply({kind:'setDefaults',defaults:{configuration:{modelConfigId:model.id,mode:'reference',aspectRatio:'16:9',resolution:'720p',durationSeconds:5,generateAudio:false,seed:0}},globalContext:d.book.globalContext},{defaultsRevision:d.book.defaultsRevision})
      await close()
      await click('[data-grid-address='+JSON.stringify(prompt.cellId)+'] button')
      await click('.storyboard-cell-composer textarea[aria-label="当前采用文字"],.storyboard-cell-composer textarea[aria-label="Adopted text"]')
      await key('End',['control'])
      await click('.storyboard-cell-composer button[aria-label="插入本行素材引用"],.storyboard-cell-composer button[aria-label="Insert shot material mention"]')
      await click('[role="option"][data-value='+JSON.stringify(sourceSlot)+']')
      await key('Escape')
      const adopted=await wait(async()=>{const cell=(await get()).cells.find(c=>c.cellId===prompt.cellId);return cell.value.text?.includes('hoodmagic:material-ref:')?cell:null},'native mention committed as adopted text')
      assert(adopted.value.text.includes(encodeURIComponent('direct:storyboard-'+sourceSlot)))
      frozen=await preview(target);assert.equal(frozen.state,'ready',JSON.stringify(frozen));assert(frozen.prompt.includes('图1'));assert(frozen.prompt.includes('literal 图片1'));assert(!frozen.prompt.includes('hoodmagic:material-ref:'))
      d=await get();const column=d.columns.find(c=>c.columnId===image.columnId)
      await apply({kind:'updateColumn',columnId:column.columnId,column:{title:'Renamed reference, not identity',kind:column.kind,binding:column.binding,options:column.options},preserveIncompatible:false},{structureRevision:d.book.structureRevision})
      const preferences=await ev(r=>window.videoTool.getStoryboardViewPreferences(r),{bookId,hostId:'compiler-audit'})
      await ev(r=>window.videoTool.saveStoryboardViewPreferences(r),{bookId,hostId:'compiler-audit',preferences:{...preferences,columns:preferences.columns.slice().reverse()}})
      assert.equal((await preview(target)).semanticHash,frozen.semanticHash)
      assert.equal(posts(),initialPosts)
      await capture('adopted-stable-mention');await close()
      const graph=await sourceGraph()
      await ev(r=>window.videoTool.detachStoryboardInput(r),{commandId:randomUUID(),...target,expectedGraphRevision:graph.revision,mode:'retain_effective'})
      const retained=(await sourceGraph()).nodes.find(n=>n.id===target.nodeId);sourceSnapshotId=retained.data.storyboardInput.retainedSnapshotId
      const accepted=record(sourceSnapshotId);assert.equal(accepted.snapshot.compiled.mentions[0].bindingId,'direct:storyboard-'+sourceSlot)
      return{evidence:'Native adopted-text mention selector and durable Main value; final exact-model prompt, renamed/display-reordered columns preserve stable slot and semantic hash; no generation',sourceSlot,sourceSnapshotId}
    })
    await check('real-project-package-import-retains-frozen-mention-identities',async()=>{
      const destination=path.join(config.output,'compiler-retained.hoodproject')
      dialog.showSaveDialog=async()=>({canceled:false,filePath:destination})
      const graph=await sourceGraph(),request={operationId:randomUUID(),workspaceItemId:base.workspaceItemId,expectedRevision:graph.revision,format:'zip'}
      const inspection=await ev(r=>window.videoTool.prepareCanvasProjectExport(r),request);assert.equal(inspection.offlineComplete,true,JSON.stringify(inspection))
      assert.equal((await ev(r=>window.videoTool.exportCanvasProject(r),request)).cancelled,false);assert(fs.statSync(destination).size>0)
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[destination]})
      const operationId=randomUUID(),inspected=await ev(r=>window.videoTool.inspectCanvasProject(r),{operationId,format:'zip',destination:{kind:'new_canvas'}})
      assert(inspected);assert.equal(inspected.externalDependencies.length,0)
      imported=await ev(r=>window.videoTool.publishCanvasProject(r),{operationId,title:'Imported retained compiler acceptance'})
      importedNode=imported.workflow.nodes.find(n=>n.type==='video_generation'&&n.data.storyboardInput?.retainedSnapshotId)
      assert(importedNode);importedSnapshotId=importedNode.data.storyboardInput.retainedSnapshotId
      const saved=record(importedSnapshotId),f=saved.snapshot
      assert.equal(f.foreignHistory,true);assert.equal(f.canvasOwner.workflowId,imported.workflow.id);assert.equal(f.canvasOwner.nodeId,importedNode.id)
      assert.notEqual(importedSnapshotId,sourceSnapshotId);assert.notEqual(f.compiled.references[0].slotId,sourceSlot)
      assert.equal(f.compiled.mentions[0].bindingId,'direct:storyboard-'+f.compiled.references[0].slotId)
      assert(f.compiled.promptSource.includes(encodeURIComponent(f.compiled.mentions[0].bindingId)))
      assert.equal(f.compiled.preview.configuration.modelConfigId,undefined);assert.equal(f.canvasOwner.modelConfigId,undefined)
      const p=await preview({workflowId:imported.workflow.id,nodeId:importedNode.id});assert.equal(p.state,'unconfigured');assert.equal(p.requiresModelRebind,true)
      assert.equal(posts(),initialPosts)
      return{evidence:'Real Canvas ZIP export/inspect/publish remaps owner, row, cell, slot, snapshot and structured mention; imported model authority removed; no auto-generation',snapshotId:importedSnapshotId,workspaceItemId:imported.workspaceItemId}
    })
    await check('native-imported-retained-model-selection-and-explicit-generation',async()=>{
      const identity={workflowId:imported.workflow.id,nodeId:importedNode.id},saved=record(importedSnapshotId),immutable=JSON.stringify(saved)
      const d=await ev(id=>window.videoTool.getStoryboardBook(id),saved.bookId),cell=d.cells.find(c=>c.rowId===saved.rowId&&c.value.kind==='text')
      assert(cell)
      await ev(r=>window.videoTool.applyStoryboardCommand(r),{commandId:randomUUID(),clientId:'compiler-audit',bookId:saved.bookId,guard:{cells:[{cellId:cell.cellId,expectedValueRevision:cell.valueRevision}]},operation:{kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'Changed live source must never replace frozen prompt'}}})
      await ev(r=>window.videoTool.applyStoryboardCommand(r),{commandId:randomUUID(),clientId:'compiler-audit',bookId:saved.bookId,guard:{structureRevision:d.book.structureRevision},operation:{kind:'deleteRows',rowIds:[saved.rowId]}})
      await ev(id=>window.videoTool.setActiveWorkspaceItem(id),imported.workspaceItemId)
      await reload();await click('.nav-list button','工作台|Workbench')
      const selector='.react-flow__node[data-id='+JSON.stringify(importedNode.id)+']'
      await wait(()=>ev(s=>{const e=document.querySelector(s),r=e?.getBoundingClientRect();return document.querySelector('.app-workspace')?.dataset.view==='workspace'&&e&&!e.closest('[hidden], [inert]')&&r.width>0&&r.height>0},selector),'active visible imported Canvas node')
      assert.equal((await ev(()=>window.videoTool.getSessionState())).activeWorkspaceItem?.id,imported.workspaceItemId)
      assert.equal((await ev(id=>window.videoTool.getWorkflowForCanvasItem(id),imported.workspaceItemId)).id,identity.workflowId)
      await click(selector)
      await wait(()=>ev(()=>!!document.querySelector('.canvas-storyboard-recipe')),'actual retained composer')
      const modelSelector='.canvas-storyboard-recipe button[aria-label="导入配方本地模型"],.canvas-storyboard-recipe button[aria-label="Imported recipe local model"]'
      assert.equal(await ev(s=>document.querySelector(s)?.dataset.value,modelSelector),'')
      await ownedControl(modelSelector)
      window.setSize(1000,760);await delay(250);await ownedControl(modelSelector);await capture('imported-rebind-narrow')
      window.setSize(1440,1000);await delay(250);await ownedControl(modelSelector)
      assert.equal(posts(),initialPosts);await capture('imported-rebind-required')
      await clickOwned(modelSelector);await clickOwned('[role="option"][data-value='+JSON.stringify(model.id)+']');await key('Escape')
      const currentGraph=()=>ev(id=>window.videoTool.getWorkflowForCanvasItem(id),imported.workspaceItemId)
      await wait(async()=>{const n=(await currentGraph()).nodes.find(n=>n.id===identity.nodeId);return n.data.storyboardInput.overrides.configuration?.modelConfigId===model.id},'native current model selection committed')
      const ready=await wait(async()=>{const p=await preview(identity);return p.state==='ready'?p:null},'frozen originals revalidated with selected local model')
      assert.equal(ready.prompt,frozen.prompt);assert.equal(ready.references[0].source.contentId,saved.contentIds[0])
      assert.equal(JSON.stringify(record(importedSnapshotId)),immutable);assert.equal(posts(),initialPosts)
      await wait(()=>ev(()=>document.querySelector('.canvas-storyboard-recipe')?.dataset.storyboardState==='ready'),'mounted composer reflects ready frozen recipe')
      await capture('imported-frozen-rebind-ready')
      const before=(await ev(t=>window.videoTool.getVideoGenerationNodeView(t),identity)).runs.map(r=>r.id)
      await clickOwned('.canvas-storyboard-recipe button','^生成$|^运行$|^Generate$|^Run$')
      const completed=await wait(async()=>{
        const view=await ev(t=>window.videoTool.getVideoGenerationNodeView(t),identity),run=view.runs.find(r=>!before.includes(r.id))
        if(run&&['failed','cancelled','interrupted','submission_unknown'].includes(run.status))throw Error(JSON.stringify(run))
        return run?.status==='succeeded'&&view.artifacts.some(a=>a.runId===run.id&&a.availability==='available')?run:null
      },'explicit imported frozen native generation')
      assert.equal(posts(),initialPosts+1);assert.equal(JSON.stringify(record(importedSnapshotId)),immutable)
      assert.deepEqual(completed.owner,{kind:'canvas',workspaceItemId:imported.workspaceItemId,...identity})
      assert.equal(completed.graphSnapshot.storyboard.bookId,saved.bookId);assert.equal(completed.graphSnapshot.storyboard.rowId,saved.rowId)
      const output=record(completed.graphSnapshot.storyboard.snapshotId)
      assert.equal(output.snapshot.historySource.snapshotId,importedSnapshotId)
      assert.equal(completed.graphSnapshot.prompt.mentions[0].bindingId,completed.graphSnapshot.references[0].bindingId)
      assert.equal(completed.graphSnapshot.prompt.mentions[0].sourceNodeId,completed.graphSnapshot.references[0].sourceNodeId)
      assert.deepEqual(output.snapshot.compiled.references,saved.snapshot.compiled.references)
      assert.equal(completed.graphSnapshot.prompt.text,frozen.prompt)
      assert.equal(completed.graphSnapshot.references[0].contentHash,config.syntheticMedia.imageSha256)
      result.extendedCompilerState={workspaceItemId:imported.workspaceItemId,...identity,sourceSnapshotId:importedSnapshotId,snapshotId:output.snapshotId,runId:completed.id,prompt:frozen.prompt}
      await capture('imported-frozen-explicit-result')
      return{evidence:'Native explicit current-model choice revalidates immutable imported originals after live source edit/deletion; no submission until native Run click, exactly one synthetic adapter POST; new derived snapshot preserves source exactly',runId:completed.id,snapshotId:output.snapshotId}
    })
  } finally {dialog.showSaveDialog=savedDialog.save;dialog.showOpenDialog=savedDialog.open;db.close()}
}
module.exports.verifyRestart=async({ev,check,expected})=>{
  const state=expected.extendedCompilerState;assert(state)
  await check('imported-derived-frozen-recipe-survives-restart',async()=>{
    const preview=await ev(t=>window.videoTool.previewCanvasStoryboardInput(t),{workflowId:state.workflowId,nodeId:state.nodeId})
    assert.equal(preview.state,'ready');assert.equal(preview.prompt,state.prompt)
    const view=await ev(t=>window.videoTool.getVideoGenerationNodeView(t),{workflowId:state.workflowId,nodeId:state.nodeId})
    assert(view.runs.some(r=>r.id===state.runId&&r.status==='succeeded'))
    return{evidence:'Cold Main/SQLite reopen preserves selected local model and derived frozen run without submission'}
  })
}
