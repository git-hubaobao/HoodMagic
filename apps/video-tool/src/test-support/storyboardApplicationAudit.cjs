'use strict'
// Actual built Main/Renderer/SQLite. No API replacement; semantic IPC and native UI evidence are separate.
const {app,BrowserWindow,session,dialog}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto')
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))
const inside=(parent,target)=>{const r=path.relative(parent,target);return r&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)}
assert(inside(path.join(config.root,'tmp'),config.profile));assert(inside(path.join(config.root,'output'),config.output));assert.equal(app.getPath('userData'),config.profile)
app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp')
const result={phase:config.phase,status:'Unrun',checks:[],uiActions:[],network:[],captures:[]}
const statePath=path.join(config.output,'restart-state.json'),packagePath=path.join(config.output,'storyboard-roundtrip.hoodstoryboard')
let window,finished=false,cancelDialog=false
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const done=error=>{if(finished)return;finished=true;if(error)result.error=String(error.stack||error);result.status=error?'Failed':'Passed';fs.writeFileSync(path.join(config.output,config.phase+'-result.json'),JSON.stringify(result,null,2));app.exit(error?1:0)}
process.on('uncaughtException',done);process.on('unhandledRejection',done)
require('node:diagnostics_channel').channel('undici:request:create').subscribe(()=>done(Error('Unexpected actual network request')))
dialog.showSaveDialog=async()=>cancelDialog?{canceled:true}:{canceled:false,filePath:packagePath}
dialog.showOpenDialog=async()=>cancelDialog?{canceled:true,filePaths:[]}:{canceled:false,filePaths:[packagePath]}
const ev=(fn,...args)=>window.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')',true)
const wait=async(fn,label)=>{const began=Date.now();for(;;){const value=await fn();if(value)return value;if(Date.now()-began>45000)throw Error('Timed out: '+label);await delay(100)}}
const capture=async name=>{const file=config.phase+'-'+name+'.png';fs.writeFileSync(path.join(config.output,file),(await window.webContents.capturePage()).toPNG());result.captures.push(file)}
const click=async(selector,textPattern)=>{
 const p=await wait(()=>ev((selector,textPattern)=>{const e=[...document.querySelectorAll(selector)].find(e=>e.getBoundingClientRect().width&&!e.disabled&&(!textPattern||new RegExp(textPattern).test(e.textContent||e.getAttribute('aria-label')||'')));if(!e)return;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}},selector,textPattern),'click '+selector)
 window.webContents.sendInputEvent({type:'mouseMove',...p});await delay(60)
 for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,...p,button:'left',clickCount:1});result.uiActions.push({type:'native-click',selector,textPattern,point:p});await delay(180)
}
const check=async(id,fn)=>{const start=result.uiActions.length;try{const details=await fn();result.checks.push({id,status:'Passed',uiActionRange:[start,result.uiActions.length],...details})}catch(error){result.checks.push({id,status:'Failed',error:String(error.stack||error)});result.failureDom=await ev(()=>({text:document.body.innerText.slice(-14000),activeElement:document.activeElement?.outerHTML,nav:[...document.querySelectorAll('.nav-list button')].map(e=>({label:e.getAttribute('aria-label'),current:e.getAttribute('aria-current'),rect:e.getBoundingClientRect().toJSON()}))})).catch(()=>undefined);await capture(id+'-failure').catch(()=>{});throw error}}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(detail,callback)=>{result.network.push({method:detail.method,url:detail.url});callback({cancel:true})})
 window=await wait(()=>BrowserWindow.getAllWindows().find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading()),'main window')
 window.setSize(1440,1000);window.webContents.setBackgroundThrottling(false);window.show();window.restore();window.focus();await delay(400)
 await wait(()=>ev(()=>Boolean(window.videoTool&&document.querySelector('.nav-list'))),'real preload and renderer')
 await check('cold-or-reopen-main-window',async()=>({phase:config.phase,providerRequests:fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').trim():''}))
 if(config.phase==='restart'){
   const expected=JSON.parse(fs.readFileSync(statePath,'utf8'))
   await check('durable-document-and-command-replay',async()=>{
     const document=await ev(id=>window.videoTool.getStoryboardBook(id),expected.bookId);assert.deepEqual(document,expected.document)
     const repeated=await ev(request=>window.videoTool.applyStoryboardCommand(request),expected.replayCommand);assert.equal(repeated.commandId,expected.replayCommand.commandId)
     assert.deepEqual(await ev(id=>window.videoTool.getStoryboardBook(id),expected.bookId),document)
     const imported=await ev(id=>window.videoTool.getStoryboardBook(id),expected.importedBookId);assert.equal(imported.rows.length,document.rows.length)
     return{evidence:'Real trusted preload IPC and reopened SQLite; no mocked bridge',bookId:expected.bookId}
   })
   await click('.nav-list button','分镜|Storyboard');await wait(()=>ev(()=>Boolean(document.querySelector('.storyboard-books'))),'persisted catalog')
   await capture('reopened-catalog')
   if(config.extendedCompiler)await require('./storyboardCompilerApplicationCases.cjs').verifyRestart({ev,check,expected})
   if(config.extendedCanvas)await require('./storyboardCanvasExtendedApplicationCases.cjs').verifyRestart({ev,check,expected})
   if(config.extendedEditor)await require('./storyboardEditorApplicationCases.cjs').verifyRestartView({ev,check,click,wait,expected,capture,window,result,delay})
 }else{
   await check('native-create-book-without-model',async()=>{
     await click('.nav-list button[aria-label="分镜本"],.nav-list button[aria-label="Storyboards"],.nav-list button[aria-label="Storyboard"]')
     await wait(()=>ev(()=>Boolean(document.querySelector('.nav-list button[aria-current="page"][aria-label="分镜本"],.nav-list button[aria-current="page"][aria-label="Storyboards"],.nav-list button[aria-current="page"][aria-label="Storyboard"]'))),'native storyboard navigation active')
     await click('.storyboard-actions input')
     await window.webContents.insertText('隔离分镜验收 Synthetic shots')
     result.uiActions.push({type:'native-text',value:'隔离分镜验收 Synthetic shots'})
     await click('.storyboard-actions button','新建分镜本|New storyboard')
     await wait(()=>ev(()=>Boolean(document.querySelector('.storyboard-sheet'))),'sheet mounted')
     await capture('created-book')
     return{evidence:'Native mouse and text input through mounted production Renderer'}
   })
   const page=await ev(()=>window.videoTool.listStoryboardBooks({limit:100}));assert.equal(page.items.length,1)
   const bookId=page.items[0].bookId
   const get=()=>ev(id=>window.videoTool.getStoryboardBook(id),bookId)
   const apply=async(operation,guard={})=>{const request={commandId:randomUUID(),clientId:'isolated-acceptance',bookId,guard,operation};return{request,receipt:await ev(r=>window.videoTool.applyStoryboardCommand(r),request)}}
   let document=await get()
   if(!document.rows.length){await apply({kind:'insertRows',count:1});document=await get()}
   await check('native-text-edit-persists-through-main',async()=>{
     await click('.storyboard-grid-cell textarea')
     await window.webContents.insertText('原生输入 Native edit 甲乙。')
     result.uiActions.push({type:'native-text',value:'原生输入 Native edit 甲乙。',note:'Electron insertText, not an OS IME composition claim'})
     await wait(async()=>{const current=await get();return current.cells.some(c=>c.value.kind==='text'&&c.value.text==='原生输入 Native edit 甲乙。')},'debounced native edit committed in Main')
     window.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'})
     result.uiActions.push({type:'native-key',key:'Tab'})
     await capture('native-text-persisted')
     return{evidence:'Production Renderer change event, debounce, preload IPC and SQLite read-back; no mock bridge'}
   })
   document=await get()
   const cell=document.cells.find(c=>document.columns.some(col=>col.columnId===c.columnId&&col.kind==='text'));assert(cell)
   let replayCommand
   await check('stable-id-command-replay-and-conflict',async()=>{
     const saved=await apply({kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'采用文本：纸飞机飞过湖面。'}},{cells:[{cellId:cell.cellId,expectedValueRevision:cell.valueRevision}]})
     replayCommand=saved.request;const accepted=await get()
     assert.deepEqual(await ev(r=>window.videoTool.applyStoryboardCommand(r),saved.request),saved.receipt)
     assert.deepEqual(await get(),accepted)
     let rejected=false;try{await apply({kind:'setCellValue',cellId:cell.cellId,value:{kind:'text',text:'must not overwrite'}},{cells:[{cellId:cell.cellId,expectedValueRevision:cell.valueRevision}]})}catch{rejected=true}
     assert(rejected);assert.deepEqual(await get(),accepted)
     return{evidence:'Real trusted IPC, exact command ID, stale revision rejected atomically'}
   })
   await check('draft-adopted-separation-and-undo-redo',async()=>{
     const before=await get(),current=before.cells.find(c=>c.cellId===cell.cellId)
     const saved=await apply({kind:'saveCellDraft',cellId:cell.cellId,draft:{prompt:'未采用草稿，不应触发模型。',parameters:{},contextSelections:[],mediaSelections:[]}},{cells:[{cellId:cell.cellId,expectedDraftRevision:current.draftRevision}]})
     const after=await get();assert.deepEqual(after.cells.find(c=>c.cellId===cell.cellId).value,current.value)
     await ev(r=>window.videoTool.undoStoryboardCommand(r),{commandId:randomUUID(),bookId,targetCommandId:saved.request.commandId})
     assert.deepEqual((await get()).cells.find(c=>c.cellId===cell.cellId).draft,current.draft)
     await ev(r=>window.videoTool.redoStoryboardCommand(r),{commandId:randomUUID(),bookId,targetCommandId:saved.request.commandId})
     assert.equal((await get()).cells.find(c=>c.cellId===cell.cellId).draft.prompt,'未采用草稿，不应触发模型。')
     return{evidence:'Real trusted IPC, document history and independent adopted value'}
   })
   await check('duplicate-trash-restore',async()=>{
     const copy=await ev(r=>window.videoTool.duplicateStoryboardBook(r),{commandId:randomUUID(),bookId,title:'隔离复制'})
     assert.notEqual(copy.book.bookId,bookId);assert(copy.cells.every(c=>c.cellId!==cell.cellId))
     const trashed=await ev(r=>window.videoTool.trashStoryboardBook(r),{commandId:randomUUID(),bookId:copy.book.bookId,expectedRevision:copy.book.revision,restore:false});assert(trashed.deletedAt)
     const restored=await ev(r=>window.videoTool.trashStoryboardBook(r),{commandId:randomUUID(),bookId:copy.book.bookId,expectedRevision:trashed.revision,restore:true});assert(!restored.deletedAt)
     return{evidence:'Real trusted IPC; recoverable recycle only'}
   })
   await check('missing-model-generation-diagnostic',async()=>{
     const target={bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId},before=await get()
     await assert.rejects(()=>ev(target=>window.videoTool.previewStoryboardCellGeneration(target),target),error=>error?.code==='storyboard_model_required')
     assert.deepEqual(await get(),before)
     assert.equal(fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').trim():'','')
     return{evidence:'Real Main returns exact missing-model diagnostic without modifying document or contacting transport'}
   })
   await check('custom-column-identity-and-view-independence',async()=>{
     const before=await get(),column={title:'Custom original',kind:'text',binding:{kind:'record_only'},options:[]}
     await apply({kind:'insertColumn',column},{structureRevision:before.book.structureRevision})
     const inserted=await get(),created=inserted.columns.find(c=>c.title===column.title),valueCell=inserted.cells.find(c=>c.columnId===created.columnId&&c.rowId===cell.rowId)
     await apply({kind:'setCellValue',cellId:valueCell.cellId,value:{kind:'text',text:'Stable custom record'}},{cells:[{cellId:valueCell.cellId,expectedValueRevision:valueCell.valueRevision}]})
     await apply({kind:'updateColumn',columnId:created.columnId,column:{...column,title:'Renamed custom record'},preserveIncompatible:true},{structureRevision:(await get()).book.structureRevision})
     const renamed=await get();assert.deepEqual(renamed.columns.find(c=>c.columnId===created.columnId).binding,column.binding)
     assert.equal(renamed.cells.find(c=>c.cellId===valueCell.cellId).value.text,'Stable custom record')
     const shot=await ev(r=>window.videoTool.previewStoryboardShot(r),{bookId,rowId:cell.rowId})
     const hostId='isolated-acceptance-view',preferences=await ev(r=>window.videoTool.getStoryboardViewPreferences(r),{bookId,hostId})
     await ev(r=>window.videoTool.saveStoryboardViewPreferences(r),{bookId,hostId,preferences:{...preferences,columns:renamed.columns.slice().reverse().map((c,i)=>({columnId:c.columnId,width:180+i,hidden:i===0})),search:'not a matching row',sort:'shot_descending'}})
     assert.deepEqual(await get(),renamed)
     const after=await ev(r=>window.videoTool.previewStoryboardShot(r),{bookId,rowId:cell.rowId})
     assert.equal(after.semanticHash,shot.semanticHash);assert.equal(after.prompt,shot.prompt)
     await ev(r=>window.videoTool.saveStoryboardViewPreferences(r),{bookId,hostId,preferences})
     return{evidence:'Real IPC custom column rename retains column/cell IDs, value and semantic binding; separate host order/width/hide/filter/sort does not change shot payload'}
   })
   await check('batch-atomicity-and-undo',async()=>{
     const before=await get(),other=before.cells.find(c=>c.cellId!==cell.cellId&&before.columns.some(col=>col.columnId===c.columnId&&col.kind==='text'))
     assert(other)
     const values=[{cellId:cell.cellId,value:{kind:'text',text:'Batch first'}},{cellId:other.cellId,value:{kind:'text',text:'Batch second'}}]
     const invalidId=randomUUID(),guards={cells:values.map(entry=>({cellId:entry.cellId,expectedValueRevision:before.cells.find(c=>c.cellId===entry.cellId).valueRevision}))}
     await assert.rejects(()=>apply({kind:'batchSetValues',values:[values[0],{...values[1],cellId:invalidId}]},{cells:[guards.cells[0],{cellId:invalidId,expectedValueRevision:0}]}))
     assert.deepEqual(await get(),before)
     const accepted=await apply({kind:'batchSetValues',values},guards)
     const changed=await get();for(const entry of values)assert.deepEqual(changed.cells.find(c=>c.cellId===entry.cellId).value,entry.value)
     await ev(r=>window.videoTool.undoStoryboardCommand(r),{commandId:randomUUID(),bookId,targetCommandId:accepted.request.commandId})
     const undone=await get();for(const entry of values)assert.deepEqual(undone.cells.find(c=>c.cellId===entry.cellId).value,before.cells.find(c=>c.cellId===entry.cellId).value)
     return{evidence:'Semantic IPC batch rejects invalid stable ID atomically and successful two-cell edit undoes as one command; not native clipboard evidence'}
   })
   const editorContext={ev,check,get,apply,wait,click,capture,bookId,result,config,window,delay}
   if(config.extendedEditor)await require('./storyboardEditorApplicationCases.cjs').runEditorCases(editorContext)
   const models=await ev(async()=>{
     const api=window.videoTool, definitions=await api.listProviderInstallationDefinitions(),registryFingerprint=definitions.registryFingerprint
     const openai=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'openai-compatible',connectionKind:'official',url:'https://api.openai.com/v1',apiKey:'test-provider-chain-synthetic-storyboard',displayName:'Synthetic storyboard'})
     const preview=await api.previewProviderModels({providerInstallationId:openai.id}), imageCandidate=preview.items.find(item=>item.upstreamModel==='gpt-image-2')
     if(!imageCandidate)throw Error('Missing reviewed image fixture')
     const added=await api.addSelectedProviderModels({registryFingerprint,providerInstallationId:openai.id,previewToken:preview.previewToken,selectedModelIds:[imageCandidate.id]})
     const definition=definitions.definitions.find(item=>item.id==='openai-compatible'),templates=definition?.manualTemplates?.filter(item=>item.mediaKind==='text')??[]
     const template=templates.find(item=>/chat/i.test(item.id))??templates[0]
     if(!template)throw Error('No public explicit text template: '+JSON.stringify(definition))
     const text=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:openai.id,upstreamModel:'Fixture/Future-Text-2026',templateId:template.id})
     const minimax=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'minimax',connectionKind:'official',connectionScope:'minimax.speech',url:'https://api.minimax.cn/v1',apiKey:'test-provider-chain-synthetic-storyboard',displayName:'Synthetic storyboard speech'})
     const audio=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:minimax.id,upstreamModel:'speech-2.8-hd'})
     return{text,image:added.models[0],audio,templateId:template.id}
   })
   result.syntheticConfiguration={modelIds:Object.fromEntries(Object.entries(models).filter(([key])=>key!=='templateId').map(([key,value])=>[key,value.id])),textTemplate:models.templateId,evidence:'Semantic production model-management IPC; synthetic keys with intercepted transport only'}
   const requests=()=>fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[]
   assert.equal(requests().filter(r=>r.method==='POST').length,0,'Setup and editing must not generate')
   for(const kind of ['text','image','audio']) await check('native-'+kind+'-generation-and-adoption',async()=>{
     document=await get()
     const column=document.columns.find(col=>col.kind===kind),current=document.cells.find(c=>c.columnId===column.columnId&&c.rowId===document.rows[0].rowId)
     const target={bookId,rowId:current.rowId,columnId:current.columnId,cellId:current.cellId}
     const prompt='Synthetic '+kind+' paper bird generation.'
     await apply({kind:'saveCellDraft',cellId:current.cellId,draft:{modelConfigId:models[kind].id,prompt,parameters:kind==='image'?{aspectRatio:'1:1',resolution:'2k',quality:'high',outputFormat:'png',count:1}:kind==='audio'?{speed:1.2,pitch:0}:{maxTokens:128},...(kind==='audio'?{mode:'speech'}:{}),contextSelections:kind==='text'?[]:[cell.cellId],mediaSelections:[]}},{cells:[{cellId:current.cellId,expectedDraftRevision:current.draftRevision}]})
     const preview=await ev(target=>window.videoTool.previewStoryboardCellGeneration(target),target)
     assert(!preview.diagnostics.some(row=>row.severity==='error'),JSON.stringify(preview))
     const beforePosts=requests().filter(r=>r.method==='POST').length
     const columnIndex=document.columns.filter(col=>!col.deletedAt).findIndex(col=>col.columnId===column.columnId)
     await click('.storyboard-grid [role="row"] .storyboard-grid-cell:nth-child('+(columnIndex+2)+') button')
     await wait(()=>ev(()=>Boolean(document.querySelector('.storyboard-cell-composer'))),'cell composer')
     await click('.storyboard-cell-composer button.primary-button','^生成$|^Generate$')
     const generation=await wait(async()=>{const views=await ev(target=>window.videoTool.listStoryboardCellGenerations(target),target),latest=views[0];if(!latest)return null;const v=await ev(request=>window.videoTool.getStoryboardGeneration(request),{commandId:latest.commandId,target});if(v&&['failed','cancelled','submission_unknown','materialization_pending'].includes(v.state))throw Error(JSON.stringify(v));return v?.state==='succeeded'&&v.versionIds.length?v:null},kind+' generation and candidate materialization')
     assert.equal(requests().filter(r=>r.method==='POST').length,beforePosts+1)
     const post=requests().filter(r=>r.method==='POST').at(-1),body=post.nativeBody
     assert.equal(body.model,models[kind].upstreamModel);assert(!JSON.stringify(body).includes('未采用草稿'))
     if(kind==='text'){assert.equal(post.path,'/v1/chat/completions');assert.equal(body.messages.at(-1).content,prompt);assert.equal(body.max_completion_tokens,128)}
     if(kind==='image'){assert.equal(post.path,'/v1/images/generations');assert(body.prompt.includes('Synthetic generated paper bird.'));assert(body.prompt.includes(prompt));assert.equal(body.size,'1920x1920');assert.equal(body.quality,'high');assert.equal(body.output_format,'png');assert.equal(body.n,1)}
     if(kind==='audio'){assert.equal(post.path,'/v1/t2a_v2');assert(body.text.includes('Synthetic generated paper bird.'));assert(body.text.includes(prompt));assert.equal(body.voice_setting.speed,1.2);assert.equal(body.voice_setting.pitch,0)}
     assert(generation.versionIds.length)
     const ownerDocument=await get(),foreignCell=ownerDocument.cells.find(c=>c.cellId!==current.cellId&&c.rowId===current.rowId)
     assert(foreignCell)
     const wrongTarget={bookId,rowId:foreignCell.rowId,columnId:foreignCell.columnId,cellId:foreignCell.cellId}
     let leaked
     try{leaked=await ev(request=>window.videoTool.getStoryboardGeneration(request),{commandId:generation.commandId,target:wrongTarget})}catch{leaked=undefined}
     assert.equal(leaked,undefined,'Wrong-cell query cannot expose the original run')
     await assert.rejects(()=>ev(request=>window.videoTool.cancelStoryboardGeneration(request),{commandId:generation.commandId,target:wrongTarget}))
     await assert.rejects(()=>apply({kind:'adoptCellVersion',cellId:foreignCell.cellId,versionId:generation.versionIds[0]},{cells:[{cellId:foreignCell.cellId,expectedValueRevision:foreignCell.valueRevision}]}))
     assert.deepEqual(await get(),ownerDocument)
     assert.equal((await ev(request=>window.videoTool.getStoryboardGeneration(request),{commandId:generation.commandId,target})).runId,generation.runId)
     assert.equal(requests().filter(r=>r.method==='POST').length,beforePosts+1)
     const versions=await ev(target=>window.videoTool.listStoryboardCellVersions(target),target),generated=versions.find(v=>v.versionId===generation.versionIds[0]);assert(generated)
     if(kind==='text'){assert.equal(generated.text,'Synthetic generated paper bird.');assert.deepEqual((await get()).cells.find(c=>c.cellId===current.cellId).value,current.value)}
     else{assert.equal(generated.mediaSource.mediaKind,kind);assert.equal(generated.mediaSource.availability,'available')}
     await capture(kind+'-generated')
     await click('.storyboard-version button','采用此版本|Adopt version|已采用|^Adopted$')
     const adopted=await wait(async()=>{const c=(await get()).cells.find(c=>c.cellId===current.cellId);if(kind==='text')return c.value.kind==='text'&&c.value.text===generated.text?c:null;return c.value.slots?.some(s=>s.selectedVersionId===generated.versionId)?c:null},'explicit adopted content')
     const adoptedVersions=await ev(target=>window.videoTool.listStoryboardCellVersions(target),target),wrapper=adoptedVersions.find(v=>v.versionId===adopted.currentValueVersionId)
     assert(wrapper);assert.equal(wrapper.cellId,generated.cellId);assert.equal(wrapper.sourceRunId,generated.sourceRunId);assert.equal(wrapper.frozenInputId,generated.frozenInputId);assert.deepEqual(wrapper.value,adopted.value)
     if(kind==='text'){assert.notEqual(wrapper.versionId,generated.versionId);assert.equal(wrapper.origin,'restore')}
     assert.equal(requests().filter(r=>r.method==='POST').length,beforePosts+1,'Adoption never resubmits generation')
     await click('.storyboard-cell-composer header button')
     return{evidence:'Native Generate and adoption buttons, real preload/Main/Host/adapter/managed materialization; synthetic intercepted HTTP only',runId:generation.runId,commandId:generation.commandId,versionId:generated.versionId}
   })
   await check('real-shot-to-canvas-link-and-preview',async()=>{
     document=await get()
     const title='Synthetic storyboard target',workspace=await ev(async title=>{const state=await window.videoTool.createWorkspaceItem({kind:'canvas',title});const item=state.workspaceItems.find(item=>item.title===title);return{item,workflow:await window.videoTool.getWorkflowForCanvasItem(item.id)}},title)
     const request={commandId:randomUUID(),bookId,workspaceItemId:workspace.item.id,expectedGraphRevision:workspace.workflow.revision,rowIds:[document.rows[0].rowId],createVideoNodes:true}
     const added=await ev(request=>window.videoTool.addStoryboardToCanvas(request),request)
     assert.deepEqual(await ev(request=>window.videoTool.addStoryboardToCanvas(request),request),added);assert.equal(added.createdVideoNodeIds.length,1)
     const target={workflowId:added.workflowId,nodeId:added.createdVideoNodeIds[0]},preview=await ev(target=>window.videoTool.previewCanvasStoryboardInput(target),target)
     assert(preview.prompt.includes('Synthetic generated paper bird.'));assert(!preview.prompt.includes('未采用草稿'));assert(preview.references.some(ref=>ref.source.mediaKind==='image'))
     const graph=await ev(id=>window.videoTool.getWorkflowForCanvasItem(id),workspace.item.id)
     assert(graph.nodes.some(node=>node.id===added.nodeId&&node.type==='storyboard_source'));assert(graph.edges.some(edge=>edge.sourceNodeId===added.nodeId&&edge.targetNodeId===target.nodeId))
     assert.equal(requests().filter(r=>r.method==='POST').length,3,'Canvas attachment and preview never generate')
     const videoModel=await ev(async()=>{
       const api=window.videoTool,{registryFingerprint}=await api.listProviderInstallationDefinitions()
       const installation=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'bailian',connectionKind:'official',connectionScope:'bailian.video',url:'https://dashscope.aliyuncs.com/api/v1',apiKey:'test-provider-chain-synthetic-storyboard',displayName:'Synthetic storyboard video'})
       const model=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:installation.id,upstreamModel:'wan2.6-i2v'})
       const settings=await api.getSettings()
       await api.saveObjectStorageConfig({...settings.objectStorage,enabled:true,vendor:'aliyun-oss',authMode:'long_term_key',accessKeyId:'test-provider-chain-synthetic-access',accessKeySecret:'test-provider-chain-synthetic-secret',region:'cn-beijing',bucket:'synthetic',publicDomain:'https://storage.provider-chain.invalid',generatePublicUrl:true,autoCreateSeedanceAsset:false,autoPollAssetActive:false})
       return model
     })
     document=await get()
     const imageCell=document.cells.find(c=>c.rowId===document.rows[0].rowId&&document.columns.some(col=>col.columnId===c.columnId&&col.kind==='image'))
     assert.equal(imageCell.value.slots.length,1)
     await apply({kind:'setCellValue',cellId:imageCell.cellId,value:{kind:'media',slots:imageCell.value.slots.map(slot=>({...slot,role:'first_frame',includedInVideoInput:true}))}},{cells:[{cellId:imageCell.cellId,expectedValueRevision:imageCell.valueRevision}]})
     document=await get()
     await apply({kind:'setDefaults',defaults:{...document.book.defaults,configuration:{modelConfigId:videoModel.id,mode:'first_frame',aspectRatio:'adaptive',resolution:'720p',durationSeconds:5,generateAudio:false,seed:0}},globalContext:document.book.globalContext},{defaultsRevision:document.book.defaultsRevision})
     const ready=await ev(target=>window.videoTool.previewCanvasStoryboardInput(target),target)
     assert.equal(ready.state,'ready',JSON.stringify(ready.diagnostics));assert.equal(ready.references.length,1);assert.equal(ready.references[0].role,'first_frame')
     assert.equal(requests().filter(r=>r.method==='POST').length,3);assert.equal(requests().filter(r=>r.method==='PUT').length,0)
     const identity={...target,expectedWorkflowRevision:graph.revision},preflight=await ev(identity=>window.videoTool.preflightCanvasNodeGeneration(identity),identity)
     assert.equal(preflight.ok,true,JSON.stringify(preflight));assert.equal(requests().filter(r=>r.method==='POST').length,3)
     const start={commandId:randomUUID(),...identity}
     const accepted=await ev(request=>window.videoTool.startCanvasNodeGeneration(request),start)
     const final=await wait(async()=>{const v=await ev(target=>window.videoTool.getVideoGenerationNodeView(target),target),run=v.runs.find(run=>run.id===accepted.id);if(run&&['failed','cancelled','submission_unknown','interrupted'].includes(run.status))throw Error(JSON.stringify(run));return run?.status==='succeeded'&&v.artifacts.some(a=>a.runId===run.id&&a.availability==='available')?{run,artifacts:v.artifacts}:null},'Canvas shot actual video materialization')
     assert.equal((await ev(request=>window.videoTool.startCanvasNodeGeneration(request),start)).id,accepted.id)
     const post=requests().filter(r=>r.method==='POST'&&r.host==='dashscope.aliyuncs.com')
     assert.equal(post.length,1);assert.equal(post[0].path,'/api/v1/services/aigc/video-generation/video-synthesis')
     assert.equal(post[0].nativeBody.model,'wan2.6-i2v');assert.equal(post[0].nativeBody.input.prompt,ready.prompt)
     assert.equal(new URL(post[0].nativeBody.input.img_url).hostname,'storage.provider-chain.invalid')
     assert.deepEqual(post[0].nativeBody.parameters,{duration:5,seed:0,watermark:false,resolution:'720P'})
     assert.deepEqual(final.run.owner,{kind:'canvas',workspaceItemId:workspace.item.id,...target})
     assert.equal(final.run.graphSnapshot.storyboard.bookId,bookId);assert.equal(final.run.graphSnapshot.storyboard.rowId,document.rows[0].rowId)
     assert.equal(final.run.graphSnapshot.references[0].contentHash,config.syntheticMedia.imageSha256);assert.equal(final.run.graphSnapshot.references[0].role,'first_frame')
     assert(final.artifacts.some(a=>a.runId===accepted.id&&a.contentIdentity==='sha256:'+config.syntheticMedia.videoSha256))
     assert.equal(requests().filter(r=>r.method==='POST').length,4)
     return{evidence:'Real trusted IPC, Canvas journal/live shot/compiler/Host/native adapter/MP4 materialization; semantic start IPC, synthetic local storage and HTTP only',workflowId:added.workflowId,workspaceItemId:workspace.item.id,sourceNodeId:added.nodeId,videoNodeId:target.nodeId,state:ready.state,runId:accepted.id}
   })
   if(config.extendedCompiler)await require('./storyboardCompilerApplicationCases.cjs')({...editorContext,requests})
   if(config.extendedCanvas)await require('./storyboardCanvasApplicationCases.cjs')({ev,check,get,apply,wait,requests,bookId,result,config})
   if(config.extendedCanvas)await require('./storyboardCanvasExtendedApplicationCases.cjs')({...editorContext,requests})
   if(config.extendedMedia)await require('./storyboardMediaExtendedApplicationCases.cjs').runMediaCases({...editorContext,requests,models})
   if(config.extendedEditor)await require('./storyboardClipboardApplicationCases.cjs')(editorContext)
   const editorViewPreferences=config.extendedEditor?await require('./storyboardEditorApplicationCases.cjs').prepareViewPersistence(editorContext):undefined
   let importedBookId
   await check('native-package-ipc-roundtrip-and-cancel',async()=>{
     cancelDialog=true;assert.equal(await ev(r=>window.videoTool.exportStoryboardPackage(r),{commandId:randomUUID(),bookId,includeHistory:true}),undefined);assert(!fs.existsSync(packagePath));cancelDialog=false
     assert.deepEqual(await ev(r=>window.videoTool.exportStoryboardPackage(r),{commandId:randomUUID(),bookId,includeHistory:true}),{exported:true});assert(fs.statSync(packagePath).size>0)
     const request={commandId:randomUUID()}, imported=await ev(r=>window.videoTool.importStoryboardPackage(r),request);assert(imported.bookIds.length);importedBookId=imported.bookIds[0];assert.notEqual(importedBookId,bookId)
     assert.deepEqual(await ev(r=>window.videoTool.importStoryboardPackage(r),request),imported)
     const copy=await ev(id=>window.videoTool.getStoryboardBook(id),importedBookId);assert.equal(copy.rows.length,(await get()).rows.length)
     return{evidence:'Real package service/ZIP/SQLite via trusted IPC; native dialogs stubbed',bytes:fs.statSync(packagePath).size}
   })
   document=await get();fs.writeFileSync(statePath,JSON.stringify({bookId,document,replayCommand,importedBookId,...(result.extendedCompilerState?{extendedCompilerState:result.extendedCompilerState}:{}),...(result.extendedCanvasState?{extendedCanvasState:result.extendedCanvasState}:{}),...(editorViewPreferences?{editorViewPreferences}:{})},null,2))
   await capture('before-restart')
 }
 assert.equal(result.network.length,0)
 const recorded=fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[]
 assert(recorded.every(request=>request.matched===true));assert.equal(recorded.filter(request=>request.method==='POST').length,config.phase==='current'?((config.extendedCanvas?6:4)+(config.extendedMedia?4:0)+(config.extendedCompiler?1:0)):0)
 done()
}).catch(done)
setTimeout(()=>done(Error('Storyboard application acceptance deadline exceeded')),config.extendedMedia?600000:config.extendedEditor?360000:240000)
import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done)
