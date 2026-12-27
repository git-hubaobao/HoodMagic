import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

// Runs the shipped App composition in Electron. Only IPC is replaced, under an
// isolated profile, so native pointer/focus and the actual CSS participate.
const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {WORKBENCH_PANEL_PREFERENCE_KEY} from '/src/renderer/src/components/workspace/WorkbenchPanelPreferences.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,visibleAuditElement as visible,setAuditValue as fill,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
const settings=createDefaultVideoToolSettings(),calls=[],pending=[],matrix=[];
import {createCanvasPrimaryWorkflow,reduceCanvasOperations,validateWorkflowArchiveDocument} from '@hoodmagic/video-core';
let workflow={...createCanvasPrimaryWorkflow('layout-canvas','2026-10-15T00:00:00Z'),viewport:{x:80,y:30,zoom:0.85},nodes:[{id:'toolbar-underlay',type:'text_generation',position:{x:170,y:120},data:{label:'文本节点',prompt:'测试',generationPrompt:'测试',modelConfigId:'layout-text',model:'layout-text',temperature:0.3,maxTokens:512,documentText:''}}]};
const canvas={id:'canvas',kind:'canvas',workflowOwnerId:'layout-canvas',title:'保留的画板',sortOrder:0,createdAt:'2026-10-15T00:00:00Z',updatedAt:'2026-10-15T00:00:00Z'};
const session={projects:[],conversations:[],folders:[],workspaceItems:[canvas],activeWorkspaceItem:canvas};
let revision=0,fail=false,hold=false,zoom=1,root,blocked=false;
const clone=v=>structuredClone(v);
const accept=(request)=>{Object.assign(settings,request.patch);return{operationId:request.operationId,revision:++revision,preferences:{appearanceTheme:settings.appearanceTheme,interfaceLanguage:settings.interfaceLanguage,desktopPreferences:settings.desktopPreferences}}};
const api=new Proxy({
 projectFileWindow:false,
 getSettings:async()=>clone(settings),getSessionState:async()=>clone(session),
 creative:async request=>['listImportedChatHistory','extensions'].includes(request.type)?{result:[]}:{snapshot:{projects:[],sessions:[],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0}},
 animation:{list:async()=>[],listCatalog:async()=>({items:[],total:0})},
 listProviderRuntimeCatalog:async()=>({schemaVersion:1,models:[],retiredModels:[],defaults:{}}),
 listAssets:async()=>({items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}),listAssetGroups:async()=>({groups:[]}),
 getWorkflowForCanvasItem:async()=>{return structuredClone(workflow);},
 getWorkflowRuntimeSnapshot:async request=>({workflowId:request.workflowId,documentProjection:{id:request.workflowId,revision:1},runs:[],artifacts:[],selections:[],lastSequence:0}),
 subscribeWorkflowEvents:async request=>({...request,subscriptionToken:'layout-subscription'}),
 unsubscribeWorkflowEvents:async()=>({}),
 getCanvasRuntimeViews:async()=>({workflowId:workflow.id,textViews:[],imageViews:[],videoViews:[]}),
 getAudioGenerationAvailability:async()=>({available:false,runtimeV2Enabled:true,reason:'configuration_required'}),readAudioGenerationEvents:async()=>[],
 listCanvasPlugins:async()=>({plugins:[],statuses:[]}),saveWorkflow:async value=>structuredClone(value),
 applyCanvasCommand:async envelope=>{
  check(envelope.expectedGraphRevision===workflow.revision,'Stale layout command');
  const next=reduceCanvasOperations(workflow,envelope.operations);
  workflow={...next.workflow,revision:workflow.revision+1};
  check(validateWorkflowArchiveDocument(workflow).ok,'Invalid layout workflow');
  return {ok:true,result:{...next,commandId:envelope.commandId,graphRevision:workflow.revision,workflow:clone(workflow),duplicate:false}};
 },
 setActiveWorkspaceItem:async id=>{check(id==='canvas','Selection crossed fixture identity');return clone(session);},
 getChatAudioConfiguration:async()=>({schemaVersion:1,models:[],voices:[],defaults:{}}),
 getNetworkConfiguration:async()=>({version:1,mode:'manual',revision:1,manualProxy:{protocol:'http',host:'saved.proxy',port:8080,authEnabled:false,hasSavedPassword:false}}),
 getWorkbenchLibraryStatus:async()=>({connections:[],interruptedBatchCount:0,publicationWarnings:0,searchScope:'known-library'}),
 listWorkbenchLibrary:async q=>({items:[],folders:[],total:0,revision:1,scope:q.scope,searchScope:'known-library'}),
 queryWorkbenchTemplates:async()=>({items:[],folders:[],total:0,revision:1}),
 listDirectorScenes:async()=>({items:[],total:0}),
 patchUserPreferences:request=>{calls.push(clone(request));if(fail)return Promise.reject(Error('Injected preference failure'));if(hold)return new Promise((resolve,reject)=>pending.push({request:clone(request),resolve,reject}));return Promise.resolve(accept(request));},
 beginListRefresh:()=>{},
}, {get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw Error('Unimplemented isolated bridge '+String(key))};}});
window.videoTool=api;const host=document.createElement('div');host.id='root';document.body.append(host);
const mount=()=>{root=createRoot(host);flushSync(()=>root.render(h(App)));};
const key=async(keyCode)=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint();};
const click=async(element)=>{
 check(element,'Missing native click target');element.scrollIntoView({block:'nearest'});await paint();
 const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 check(element.contains(document.elementFromPoint(x,y)),'Native target is occluded: '+(element.getAttribute('aria-label')??element.textContent)+' by '+document.elementFromPoint(x,y)?.className+' text: '+document.elementFromPoint(x,y)?.textContent);
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();
};
const nav=(label)=>button(label,document.querySelector('.app-navigation-rail'));
const closeSettings=async()=>{
 await click(button(settings.interfaceLanguage==='zh'?'关闭':'Close',visible('.settings-modal')));
 await wait(()=>!visible('.settings-modal'),'settings closed');
};
const choose=async(label,value)=>{
 await click(button(label,visible('.settings-modal')));
 check(visible('.select-menu-popover--compact'),'General selector did not use public compact size');
 const popover=visible('.select-menu-popover--compact').getBoundingClientRect();
 check(popover.width<=170,'Short selector grew to standard menu width');await click(button(value,visible('[role=listbox]')));await paint();
};
const clearNotices=async()=>{for(const b of [...document.querySelectorAll('.notification-host .notification-dismiss')])if(b.getClientRects().length&&!b.closest('[inert]'))await click(b);};
const width=()=>visible('.workbench-task-panel')?.getBoundingClientRect().width;
runRendererAudit(async()=>{
 mount();await wait(()=>visible('.nav-list'),'App ready');await click(nav('画板'));await wait(()=>visible('.workflow-generator-preview'),'Text node ready');
 const rail=visible('.app-navigation-rail'),buttons=[...rail.querySelectorAll('.nav-list button')];
 check(buttons.map(b=>b.getAttribute('aria-label')).join('|')==='创作助手|画板|工具箱|素材库|模板库|生成任务历史','Wrong global navigation order');
 check(rail.getBoundingClientRect().width===56,'Rail is not 56 CSS pixels');
 check(buttons.every(b=>b.getBoundingClientRect().width===40&&b.getBoundingClientRect().height===40&&b.title),'Rail hit areas or tooltip missing');
 const settingsButton=nav('设置');check(settingsButton.getBoundingClientRect().bottom>=innerHeight-12,'Settings not anchored at bottom');
 check(!document.querySelector('.app-workspace > .topbar'),'Redundant page banner remains');
 check(!document.querySelector('.workbench-task-panel-toggle')&&rail.querySelectorAll('.app-navigation-footer button').length===1,'Redundant bottom-left task panel control remains');
 check(!nav('画板').hasAttribute('data-task-panel-reopen')&&nav('画板').getAttribute('aria-expanded')==='true','Expanded Workbench incorrectly advertises reopening');
 const workspaceTop=()=>visible('.workspace-content').getBoundingClientRect().top;
 check(Math.abs(workspaceTop()-visible('.app-workspace').getBoundingClientRect().top)<1,'Removed banner still reserves a grid row');
 check(Math.abs(visible('.workspace-content').getBoundingClientRect().bottom-visible('.app-workspace').getBoundingClientRect().bottom)<1,'Content no longer fills the workspace');
 check(width()===256,'Task panel default width');
 const separator=visible('[role=separator]');separator.focus();await key('End');check(width()===320,'Keyboard maximum width');
 await key('Home');check(width()===200,'Keyboard minimum width');await key('Right');check(width()===208,'Keyboard width adjustment');
 let r=separator.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+100;
 check(separator.contains(document.elementFromPoint(x,y)),'Splitter hit test failed: '+JSON.stringify({r:r.toJSON(),panel:visible('.workbench-task-panel').getBoundingClientRect().toJSON(),content:visible('.workspace-content').getBoundingClientRect().toJSON(),workspace:visible('.app-workspace').getBoundingClientRect().toJSON(),rows:getComputedStyle(visible('.app-workspace')).gridTemplateRows,hit:document.elementFromPoint(x,y)?.outerHTML.slice(0,200)}));
 await auditBridge().input({type:'mouseMove',x,y});await auditBridge().input({type:'mouseDown',x,y,button:'left'});
 await auditBridge().input({type:'mouseMove',x:x+500,y,modifiers:['leftButtonDown']});await paint();check(width()===320,'Native drag not clamped: '+JSON.stringify({width:width(),x,y,active:document.activeElement?.className,hit:document.elementFromPoint(x,y)?.className}));
 await key('Escape');await auditBridge().input({type:'mouseUp',x:x+500,y,button:'left'});await paint();check(width()===208,'Escape did not revert resize');
 r=separator.getBoundingClientRect();x=r.x+r.width/2;
 await auditBridge().input({type:'mouseMove',x,y});await auditBridge().input({type:'mouseDown',x,y,button:'left'});
 await auditBridge().input({type:'mouseMove',x:x+40,y,modifiers:['leftButtonDown']});await auditBridge().input({type:'mouseUp',x:x+40,y,button:'left'});await paint();
 check(width()===248&&JSON.parse(localStorage.getItem(WORKBENCH_PANEL_PREFERENCE_KEY)).width===248,'Completed drag not persisted');
 await click(button('收起任务面板',visible('.workbench-task-panel')));check(!visible('.workbench-task-panel'),'Panel not collapsed');
 check(document.activeElement===nav('画板')&&nav('画板').hasAttribute('data-task-panel-reopen'),'Collapse focus not restored to existing Workbench navigation');
 check(JSON.parse(localStorage.getItem(WORKBENCH_PANEL_PREFERENCE_KEY)).collapsed===true,'Collapse not persisted');
 await key('Enter');check(width()===248&&!nav('画板').hasAttribute('data-task-panel-reopen'),'Workbench keyboard reopen lost width or retained a redundant opener');
 await click(visible('.workflow-generator-preview'));
 const editor=visible('.workbench-editor-pane'),prompt=await wait(()=>visible('.canvas-node-composer textarea'),'Node prompt');
 await fill(prompt,'保留导航草稿');const draft=prompt.value;check(draft==='保留导航草稿','Prompt input did not change');
 const removeBarrier=workspaceLeaveBarrier.register({id:'layout-test-barrier',prepare:async()=>{if(blocked)throw Error('Injected save barrier');}});
 blocked=true;await click(nav('素材库'));await paint();check(visible('.app-workspace').dataset.view==='workspace'&&visible('.workbench-editor-pane')===editor,'Failed barrier navigated away');
 blocked=false;removeBarrier();await clearNotices();
 for(const [label,selector] of [['创作助手','.creative-workspace'],['工具箱','.toolbox'],['素材库','.workbench-library'],['模板库','.workbench-templates']]){
  await click(nav(label));await wait(()=>visible(selector),label);
  check(!document.querySelector('.app-workspace > .topbar')&&Math.abs(workspaceTop()-visible('.app-workspace').getBoundingClientRect().top)<1,'Page banner or empty row returned in '+label);
  check(!visible('.workbench-task-panel')&&!visible('.workbench-task-panel-toggle'),'Task tree leaked into '+label);
  check(document.querySelector('.workbench-editor-pane')===editor&&editor.hidden&&editor.inert,'Navigation remounted or exposed editor');
  await auditBridge().capture('function-'+selector.slice(1));
 }
 await click(nav('画板'));await wait(()=>visible('.workbench-editor-pane'),'return workbench');check(visible('.workbench-editor-pane')===editor&&workflow.nodes[0].data.prompt===draft,'Navigation lost composer or draft');
 await click(nav('设置'));const general=await wait(()=>visible('.general-settings-panel'),'default General settings');
 check(visible('.settings-nav').querySelector('button').textContent.trim()==='通用','General must be the first settings page');
 check(general.querySelectorAll('[aria-haspopup=listbox]').length===4,'Expected appearance, language, zoom and startup selectors');
 await auditBridge().capture('general-zh-dark');
 fail=true;await choose('选择界面主题','浅色');await wait(()=>visible('.notification-host [role=alert]'),'preference failure');
 check(document.documentElement.dataset.theme==='light'&&settings.appearanceTheme==='dark','Failure rolled back visible intent or changed persisted fixture');
 const retry=button('重试保存',visible('.notification-host'));
 const preferenceCard=retry.closest('.notification-card'),notificationHost=retry.closest('.notification-host');
 check(!retry.closest('[inert]')&&notificationHost.closest('.settings-modal'),'Retry lost settings ownership');
 check(!document.querySelector('.settings-preference-feedback')&&[...document.querySelectorAll('.notification-host')].filter(e=>e.getClientRects().length).length===1,'Preferences bypass or duplicate the public modal Host');
 check(preferenceCard.getBoundingClientRect().top>=visible('.settings-modal-header').getBoundingClientRect().bottom,'Preference notice overlaps modal close controls');
 const notificationCards=[...notificationHost.querySelectorAll('.notification-card')];
 check(notificationCards.every((card,i)=>i===0||card.getBoundingClientRect().top>=notificationCards[i-1].getBoundingClientRect().bottom),'Preference notification overlaps another card');
 assertWithinViewport(preferenceCard,'Preference failure notification');await auditBridge().capture('general-preference-retry-public-notification-host');
 const failedWrites=calls.length;
 await click(preferenceCard.querySelector('.notification-dismiss'));
 await wait(()=>!visible('.notification-host button.secondary-button'),'dismiss preference notice');
 check(visible('.general-settings-save-recovery')&&settings.appearanceTheme==='dark','Dismiss discarded the failed patch or its retry path');
 await closeSettings();await paint();
 check(!visible('.notification-host button.secondary-button'),'Settings dismissal revived the same failure in the App Host');
 await click(nav('设置'));await wait(()=>visible('.general-settings-panel'),'Reopen General after failure dismissal');
 check(!visible('.notification-host button.secondary-button')&&calls.length===failedWrites,'Reopening settings revived or resubmitted a dismissed failure');
 await click(button('重试保存',visible('.general-settings-save-recovery')));
 await wait(()=>calls.length===failedWrites+1&&visible('.notification-host button.secondary-button'),'explicit failed retry creates a new actionable notice');
 check(settings.appearanceTheme==='dark'&&document.documentElement.dataset.theme==='light','Failed retry lost the visible preference or changed persisted value');
 await click(visible('.notification-host button.secondary-button').closest('.notification-card').querySelector('.notification-dismiss'));
 await closeSettings();await paint();check(!visible('.notification-host button.secondary-button'),'Repeated owner switch revived a dismissed retry failure');
 await click(nav('设置'));await wait(()=>visible('.general-settings-save-recovery'),'Failed preference remains recoverable');
 await choose('选择界面主题','浅色');
 await wait(()=>calls.length===failedWrites+2&&visible('.notification-host button.secondary-button'),'new save with same failed value must announce its new failure');
 await auditBridge().capture('preference-dismissal-cross-owner-new-attempt');
 fail=false;await click(button('重试保存',visible('.notification-host')));await wait(()=>!visible('.notification-host button.secondary-button')&&!visible('.general-settings-save-recovery'),'successful retry clears both failure surfaces');
 check(settings.appearanceTheme==='light','Retry not persisted');
 check(![...document.querySelectorAll('.notification-card.error-toast')].some(card=>card.getClientRects().length),'Successful preference retry left a stale failure toast');
 check(![...document.querySelectorAll('.notification-card')].some(card=>card.getClientRects().length&&card.matches('[role=status]')),'Successful preference retry displayed a Settings success notification');
 await click(button('网络',visible('.settings-nav')));await wait(()=>visible('.network-settings-panel input:not([type])'),'Network loaded');
 const network=visible('.network-settings-panel'),proxyHost=network.querySelector('input:not([type])');await fill(proxyHost,'preserved.proxy');
 await click(button('通用',visible('.settings-nav')));await choose('选择界面语言','English');
 check(document.documentElement.lang==='en-US','Language not applied immediately');
 await click(button('Network',visible('.settings-nav')));check(visible('.network-settings-panel')===network&&proxyHost.value==='preserved.proxy','General preferences reset network draft');
 await click(button('General',visible('.settings-nav')));
 hold=true;await choose('Select appearance theme','Dark');await auditBridge().capture('general-en-dark');await choose('Select appearance theme','Light');
 check(pending.length===2,'Rapid toggles did not save independently');
 const newer=accept(pending[1].request);pending[1].resolve(newer);await paint();
 pending[0].resolve({operationId:pending[0].request.operationId,revision:newer.revision-1,preferences:{appearanceTheme:'dark',interfaceLanguage:'en'}});hold=false;await paint();
 check(document.documentElement.dataset.theme==='light','Late preference reply rolled back latest selection');
 await auditBridge().capture('general-en-light-network-draft-retained');
 await click(button('Close',visible('.settings-modal')));await wait(()=>visible('.settings-discard-panel'),'network close barrier');
 await click(button('Continue editing',visible('.settings-discard-panel')));check(proxyHost.value==='preserved.proxy','Close barrier erased network draft');
 await click(button('Close',visible('.settings-modal')));await wait(()=>visible('.settings-discard-panel'),'discard confirmation');
 await click(button('Discard unsaved changes',visible('.settings-discard-panel')));await wait(()=>!visible('.settings-modal'),'discard closes settings');
 check(visible('.workbench-editor-pane')===editor&&workflow.nodes[0].data.prompt===draft,'Preferences remounted Canvas');
 await click(nav('Settings'));await wait(()=>visible('.general-settings-panel'),'Reopen defaults General');await closeSettings();
 for(const scenario of [{width:1280,height:820,zoom:1},{width:1440,height:900,zoom:1},{width:1280,height:820,zoom:1.25},{width:1280,height:820,zoom:1.5}]){
  zoom=scenario.zoom;await auditBridge().viewport(scenario);await paint();
  check(rail.getBoundingClientRect().width===56,'Rail changed at app zoom');
  if(innerWidth<=860){
   check(!visible('.workbench-task-panel')&&!visible('.workbench-panel-scrim'),'Narrow window inherited a blocking desktop task panel');
   check(JSON.parse(localStorage.getItem(WORKBENCH_PANEL_PREFERENCE_KEY)).collapsed===false,'Responsive collapse overwrote saved desktop intent');
   await click(nav('Canvas'));
   check(editor.inert,'Open narrow task drawer left keyboard access to covered editor');
   const unregister=workspaceLeaveBarrier.register({id:'narrow-selection-barrier',prepare:async()=>{if(blocked)throw Error('Injected narrow selection barrier');}});
   blocked=true;await click(visible('.workbench-task-panel .workspace-item-select'));await paint();
   check(visible('.workbench-task-panel')&&workflow.nodes[0].data.prompt===draft,'Failed task switch discarded panel or draft');
   blocked=false;unregister();await clearNotices();
   await click(visible('.workbench-task-panel .workspace-item-select'));
   await wait(()=>!visible('.workbench-task-panel'),'Acknowledged narrow task switch returns to editor');
   check(!editor.inert&&workflow.nodes[0].data.prompt===draft,'Closing drawer lost draft or kept editor inert');
   await click(visible('.workflow-generator-preview'));await wait(()=>visible('.canvas-node-composer textarea')?.value===draft,'Reopened saved prompt');
   await click(nav('Canvas'));
  }
  check(visible('.workspace-item-copy')?.textContent.includes('保留的画板'),'Task labels disappeared');
  assertWithinViewport(visible('.workbench-task-panel'),'Task panel');check(document.body.scrollWidth<=innerWidth+1,'App horizontal overflow');
  await auditBridge().capture('workbench-en-light-'+scenario.width+'-'+Math.round(zoom*100));
  matrix.push({...scenario,kind:'Electron application zoom',cssViewport:[innerWidth,innerHeight]});
  await click(button('Hide task panel',visible('.workbench-task-panel')));await click(nav('Settings'));
  await wait(()=>visible('.settings-nav'),'Scaled Settings navigation');
  if(!visible('.general-settings-panel'))await click(button('General',visible('.settings-nav')));
  await wait(()=>visible('.general-settings-panel'),'Scaled General settings');assertWithinViewport(visible('.general-settings-select'),'General selector');
  await auditBridge().capture('general-en-light-'+scenario.width+'-'+Math.round(zoom*100));await closeSettings();
  await click(nav('Canvas'));
 }
 zoom=1;await auditBridge().viewport({width:1280,height:820,zoom});await click(button('Hide task panel',visible('.workbench-task-panel')));
 flushSync(()=>root.unmount());await paint();mount();await wait(()=>visible('.nav-list'),'Remounted App loaded');await wait(()=>document.documentElement.lang==='en-US','Remounted language');await click(nav('Canvas'));await wait(()=>visible('.canvas-workbench'),'Remounted Canvas loaded');
 await wait(()=>document.documentElement.dataset.theme==='light'&&document.documentElement.lang==='en-US','Persisted preferences applied after asynchronous settings load');
 check(!visible('.workbench-task-panel')&&JSON.parse(localStorage.getItem(WORKBENCH_PANEL_PREFERENCE_KEY)).collapsed,'Remount lost collapsed panel preference');
 await click(nav('Canvas'));check(width()===248,'Remount lost panel width');
 await auditBridge().capture('restored-preferences-after-remount');flushSync(()=>root.unmount());
 return{fullApp:true,nativePointer:true,railWidth:56,widthRange:[200,320],editorRetained:true,saveBarrier:true,networkDraftRetained:true,failureRetry:true,preferenceDismissalCrossOwner:true,newFailureReannounced:true,lateReplyProtected:true,remountRestored:true,requests:calls.length,matrix,paidCalls:0,realDpi:'Unrun'};
});`

it('accepts the icon rail, retained workbench, resizable panel and immediate General preferences in Electron', async () => {
  const { result } = await runElectronRendererAudit<{
    fullApp: boolean
    nativePointer: boolean
    failureRetry: boolean
    preferenceDismissalCrossOwner: boolean
    newFailureReannounced: boolean
    networkDraftRetained: boolean
    editorRetained: boolean
    saveBarrier: boolean
    remountRestored: boolean
    lateReplyProtected: boolean
    matrix: unknown[]
    paidCalls: number
    realDpi: string
  }>({ label: 'app-layout-general-settings', module, width: 1280, height: 820, graphics: 'warp', timeoutMs: 120_000 })
  expect(result).toMatchObject({
    fullApp: true,
    nativePointer: true,
    failureRetry: true,
    preferenceDismissalCrossOwner: true,
    newFailureReannounced: true,
    networkDraftRetained: true,
    editorRetained: true,
    saveBarrier: true,
    remountRestored: true,
    lateReplyProtected: true,
    paidCalls: 0,
    realDpi: 'Unrun',
  })
  expect(result.matrix).toHaveLength(4)
}, 150_000)

const canvasModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';import {createDefaultVideoToolSettings} from '@hoodmagic/storage';import {createCanvasPrimaryWorkflow} from '@hoodmagic/video-core';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,visibleAuditElement as visible,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
const settings=createDefaultVideoToolSettings(),canvas={id:'canvas',kind:'canvas',workflowOwnerId:'layout-canvas',title:'保留的画板',sortOrder:0,createdAt:'2026-10-15T00:00:00Z',updatedAt:'2026-10-15T00:00:00Z'},session={projects:[],conversations:[],folders:[],workspaceItems:[canvas],activeWorkspaceItem:canvas};
const workflow={...createCanvasPrimaryWorkflow('layout-canvas','2026-10-15T00:00:00Z'),viewport:{x:80,y:30,zoom:0.85},nodes:[{id:'toolbar-underlay',type:'text_generation',position:{x:-60,y:-30},data:{label:'工具条下方的文本节点',prompt:'节点经过操作区时，按钮仍保持清晰。'}}]};
let reads=0,revision=0;
const api=new Proxy({
 projectFileWindow:false,
 getSettings:async()=>structuredClone(settings),getSessionState:async()=>structuredClone(session),
 listCanvasPlugins:async()=>({plugins:[],statuses:[]}),
 listProviderRuntimeCatalog:async()=>({schemaVersion:1,models:[],retiredModels:[],defaults:{}}),
 listAssets:async()=>({items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}),listAssetGroups:async()=>({groups:[]}),
 getWorkflowForCanvasItem:async()=>{reads++;return structuredClone(workflow);},
 getWorkflowRuntimeSnapshot:async request=>({workflowId:request.workflowId,documentProjection:{id:request.workflowId,revision:1},runs:[],artifacts:[],selections:[],lastSequence:0}),
 subscribeWorkflowEvents:async request=>({...request,subscriptionToken:'layout-subscription'}),
 unsubscribeWorkflowEvents:async()=>({}),
 getCanvasRuntimeViews:async()=>({workflowId:workflow.id,textViews:[],imageViews:[],videoViews:[]}),
 getAudioGenerationAvailability:async()=>({available:false,runtimeV2Enabled:true,reason:'configuration_required'}),readAudioGenerationEvents:async()=>[],
 getWorkbenchLibraryStatus:async()=>({connections:[],interruptedBatchCount:0,publicationWarnings:0,searchScope:'known-library'}),
 listWorkbenchLibrary:async q=>({items:[],folders:[],total:0,revision:1,scope:q.scope,searchScope:'known-library'}),
 patchUserPreferences:async request=>{Object.assign(settings,request.patch);return{operationId:request.operationId,revision:++revision,preferences:{appearanceTheme:settings.appearanceTheme,interfaceLanguage:settings.interfaceLanguage,desktopPreferences:settings.desktopPreferences}};},
 saveWorkflow:async value=>structuredClone(value),
},{get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw Error('Unimplemented canvas fixture '+String(key))};}});
window.videoTool=api;const host=document.createElement('div');host.id='root';document.body.append(host);const root=createRoot(host);flushSync(()=>root.render(h(App)));
const click=async element=>{check(element,'Missing button');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Canvas click occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const key=async keyCode=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint();};
const nav=label=>button(label,document.querySelector('.app-navigation-rail'));
const checkWorkSurface=()=>{
 const workspace=visible('.app-workspace'),surface=getComputedStyle(workspace),background=surface.backgroundColor;
 check(surface.borderTopLeftRadius==='0px'&&surface.borderTopRightRadius==='0px'&&surface.borderBottomLeftRadius==='0px'&&surface.borderBottomRightRadius==='0px'&&surface.overflowX==='hidden'&&surface.overflowY==='hidden','Work surface uses opaque rectangular clipping');
 for(const [pseudo,edge] of [['::before','left'],['::after','right']]){
  const corner=getComputedStyle(workspace,pseudo),radius=surface.getPropertyValue('--radius-composer').trim();
  check(corner.content!== 'none'&&corner.position==='absolute'&&corner.top==='0px'&&corner[edge]==='0px'&&corner.width===radius&&corner.height===radius,'Corner paint geometry '+pseudo);
  check(corner.pointerEvents==='none'&&Number(corner.zIndex)===29&&corner.backgroundImage.includes('radial-gradient'),'Corner paint preserves pointer input '+pseudo);
 }
 const workspaceBox=workspace.getBoundingClientRect();
 for(const x of [workspaceBox.left+1,workspaceBox.right-2]){
  const hit=document.elementFromPoint(x,workspaceBox.top+1);check(hit!==workspace&&workspace.contains(hit),'Corner paint passes hit testing to workspace descendants');
 }
 for(const selector of ['.view-stage','.canvas-workbench','.canvas-stage','.canvas-stage .react-flow']){
  check(getComputedStyle(visible(selector)).backgroundColor===background,'Discontinuous Canvas surface: '+selector);
 }
 check(getComputedStyle(visible('.workbench-task-panel')).backgroundColor!==background,'Task list needs a subtle independent surface');
 check(getComputedStyle(visible('.workbench-task-panel')).backgroundColor!==getComputedStyle(visible('.app-navigation-rail')).backgroundColor||settings.appearanceTheme==='light','Dark task list merged with navigation rail');
 check(getComputedStyle(visible('.canvas-toolbar')).backgroundColor==='rgba(0, 0, 0, 0)','Toolbar blank area has a backing strip');
 const island=visible('.canvas-operations-island'),islandStyle=getComputedStyle(island),islandBox=island.getBoundingClientRect();
 check(!islandStyle.backgroundColor.startsWith('rgba(')&&islandStyle.boxShadow!=='none'&&islandStyle.borderRadius==='12px','Operation island lost its opaque rounded floating surface');
 const islandHit=document.elementFromPoint(islandBox.left+2,islandBox.top+islandBox.height/2);
 check(island.contains(islandHit),'Node intercepted the operation island');
 const stage=visible('.canvas-stage'),stageBox=stage.getBoundingClientRect(),workbenchBox=visible('.canvas-workbench').getBoundingClientRect(),bar=visible('.canvas-toolbar').getBoundingClientRect();
 check(Math.abs(stageBox.top-workbenchBox.top)<1&&Math.abs(stageBox.bottom-workbenchBox.bottom)<1,'Canvas does not extend behind its toolbar');
 const spacer=visible('.canvas-toolbar-spacer').getBoundingClientRect(),hit=document.elementFromPoint(spacer.x+spacer.width/2,bar.y+bar.height/2);
 check(stage.contains(hit),'Blank toolbar area blocks Canvas input');
 check(parseFloat(visible('.canvas-workbench').style.getPropertyValue('--canvas-toolbar-height'))===bar.height,'Overlay toolbar clearance is stale');
 check(getComputedStyle(visible('.app-navigation-rail')).backgroundColor!==background,'Rail lost its independent caption color');
};
runRendererAudit(async()=>{
 await wait(()=>nav('画板'),'Canvas navigation');await click(nav('画板'));
 await wait(()=>visible('.canvas-workbench .react-flow__viewport'),'Canvas loaded');await paint();
 checkWorkSurface();
 const underlay=visible('.react-flow__node[data-id=toolbar-underlay]').getBoundingClientRect(),island=visible('.canvas-operations-island').getBoundingClientRect();
 check(underlay.left<island.right&&underlay.right>island.left&&underlay.top<island.bottom&&underlay.bottom>island.top,'Real Canvas node does not overlap the floating operation group');
 await auditBridge().capture('canvas-dark-node-under-floating-toolbar');
 const oldTransform=visible('.react-flow__viewport').style.transform,spacer=visible('.canvas-toolbar-spacer').getBoundingClientRect(),toolbarBox=visible('.canvas-toolbar').getBoundingClientRect();
 await auditBridge().input({type:'mouseWheel',x:spacer.x+spacer.width/2,y:toolbarBox.y+toolbarBox.height/2,deltaY:-120});
 await wait(()=>visible('.react-flow__viewport').style.transform!==oldTransform,'Zoom through empty floating toolbar');
 await paint();
 const editor=visible('.canvas-workbench'),initialReads=reads,initialViewport=visible('.react-flow__viewport').style.transform;
 await click(button('收起任务面板',visible('.workbench-task-panel')));check(visible('.canvas-workbench')===editor,'Collapse remounted Canvas');
 await click(nav('画板'));await click(nav('素材库'));await wait(()=>visible('.workbench-library'),'Assets');
 check(document.querySelector('.canvas-workbench')===editor&&!visible('.canvas-workbench'),'Canvas lost during navigation');
 await click(nav('画板'));await wait(()=>visible('.canvas-workbench'),'Return Canvas');
 check(visible('.canvas-workbench')===editor&&reads===initialReads,'Navigation reloaded Canvas');
 await click(nav('设置'));await wait(()=>visible('.general-settings-panel'),'General');
 await click(button('选择界面主题'));await click(button('浅色',visible('[role=listbox]')));await paint();check(document.querySelector('.canvas-workbench')===editor,'Theme remounted Canvas');
 await click(button('选择界面语言'));await click(button('English',visible('[role=listbox]')));await paint();
 const languageRetained=document.querySelector('.canvas-workbench')===editor;
 await click(button('Close',visible('.settings-modal')));await wait(()=>!visible('.settings-modal'),'Close settings');await paint();
 checkWorkSurface();
 const settingsRetained=visible('.canvas-workbench')===editor;
 check(reads===initialReads&&visible('.react-flow__viewport').style.transform===initialViewport,'General preferences reloaded workflow or changed Canvas viewport');
 await auditBridge().capture('canvas-after-navigation-general-preferences');
 flushSync(()=>root.unmount());return{navigationRetained:true,themeRetained:true,languageRetained,settingsRetained,workflowReads:reads,paidCalls:0};
});`

it('retains the actual Canvas editor across task panel and function navigation', async () => {
  const { result } = await runElectronRendererAudit<{
    navigationRetained: boolean; themeRetained: boolean; languageRetained: boolean
    settingsRetained: boolean; workflowReads: number; paidCalls: number
  }>({ label: 'app-layout-canvas-retention', module: canvasModule, width: 1280, height: 820, graphics: 'warp', timeoutMs: 90_000 })
  expect(result).toMatchObject({ navigationRetained: true, themeRetained: true, languageRetained: true, settingsRetained: true, paidCalls: 0 })
}, 120_000)
