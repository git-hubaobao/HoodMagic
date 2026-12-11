'use strict'
// Production Main + preload + renderer, an isolated user profile, no API replacement.
const {app,BrowserWindow,session}=require('electron'); const fs=require('node:fs'),path=require('node:path'); const {pathToFileURL}=require('node:url');
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const within=(r,p)=>{const v=path.relative(r,p);return !path.isAbsolute(v)&&v!=='..'&&!v.startsWith('..'+path.sep)};
if(!within(path.join(config.root,'tmp'),config.profile)||!within(path.join(config.root,'output'),config.output)||app.getPath('userData')!==config.profile)throw Error('Unsafe profile');
app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp');
let finished=false,window;const checks=[],captures=[],errors=[],network=[];const result={kind:'production-application-offline',phase:config.phase,checks,captures,errors,network,profile:config.profile};
function done(error){if(finished)return;finished=true;result.ok=!error;if(error)result.error=String(error.stack||error);fs.writeFileSync(path.join(config.output,config.phase+'-result.json'),JSON.stringify(result,null,2));app.exit(error?1:0)}
process.on('uncaughtException',done);process.on('unhandledRejection',done);
require('node:diagnostics_channel').channel('undici:request:create').subscribe(m=>{network.push({source:'main',method:m.request?.method});done(Error('Unexpected network'))});
const wait=async(fn,label)=>{const start=Date.now();for(;;){const v=await fn();if(v)return v;if(Date.now()-start>18000)throw Error('Timed out '+label);await new Promise(r=>setTimeout(r,50))}};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(d,cb)=>{network.push({source:'renderer',method:d.method});cb({cancel:true})});

 window=await wait(()=>BrowserWindow.getAllWindows().find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading()),'Main window');
 window.webContents.on('console-message',(_e,level,message)=>{if(level>=2)errors.push(String(message).slice(0,1500))});
 const ev=(fn,...args)=>window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`,true);
 const install=()=>ev(async()=>{
  const wait=async(fn,label)=>{const start=Date.now();for(;;){const v=await fn();if(v)return v;if(Date.now()-start>16000)throw Error(label+'\n'+document.body.innerText.slice(0,1800));await new Promise(r=>setTimeout(r,40))}};
  const visible=e=>e&&e.getClientRects().length>0&&!e.closest('[hidden],[inert]')&&getComputedStyle(e).visibility!=='hidden';
  const all=(s)=>[...document.querySelectorAll(s)].filter(visible);
  const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const button=(text,scope='body')=>all(scope+' button').find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text);
  window.__visual={wait,visible,all,paint,button};await wait(()=>window.videoTool&&all('.nav-list button').length===4&&!all('.loading-pane[aria-busy=true]').length,'App ready');
 });
 await install();
 const reload=async()=>{await new Promise(r=>{window.webContents.once('did-finish-load',r);window.webContents.reload()});await install()};
 const pointerClick=async(kind,value,scope='body')=>{
 const point=await ev(async(kind,value,scope)=>{
  const v=window.__visual;const e=await v.wait(()=>kind==='text'?v.button(value,scope):v.all(value)[0],kind+' '+value);
  if(e.disabled||e.closest('[inert]'))throw Error('Blocked target '+value);
  e.scrollIntoView({block:'nearest',inline:'nearest'});await v.paint();
  const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);
  if(!hit||!e.contains(hit))throw Error('Occluded target '+value+' by '+(hit?.className??'outside viewport'));
  return {x,y};
 },kind,value,scope);
 const zoom=window.webContents.getZoomFactor();
 for(const type of ['mouseMove','mouseDown','mouseUp'])window.webContents.sendInputEvent({type,x:Math.round(point.x*zoom),y:Math.round(point.y*zoom),button:'left',clickCount:1});
 await ev(()=>window.__visual.paint());
 };
 const click=(text,scope='body')=>pointerClick('text',text,scope);
 const selector=s=>pointerClick('selector',s);
 const input=async(s,value)=>ev(async(s,value)=>{const e=await window.__visual.wait(()=>window.__visual.all(s)[0],s);e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));await window.__visual.paint()},s,value);
 const capture=async(name)=>{await ev(()=>new Promise(r=>setTimeout(r,180)));await ev(name=>{const v=window.__visual;
 const selectors=name.startsWith('chat')?'.media-composer':name.startsWith('library')?'.workbench-library':name.startsWith('templates')?'.workbench-templates':name==='director-catalog'?'.director-workspace':name.startsWith('director-')?'.director-editor':name.startsWith('canvas')?'.canvas-workbench':name.startsWith('new-task')?'.new-task-dialog':name.startsWith('settings')?'.settings-modal':null;
 if(selectors&&!v.all(selectors).length)throw Error('Capture surface missing '+name+': '+selectors);
 if(/^(chat|library|templates|director|canvas)/.test(name)&&v.all('.modal-surface').length)throw Error('Modal occludes capture '+name);
 const expectedScrim=getComputedStyle(document.documentElement).getPropertyValue('--overlay-scrim').trim();
 const sample=document.createElement('div');sample.style.backgroundColor=expectedScrim;document.body.append(sample);const scrim=getComputedStyle(sample).backgroundColor;sample.remove();
 for(const backdrop of v.all('.settings-modal-backdrop,.modal-surface-backdrop'))if(getComputedStyle(backdrop).backgroundColor!==scrim)throw Error('Modal scrim mismatch '+name);
 for(const heading of v.all('.settings-retained-section .panel-heading h2,.settings-retained-section .settings-panel-heading h2,.settings-retained-section .canonical-usage-heading h2')){const style=getComputedStyle(heading);if(style.fontSize!=='18px'||style.lineHeight!=='26px'||style.fontWeight!=='600')throw Error('Settings section title mismatch '+name+' '+heading.textContent)}
 for(const composer of v.all('.dream-composer-card'))if(getComputedStyle(composer).boxShadow!=='none')throw Error('Composer has decorative shadow '+name);
 for(const shell of v.all('.dream-generate-shell,.generate-chat-shell'))if(getComputedStyle(shell).backgroundImage!=='none')throw Error('Chat shell has decorative glow '+name);
 for(const note of v.all('.notification-card')){
  const r=note.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight+1)throw Error('Notification outside viewport '+name);
  for(const action of v.all('.dream-composer-dock,.director-editor-footer,.modal-surface footer,.settings-save-button-slot')){
   const a=action.getBoundingClientRect();
   if(Math.min(r.right,a.right)>Math.max(r.left,a.left)&&Math.min(r.bottom,a.bottom)>Math.max(r.top,a.top))throw Error('Notification overlaps bottom action '+name);
  }
 }
 },name);await ev(()=>window.__visual.paint());const meta=await ev(()=>({theme:document.documentElement.dataset.theme,lang:document.documentElement.lang,viewport:[innerWidth,innerHeight],scrollWidth:document.documentElement.scrollWidth,nativeBusinessControls:document.querySelectorAll('select,input[type=date]').length,selectedOptions:window.__visual.all('.select-menu-option[aria-selected=true]').map(e=>({focusVisible:e.matches(':focus-visible'),border:getComputedStyle(e).borderWidth,outline:getComputedStyle(e).outline,shadow:getComputedStyle(e).boxShadow,background:getComputedStyle(e).backgroundColor})),menus:window.__visual.all('.popover-surface').map(e=>({role:e.getAttribute('role'),label:e.getAttribute('aria-label'),rect:e.getBoundingClientRect().toJSON(),background:getComputedStyle(e).backgroundColor}))}));const semantic=await ev(()=>{
 const v=window.__visual,root=getComputedStyle(document.documentElement);
 return {tokens:Object.fromEntries(['surface-app','surface-control','brand-solid','brand-hover','brand-pressed','brand-on-solid','state-disabled-bg','state-disabled-text','overlay-scrim'].map(k=>[k,root.getPropertyValue('--'+k).trim()])),
 controls:v.all('.primary-button').map(e=>{const c=getComputedStyle(e);return {text:e.textContent.trim(),disabled:e.disabled,background:c.backgroundColor,color:c.color,radius:c.borderRadius,height:e.getBoundingClientRect().height,font:c.fontSize,weight:c.fontWeight,focus:e.matches(':focus-visible'),hover:e.matches(':hover')}}),
 headings:v.all('.templates-header h1,.library-breadcrumbs>button,.director-catalog-heading h1,.settings-modal-header h2').map(e=>{const c=getComputedStyle(e);return {text:e.textContent.trim(),font:c.fontSize,line:c.lineHeight,weight:c.fontWeight}})};
 });meta.semantic=semantic;
 const rgb=hex=>{const h=hex.replace('#','');return 'rgb('+[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)).join(', ')+')'};
 const st=semantic.tokens;
 for(const c of semantic.controls){
  if(c.radius!=='9999px'||c.height<39.5)throw Error('Primary geometry '+name+' '+JSON.stringify(c));
  const expected=c.disabled?'state-disabled-bg':c.focus?'brand-solid':c.hover?'brand-hover':'brand-solid';
  const text=c.disabled?'state-disabled-text':'brand-on-solid';
  if(c.background!==rgb(st[expected])||c.color!==rgb(st[text]))throw Error('Primary palette '+name+' '+JSON.stringify(c));
 }
 for(const h of semantic.headings){if(h.font!=='24px'||h.line!=='32px'||h.weight!=='700')throw Error('Page title scale '+name+' '+JSON.stringify(h))}
 const filename=config.phase+'-'+name+'.png';fs.writeFileSync(path.join(config.output,filename),(await window.webContents.capturePage()).toPNG());captures.push({file:filename,zoom:window.webContents.getZoomFactor(),...meta});console.log('CAPTURE '+name);if(meta.nativeBusinessControls)throw Error('Native business control '+name);if(meta.scrollWidth>meta.viewport[0]+1)throw Error('Window horizontal overflow '+name);for(const m of meta.menus){if(m.rect.left<0||m.rect.right>meta.viewport[0]+1||m.rect.top<0||m.rect.bottom>meta.viewport[1]+1)throw Error('Menu outside viewport '+name)}};
 const esc=async()=>{window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await ev(()=>window.__visual.paint())};
 const theme=async(value)=>{await selector('.topbar-select button[data-value]');await selector(`.select-menu-option[data-value="${value}"]`);await esc()};
 const language=async(value)=>{await selector('.topbar-select:nth-of-type(2) button[data-value]');await selector(`.select-menu-option[data-value="${value}"]`)};
 window.setSize(1266,813);window.webContents.setZoomFactor(1);
 if(config.phase==='restart'){
  const settings=await ev(()=>window.videoTool.getSettings());if(settings.appearanceTheme!=='light'||settings.interfaceLanguage!=='en')throw Error('Preferences did not persist');
  const storedSession=await ev(()=>window.videoTool.getSessionState());if(!storedSession.workspaceItems.some(i=>i.title==='Visual audit project'))throw Error('Created project did not persist');
  await capture('persisted-project-and-preferences');checks.push('restart-retains-project-identity-theme-language');done();return;
 }
 // Change through production controls only.
 const settings=await ev(()=>window.videoTool.getSettings());
 if(settings.interfaceLanguage!=='zh')await language('zh');
 if(settings.appearanceTheme!=='dark')await theme('dark');
 await click('新建任务');await input('.new-task-dialog input:not([type=radio])','Visual audit project');await capture('new-task-dark');await click('创建','.new-task-dialog');await ev(()=>window.__visual.wait(()=>window.__visual.all('.media-composer').length,'Chat composer'));
 await capture('chat-dark-zh');checks.push('created-project-via-ui');
 await selector('.workspace-item-actions .action-menu-trigger');await capture('project-actions');await esc();
 const modes=await ev(()=>window.__visual.all('.media-composer .select-menu-button').map(e=>({label:e.getAttribute('aria-label'),value:e.dataset.value})));
 result.modeTriggers=modes;
 const modeSelector='.media-composer .select-menu-button';
 await selector(modeSelector);await capture('chat-mode-menu');await esc();
 await selector('.topbar-settings-button');
 const sectionNames=await ev(()=>window.__visual.all('.settings-nav button').map(e=>e.textContent.trim()));result.settingsSections=sectionNames;
 for(let i=0;i<sectionNames.length;i++){
  await click(sectionNames[i],'.settings-nav');await ev(()=>window.__visual.paint());await capture('settings-'+i);
  const first=await ev(()=>window.__visual.all('.settings-retained-section:not([hidden]) .select-menu-button')[0]?.getAttribute('aria-label'));
  if(first){await selector('.settings-retained-section:not([hidden]) .select-menu-button');await capture('settings-'+i+'-menu');await esc()}
  if(await ev(()=>window.__visual.all('.settings-retained-section:not([hidden]) .date-field button').length)){await selector('.settings-retained-section:not([hidden]) .date-field button');await capture('settings-'+i+'-calendar');await click('今天','.date-field-calendar');await esc();await click('应用筛选','.settings-retained-section:not([hidden])');checks.push('settings-date-applied-'+i)}
 }
 await esc();await click('素材库','.nav-list');await capture('library');await click('模板库','.nav-list');await capture('templates');await click('导演台','.nav-list');await capture('director-catalog');await click('新建场景');await ev(()=>window.__visual.wait(()=>window.__visual.all('.director-editor').length,'Director editor'));await capture('director-editor');
 await selector('.director-timeline-settings .select-menu-button');await capture('director-fps-menu');await esc();
 await click('工作项目','.nav-list');await click('新建任务');await input('.new-task-dialog input:not([type=radio])','Visual audit canvas');await selector('.workspace-kind-card[data-kind=canvas]');await click('创建','.new-task-dialog');await ev(()=>window.__visual.wait(()=>window.__visual.all('.canvas-workbench').length,'Canvas'));await capture('canvas');
 const menus=await ev(()=>window.__visual.all('.canvas-toolbar .action-menu-trigger').map(e=>e.getAttribute('aria-label')));result.canvasMenus=menus;
 for(let i=0;i<menus.length;i++){await click(menus[i],'.canvas-toolbar');await capture('canvas-toolbar-menu-'+i);await esc()}
 await selector('.workspace-item-select[title="Visual audit project"]');
 for(const [w,h,z] of [[1440,900,1],[980,640,1],[1266,813,1.25],[1266,813,1.5]]){window.setSize(w,h);window.webContents.setZoomFactor(z);await ev(()=>new Promise(r=>setTimeout(r,300)));await selector(modeSelector);await capture(`chat-${w}-${h}-${z*100}`);await esc()}
 window.setSize(1266,813);window.webContents.setZoomFactor(1);await theme('light');await language('en');await capture('chat-light-en');await selector(modeSelector);await capture('chat-light-en-mode-menu');await esc();
 await selector('.topbar-settings-button');await click('Tasks','.settings-nav');await capture('settings-light-en-tasks');await selector('.settings-retained-section:not([hidden]) .date-field button');await capture('settings-light-en-calendar');await esc();await esc();
 await click('Assets','.nav-list');await capture('library-light-en');await click('Templates','.nav-list');await capture('templates-light-en');await click('Director','.nav-list');await capture('director-light-en');await click('Projects','.nav-list');
 await selector('.topbar-settings-button');
 for (const name of sectionNames.map((_, i) => i)) {
  await selector('.settings-nav button:nth-child('+(name+1)+')');
  await capture('settings-light-all-'+name);
  if(await ev(()=>window.__visual.all('.settings-retained-section:not([hidden]) .select-menu-button').length)){
   await selector('.settings-retained-section:not([hidden]) .select-menu-button');await capture('settings-light-menu-'+name);await esc();
  }
 }
 await esc();
 await selector('.workspace-item-select[title="Visual audit canvas"]');await capture('canvas-light-en');
 await click('New task');await input('.new-task-dialog input:not([type=radio])','Long bilingual draft 中文任务名称 - visual consistency');
 await capture('new-task-light-en');await esc();
 await selector('.workspace-item-select[title="Visual audit project"]');
 for(const [w,h,z] of [[980,640,1],[1266,813,1.25],[1266,813,1.5]]){window.setSize(w,h);window.webContents.setZoomFactor(z);await ev(()=>new Promise(r=>setTimeout(r,150)));await selector(modeSelector);await capture('chat-light-'+w+'-'+z);await esc()}
 window.setSize(1266,813);window.webContents.setZoomFactor(1);
 const native=await ev(()=>document.querySelectorAll('select,input[type=date]').length);if(native)throw Error('Native business controls remain: '+native);checks.push('no-native-business-select-date-on-visited-surfaces');
 const storedSession=await ev(()=>window.videoTool.getSessionState());result.projectIds=storedSession.workspaceItems.map(i=>({id:i.id,title:i.title,kind:i.kind}));checks.push('production-main-preload-renderer-pages','open-menus-bound-to-viewports','dark-light-zh-en-window-zoom');
 if(network.length)throw Error('Unexpected network');done();
}).catch(done);
setTimeout(()=>done(Error('Audit timed out')),210000).unref();


import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done);
