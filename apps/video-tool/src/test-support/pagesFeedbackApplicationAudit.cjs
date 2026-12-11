'use strict'
// Isolated production Main/Preload/Renderer navigation. No product API is replaced.
const {app,BrowserWindow,session}=require('electron'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const inside=(root,file)=>{const p=path.relative(root,file);return p&&!path.isAbsolute(p)&&p!=='..'&&!p.startsWith('..'+path.sep)};
if(!inside(path.join(config.root,'tmp'),config.profile)||!inside(path.join(config.root,'output'),config.output)||app.getPath('userData')!==config.profile)throw Error('Unsafe isolated profile');
app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp');
const result={kind:'actual-production-main-preload-renderer-pages',checks:[],network:[]};let finished=false,win,zoom=1;
const done=error=>{if(finished)return;finished=true;result.status=error?'Failed':'Passed';if(error)result.error=String(error.stack||error);fs.writeFileSync(path.join(config.output,'result.json'),JSON.stringify(result,null,2));app.exit(error?1:0)};
process.on('uncaughtException',done);process.on('unhandledRejection',done);require('node:diagnostics_channel').channel('undici:request:create').subscribe(()=>done(Error('Unexpected actual network request')));
const wait=async(fn,label)=>{const start=Date.now();while(Date.now()-start<25000){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,80))}throw Error('Timeout '+label)};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_request,reply)=>{result.network.push('renderer');reply({cancel:true})});
 win=await wait(()=>BrowserWindow.getAllWindows().find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading()),'window');win.setSize(1280,800);win.webContents.setBackgroundThrottling(false);
 const ev=(fn,...args)=>win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`,true);
 const paint=()=>ev(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const capture=async name=>{await paint();fs.writeFileSync(path.join(config.output,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const click=async(selector,text)=>{const p=await wait(()=>ev((selector,text)=>{const e=[...document.querySelectorAll(selector)].find(e=>e.getClientRects().length&&!e.disabled&&(!text||e.textContent.trim()===text||e.getAttribute('aria-label')===text));if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;return{x,y}},selector,text),'click '+selector+' '+text);for(const type of ['mouseDown','mouseUp'])win.webContents.sendInputEvent({type,x:Math.round(p.x*zoom),y:Math.round(p.y*zoom),button:'left',clickCount:1});await paint()};
 const key=async keyCode=>{for(const type of ['keyDown','keyUp'])win.webContents.sendInputEvent({type,keyCode});await paint()};
 const fill=async(selector,value)=>ev((selector,value)=>{const e=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));e.focus()},selector,value);
 const dismiss=async()=>{while(await ev(()=>!!document.querySelector('.notification-dismiss')))await click('.notification-dismiss')};
 await wait(()=>ev(()=>!!window.videoTool&&!!document.querySelector('.new-task-button')),'App ready');
 await ev(()=>window.videoTool.createFolder('验收文件夹'));
 await new Promise(r=>{win.webContents.once('did-finish-load',r);win.webContents.reload()});await wait(()=>ev(()=>!!document.querySelector('.new-task-button')),'reload');
 for(const kind of ['chat','canvas']){
  await click('.new-task-button');await wait(()=>ev(()=>!!document.querySelector('.new-task-dialog')),'dialog');
  const compact=await ev(()=>{const d=document.querySelector('.new-task-dialog');return d.textContent.includes('新建任务')&&d.textContent.includes('任务名称')&&d.textContent.includes('任务类型')&&!d.querySelector('.eyebrow')&&!d.querySelector('[aria-describedby]')});if(!compact)throw Error('Wrong creation copy');
  await fill('.new-task-dialog input:not([type=radio])','验收'+kind);
  await ev(()=>{const e=document.querySelector('.new-task-dialog input:not([type=radio])');e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));for(const key of ['Enter','Escape'])e.dispatchEvent(new KeyboardEvent('keydown',{key,isComposing:true,bubbles:true,cancelable:true}));e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))});
  if(!await ev(()=>!!document.querySelector('.new-task-dialog')))throw Error('IME closed dialog');
  await click('.workspace-kind-card[data-kind='+kind+']');await click('.new-task-dialog .select-menu-button');await click('.select-menu-option','验收文件夹');await key('Escape');
  await capture('new-task-'+kind+'-dark');await click('.new-task-dialog button','创建');await wait(()=>ev(()=>!document.querySelector('.new-task-dialog')),'created');await dismiss();
  const stored=await ev(kind=>window.videoTool.getSessionState().then(s=>s.workspaceItems.find(i=>i.title==='验收'+kind)),kind);if(!stored||stored.kind!==kind||!stored.folderId)throw Error('Stored task mismatch');result.checks.push('U03-'+kind+'-UI-to-Main-persisted');
 }
 await click('.new-task-button');await key('Escape');await wait(()=>ev(()=>document.activeElement===document.querySelector('.new-task-button')),'focus return');result.checks.push('U04-IME-and-Escape-focus-return');
 await ev(()=>window.videoTool.createWorkbenchText({operationId:'pages-text',title:'真实原件验收',content:'通过正式 Main 保存的本地素材。',format:'plain',folderId:null}));
 await click('.nav-list button','素材库');await wait(()=>ev(()=>!!document.querySelector('.library-card')),'stored library content');
 for(const source of ['local','cloud','portrait']){await click('[data-library-tab='+source+']');await paint();await capture('library-'+source+'-dark');if(await ev(()=>{const r=document.querySelector('.workbench-library');return r.scrollWidth>r.clientWidth+1}))throw Error('Library horizontal overflow')};result.checks.push('U01-U02-three-library-sources');
 await click('.nav-list button','模板库');await wait(()=>ev(()=>!!document.querySelector('.templates-header')),'templates');await capture('templates-page-dark');
 await click('.workspace-item-select','验收chat');await wait(()=>ev(()=>!!document.querySelector('.template-text-trigger')),'Chat composer');await click('.template-text-trigger');await wait(()=>ev(()=>!!document.querySelector('.template-picker-dialog')),'picker');
 const picker=await ev(()=>{const d=document.querySelector('.workbench-templates[data-template-mode=picker]'),s=getComputedStyle(d.querySelector('.templates-body'));return {gap:s.gap,padding:s.padding}});if(picker.padding!=='0px')throw Error('Page partition leaked into picker');await capture('templates-picker-dark');await key('Escape');result.checks.push('U02-production-Chat-template-picker');
 await click('.topbar-select button[data-value]');await click('.select-menu-option[data-value=light]');await dismiss();
 await click('.topbar-select button[aria-label="选择界面语言"]');await click('.select-menu-option[data-value=en]');await dismiss();
 win.webContents.setZoomFactor(1.5);zoom=1.5;await click('.new-task-button');await wait(()=>ev(()=>!!document.querySelector('.new-task-dialog')),'English dialog');await capture('new-task-en-light-150');const text=await ev(()=>document.querySelector('.new-task-dialog').textContent);if(!text.includes('Task name')||!text.includes('Task type'))throw Error('English copy');await key('Escape');
 await click('.nav-list button','Assets');await wait(()=>ev(()=>!!document.querySelector('.workbench-library')),'Assets');await capture('library-light-150');await click('.nav-list button','Templates');await wait(()=>ev(()=>!!document.querySelector('.templates-header')),'Templates');await capture('templates-light-150');result.checks.push('X01-light-English-1280x800-150pct');
 win.webContents.setZoomFactor(1);zoom=1;await new Promise(r=>{win.webContents.once('did-finish-load',r);win.webContents.reload()});await wait(()=>ev(()=>!!window.videoTool&&!!document.querySelector('.nav-list')),'restart');const state=await ev(()=>window.videoTool.getSessionState());if(state.workspaceItems.filter(i=>i.title==='验收chat'||i.title==='验收canvas').length!==2)throw Error('Created tasks lost after restart');result.checks.push('U03-durable-reload');if(result.network.length)throw Error('Unexpected network');done();
}).catch(async error=>{if(win&&!win.isDestroyed()){try{result.dom=await win.webContents.executeJavaScript('document.body.innerText');fs.writeFileSync(path.join(config.output,'failure.png'),(await win.webContents.capturePage()).toPNG())}catch{}}done(error)});
setTimeout(()=>done(Error('Pages audit timeout')),150000).unref();import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done);
