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


 const title='Canvas picking production audit';
 result.definitions=await ev(()=>window.videoTool.listProviderInstallationDefinitions());
 const configured=await ev(async()=>{const api=window.videoTool,definitions=await api.listProviderInstallationDefinitions();const installation=await api.upsertProviderInstallation({registryFingerprint:definitions.registryFingerprint,providerDefinitionId:'openai-compatible',url:'https://example.invalid/v1',apiKey:'test-offline-audit-not-a-real-key',displayName:'Offline picking fixture'});const model=await api.addManagedProviderModel({registryFingerprint:definitions.registryFingerprint,providerInstallationId:installation.id,upstreamModel:'gpt-image-2'});await api.setDefaultManagedProviderModel({registryFingerprint:definitions.registryFingerprint,mediaKind:'image',modelConfigId:model.id});return {model,models:await api.listProviderRuntimeCatalog()}});result.configuration=configured;
 await reload();await pause();
 await click('新建项目');await input('.new-task-dialog input:not([type=radio])',title);await selector('.workspace-kind-card[data-kind=canvas]');await click('创建','.new-task-dialog');await pause();
 for(const offset of [100,400,730]){const p=await ev(offset=>{const r=document.querySelector('.canvas-stage').getBoundingClientRect();return{x:Math.round(r.x+offset),y:Math.round(r.y+170)}},offset);for(const type of ['mouseDown','mouseUp'])window.webContents.sendInputEvent({type,...p,button:'right',clickCount:1});await pause();await click('图片节点','.canvas-context-menu');await pause()}
 const workflow=()=>ev(async(title)=>{const state=await window.videoTool.getSessionState();const item=state.workspaceItems.find(i=>i.title===title);if(!item)throw Error('Missing canvas');return window.videoTool.getWorkflowForCanvasItem(item.id)},title);
 const initial=await workflow();if(initial.nodes.length!==3)throw Error('Expected three existing nodes');const [a,b,target]=initial.nodes;
 for(const [node,color] of [[a,'green'],[b,'red']]){
  const bytes=await require('sharp')({create:{width:512,height:512,channels:4,background:color}}).png().toBuffer();
  await ev(async(title,nodeId,base64)=>{const api=window.videoTool,state=await api.getSessionState(),item=state.workspaceItems.find(i=>i.title===title);const upload=await api.uploadLocalAssetFile({targetLibrary:'local',assetType:'Image',name:nodeId+'.png',fileName:nodeId+'.png',mimeType:'image/png',bytes:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)).buffer});if(!upload.asset)throw Error('Local asset upload failed');const doc=await api.getWorkflowForCanvasItem(item.id);const bound=await api.bindAndAdoptCanvasAsset({commandId:'canvas-material:pick-fixture-'+nodeId,workflowId:doc.id,nodeId,expectedWorkflowRevision:doc.revision,assetId:upload.asset.id});if(!bound.ok)throw Error('Asset bind failed '+bound.code)},title,node.id,bytes.toString('base64'));
 }
 await reload();await pause();await selector('.react-flow__controls-fitview');await pause();
 const targetSelector='.react-flow__node[data-id="'+target.id+'"]';
 await mouse(targetSelector+' .workflow-generator-preview');await pause();
 await wait(()=>ev(()=>Boolean(document.querySelector('.canvas-composer-pick-materials__add'))),'composer add');
 result.before=await workflow();await capture('before-picking');
 await mouse('.canvas-composer-pick-materials__add');await wait(()=>ev(()=>Boolean(document.querySelector('.canvas-node-picking__bar'))),'picking banner');await capture('green-picking');
 const sourceSelector=id=>'.react-flow__node[data-id="'+id+'"] .workflow-node-thumbnail';
 await mouse(sourceSelector(a.id));await wait(async()=>(await workflow()).edges.length===1,'first Main edge');
 await mouse(sourceSelector(b.id));await wait(async()=>(await workflow()).edges.length===2,'second Main edge');
 const picked=await workflow();result.picked=picked;
 if(picked.nodes.length!==3||picked.edges.some((edge,i)=>edge.targetNodeId!==target.id||edge.binding?.mode!=='asset'||edge.binding.assetId!==picked.nodes.find(n=>n.id===[a.id,b.id][i]).data.assetId))throw Error('Main fixed identities/order incorrect');
 await mouse(sourceSelector(a.id));await pause();if((await workflow()).edges.length!==2)throw Error('Duplicate source created extra edge');
 await esc();await wait(()=>ev(()=>!document.querySelector('.canvas-node-picking__bar')),'exit picking');
 if(await ev(()=>document.querySelector('.composer-material-stack__trigger')?.getAttribute('aria-label'))!=='浏览 2 项输入素材')throw Error('Stack did not show two sources');await capture('two-fixed-references');checks.push('native-pick-main-fixed-edges-order-stack-dedupe');
 await mouse('.composer-material-stack__trigger');await wait(()=>ev(()=>document.querySelectorAll('.canvas-composer-reference-remove').length===2),'expanded two references');await capture('horizontal-references');
 await mouse('.canvas-composer-reference-remove');await wait(async()=>(await workflow()).edges.length===1,'remove reference');if((await workflow()).nodes.length!==3)throw Error('Remove deleted source node');await esc();checks.push('remove-reference-keeps-source-nodes');
 await click('撤销','.canvas-toolbar');await wait(async()=>(await workflow()).edges.length===2,'undo removal');
 await click('撤销','.canvas-toolbar');await wait(async()=>(await workflow()).edges.length===1,'undo second pick');
 await click('重做','.canvas-toolbar');await wait(async()=>(await workflow()).edges.length===2,'redo second pick');
 const final=await workflow();if(final.nodes.length!==3||JSON.stringify(final.edges)!==JSON.stringify(picked.edges))throw Error('Undo redo changed exact references');result.final=final;checks.push('undo-redo-exact-bindings');await capture('final-fixed-edges');if(network.length)throw Error('Unexpected network');done();
}).catch(done);
setTimeout(()=>done(Error('Audit timed out')),210000).unref();
import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done);

