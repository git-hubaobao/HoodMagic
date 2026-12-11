'use strict'
const crypto=require('node:crypto'),path=require('node:path'),fs=require('node:fs')
const {stableNativePoint}=require('./native-click-settle.cjs')
async function runSourceBarrierConflictCases({driver,config,report,wait,assert}){
 const ev=driver.evaluate,until=wait||driver.wait,state={coldPreferenceRequests:[]},token=crypto.randomUUID(),channel='hoodmagic:storyboard:applyStoryboardCommand'
 assert.equal(path.resolve(config.profile).toLowerCase(),path.resolve(report.runtime.profile).toLowerCase())
 let installed=false
 const click=async(selector,names)=>{const p=await stableNativePoint(driver,selector,names);await driver.point(p.point.x,p.point.y)}
 try{
  const setup=await ev(async token=>{const api=window.videoTool,title='Dual host '+token.slice(0,8),book=await api.createStoryboardBook({commandId:'dual-book-'+token,title}),column=book.columns.find(c=>c.kind==='text'&&c.binding.kind==='prompt'&&c.binding.role==='visual'),cell=book.cells.find(c=>c.columnId===column.columnId);await api.createWorkspaceItem({kind:'canvas',title});const session=await api.getSessionState(),canvas=session.workspaceItems.find(x=>x.title===title&&x.kind==='canvas'),nodes=[];for(let i=0;i<2;i++){const graph=await api.getWorkflowForCanvasItem(canvas.id),receipt=await api.addStoryboardToCanvas({commandId:'dual-ref-'+token+'-'+i,bookId:book.book.bookId,workspaceItemId:canvas.id,expectedGraphRevision:graph.revision,createVideoNodes:false});nodes.push(receipt);await api.saveStoryboardViewPreferences({bookId:book.book.bookId,hostId:'canvas:'+receipt.workflowId+':'+receipt.nodeId,preferences:{columns:[{columnId:column.columnId,width:300,hidden:false},...book.columns.filter(c=>c.columnId!==column.columnId).map(c=>({columnId:c.columnId,width:180,hidden:true}))],rowHeight:'compact',rowHeights:{},search:'',sort:'manual'}})}if(nodes[0].nodeId===nodes[1].nodeId)throw Error('Public API did not create two independent live hosts');
      const registryFingerprint=(await api.listProviderInstallationDefinitions()).registryFingerprint
      const installation=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'volcengine',connectionKind:'official',connectionScope:'volcengine.ark-language-image-video',url:'https://ark.cn-beijing.volces.com',apiKey:'test-provider-chain-synthetic-conflict'})
      const model=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:installation.id,upstreamModel:'doubao-seedance-2-5-260628'})
      await api.setDefaultManagedProviderModel({registryFingerprint,mediaKind:'video',modelConfigId:model.id})
      let graph=await api.getWorkflowForCanvasItem(canvas.id)
      await api.saveWorkflow({expectedRevision:graph.revision,workflow:{...graph,nodes:graph.nodes.map(n=>({...n,position:{x:n.id===nodes[0].nodeId?40:600,y:60}}))}})
      graph=await api.getWorkflowForCanvasItem(canvas.id)
      const draft={label:'Conflict bound video '+token,prompt:'',modelConfigId:model.id,generationMode:'text_only',duration:5,resolution:'720p',ratio:'16:9',generateAudio:false,watermark:false,enableWebSearch:false,returnLastFrame:false}
      const draftId='conflict-video-'+token
      await api.applyCanvasCommand({commandId:'conflict-bind-'+token,workflowId:graph.id,expectedGraphRevision:graph.revision,operations:[
        {type:'add_nodes',nodes:[{id:draftId,type:'video_generation',position:{x:1160,y:60},data:{...draft,storyboardInput:{source:{bookId:book.book.bookId,rowId:cell.rowId},localDraft:draft,overrides:{configuration:{modelConfigId:model.id,mode:'text_only',aspectRatio:'16:9',resolution:'720p',durationSeconds:5,generateAudio:false}}}}}]},
        {type:'connect_edges',edges:[{id:'conflict-edge-'+token,sourceNodeId:nodes[0].nodeId,sourceHandle:'shot:'+cell.rowId,targetNodeId:draftId,targetHandle:'shotInput',order:0,binding:{mode:'storyboard_row',sourceNodeId:nodes[0].nodeId,bookId:book.book.bookId,rowId:cell.rowId,policy:'follow_latest'}}]}]})
      graph=await api.getWorkflowForCanvasItem(canvas.id)
      const video=graph.nodes.find(n=>n.type==='video_generation'&&n.data.label===draft.label)
      if(!video)throw Error('Isolated bound video missing')
      await api.setActiveWorkspaceItem(canvas.id)
      return {title,canvasId:canvas.id,workflowId:graph.id,videoId:video.id,bookId:book.book.bookId,cellId:cell.cellId,rowId:cell.rowId,columnId:cell.columnId,nodes}
},token)
  state.setup=setup;state.coldPreferenceRequests=setup.nodes.map(n=>({bookId:setup.bookId,hostId:'canvas:'+n.workflowId+':'+n.nodeId}))
  await driver.main(id=>globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(),driver.getWindowId())
  await until(()=>driver.find('.workspace-item-select',[setup.title]),'Dual host fixture native navigation');await driver.click('.workspace-item-select',[setup.title]);await until(()=>driver.find('.react-flow__controls-fitview'),'Dual host Canvas');await driver.click('.react-flow__controls-fitview');await driver.delay(400)
  const scope=i=>'.react-flow__node[data-id="'+setup.nodes[i].nodeId+'"]',body=i=>scope(i)+' [data-grid-address="'+setup.cellId+'"] textarea'
  assert.equal(await ev(selector=>document.querySelectorAll(selector).length,'[data-grid-address="'+setup.cellId+'"] textarea'),2,'Two actual same-cell editors must be mounted')
  await driver.main(({token,channel,bookId,cellId,windowId})=>{const a=globalThis.__mediaInAppAudit,handlers=a.electron.ipcMain._invokeHandlers,original=handlers.get(channel),sender=a.electron.BrowserWindow.fromId(windowId).webContents.id;if(!original||a.sourceBarrierConflictHold)throw Error('Isolated command handler unavailable');const s={token,channel,original,held:false,released:false,calls:[],release:null};a.sourceBarrierConflictHold=s;handlers.set(channel,async(event,value,...extra)=>{if(event.sender.id===sender&&value?.bookId===bookId&&value?.operation?.kind==='setCellValue'&&value.operation.cellId===cellId){s.calls.push(value);if(!s.held){s.held=true;await new Promise(resolve=>{s.release=resolve})}}return original(event,value,...extra)})},{token,channel,bookId:setup.bookId,cellId:setup.cellId,windowId:driver.getWindowId()});installed=true
  await click(body(0));await driver.key('A',['control']);await driver.paste('Host A retained draft');await driver.key('S',['control'])
  await until(()=>driver.main(()=>globalThis.__mediaInAppAudit.sourceBarrierConflictHold.held),'First host real write held before storage')
  await click(body(1));await driver.key('A',['control']);await driver.paste('Host B committed winner');await driver.key('S',['control'])
  const read=()=>ev(async s=>(await window.videoTool.getStoryboardBook(s.bookId)).cells.find(c=>c.cellId===s.cellId),setup)
  await until(async()=>{const c=await read();return c.value.text==='Host B committed winner'?c:null},'Second native host committed independently')
  await driver.main(token=>{const s=globalThis.__mediaInAppAudit.sourceBarrierConflictHold;if(s.token!==token||!s.release)throw Error('Held write identity missing');s.released=true;s.release()},token)
  await until(()=>ev(selector=>!!document.querySelector(selector+' [role="alert"]'),scope(0)),'Stale first host exposes conflict')
  assert.equal((await read()).value.text,'Host B committed winner','Stale first host overwrote acknowledged second host')
  await click(scope(0)+' [role="alert"] summary')
  const retained=await ev(selector=>document.querySelector(selector+' [role="alert"] textarea')?.value,scope(0));assert(retained?.includes('Host A retained draft'),'Conflicted native edit was not retained')

  const runSelector='.canvas-node-composer[data-node-id="'+setup.videoId+'"] .media-composer__send[data-action="run"]'
  const nodeSelector='.react-flow__node[data-id="'+setup.videoId+'"] .workflow-node-video-generator'
  const countPosts=()=>fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse).filter(r=>r.host==='ark.cn-beijing.volces.com'&&r.method==='POST').length:0
  const view=()=>ev(s=>window.videoTool.getVideoGenerationNodeView({workflowId:s.workflowId,nodeId:s.videoId}),setup)
  const beforeView=await view(),beforePosts=countPosts()
  assert.equal(beforeView.runs.length,0,'Fresh target unexpectedly has runs')
  await click(nodeSelector)
  await until(()=>driver.find(runSelector),'Bound Run must be enabled with canonical B winner before testing conflict barrier')
  const beforeErrors=await ev(()=>[...document.querySelectorAll('[role="alert"],.error-banner,.workflow-error')].map(e=>e.textContent))
  await click(runSelector)
  // Wait for the actual UI to settle after the rejected action, not a fabricated IPC failure.
  // This one-second negative window accompanies a still-visible real source conflict;
  // it is not a claim about infinite-time absence of requests.
  await driver.delay(1000)
  const afterView=await view(),afterPosts=countPosts(),cellAfter=await read()
  assert.equal(afterView.runs.length,0,'Unresolved source conflict accepted a downstream run')
  assert.equal(afterPosts,beforePosts,'Unresolved source conflict submitted synthetic HTTP')
  assert.equal(cellAfter.value.text,'Host B committed winner','Run overwrote canonical winner')
  assert(await ev(selector=>!!document.querySelector(selector+' [role="alert"]'),scope(0)),'Run silently cleared the source conflict')
  const retainedAfter=await ev(selector=>document.querySelector(selector+' [role="alert"] textarea')?.value,scope(0))
  assert(retainedAfter?.includes('Host A retained draft'),'Run discarded unresolved draft')
  assert(await ev(selector=>{const b=document.querySelector(selector);return !!b&&!b.disabled&&b.dataset.action==='run'},runSelector),'Rejected Run did not settle back to idle')
  const calls=await driver.main(()=>globalThis.__mediaInAppAudit.sourceBarrierConflictHold.calls)
  assert(calls.length>=2);assert.notEqual(calls[0].clientId,calls[1].clientId,'Need independent source hosts')
  const afterErrors=await ev(()=>[...document.querySelectorAll('[role="alert"],.error-banner,.workflow-error')].map(e=>e.textContent))
  const item={id:'source-barrier-conflict-native-no-submit',ux:['UX-35'],status:'Passed',reason:'Native Run on a valid bound video remains blocked by a real unresolved same-book A/B revision conflict; no accepted run or synthetic POST, canonical B and retained A unchanged.',detail:{setup,calls,beforePosts,afterPosts,beforeErrors,afterErrors,afterView,negativeObservationMs:1000,capture:await driver.capture('source-barrier-conflict-no-submit')},evidenceClass:'Actual isolated App/native input; run-local first-write hold; production Main guards and save barrier'}
  report.observations.push(item);state.cases=[item]
  // Cleanup happens after the no-submit evidence is frozen. Explicit native resolution
  // is required so the isolated child's real close/save barrier can finish normally.
  state.cleanup={status:'Running',purpose:'Resolve isolated conflict for graceful owned-child shutdown; not UX-35 evidence'}
  await driver.key('Escape')
  if(!await driver.find(scope(0)+' [role="alert"] button',['核对后重新应用本地编辑','Reapply reviewed local edits']))
    await click(scope(0)+' [role="alert"] summary')
  await click(scope(0)+' [role="alert"] button',['核对后重新应用本地编辑','Reapply reviewed local edits'])
  await until(async()=>{const c=await read();return c.value.text==='Host A retained draft'?c:null},'Cleanup explicit native reapply persisted')
  await until(()=>ev(selectors=>selectors.every(s=>document.querySelector(s)?.value==='Host A retained draft'),[body(0),body(1)]),'Cleanup both source hosts converge')
  await until(()=>ev(selector=>!document.querySelector(selector+' [role="alert"]'),scope(0)),'Cleanup conflict banner cleared')
  await driver.key('S',['control'])
  const cleanupView=await view(),cleanupPosts=countPosts()
  assert.equal(cleanupView.runs.length,0,'Cleanup unexpectedly accepted a downstream run')
  assert.equal(cleanupPosts,beforePosts,'Cleanup unexpectedly submitted HTTP')
  state.cleanup={status:'Passed',purpose:'Resolved isolated conflict through native reviewed reapply, preserving normal close/save barrier',
    cell:await read(),runs:cleanupView.runs.length,posts:cleanupPosts,capture:await driver.capture('source-barrier-conflict-cleanup-resolved')}
 }catch(error){const cleanup=state.cases?.some(c=>c.status==='Passed');if(cleanup)state.cleanup={...state.cleanup,status:'Failed',reason:String(error.stack||error)};const item={id:cleanup?'source-barrier-conflict-cleanup':'source-barrier-conflict-native-no-submit',ux:cleanup?[]:['UX-35'],status:'Failed',reason:String(error.stack||error)};try{item.capture=await driver.capture('edges-dual-host-failed')}catch{}report.observations.push(item);state.cases=[...(state.cases||[]),item];if(config.failFast)throw error}
 finally{if(installed)await driver.main(token=>{const a=globalThis.__mediaInAppAudit,s=a.sourceBarrierConflictHold;if(!s||s.token!==token)throw Error('Dual hold restoration identity mismatch');if(s.release&&!s.released)s.release();a.electron.ipcMain._invokeHandlers.set(s.channel,s.original);delete a.sourceBarrierConflictHold},token)}
 return state
}
module.exports={runSourceBarrierConflictCases}
