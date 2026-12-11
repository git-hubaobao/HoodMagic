'use strict'
// Bounded Director/editor continuation on the original synthetic profile. No provider submission.
const {app,BrowserWindow,session,dialog}=require('electron')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url'),{randomUUID,createHash}=require('node:crypto'),{DatabaseSync}=require('node:sqlite'),{createRequire}=require('node:module')
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),sha=b=>createHash('sha256').update(b).digest('hex')
const inside=(parent,target)=>{const r=path.relative(parent,target);return r&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)}
assert(inside(path.join(config.root,'tmp/storyboard-application-acceptance'),config.profile));assert(inside(path.join(config.root,'output/storyboard-application-acceptance'),config.output));assert.equal(app.getPath('userData'),config.profile)
app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp')
const result={phase:config.phase,status:'Unrun',checks:[],uiActions:[],network:[],captures:[],gpuProcessEvents:[],renderingMode:'existing test-only d3d11-warp; native GPU unverified'}
const statePath=path.join(config.output,'restart-state.json'),packagePath=path.join(config.output,'storyboard-roundtrip.hoodstoryboard')
const persist=()=>fs.writeFileSync(path.join(config.output,config.phase+'-result.json'),JSON.stringify(result,null,2))
let window,finished=false,cancelDialog=false
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const done=error=>{if(finished)return;finished=true;if(error)result.error=String(error.stack||error);result.status=error||result.checks.some(c=>c.status==='Failed')?'Failed':'Passed';persist();app.exit(result.status==='Passed'?0:1)}
app.on('child-process-gone',(_event,details)=>{if(details.type==='GPU'){result.gpuProcessEvents.push(details);persist()}})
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
const check=async(id,fn)=>{const start=result.uiActions.length;try{const details=await fn();result.checks.push({id,status:'Passed',uiActionRange:[start,result.uiActions.length],...details});persist();return details}catch(error){result.checks.push({id,status:'Failed',error:String(error.stack||error)});result.failureDom=await ev(()=>({text:document.body.innerText.slice(-14000),activeElement:document.activeElement?.outerHTML})).catch(()=>undefined);await capture(id+'-failure').catch(()=>{});persist();throw error}}
const close=async()=>{if(await ev(()=>!!document.querySelector('.storyboard-cell-composer')))await click('.storyboard-cell-composer header button');if(await ev(()=>!!document.querySelector('.director-jobs-dialog')))await click('.director-jobs-dialog button','^关闭$|^Close$')}
const openBook=async bookId=>{
 await close();await click('.nav-list button','分镜|Storyboard')
 if(await ev(()=>!!document.querySelector('.storyboard-sheet')))await click('.storyboard-header button[aria-label="返回分镜列表"],.storyboard-header button[aria-label="Back to storyboards"]')
 await wait(()=>ev(()=>!!document.querySelector('.storyboard-books')),'catalog')
 const page=await ev(()=>window.videoTool.listStoryboardBooks({limit:100})),index=page.items.findIndex(b=>b.bookId===bookId);assert(index>=0)
 await wait(()=>ev(titles=>JSON.stringify([...document.querySelectorAll('.storyboard-book-open h2')].map(e=>e.textContent))===JSON.stringify(titles),page.items.map(b=>b.title)),'exact ordered catalog')
 await click('.storyboard-book:nth-child('+(index+1)+') .storyboard-book-open');await wait(()=>ev(()=>!!document.querySelector('.storyboard-sheet')),'native selected book')
}
const mediaSnapshot=db=>JSON.parse(JSON.stringify(Object.fromEntries(['generation_runs','artifacts'].map(table=>[table,db.prepare('SELECT * FROM '+table+' ORDER BY id').all()]))))
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(detail,callback)=>{result.network.push({method:detail.method,url:detail.url});callback({cancel:true})})
 window=await wait(()=>BrowserWindow.getAllWindows().find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading()),'main window')
 window.setSize(1440,1000);window.webContents.setBackgroundThrottling(false);window.show();window.restore();window.focus();await delay(400)
 await wait(()=>ev(()=>Boolean(window.videoTool&&document.querySelector('.nav-list'))),'real preload and renderer')
 result.gpuFeatureStatus=app.getGPUFeatureStatus();result.gpuInfo=await app.getGPUInfo('basic')
 const dataDirectory=path.join(config.profile,'video-tool'),db=new DatabaseSync(path.join(dataDirectory,'generation-storage','generation-runtime.sqlite'),{readOnly:true})
 const content=id=>{const row=db.prepare('SELECT content_hash,relative_path FROM workbench_managed_content WHERE id=?').get(id);assert(row);const bytes=fs.readFileSync(path.join(dataDirectory,'workbench',row.relative_path));assert.equal(sha(bytes),row.content_hash);return{hash:row.content_hash,bytes}}
 try{
  await check('prior-failed-export-is-terminal-and-unchanged',async()=>{
   const prior=(await ev(id=>window.videoTool.listDirectorExports(id),config.failedExport.sceneId)).find(e=>e.id===config.failedExport.id)
   assert.deepEqual(prior,config.failedExport);assert.equal(prior.state,'failed');assert.equal(sha(fs.readFileSync(config.priorRequestLog)),config.priorRequestSha256)
   return{exportId:prior.id,state:prior.state,completedFrames:prior.completedFrames,errorCode:prior.errorCode}
  })
  if(config.phase==='restart'){
   const expected=JSON.parse(fs.readFileSync(statePath,'utf8'))
   if(!config.directorOnly)await check('durable-document-and-command-replay',async()=>{
    const document=await ev(id=>window.videoTool.getStoryboardBook(id),expected.bookId);assert.deepEqual(document,expected.document)
    assert.deepEqual(await ev(r=>window.videoTool.applyStoryboardCommand(r),expected.replayCommand),expected.replayReceipt)
    assert.deepEqual(await ev(id=>window.videoTool.getStoryboardBook(id),expected.bookId),document)
    const imported=await ev(id=>window.videoTool.getStoryboardBook(id),expected.importedBookId);assert.equal(imported.rows.length,document.rows.length)
    assert.deepEqual(mediaSnapshot(db),expected.originalMediaState)
    return{bookId:expected.bookId,evidence:'Same profile reopened; exact SQLite-backed document, same-command replay, original generation/artifact records unchanged'}
   })
   if(expected.directorState)await check('director-fixed-exports-survive-restart',async()=>{
    const s=expected.directorState;assert.deepEqual(await ev(id=>window.videoTool.getDirectorScene(id),s.scene.id),s.scene)
    assert.deepEqual(await ev(id=>window.videoTool.listDirectorExports(id),s.scene.id),s.exports)
    assert.deepEqual(await ev(id=>window.videoTool.getStoryboardBook(id),s.bookId),s.document)
    for(const entry of s.exports)assert.equal(content(entry.contentId).hash,entry.id===s.originalExportId?s.originalSha256:s.newSha256)
    return{sceneId:s.scene.id,exports:s.exports.map(e=>e.id)}
   })
   if(config.directorOnly){
    assert(expected.directorState,'Director-only continuation requires completed exports');assert.deepEqual(mediaSnapshot(db),expected.originalMediaState);await capture('director-only-restart')
   }else{
    await click('.nav-list button','分镜|Storyboard');await wait(()=>ev(()=>!!document.querySelector('.storyboard-books')),'persisted catalog');await capture('reopened-catalog')
    await require('./storyboardEditorApplicationCases.cjs').verifyRestartView({ev,check,click,wait,expected,capture,window,result,delay})
   }
  }else{
   const page=await ev(()=>window.videoTool.listStoryboardBooks({limit:100})),originals=page.items.filter(b=>b.title==='隔离分镜验收 Synthetic shots'),mediaBooks=page.items.filter(b=>b.title==='Extended media acceptance')
   if(!config.directorOnly)assert.equal(originals.length,1);assert(originals.length>=1);assert.equal(mediaBooks.length,1)
   const bookId=originals[0].bookId,get=()=>ev(id=>window.videoTool.getStoryboardBook(id),bookId),originalMediaState=mediaSnapshot(db)
   const context={ev,check,click,wait,capture,window,result,config,delay,bookId,get}
   let directorState
   try{directorState=await check('native-director-export-fixed-source-and-navigation-isolation',async()=>{
    const directorTitle='Resumed Director '+path.basename(config.output),mediaBookId=mediaBooks[0].bookId
    const current=async()=>{const d=await ev(id=>window.videoTool.getStoryboardBook(id),mediaBookId),column=d.columns.find(c=>c.kind==='image'&&!c.deletedAt);return d.cells.find(c=>c.columnId===column.columnId&&c.rowId===d.rows[0].rowId)}
    const versions=cell=>ev(t=>window.videoTool.listStoryboardCellVersions(t),{bookId:cell.bookId,rowId:cell.rowId,columnId:cell.columnId,cellId:cell.cellId})
    const openCell=async()=>{await openBook(mediaBookId);const cell=await current();await click('[data-grid-address="'+cell.cellId+'"] button');await wait(()=>ev(()=>!!document.querySelector('.storyboard-cell-composer')),'native image cell');return cell}
    const fill=async(selector,text)=>{await click(selector);for(const type of ['keyDown','keyUp'])window.webContents.sendInputEvent({type,keyCode:'a',modifiers:['control']});await window.webContents.insertText(text);result.uiActions.push({type:'native-text',selector,value:text});await delay(80)}
    await click('.nav-list button','导演台|Director')
    if(await ev(()=>!!document.querySelector('.director-editor')))await click('.director-back')
    await click('.director-catalog-header button','新建场景|New scene');await wait(()=>ev(()=>document.querySelector('.director-editor')?.dataset.phase==='ready'),'real Director scene')
    await delay(500)
    if(await ev(()=>!!document.querySelector('.director-graphics-error')))await click('.director-graphics-error button','重试视口|Retry viewport')
    const graphics=await wait(()=>ev(()=>{const host=document.querySelector('.director-viewport');if(host?.dataset.graphicsState!=='ready')return null;const canvas=host.querySelector('canvas'),gl=canvas?.getContext('webgl2');return gl&&!gl.isContextLost()?{state:host.dataset.graphicsState,width:canvas.width,height:canvas.height,version:gl.getParameter(gl.VERSION),renderer:gl.getParameter(gl.RENDERER)}:null}),'live Director WebGL context after at most one native viewport retry')
    result.directorGraphics=graphics
    await fill('input[aria-label="场景名称"],input[aria-label="Scene title"]',directorTitle)
    const save=async()=>{await click('.director-header-tools button','^保存$|^Save$');await wait(()=>ev(()=>document.querySelector('.director-editor')?.dataset.dirty==='false'),'saved Director scene');return ev(async()=>window.videoTool.getDirectorScene(document.querySelector('.director-editor').dataset.sceneId))}
    let scene=await save()
    const exportImage=async()=>{
     const oldIds=(await ev(id=>window.videoTool.listDirectorExports(id),scene.id)).map(e=>e.id)
     await click('.director-export-menu > button');await click('[role="menuitem"]','当前关键帧|Current keyframe')
     const exported=await wait(async()=>{const jobs=await ev(id=>window.videoTool.listDirectorExports(id),scene.id),job=jobs.find(j=>!oldIds.includes(j.id));if(job&&['failed','cancelled','interrupted'].includes(job.state))throw Error(JSON.stringify(job));return job?.state==='completed'?job:null},'actual Director PNG export')
     const c=content(exported.contentId),req=createRequire(path.join(config.applicationRoot,'package.json')),image=req('sharp')(c.bytes),metadata=await image.metadata(),stats=await image.stats()
     assert.equal(metadata.width,exported.width);assert.equal(metadata.height,exported.height);assert(stats.channels.some(channel=>channel.min<channel.max),'Rendered image must not be uniform')
     const file=config.phase+'-director-export-'+(oldIds.length+1)+'.png';fs.writeFileSync(path.join(config.output,file),c.bytes,{flag:'wx'});result.captures.push(file)
     await click('.director-jobs-dialog button','^关闭$|^Close$');return exported
    }
    const first=await exportImage(),fixedHash=content(first.contentId).hash,savedScene=await ev(id=>window.videoTool.getDirectorScene(id),scene.id),beforeExports=await ev(id=>window.videoTool.listDirectorExports(id),scene.id)
    await capture('director-first-export');await openCell()
    await click('.storyboard-cell-composer button','从导演台选择|Choose Director export');await click('.storyboard-reference-options button',directorTitle)
    await wait(()=>ev(()=>!document.querySelector('.storyboard-reference-dialog')),'first Director attachment')
    const selected=(await versions(await current())).find(v=>v.mediaSource?.director?.exportId===first.id);assert(selected)
    assert((await current()).value.slots.some(s=>s.selectedVersionId===selected.versionId));assert.equal(selected.mediaSource.director.sceneRevision,first.sceneRevision);assert.equal(content(selected.mediaSource.contentId).hash,fixedHash)
    await close();await click('.nav-list button','导演台|Director');await wait(()=>ev(id=>document.querySelector('.director-editor')?.dataset.sceneId===id,scene.id),'restored Director scene selection')
    assert.deepEqual(await ev(id=>window.videoTool.getDirectorScene(id),scene.id),savedScene);assert.deepEqual(await ev(id=>window.videoTool.listDirectorExports(id),scene.id),beforeExports)
    await click('.director-palette button','球体|Sphere');scene=await save();assert(scene.revision>first.sceneRevision)
    const preserved=(await versions(await current())).find(v=>v.versionId===selected.versionId);assert.deepEqual(preserved.mediaSource,selected.mediaSource);assert.equal(content(preserved.mediaSource.contentId).hash,fixedHash)
    const second=await exportImage();assert.notEqual(second.id,first.id);assert(second.sceneRevision>first.sceneRevision)
    await openCell();await click('.storyboard-cell-composer button','从导演台选择|Choose Director export');await click('.storyboard-reference-options button','r'+second.sceneRevision+' ')
    await wait(()=>ev(()=>!document.querySelector('.storyboard-reference-dialog')),'explicit new Director export adoption')
    const next=(await versions(await current())).find(v=>v.mediaSource?.director?.exportId===second.id);assert(next);assert((await current()).value.slots.some(s=>s.selectedVersionId===next.versionId))
    assert.equal(content(selected.mediaSource.contentId).hash,fixedHash)
    await capture('director-explicit-new-export');await close()
    return{evidence:'Native Director create/save/two local PNG exports, exact fixed source hashes/revisions, native navigation and explicit second adoption; no provider submission',scene:await ev(id=>window.videoTool.getDirectorScene(id),scene.id),exports:await ev(id=>window.videoTool.listDirectorExports(id),scene.id),bookId:mediaBookId,document:await ev(id=>window.videoTool.getStoryboardBook(id),mediaBookId),originalExportId:first.id,originalSha256:fixedHash,newSha256:content(second.contentId).hash}
   })}catch(error){result.directorContinuationError=String(error);await close()}
   if(config.directorOnly){
    assert(directorState,'Director-only continuation did not complete');assert.deepEqual(mediaSnapshot(db),originalMediaState)
    fs.writeFileSync(statePath,JSON.stringify({originalMediaState,directorState},null,2),{flag:'wx'});await capture('director-only-before-restart')
   }else{
   await openBook(bookId)
   await require('./storyboardClipboardApplicationCases.cjs')(context)
   const editorViewPreferences=await require('./storyboardEditorApplicationCases.cjs').prepareViewPersistence(context)
   let replayCommand,replayReceipt,importedBookId
   await check('same-value-command-replay-checkpoint',async()=>{
    const before=await get(),cell=before.cells.find(c=>c.value.kind==='text');assert(cell)
    replayCommand={commandId:randomUUID(),clientId:'isolated-resume-replay',bookId,guard:{cells:[{cellId:cell.cellId,expectedValueRevision:cell.valueRevision}]},operation:{kind:'setCellValue',cellId:cell.cellId,value:cell.value}}
    replayReceipt=await ev(r=>window.videoTool.applyStoryboardCommand(r),replayCommand);const after=await get()
    assert.deepEqual(await ev(r=>window.videoTool.applyStoryboardCommand(r),replayCommand),replayReceipt);assert.deepEqual(await get(),after)
    assert.deepEqual(after.cells.map(c=>c.value),before.cells.map(c=>c.value));return{commandId:replayCommand.commandId,evidence:'New explicit same-value command checkpoint, then exact idempotent replay; not claiming original earlier replay command'}
   })
   await check('native-package-ipc-roundtrip-and-cancel',async()=>{
    cancelDialog=true;assert.equal(await ev(r=>window.videoTool.exportStoryboardPackage(r),{commandId:randomUUID(),bookId,includeHistory:true}),undefined);assert(!fs.existsSync(packagePath));cancelDialog=false
    assert.deepEqual(await ev(r=>window.videoTool.exportStoryboardPackage(r),{commandId:randomUUID(),bookId,includeHistory:true}),{exported:true});assert(fs.statSync(packagePath).size>0)
    const request={commandId:randomUUID()},imported=await ev(r=>window.videoTool.importStoryboardPackage(r),request);assert(imported.bookIds.length);importedBookId=imported.bookIds[0];assert.notEqual(importedBookId,bookId)
    assert.deepEqual(await ev(r=>window.videoTool.importStoryboardPackage(r),request),imported)
    assert.equal((await ev(id=>window.videoTool.getStoryboardBook(id),importedBookId)).rows.length,(await get()).rows.length)
    return{evidence:'Real package service/ZIP/SQLite via trusted IPC; dialogs stubbed',bytes:fs.statSync(packagePath).size}
   })
   assert.deepEqual(mediaSnapshot(db),originalMediaState)
   fs.writeFileSync(statePath,JSON.stringify({bookId,document:await get(),replayCommand,replayReceipt,importedBookId,editorViewPreferences,originalMediaState,directorState},null,2),{flag:'wx'})
   await capture('before-restart')
   }
  }
  assert.equal(sha(fs.readFileSync(config.priorRequestLog)),config.priorRequestSha256)
  assert.equal(result.network.length,0);assert.equal(fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').trim():'','')
 }finally{db.close()}
 done()
}).catch(done)
setTimeout(()=>done(Error('Finite storyboard continuation deadline exceeded')),240000)
import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done)
