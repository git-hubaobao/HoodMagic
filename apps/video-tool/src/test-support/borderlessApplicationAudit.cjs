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
  const visible=e=>e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
  const all=(s)=>[...document.querySelectorAll(s)].filter(visible);
  const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const button=(text,scope='body')=>all(scope+' button').find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text);
  const inspect=()=>{
    const violations=[];
    const sources=(element)=>{const result=[];const visit=rules=>{for(const rule of rules){if(rule.selectorText){try{if(element.matches(rule.selectorText)&&/border|outline|shadow/.test(rule.style.cssText))result.push({selector:rule.selectorText,style:rule.style.cssText})}catch{}}else if(rule.cssRules)visit(rule.cssRules)}};for(const sheet of document.styleSheets){try{visit(sheet.cssRules)}catch{}}return result.slice(-12)};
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
 const esc=async()=>{window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await ev(()=>window.__visual.paint())};
 const theme=async(value)=>{await selector('.topbar-select button[data-value]');await selector(`.select-menu-option[data-value="${value}"]`)};
 const language=async(value)=>{await selector('.topbar-select:nth-of-type(2) button[data-value]');await selector(`.select-menu-option[data-value="${value}"]`)};
 window.setSize(1266,813);window.webContents.setZoomFactor(1);
 if(config.phase==='restart'){
  const settings=await ev(()=>window.videoTool.getSettings());if(settings.appearanceTheme!=='light'||settings.interfaceLanguage!=='en')throw Error('Preferences did not persist');
  const storedSession=await ev(()=>window.videoTool.getSessionState());if(!storedSession.workspaceItems.some(i=>i.title==='Visual audit project'))throw Error('Created project did not persist');
  const expected=JSON.parse(fs.readFileSync(path.join(config.output,'expected-model.json'),'utf8'));const project=storedSession.workspaceItems.find(i=>i.title==='Visual audit project');if(project?.videoDraft?.modelConfigId!==expected.modelId)throw Error('Selected model did not persist');checks.push('selected-model-id-persists-across-process-restart');await capture('persisted-project-and-preferences');checks.push('restart-retains-project-identity-theme-language');done();return;
 }
 // Change through production controls only.
 const settings=await ev(()=>window.videoTool.getSettings());
 if(settings.interfaceLanguage!=='zh')await language('zh');
 if(settings.appearanceTheme!=='dark')await theme('dark');
 // Local-only configuration through production IPC. Never test/sync/submit a provider.
 const modelIds=await ev(async()=>{const api=window.videoTool,{registryFingerprint}=await api.listProviderInstallationDefinitions();const ids=[];for(let i=0;i<9;i++){const installation=await api.upsertProviderInstallation({registryFingerprint,providerDefinitionId:'volcengine',url:'https://ark.cn-beijing.volces.com',apiKey:'offline-validation-only',displayName:'Offline visual '+(i+1)});const model=await api.addManagedProviderModel({registryFingerprint,providerInstallationId:installation.id,upstreamModel:'doubao-seedance-2-0-260128',displayName:'Offline video '+(i+1)});ids.push(model.id)}await api.setDefaultManagedProviderModel({registryFingerprint,mediaKind:'video',modelConfigId:ids[0]});return ids});
 await reload();

 await click('新建项目');await input('.new-task-dialog input:not([type=radio])','Visual audit project');await click('创建','.new-task-dialog');await ev(()=>window.__visual.wait(()=>window.__visual.all('.media-composer').length,'Chat composer'));
 await capture('chat-dark-zh');checks.push('created-project-via-ui');
 await selector('.media-composer .select-menu-button');await selector('.select-menu-option[data-value="video"]');
 await selector('.media-composer__model .select-menu-button');await capture('video-nine-models');
 const list=await ev(()=>({search:document.querySelectorAll('.select-menu-search,.select-menu-search-header').length,ids:window.__visual.all('.select-menu-option').map(e=>e.dataset.value)}));if(list.search||list.ids.length!==9)throw Error('Video models are not a direct nine-item list');
 await selector('.select-menu-option[data-value="'+modelIds[8]+'"]');
 await wait(()=>ev(async id=>(await window.videoTool.getSessionState()).workspaceItems.find(i=>i.title==='Visual audit project')?.videoDraft?.modelConfigId===id,modelIds[8]),'model persistence');
 fs.writeFileSync(path.join(config.output,'expected-model.json'),JSON.stringify({modelId:modelIds[8]}));checks.push('production-nine-model-menu-no-search','model-selection-persisted-with-no-request');

 await selector('.workspace-item-actions .action-menu-trigger');await capture('project-actions');await esc();
 const modes=await ev(()=>window.__visual.all('.media-composer .select-menu-button').map(e=>({label:e.getAttribute('aria-label'),value:e.dataset.value})));
 result.modeTriggers=modes;
 const modeSelector='.media-composer .select-menu-button';
 await selector(modeSelector);await capture('chat-mode-menu');await esc();
 await selector('.topbar-settings-button');
 const sectionNames=await ev(()=>window.__visual.all('.settings-nav button').map(e=>e.textContent.trim()));result.settingsSections=sectionNames;
 for(let i=0;i<sectionNames.length;i++){
  await click(sectionNames[i],'.settings-nav');await ev(()=>window.__visual.paint());await capture('settings-'+i);await ev(()=>{const e=window.__visual.all('.settings-retained-section:not([hidden]) input:not([type=checkbox]):not([type=radio])')[0];e?.focus()});await capture('settings-'+i+'-field-focus');
  const first=await ev(()=>window.__visual.all('.settings-retained-section:not([hidden]) .select-menu-button')[0]?.getAttribute('aria-label'));
  if(first){await selector('.settings-retained-section:not([hidden]) .select-menu-button');await capture('settings-'+i+'-menu');await esc()}
  if(i>=4){await input('.settings-retained-section:not([hidden]) .date-field input','2026-02-30');window.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'});await capture('settings-'+i+'-invalid-date');await selector('.settings-retained-section:not([hidden]) .date-field button');await capture('settings-'+i+'-calendar');await click('今天','.date-field-calendar');await click('应用筛选','.settings-retained-section:not([hidden])');checks.push('settings-date-applied-'+i)}
 }
 await esc();await click('素材库','.nav-list');await capture('library');await click('模板库','.nav-list');await capture('templates');await click('导演台','.nav-list');await capture('director-catalog');await click('新建场景');await ev(()=>window.__visual.wait(()=>window.__visual.all('.director-editor').length,'Director editor'));await capture('director-editor');
 await selector('.director-timeline-settings .select-menu-button');await capture('director-fps-menu');await esc();
 await click('工作项目','.nav-list');await click('新建项目');await input('.new-task-dialog input:not([type=radio])','Visual audit canvas');await selector('.workspace-kind-card[data-kind=canvas]');await click('创建','.new-task-dialog');await ev(()=>window.__visual.wait(()=>window.__visual.all('.canvas-workbench').length,'Canvas'));await capture('canvas');
 const menus=await ev(()=>window.__visual.all('.canvas-toolbar .action-menu-trigger').map(e=>e.getAttribute('aria-label')));result.canvasMenus=menus;
 for(let i=0;i<menus.length;i++){await click(menus[i],'.canvas-toolbar');await capture('canvas-toolbar-menu-'+i);await esc()}
 await selector('.workspace-item-select[title="Visual audit project"]');
 for(const [w,h,z] of [[1440,900,1],[980,640,1],[1266,813,1.25],[1266,813,1.5]]){window.setSize(w,h);window.webContents.setZoomFactor(z);await ev(()=>new Promise(r=>setTimeout(r,300)));await selector(modeSelector);await capture(`chat-${w}-${h}-${z*100}`);await esc()}
 window.setSize(1266,813);window.webContents.setZoomFactor(1);await theme('light');await language('en');await capture('chat-light-en');await selector(modeSelector);await capture('chat-light-en-mode-menu');await esc();
 await selector('.topbar-settings-button');await click('Tasks','.settings-nav');await capture('settings-light-en-tasks');await selector('.settings-retained-section:not([hidden]) .date-field button');await capture('settings-light-en-calendar');await esc();await esc();
 await click('Assets','.nav-list');await capture('library-light-en');await click('Templates','.nav-list');await capture('templates-light-en');await click('Director','.nav-list');await capture('director-light-en');await click('Projects','.nav-list');
 const native=await ev(()=>document.querySelectorAll('select,input[type=date]').length);if(native)throw Error('Native business controls remain: '+native);checks.push('no-native-business-select-date-on-visited-surfaces');
 const storedSession=await ev(()=>window.videoTool.getSessionState());result.projectIds=storedSession.workspaceItems.map(i=>({id:i.id,title:i.title,kind:i.kind}));checks.push('production-main-preload-renderer-pages','open-menus-bound-to-viewports','dark-light-zh-en-window-zoom');
 if(network.length)throw Error('Unexpected network');if(captures.some(c=>c.visual.violations.length))throw Error('Visible component outlines remain; see captures metadata');done();
}).catch(done);
setTimeout(()=>done(Error('Audit timed out')),210000).unref();


import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done);
