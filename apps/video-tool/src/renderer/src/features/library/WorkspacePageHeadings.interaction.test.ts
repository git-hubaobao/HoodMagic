import { cp, mkdir } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Navigate the actual AppShell. Read-only bridge fixtures isolate layout checks
// from the user's library, scenes, credentials and generated media.
const module = `
import {createElement as h,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,nextPaint as paint,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';

let settings=createDefaultVideoToolSettings(),zoom=1;
const session={projects:[],conversations:[],folders:[],workspaceItems:[]},listeners=new Set(),measurements=[],switches=[];
const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener)};
const api=new Proxy({
 async getSettings(){return settings},
 async creative(request){
  if(request.type==='canvasPlugin'&&request.action==='list')return{result:{available:['director'],boards:[],documents:[]}}
  throw new Error('Unexpected creative operation: '+request.type)
 },
 async listCanvasPlugins(){return {plugins:[],statuses:[]}},
 async getSessionState(){return session},
 async listProviderRuntimeCatalog(){return{schemaVersion:1,models:[],retiredModels:[],defaults:{}}},
 async listAssets(){return{items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}},
 async listAssetGroups(){return{groups:[]}},
 async listDirectorScenes(){return{items:[],total:0,revision:1}},
 onDirectorChanged:subscribe,
 async getWorkbenchLibraryStatus(){return{connections:[],interruptedBatchCount:0,publicationWarnings:0,searchScope:'known-library'}},
 async listWorkbenchLibrary(query){return{items:[],folders:[],revision:1,scope:query.scope,total:0,searchScope:'known-library'}},
 async listWorkbenchImports(){return[]},
 onWorkbenchLibraryChanged:subscribe,
 async queryWorkbenchTemplates(){return{items:[],folders:[],revision:1,total:0}},
 async listWorkbenchTemplateOperations(){return[]},
 onWorkbenchTemplatesChanged:subscribe,
},{
 get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw new Error('Unexpected layout fixture operation: '+String(key))}}
});
Object.assign(window,{videoTool:api});
const host=document.createElement('div');host.id='root';document.body.append(host);const root=createRoot(host);
const settle=async()=>{await paint();await Promise.all(document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));await paint()};
async function click(element){
 element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();
 const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 check(r.width>0&&r.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight,'Page action outside viewport');
 check(element.contains(document.elementFromPoint(x,y)),'Page action occluded: '+element.textContent);
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});
 await settle();
}
const relative=(element,origin)=>{const r=element.getBoundingClientRect();return{x:r.x-origin.x,y:r.y-origin.y,width:r.width,height:r.height}};
const close=(a,b)=>Math.abs(a-b)<.6;
const names={
 zh:{toolbox:'工具箱',director:'3D 导演台',library:'素材库',templates:'模板库',local:'本地',cloud:'云端',portrait:'火山人像资产',prompt:'提示词',canvas:'画板',trash:'回收站',allScenes:'全部'},
 en:{toolbox:'Toolbox',director:'3D director',library:'Assets',templates:'Templates',local:'Local',cloud:'Cloud',portrait:'Volcengine portraits',prompt:'Prompts',canvas:'Canvases',trash:'Trash',allScenes:'All'},
};
const selectors={
 director:['.director-workspace','.director-catalog-heading'],
 library:['.workbench-library','.library-page-heading'],
 templates:['.workbench-templates[data-template-mode=page]','.templates-navigation .templates-heading'],
};
function inspect(page,variant,configuration){
 const [pageSelector,headingSelector]=selectors[page],surface=visible(pageSelector),heading=visible(headingSelector),workspace=visible('.app-workspace > .workspace-content'),origin=workspace.getBoundingClientRect();
 check(surface&&heading,'Missing owned page heading: '+page);
 const icon=heading.querySelector(':scope > svg'),title=heading.querySelector('h1'),headingRect=relative(heading,origin),iconRect=relative(icon,origin),titleRect=relative(title,origin),pageRect=relative(surface,origin),css=getComputedStyle(title);
 const value={...configuration,page,variant,heading:headingRect,icon:iconRect,title:titleRect,container:pageRect,fontSize:css.fontSize,lineHeight:css.lineHeight};
 check(surface.querySelectorAll('h1').length===1&&heading.classList.contains('workspace-page-heading'),'Page added a duplicate or unshared title: '+page);
 check(close(pageRect.x,0)&&close(pageRect.y,0),'Page moved its function space: '+JSON.stringify(value));
 // Tool directories now start with a Back to toolbox action. Library pages have no back button.
 if(page==='director'){
  const back=relative(heading.querySelector('.director-back'),origin);
  check(close(back.x,20)&&close(iconRect.x,back.x+back.width+8),'Director heading no longer follows its back action: '+JSON.stringify(value));
 }else check(close(iconRect.x,20)&&close(iconRect.y,22)&&close(titleRect.x,48)&&close(titleRect.y,16),'Page heading moved from the common 20/16 origin: '+JSON.stringify(value));
 check(close(iconRect.width,20)&&close(iconRect.height,20)&&close(titleRect.height,32)&&css.fontSize==='24px'&&css.lineHeight==='32px','Heading icon or typography changed: '+JSON.stringify(value));
 check(getComputedStyle(heading).gap==='8px'&&close(titleRect.x-iconRect.x-iconRect.width,8),'Heading icon-title gap changed');
 check(close(iconRect.y+iconRect.height/2,titleRect.y+titleRect.height/2),'Heading icon and title are not vertically centered');
 const probe=document.createElement('span');probe.style.background='var(--surface-app)';document.body.append(probe);const appSurface=getComputedStyle(probe).backgroundColor;probe.remove();
 check(getComputedStyle(surface).backgroundColor===appSurface,'Page function space has an unrelated surface');
 check(document.body.scrollWidth<=innerWidth+1&&surface.scrollWidth<=surface.clientWidth+1,'Page causes horizontal overflow');
 for(const element of [heading,icon,title])assertWithinViewport(element,page+' '+variant+' heading');
 if(page==='library'||page==='templates'){
  const nav=surface.querySelector(page==='library'?'.library-sidebar':'.templates-navigation'),right=surface.querySelector(page==='library'?'.library-content':'.templates-main'),n=relative(nav,origin),r=relative(right,origin);
  check(nav.contains(heading)&&close(n.y,0)&&close(r.y,0)&&close(n.x+n.width,r.x),'Page no longer has full-height adjacent columns');
  check(!nav.matches('.templates-header,.library-topbar,[data-notification-topbar]'),'Full-height navigation acquired a notification topbar');
 }
 measurements.push(value);return value;
}
async function navigate(page,language){
 await click(button(names[language][page==='director'?'toolbox':page],visible('.nav-list')));
 if(page==='director'){
  const toolbox=await wait(()=>visible('.toolbox:has(.toolbox-directory)'),'toolbox loaded');
  check(!toolbox.querySelector('.toolbox-plugins,.toolbox-scope'),'Empty plugin or project group');
  await click(button(names[language].director,toolbox));
 }
 const selector=selectors[page][0];
 await wait(()=>visible(selector),'page '+page);
 if(page==='director')await wait(()=>visible(selector).getAttribute('aria-busy')==='false','director catalog loaded');
 if(page==='library')await wait(()=>visible('.library-items[aria-busy=false]'),'local library loaded');
 if(page==='templates'){await wait(()=>visible('.template-list[aria-busy=false]'),'templates loaded');check(!visible('.template-error'),'Template layout fixture did not load');}
 await settle();
}
runRendererAudit(async()=>{
 for(const language of ['zh','en'])for(const theme of ['dark','light']){
  settings={...createDefaultVideoToolSettings(),interfaceLanguage:language,appearanceTheme:theme};
  flushSync(()=>root.render(h(StrictMode,null,h(App))));
  await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'complete AppShell initialized');
  await settle();check(document.documentElement.dataset.theme===theme,'Fixture theme did not apply');
  for(const viewport of [{width:1329,height:813,zoom:1},{width:980,height:640,zoom:1},{width:980,height:640,zoom:1.25},{width:980,height:640,zoom:1.5},{width:620,height:860,zoom:1}]){
   zoom=viewport.zoom;await auditBridge().viewport(viewport);await settle();
   const configuration={language,theme,...viewport},baseline=[];
   for(const page of ['director','library','templates']){
    await navigate(page,language);baseline.push(inspect(page,'initial',configuration));
    if(page==='director'){
     await click(button(names[language].trash,visible('.director-tabs')));await wait(()=>visible('.director-workspace[data-scope=trash][aria-busy=false]'),'trash catalog');inspect(page,'trash',configuration);
     await click(button(names[language].allScenes,visible('.director-tabs')));
    }else if(page==='library'){
     for(const [tab,variant] of [['cloud','cloud-empty'],['portrait','portrait']]){
      await click(visible('[data-library-tab='+tab+']'));inspect(page,variant,configuration);
     }
     await click(visible('[data-library-tab=local]'));
    }else{
     await click(button(names[language].canvas,visible('.templates-tabs')));inspect(page,'canvas',configuration);
     await click(button(names[language].prompt,visible('.templates-tabs')));
    }
    await auditBridge().capture('heading-'+language+'-'+theme+'-'+viewport.width+'-'+Math.round(zoom*100)+'-'+page);
   }
   for(const element of ['icon','title'])for(const axis of ['x','y'])check(close(baseline[1][element][axis],baseline[2][element][axis]),'Library switching shifted '+element+' '+axis);
   await navigate('director',language);const returned=inspect('director','returned',configuration);
   check(close(returned.icon.x,baseline[0].icon.x)&&close(returned.icon.y,baseline[0].icon.y),'Round-trip navigation shifted the catalog heading');
   switches.push({configuration,pages:baseline.map(value=>value.page),icon:{x:returned.icon.x,y:returned.icon.y},title:{x:returned.title.x,y:returned.title.y}});
  }
  flushSync(()=>root.render(null));await settle();check(listeners.size===0,'Page navigation leaked catalog subscriptions');
 }
 return{measurements,switches,completeAppShell:true,nativeClicks:true,providerCalls:0};
});
`

it('keeps library headings aligned and the director heading next to its toolbox return action when switching pages', async () => {
  const { result, directory } = await runElectronRendererAudit<{
    measurements: unknown[]
    switches: unknown[]
    completeAppShell: boolean
    nativeClicks: boolean
    providerCalls: number
  }>({
    label: 'workspace-page-heading-alignment',
    graphics: 'warp',
    module,
    width: 1329,
    height: 813,
    timeoutMs: 180_000,
  })
  const evidence = resolve('../../output/settings-layout-refinement-2026-10-16')
  await mkdir(evidence, { recursive: true })
  await cp(resolve('../..', directory), resolve(evidence, basename(directory)), { recursive: true })
  expect(result).toMatchObject({ completeAppShell: true, nativeClicks: true, providerCalls: 0 })
  expect(result.switches).toHaveLength(20)
  expect(result.measurements).toHaveLength(160)
}, 210_000)
