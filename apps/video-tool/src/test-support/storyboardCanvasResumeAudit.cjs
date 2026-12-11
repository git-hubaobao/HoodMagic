'use strict'
// Opt-in same-profile diagnostic, not a substitute for a matching-source acceptance run.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto'),{createRequire}=require('node:module'),{pathToFileURL}=require('node:url')
const inside=(parent,target)=>{const r=path.relative(parent,target);return r&&r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)}
const sha=x=>createHash('sha256').update(x).digest('hex')
const files=directory=>{const result={};const walk=d=>{for(const entry of fs.readdirSync(d,{withFileTypes:true})){assert(!entry.isSymbolicLink());const p=path.join(d,entry.name);if(entry.isDirectory())walk(p);else if(entry.isFile())result[path.relative(directory,p)]=sha(fs.readFileSync(p))}};walk(directory);return result}
if(!process.versions.electron){
 const cp=require('node:child_process'),root=path.resolve(__dirname,'../../../..'),applicationRoot=path.join(root,'apps/video-tool')
 const args=process.argv.slice(2);assert(args.includes('--run')&&args.length===3,'Use --run --run-id=run-... --label=...')
 const runId=args.find(x=>x.startsWith('--run-id='))?.slice(9),label=args.find(x=>x.startsWith('--label='))?.slice(8)
 assert(/^run-[A-Za-z0-9]+$/.test(runId));assert(/^[A-Za-z0-9-]+$/.test(label))
 const temporary=path.join(root,'tmp/storyboard-application-acceptance',runId),priorPath=path.join(temporary,'current.json'),prior=JSON.parse(fs.readFileSync(priorPath,'utf8'))
 assert.equal(prior.root,root);assert.equal(prior.applicationRoot,applicationRoot);assert.equal(prior.profile,path.join(temporary,'profile'))
 assert(inside(path.join(root,'tmp'),prior.profile));assert(inside(path.join(root,'output'),prior.output))
 const expectedPath=path.join(prior.output,'current-result.json'),expected=JSON.parse(fs.readFileSync(expectedPath,'utf8'))
 assert(expected.extendedCanvasState&&expected.checks.find(c=>c.id==='canvas-deleted-active-target-not-resurrected-by-late-result')?.status==='Passed')
 const output=path.join(prior.output,'resume-'+label);assert(!fs.existsSync(output),'Use a new label; never replay an uncertain launch')
 fs.mkdirSync(output);const requestLog=path.join(output,'requests.ndjson'),fixture=path.join(temporary,'resume-'+label+'-transport.json'),configPath=path.join(temporary,'resume-'+label+'.json')
 const priorFixture=JSON.parse(fs.readFileSync(path.join(temporary,'current-transport.json'),'utf8'))
 fs.writeFileSync(fixture,JSON.stringify({localObjectStorage:true,captureNativeRequests:true,logPath:requestLog,routes:priorFixture.routes.filter(r=>r.method==='GET')}))
 const builtBefore=files(path.join(applicationRoot,'out'))
 fs.writeFileSync(configPath,JSON.stringify({...prior,output,requestLog,expectedPath,builtBefore,label}))
 const env={...process.env,HOODMAGIC_PROVIDER_CHAIN_FIXTURE:fixture};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL
 const req=createRequire(path.join(applicationRoot,'package.json'))
 const child=cp.spawnSync(req('electron'),[__filename,configPath,'--user-data-dir='+prior.profile,'--provider-chain-test'],{cwd:root,env,windowsHide:true,timeout:220000,encoding:'utf8',maxBuffer:4*1024*1024})
 fs.writeFileSync(path.join(output,'process.log'),(child.stdout||'')+(child.stderr||''))
 const builtAfter=files(path.join(applicationRoot,'out'));assert.deepEqual(builtAfter,builtBefore)
 console.log(JSON.stringify({output,exitCode:child.status,error:child.error?.message,builtUnchanged:true}))
 process.exitCode=child.status===0?0:1
}else{
 const {app,BrowserWindow,session,dialog,ipcMain}=require('electron')
 const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),expected=JSON.parse(fs.readFileSync(config.expectedPath,'utf8')).extendedCanvasState
 assert(inside(path.join(config.root,'tmp'),config.profile));assert(inside(path.join(config.root,'output'),config.output));assert.equal(app.getPath('userData'),config.profile)
 app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp')
 const helper=require('./storyboardCanvasExtendedApplicationCases.cjs')
 const expectedTargetIds=expected.graph.nodes.filter(node=>node.type==='video_generation'&&expected.graph.edges.some(edge=>edge.targetNodeId===node.id&&edge.targetHandle==='shotInput')).map(node=>node.id)
 assert.equal(new Set(expectedTargetIds).size,expectedTargetIds.length);assert(expectedTargetIds.length>=expected.rowIds.length)
 const result={kind:'same-profile-no-generation-diagnostic',label:config.label,status:'Running',startedAt:new Date().toISOString(),workflowId:expected.workflowId,workspaceItemId:expected.workspaceItemId,builtFiles:config.builtBefore,expectedBackgroundTargetIds:expectedTargetIds,preflightObservations:[],timings:{},ipc:{},dialogs:[],uiActions:[],network:[],checks:[]}
 let window,phase='startup',finished=false,finishing=false,active=0,maxActive=0
 const delay=ms=>new Promise(r=>setTimeout(r,ms)),persist=()=>fs.writeFileSync(path.join(config.output,'result.json'),JSON.stringify(result,null,2))
 const requests=()=>fs.existsSync(config.requestLog)?fs.readFileSync(config.requestLog,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
 const originalHandle=ipcMain.handle.bind(ipcMain)
 ipcMain.handle=(channel,listener)=>originalHandle(channel,async(...args)=>{
   const began=Date.now(),key=phase+'|'+channel,s=result.ipc[key]??={started:0,completed:0,failed:0,totalMs:0,maxMs:0,active:0,maxActive:0};s.started++;s.active++;s.maxActive=Math.max(s.maxActive,s.active);active++;maxActive=Math.max(maxActive,active)
   const request=args[1],observation=channel==='video-tool:canvas-node-generation-preflight'&&request?.workflowId===expected.workflowId?{phase,nodeId:request.nodeId,expectedWorkflowRevision:request.expectedWorkflowRevision,startedAt:new Date(began).toISOString(),settled:false}:undefined
   if(observation)result.preflightObservations.push(observation)
   try{
     if(/(?:generation[-:]start|startStoryboardCellGeneration|createVideoTask)/.test(channel)){result.blockedGenerationChannel=channel;throw Error('Resume audit forbids generation')}
     const value=await listener(...args)
     if(observation){observation.outcome=value?.ok===true?'ready':value?.ok===false?'blocked':'invalid-response';observation.workflowRevision=value?.workflowRevision;observation.diagnosticCodes=value?.diagnostics?.map(d=>d.code)}
     return value
   }catch(e){s.failed++;if(observation){observation.outcome='rejected';observation.errorName=e?.name;observation.errorCode=e?.code}throw e}
   finally{s.completed++;s.active--;active--;const ms=Date.now()-began;s.totalMs+=ms;s.maxMs=Math.max(s.maxMs,ms);if(observation){observation.settled=true;observation.durationMs=ms}}
 })
 dialog.showMessageBox=async(...args)=>{
   const options=args.at(-1),entry={phase,title:options.title,type:options.type,message:options.message,detail:options.detail,buttons:options.buttons,defaultId:options.defaultId,cancelId:options.cancelId}
   result.dialogs.push(entry);persist()
   const index=options.cancelId??0;assert(/Stay|Cancel|继续编辑|取消/i.test(options.buttons?.[index]||''),'Only explicit Stay/cancel may be selected')
   entry.response=index;return{response:index,checkboxChecked:false}
 }
 dialog.showSaveDialog=async()=>({canceled:true});dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]})
 const ev=(fn,...args)=>window.webContents.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')',true)
 const capture=async name=>{fs.writeFileSync(path.join(config.output,name+'.png'),(await window.webContents.capturePage()).toPNG())}
 const done=async error=>{
   if(finished||finishing)return;finishing=true
   if(error){result.error=String(error.stack||error);if(window){await Promise.race([Promise.all([ev(()=>({text:document.body.innerText.slice(-14000),view:document.querySelector('.app-workspace')?.dataset.view,inert:Boolean(document.querySelector('.view-stage')?.inert),save:document.querySelector('.canvas-save-indicator')?.outerHTML,active:document.activeElement?.outerHTML})).then(x=>{result.failureDom=x}),capture('failure')]),delay(3000)]).catch(()=>{})}}
   result.requests=requests();result.postCount=result.requests.filter(r=>r.method==='POST').length;result.maxActiveIpc=maxActive;result.activeIpcAtExit=active;result.finishedAt=new Date().toISOString()
   const persisted=JSON.parse(fs.readFileSync(path.join(config.profile,'video-tool/workflows',expected.workflowId+'.json'),'utf8'))
   try{assert.deepEqual(persisted.nodes,expected.graph.nodes);assert.deepEqual(persisted.edges,expected.graph.edges);assert(!persisted.nodes.some(n=>n.id===expected.deletedTargetId));assert.equal(result.postCount,0);assert.equal(result.network.length,0);assert(!result.blockedGenerationChannel);result.persistedGraphUnchanged=true}catch(e){error??=e;result.error??=String(e.stack||e)}
   result.status=error?'Failed':'Passed';finished=true;persist();app.exit(error?1:0)
 }
 process.on('uncaughtException',done);process.on('unhandledRejection',done)
 require('node:diagnostics_channel').channel('undici:request:create').subscribe(()=>done(Error('Unexpected actual network request')))
 const wait=async(fn,label)=>{const start=Date.now();for(;;){const x=await fn();if(x)return x;if(Date.now()-start>45000)throw Error('Timed out: '+label);await delay(100)}}
 const view=async(name,selector)=>wait(async()=>{const state=await ev(helper.inspectNativeView,name,selector);result.lastView=state;return state.ready&&state},name+' visible and leave barrier settled')
 const click=async(selector,text)=>{
   const target=await wait(async()=>{
     const selected=await ev((selector,text)=>[...document.querySelectorAll(selector)].findIndex(e=>e.getBoundingClientRect().width&&!e.disabled&&(!text||new RegExp(text).test(e.textContent||e.getAttribute('aria-label')||''))),selector,text)
     if(selected<0)return
     await ev((selector,index)=>document.querySelectorAll(selector)[index].scrollIntoView({block:'nearest'}),selector,selected)
     // Inspect the intended visible element; never force hidden retained views.
     const p=await ev((selector,index)=>{const e=[...document.querySelectorAll(selector)][index],r=e.getBoundingClientRect(),style=getComputedStyle(e);if(e.closest('[hidden],[inert]')||style.visibility==='hidden'||style.pointerEvents==='none')return;const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);if(x<0||x>=innerWidth||y<0||y>=innerHeight||!e.contains(document.elementFromPoint(x,y)))return;return{x,y}},selector,selected)
     return p
   },'native click '+selector)
   window.webContents.sendInputEvent({type:'mouseMove',...target});await delay(60);for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,...target,button:'left',clickCount:1});result.uiActions.push({phase,selector,text,point:target});await delay(180)
 }
 const measure=async(name,fn)=>{phase=name;const start=Date.now();try{return await fn()}finally{result.timings[name]=Date.now()-start;persist()}}
 const validate=async()=>{
   const began=Date.now()
   const graph=await ev(id=>window.videoTool.getWorkflowForCanvasItem(id),expected.workspaceItemId);assert.equal(graph.id,expected.workflowId);assert.deepEqual(graph.nodes,expected.graph.nodes);assert.deepEqual(graph.edges,expected.graph.edges)
   const runView=await ev(target=>window.videoTool.getVideoGenerationNodeView(target),{workflowId:expected.workflowId,nodeId:expected.deletedTargetId})
   assert.equal(runView.runs.find(r=>r.id===expected.runId)?.status,'succeeded');assert(runView.artifacts.some(a=>a.runId===expected.runId&&a.availability==='available'))
   const bookId=graph.nodes.find(n=>n.id===expected.allSourceId).data.bookId,book=await ev(id=>window.videoTool.getStoryboardBook(id),bookId);assert.equal(book.rows.length,100)
   result.timings[phase+'AuthoritativeValidation']=Date.now()-began
   result.checks.push({phase,graphRevision:graph.revision,nodes:graph.nodes.length,edges:graph.edges.length,deletedTargetAbsent:!graph.nodes.some(n=>n.id===expected.deletedTargetId),completedRunAndArtifact:true,bookId});return book
 }
 const canvasVisible=async()=>{
   await view('workspace','.react-flow__node[data-id="'+expected.allSourceId+'"] .storyboard-source-node')
   const session=await ev(()=>window.videoTool.getSessionState());assert.equal(session.activeWorkspaceItem?.id,expected.workspaceItemId)
   const geometry=await ev(id=>{const node=document.querySelector('.react-flow__node[data-id="'+id+'"]');return[...node.querySelectorAll('.react-flow__handle[data-handleid^="shot:"]')].map(e=>({id:e.dataset.handleid,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height}))},expected.allSourceId)
   assert.equal(geometry.length,100);assert(geometry.every(r=>r.width>0&&r.height>0));result.handleCount=geometry.length
 }
 app.whenReady().then(async()=>{
   session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,callback)=>{result.network.push({method:details.method,url:details.url});callback({cancel:true})})
   await measure('startupVisibleCanvas',async()=>{
     window=await wait(()=>BrowserWindow.getAllWindows().find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading()),'main window')
     window.setSize(1440,1000);window.webContents.setBackgroundThrottling(false);window.show();window.restore();window.focus()
     await wait(()=>ev(()=>Boolean(window.videoTool&&document.querySelector('.nav-list'))),'production preload')
     if(await ev(()=>document.querySelector('.app-workspace')?.dataset.view)!=='workspace')await click('.nav-list button','工作台|Workbench')
     await canvasVisible()
   })
   const book=await validate();await capture('reopened-canvas')
   await measure('storyboardVisible',async()=>{
     await click('.nav-list button','分镜|Storyboard');await view('storyboard','.storyboard-sheet,.storyboard-workspace')
     if(!await ev(()=>Boolean(document.querySelector('.storyboard-sheet')))){
       const page=await ev(()=>window.videoTool.listStoryboardBooks({limit:100})),index=page.items.findIndex(b=>b.bookId===book.book.bookId);assert(index>=0);await click('.storyboard-book:nth-child('+(index+1)+') .storyboard-book-open')
     }
     await view('storyboard','.storyboard-sheet [data-grid-address='+JSON.stringify('row:'+expected.rowIds[0])+']')
   });await validate();await capture('storyboard')
   await measure('canvasReturnVisible',async()=>{await click('.nav-list button','工作台|Workbench');await canvasVisible()});await validate();await capture('returned-canvas')
   // Keep the same Canvas visibly active while measuring eventual coverage;
   // correct leave/unmount cancellation must never be mistaken for missed targets.
   // This drain is separate from the already recorded immediate navigation timings.
   await measure('allTargetBackgroundDiagnosticsSettled',async()=>{
     await canvasVisible()
     await wait(()=>{
       const latest=new Map(result.preflightObservations.filter(item=>item.settled&&item.expectedWorkflowRevision===expected.graph.revision).map(item=>[item.nodeId,item]))
       const settled=expectedTargetIds.map(id=>latest.get(id)).filter(Boolean)
       result.backgroundDrain={expectedTargetCount:expectedTargetIds.length,settledTargetCount:settled.length,ready:settled.filter(item=>item.outcome==='ready').length,blocked:settled.filter(item=>item.outcome==='blocked').length,rejected:settled.filter(item=>item.outcome==='rejected').length}
       return settled.length===expectedTargetIds.length
     },'every persisted storyboard target preflight settled')
     const latest=new Map(result.preflightObservations.filter(item=>item.settled&&item.expectedWorkflowRevision===expected.graph.revision).map(item=>[item.nodeId,item]))
     for(const id of expectedTargetIds){const item=latest.get(id);assert(['ready','blocked'].includes(item.outcome),'Target '+id+' did not return authoritative diagnostics: '+JSON.stringify(item));assert.equal(item.workflowRevision,expected.graph.revision)}
   })
   await validate()
   await measure('finalStoryboardVisible',async()=>{await click('.nav-list button','分镜|Storyboard');await view('storyboard','.storyboard-sheet,.storyboard-workspace')});await validate();await capture('final-storyboard')
   await done()
 }).catch(done)
 setInterval(()=>{if(!finished)persist()},5000).unref()
 setTimeout(()=>done(Error('No-generation resume deadline exceeded')),210000)
 import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done)
}
