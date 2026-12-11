'use strict'
// Production Main + preload + renderer, an isolated user profile, no API replacement.
const {app,BrowserWindow,session}=require('electron'); const fs=require('node:fs'),path=require('node:path'); const {pathToFileURL}=require('node:url');
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const within=(r,p)=>{const v=path.relative(r,p);return !path.isAbsolute(v)&&v!=='..'&&!v.startsWith('..'+path.sep)};
if(!within(path.join(config.root,'tmp'),config.profile)||!within(path.join(config.root,'output'),config.output)||app.getPath('userData')!==config.profile)throw Error('Unsafe profile');
app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp');
let finished=false,window;const checks=[],captures=[],errors=[],network=[];const result={focusChecks:[],kind:'production-application-offline',phase:config.phase,checks,captures,errors,network,profile:config.profile};
function done(error){if(finished)return;if(!error&&config.phase!=='baseline'&&config.phase!=='source-baseline'&&result.focusChecks.some(c=>c.status==='Failed'))error=Error('Container background changed under focus');finished=true;result.ok=!error;if(error)result.error=String(error.stack||error);fs.writeFileSync(path.join(config.output,config.phase+'-result.json'),JSON.stringify(result,null,2));if(error)app.exit(1);else app.quit()}
process.on('uncaughtException',done);process.on('unhandledRejection',done);
require('node:diagnostics_channel').channel('undici:request:create').subscribe(m=>{network.push({source:'main',method:m.request?.method});done(Error('Unexpected network'))});
const wait=async(fn,label)=>{const start=Date.now();for(;;){const v=await fn();if(v)return v;if(Date.now()-start>18000)throw Error('Timed out '+label);await new Promise(r=>setTimeout(r,50))}};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(d,cb)=>{network.push({source:'renderer',method:d.method});cb({cancel:true})});

 window=await wait(()=>BrowserWindow.getAllWindows().find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading()),'Main window');
 window.webContents.setBackgroundThrottling(false);
 window.webContents.on('console-message',(_e,level,message)=>{if(level>=2)errors.push(String(message).slice(0,1500))});
 const ev=(fn,...args)=>window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`,true);
 const install=()=>ev(async()=>{
  const wait=async(fn,label)=>{const start=Date.now();for(;;){const v=await fn();if(v)return v;if(Date.now()-start>16000)throw Error(label+'\n'+document.body.innerText.slice(0,1800));await new Promise(r=>setTimeout(r,40))}};
  const visible=e=>e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const all=(s)=>[...document.querySelectorAll(s)].filter(visible);
  const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const button=(text,scope='body')=>all(scope+' button').find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text);
  const inspect=()=>{
    const violations=[];
    const sources=(element)=>{const result=[];const visit=rules=>{for(const rule of rules){if(rule.selectorText){try{if(element.matches(rule.selectorText)&&/border|outline|shadow/.test(rule.style.cssText))result.push({selector:rule.selectorText,style:rule.style.cssText,stylesheet:rule.parentStyleSheet?.href})}catch{}}else if(rule.cssRules)visit(rule.cssRules)}};for(const sheet of document.styleSheets){try{visit(sheet.cssRules)}catch{}}return result.slice(-12)};
    for(const e of all('body *')){
      if(e.closest('svg')||e instanceof SVGElement)continue;
      const check=(style,pseudo)=>{if(pseudo&&['none','normal',''].includes(style.content))return;
        const lines=['Top','Right','Bottom','Left'].filter(side=>parseFloat(style['border'+side+'Width'])>0&& !['none','hidden'].includes(style['border'+side+'Style'])&&style['border'+side+'Color']!=='rgba(0, 0, 0, 0)');
        const outline=parseFloat(style.outlineWidth)>0&&!['none','hidden'].includes(style.outlineStyle)&&style.outlineColor!=='rgba(0, 0, 0, 0)';
        const hard=style.boxShadow!=='none'&&(style.boxShadow.includes('inset')||/0px 0px 0px/.test(style.boxShadow));
        if(lines.length||outline||hard)violations.push({tag:e.tagName,class:e.className,pseudo,lines,outline:style.outline,shadow:style.boxShadow,sources:sources(e)});
      };check(getComputedStyle(e),'');check(getComputedStyle(e,'::before'),'::before');check(getComputedStyle(e,'::after'),'::after');
    }
    const active=document.activeElement,cs=getComputedStyle(active);
    return {violations,focus:{tag:active.tagName,class:active.className,visible:active.matches(':focus-visible'),background:cs.backgroundColor,color:cs.color,outline:cs.outline,sources:sources(active)}};
  };
  window.__visual={wait,visible,all,paint,button,inspect};await wait(()=>window.videoTool&&all('.nav-list button').length===4&&!all('.loading-pane[aria-busy=true]').length,'App ready');
 });
 await install();
 const reload=async()=>{await new Promise(r=>{window.webContents.once('did-finish-load',r);window.webContents.reload()});await install()};
 const click=async(text,scope='body')=>ev(async(text,scope)=>{const b=await window.__visual.wait(()=>window.__visual.button(text,scope),'button '+text);if(b.disabled)throw Error('Disabled '+text);b.click();await window.__visual.paint()},text,scope);
 const selector=async(s)=>ev(async s=>{const b=await window.__visual.wait(()=>window.__visual.all(s)[0],s);b.click();await window.__visual.paint()},s);
 const input=async(s,value)=>ev(async(s,value)=>{const e=await window.__visual.wait(()=>window.__visual.all(s)[0],s);e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));await window.__visual.paint()},s,value);
 const capture=async(name)=>{await ev(()=>new Promise(r=>setTimeout(r,180)));const meta=await ev(()=>({visual:window.__visual.inspect(),theme:document.documentElement.dataset.theme,lang:document.documentElement.lang,viewport:[innerWidth,innerHeight],scrollWidth:document.documentElement.scrollWidth,nativeBusinessControls:document.querySelectorAll('select,input[type=date]').length,selectedOptions:window.__visual.all('.select-menu-option[aria-selected=true]').map(e=>({focusVisible:e.matches(':focus-visible'),border:getComputedStyle(e).borderWidth,outline:getComputedStyle(e).outline,shadow:getComputedStyle(e).boxShadow,background:getComputedStyle(e).backgroundColor})),menus:window.__visual.all('.popover-surface').map(e=>({role:e.getAttribute('role'),label:e.getAttribute('aria-label'),rect:e.getBoundingClientRect().toJSON(),background:getComputedStyle(e).backgroundColor}))}));const filename=config.phase+'-'+name+'.png';fs.writeFileSync(path.join(config.output,filename),(await window.webContents.capturePage()).toPNG());captures.push({file:filename,zoom:window.webContents.getZoomFactor(),...meta});console.log('CAPTURE '+name);if(meta.nativeBusinessControls)throw Error('Native business control '+name);if(meta.scrollWidth>meta.viewport[0]+1)throw Error('Window horizontal overflow '+name);for(const m of meta.menus){if(m.rect.left<0||m.rect.right>meta.viewport[0]+1||m.rect.top<0||m.rect.bottom>meta.viewport[1]+1)throw Error('Menu outside viewport '+name)}};
 const stableFocus=async(label,selector,target=selector)=>{
 const inspect=()=>ev((s)=>{const e=window.__visual.all(s)[0];if(!e)throw Error('Missing '+s);const cs=getComputedStyle(e);const sources=[];const visit=rules=>{for(const rule of rules){if(rule.selectorText){try{if(e.matches(rule.selectorText)&&/background|color/.test(rule.style.cssText))sources.push({selector:rule.selectorText,style:rule.style.cssText,stylesheet:rule.parentStyleSheet?.href})}catch{}}else if(rule.cssRules)visit(rule.cssRules)}};for(const sheet of document.styleSheets){try{visit(sheet.cssRules)}catch{}}return {tag:e.tagName,class:e.className,background:cs.backgroundColor,color:cs.color,focusVisible:e.matches(':focus-visible'),activeElement:{tag:document.activeElement.tagName,class:document.activeElement.className,focusVisible:document.activeElement.matches(':focus-visible')},sources:sources.slice(-15)}},selector);
 await ev(()=>document.activeElement.blur());await ev(()=>new Promise(r=>setTimeout(r,240)));const before=await inspect();
 window.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'});
 await ev(s=>window.__visual.all(s)[0].focus({preventScroll:true}),target);await ev(()=>new Promise(r=>setTimeout(r,220)));const after=await inspect();result.focusChecks.push({label,selector,target,before,after,status:before.background===after.background?'Passed':'Failed'});await capture(label+'-focus');
};
 const esc=async()=>{window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await ev(()=>window.__visual.paint())};
 const theme=async(value)=>{await selector('.topbar-select button[data-value]');await selector(`.select-menu-option[data-value="${value}"]`);await esc()};
 const language=async(value)=>{await selector('.topbar-select:nth-of-type(2) button[data-value]');await selector(`.select-menu-option[data-value="${value}"]`);await esc()};
 window.setSize(1266,813);window.webContents.setZoomFactor(1);
 const pause=()=>ev(()=>new Promise(r=>setTimeout(r,250)));
 const mouse=async s=>{const p=await ev(s=>{const e=window.__visual.all(s)[0];if(!e)throw Error('Missing mouse target '+s);e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}},s);const zoom=window.webContents.getZoomFactor();for(const type of ['mouseMove','mouseDown','mouseUp'])window.webContents.sendInputEvent({type,x:Math.round(p.x*zoom),y:Math.round(p.y*zoom),button:'left',clickCount:1});await pause()};
 const key=async keyCode=>{for(const type of ['keyDown','keyUp'])window.webContents.sendInputEvent({type,keyCode});await pause()};
 const count=s=>ev(s=>window.__visual.all(s).length,s);
 const selected=async(s,label)=>{await ev(()=>new Promise(r=>setTimeout(r,180)));const state=await ev(s=>{const e=window.__visual.all(s)[0];if(!e)throw Error('Missing selected '+s);const probe=document.createElement('i');probe.style.background=e.matches(':hover,:focus-visible')?'var(--selection-hover-bg)':'var(--selection-bg)';probe.style.color='var(--selection-fg)';document.body.append(probe);const cs=getComputedStyle(e),ps=getComputedStyle(probe);const plain=document.createElement('i');plain.style.background='var(--selection-bg)';document.body.append(plain);const selectedBase=getComputedStyle(plain).backgroundColor;plain.remove();const out={selectedBase,actual:{background:cs.backgroundColor,color:cs.color},expected:{background:ps.backgroundColor,color:ps.color},focusVisible:e.matches(':focus-visible'),selected:e.getAttribute('aria-selected')||e.getAttribute('aria-pressed'),activeElement:document.activeElement.className};probe.remove();return out},s);result[label]=state;if(state.actual.background!==state.expected.background&&state.actual.background!==state.selectedBase){(result.selectionFailures??=[]).push(label);}const rgb=state.actual.background.match(/[\d.]+/g).map(Number);if(rgb[1]<=rgb[0]||rgb[1]<=rgb[2]){(result.selectionFailures??=[]).push(label+'-not-green');}checks.push(label)};

 const mediaKind=config.mediaKind||'image',extension=mediaKind==='image'?'png':mediaKind==='video'?'mp4':'wav',mime=mediaKind==='image'?'image/png':mediaKind==='video'?'video/mp4':'audio/wav';
 const expectedFile=path.join(config.output,'expected-workflow.json');
 const workflow=()=>ev(async()=>{const state=await window.videoTool.getSessionState();const item=state.workspaceItems.find(i=>i.title==='Material transaction audit');if(!item)throw Error('Missing audit canvas');return window.videoTool.getWorkflowForCanvasItem(item.id)});
 if(config.phase==='restart'){
  await ev(()=>window.__visual.wait(()=>window.__visual.all('.workflow-node').length===1,'restarted node'));
  const expected=JSON.parse(fs.readFileSync(expectedFile,'utf8')),actual=await workflow();
  if(JSON.stringify(actual.nodes)!==JSON.stringify(expected.nodes)||JSON.stringify(actual.edges)!==JSON.stringify(expected.edges))throw Error('Restart changed material graph');
  if(actual.nodes[0].materialOrigin?.node.data.prompt!=='Durable unexecuted draft')throw Error('Restart lost pre-conversion draft');
  if(await ev(()=>Boolean(window.__visual.button('继续使用当前画板'))))throw Error('Saved conversion left a recovery draft');await capture('restart-material-and-draft');checks.push('cross-process-node-asset-origin-and-connections');done();return;
 }
 await click('新建项目');await input('.new-task-dialog input:not([type=radio])','Material transaction audit');await selector('.workspace-kind-card[data-kind=canvas]');await click('创建','.new-task-dialog');await pause();
 const p=await ev(()=>{const r=document.querySelector('.canvas-stage').getBoundingClientRect();return{x:Math.round(r.x+400),y:Math.round(r.y+250)}});
 for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,...p,button:'right',clickCount:1});await pause();await click(mediaKind==='image'?'图片节点':mediaKind==='video'?'视频节点':'音频节点','.canvas-context-menu');await pause();
 const initial=await workflow();if(initial.nodes.length!==1)throw Error('Fixture expected one image node');const nodeId=initial.nodes[0].id;
 await ev(async()=>{const state=await window.videoTool.getSessionState(),item=state.workspaceItems.find(i=>i.title==='Material transaction audit'),doc=await window.videoTool.getWorkflowForCanvasItem(item.id);await window.videoTool.saveWorkflow({workflow:{...doc,nodes:doc.nodes.map(n=>({...n,data:{...n.data,prompt:'Durable unexecuted draft'}}))},expectedRevision:doc.revision})});await reload();await pause();
 if(await ev(()=>Boolean(window.__visual.button('继续使用当前画板')))){await click('继续使用当前画板');await pause()}
 await wait(()=>ev(()=>window.__visual.all('.workflow-node').length===1),'restored Canvas node');const original=await workflow();result.original=original;
 const upload=async(color,name)=>{
  let bytes;
  if(mediaKind==='image')bytes=await require('sharp')({create:{width:320,height:320,channels:4,background:color}}).png().toBuffer();
  else if(mediaKind==='video'){
   const fixture=path.join(path.dirname(config.profile),name+'.mp4'),ffmpeg=require.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe');
   const result=require('node:child_process').spawnSync(ffmpeg,['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c='+ (name==='first'?'blue':'red') +':s=320x180:d=1','-pix_fmt','yuv420p','-n',fixture],{windowsHide:true,stdio:'ignore',timeout:15000});if(result.status!==0)throw Error('fixture video encoding failed');bytes=fs.readFileSync(fixture);
  }else{
   const count=22050;bytes=Buffer.alloc(44+count*2);bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(22050,24);bytes.writeUInt32LE(44100,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(count*2,40);for(let i=0;i<count;i++)bytes.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*(name==='first'?440:880)/22050)*3000),44+i*2);
  }
  let buttons=await count('.workflow-node-upload-trigger');if(!buttons){await mouse('.workflow-generator-preview');await pause()}
  await ev(()=>{for(const input of document.querySelectorAll('input[type=file]'))input.click=()=>{window.__materialInput=input}});
  await selector('.workflow-node-upload-trigger');await ev(()=>window.__visual.wait(()=>document.querySelector('.node-upload-menu'),'upload menu'));
  await selector('.node-upload-menu__action');
  await ev(async(base64,name,mime)=>{const input=window.__materialInput;if(!input)throw Error('No file dialog intent');const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));const transfer=new DataTransfer();transfer.items.add(new File([bytes],name,{type:mime}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));await window.__visual.paint()},bytes.toString('base64'),name+'.'+extension,mime);
 };
 await upload({r:35,g:135,b:75,alpha:1},'first');
 await wait(async()=>(await workflow()).nodes[0]?.type===mediaKind+'_asset','first conversion');await pause();
 const first=await workflow();result.first=first;
 if(mediaKind!=='image'){
  result.playback=await ev(async(kind)=>{const element=await window.__visual.wait(()=>document.querySelector('.workflow-node-thumbnail '+kind),'real media element');element.muted=true;if(kind==='video')document.querySelector('[data-canvas-video-control=play-pause]').click();else await element.play();await window.__visual.wait(()=>element.currentTime>0.1,'actual media playback');element.pause();return {duration:element.duration,currentTime:element.currentTime,source:element.currentSrc.split(':')[0],width:element.videoWidth,height:element.videoHeight}},mediaKind);if(!(result.playback.duration>0&&result.playback.currentTime>0))throw Error('Media did not decode/play');checks.push('controlled-'+mediaKind+'-decoded-and-played');
 }
if(first.nodes.length!==1||first.nodes[0].id!==nodeId||first.edges.length)throw Error('Conversion added nodes/edges');if(first.nodes[0].materialOrigin?.node.data.prompt!=='Durable unexecuted draft')throw Error('Conversion lost generation draft');
 if(await count('.workflow-handle.target'))throw Error('Asset retained input handle');if(await count('.workflow-handle.source')!==1)throw Error('Asset output endpoint count');if(await ev(()=>document.querySelector('.workflow-node-status')?.textContent==='未知'))throw Error('Imported asset catalogue was not refreshed');await capture('converted-asset');checks.push('real-upload-in-place-identity-draft-output-only');
 await upload({r:165,g:45,b:85,alpha:1},'second');await wait(async()=>(await workflow()).nodes[0]?.data.assetId!==first.nodes[0].data.assetId,'replacement');await pause();
 const second=await workflow();result.second=second;if(second.nodes.length!==1||second.nodes[0].id!==nodeId)throw Error('Replace changed identity');await capture('replaced-asset');
 await click('撤销','.canvas-toolbar');await wait(async()=>(await workflow()).nodes[0]?.data.assetId===first.nodes[0].data.assetId,'undo replacement');checks.push('undo-restores-first-original');
 await click('撤销','.canvas-toolbar');await wait(async()=>(await workflow()).nodes[0]?.type===mediaKind+'_generation','undo conversion');
 const restored=await workflow();if(restored.nodes[0].data.prompt!=='Durable unexecuted draft'||restored.nodes[0].id!==nodeId)throw Error('Undo lost generation identity/draft');await capture('undo-generation');checks.push('undo-restores-generation-and-draft');
 await click('重做','.canvas-toolbar');await wait(async()=>(await workflow()).nodes[0]?.data.assetId===first.nodes[0].data.assetId,'redo conversion');
 await click('重做','.canvas-toolbar');await wait(async()=>(await workflow()).nodes[0]?.data.assetId===second.nodes[0].data.assetId,'redo replacement');checks.push('redo-same-originals-without-upload');
 fs.writeFileSync(expectedFile,JSON.stringify(await workflow(),null,2));await capture('redo-final');if(network.length)throw Error('Unexpected network');done();
}).catch(done);
setTimeout(()=>done(Error('Audit timed out')),210000).unref();
import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done);

