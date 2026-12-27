import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import App from '/src/renderer/src/App.tsx';import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
const settings=createDefaultVideoToolSettings(),requests=[],session={projects:[],conversations:[],folders:[{id:'folder',name:'验收文件夹',sortOrder:0,createdAt:'2026-10-09T00:00:00Z',updatedAt:'2026-10-09T00:00:00Z'}],workspaceItems:[]};let fail=true,zoom=1,revision=0;
const clone=v=>structuredClone(v);
const api=new Proxy({projectFileWindow:false,getSettings:async()=>clone(settings),getSessionState:async()=>clone(session),listProviderRuntimeCatalog:async()=>({schemaVersion:1,models:[],retiredModels:[],defaults:{}}),listAssets:async()=>({items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}),listAssetGroups:async()=>({groups:[]}),
getWorkbenchLibraryStatus:async()=>({connections:[{id:'cloud',name:'隔离云端连接',provider:'oss',enabled:true,archived:false}],interruptedBatchCount:0,publicationWarnings:0,searchScope:'known-library'}),
listWorkbenchLibrary:async query=>({items:[{entry:{id:'entry',title:'本地素材示例',source:{kind:'managed_file',fileId:'fixture'},contentKind:'text',availability:'available',revision:1,createdAt:'2026-10-09T00:00:00Z',updatedAt:'2026-10-09T00:00:00Z'},placement:{id:'placement',entryId:'entry',scope:query.scope,folderId:null,revision:1}}],folders:[],total:1,revision:1,scope:query.scope,searchScope:'known-library'}),
queryWorkbenchTemplates:async()=>({items:[],folders:[],total:0,revision:1}),
creative:async request=>request.type==='snapshot'?{snapshot:{projects:[],sessions:[],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0}}:{result:[]},
patchUserPreferences:async request=>{Object.assign(settings,request.patch);return{operationId:request.operationId,revision:++revision,preferences:{appearanceTheme:settings.appearanceTheme,interfaceLanguage:settings.interfaceLanguage}}},
createWorkspaceItem:async request=>{requests.push(clone(request));if(fail)throw Error('Injected create failure');return clone(session)},
},{get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw Error('Unimplemented fixture '+String(key))}}});
window.videoTool=api;const host=document.createElement('div');host.id='root';document.body.append(host);createRoot(host).render(h(App));
const click=async element=>{check(element,'Missing click target');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Occluded '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const key=async keyCode=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint()};
const nav=label=>button(label,visible('.app-navigation-rail'));
const dismiss=async()=>{for(const b of document.querySelectorAll('.notification-dismiss'))await click(b)};
runRendererAudit(async()=>{
await wait(()=>visible('.creative-workspace'),'Empty profile starts Creative Assistant');
check([...document.querySelectorAll('.nav-list .nav-button')].map(x=>x.getAttribute('aria-label')).join('|')==='创作助手|画板|工具箱|素材库|模板库|生成任务历史','Navigation order');
await click(nav('画板'));
const opener=await wait(()=>visible('.workbench-task-panel .new-task-button'),'Canvas ready');
check(opener===button('新建画板',visible('.workbench-task-panel'))&&opener.getBoundingClientRect().height===40&&getComputedStyle(opener).borderRadius==='9999px','Primary board geometry');
await click(opener);
const dialog=await wait(()=>visible('.new-task-dialog'),'new board dialog');
check(dialog.textContent.includes('画板名称')&&!dialog.textContent.includes('任务类型')&&!dialog.querySelector('input[type=radio],.workspace-kind-card,.eyebrow'),'Compact canvas-only creation');
const name=dialog.querySelector('label input'),folder=button('文件夹',dialog);
check(name.value==='新画板'&&document.activeElement===name,'Default name/focus');
await setValue(name,'保留的名称');name.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));name.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));name.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true}));await paint();check(requests.length===0&&visible('.new-task-dialog'),'IME submitted or closed');name.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
folder.focus();await key('Down');
await wait(()=>visible('[role=listbox] [role=option][aria-selected=true]')===document.activeElement,'Selected folder receives focus');
await key('Down');check(document.activeElement.dataset.value==='folder','Arrow key moves to the fixture folder');
await key('Enter');
check(folder.dataset.value==='folder'&&folder.getAttribute('aria-expanded')==='false'&&document.activeElement===folder&&requests.length===0,'Keyboard selection returns focus without submitting');
await click(button('创建',dialog));
await wait(()=>requests.length===1&&!button('创建',dialog).disabled&&visible('.notification-card[role=alert]'),'Failed create completes with feedback');
check(visible('.new-task-dialog')&&name.value==='保留的名称'&&folder.dataset.value==='folder','Failure lost input');
await auditBridge().capture('new-board-zh-dark-failure-preserved');await dismiss();
fail=false;name.focus();await key('Enter');await wait(()=>!visible('.new-task-dialog'),'Enter creates');check(requests.length===2&&requests.every(request=>request.kind==='canvas'&&request.title==='保留的名称'&&request.folderId==='folder'),'Creation request');await dismiss();
await click(opener);await key('Escape');await wait(()=>!visible('.new-task-dialog'),'Escape closes');await paint();check(document.activeElement===opener,'Focus return');
for(const tab of ['local','cloud','portrait']){await click(nav('素材库'));await wait(()=>visible('.workbench-library'),'library');await click(document.querySelector('[data-library-tab='+tab+']'));await paint();await paint();const top=await wait(()=>visible('.library-topbar'),'Active library toolbar'),root=visible('.workbench-library');check(visible('[data-library-tab='+tab+'][aria-pressed=true]')&&top.hasAttribute('data-notification-topbar')&&getComputedStyle(top).backgroundColor!==getComputedStyle(root).backgroundColor,'Library active scope and toolbar');check(root.scrollWidth<=root.clientWidth+1,'Library horizontal overflow');await auditBridge().capture('library-'+tab+'-dark');}
await click(nav('模板库'));await wait(()=>visible('.templates-header'),'templates');check(document.querySelector('.workbench-templates').dataset.templateMode==='page','Page mode');await auditBridge().capture('templates-page-dark');
await click(nav('设置'));await wait(()=>visible('.general-settings-panel'),'General settings');await click(button('选择界面主题'));await click(button('浅色',visible('[role=listbox]')));await wait(()=>document.documentElement.dataset.theme==='light','light');await wait(()=>!visible('[role=listbox]'),'Theme menu closed');await dismiss();await click(button('选择界面语言'));await click(button('English',visible('[role=listbox]')));await wait(()=>document.documentElement.lang==='en-US'&&!visible('[role=listbox]'),'English');
check(button('Select interface language',visible('.settings-modal')).textContent.includes('English'),'English selected');
await click(button('Close',visible('.settings-modal')));await wait(()=>!visible('.settings-modal'),'Settings closed');
await click(nav('Canvas'));await wait(()=>visible('.workbench-task-panel .new-task-button')?.textContent.includes('New board'),'English canvas');await dismiss();
await auditBridge().viewport({width:1280,height:800,zoom:1.5});zoom=1.5;
await wait(()=>nav('Canvas').getAttribute('aria-expanded')==='false','Narrow canvas collapses the panel');
await click(nav('Canvas'));await click(button('New board',await wait(()=>visible('.workbench-task-panel'),'Narrow canvas drawer')));await wait(()=>visible('.new-task-dialog'),'English dialog');const en=visible('.new-task-dialog'),r=en.getBoundingClientRect();check(en.textContent.includes('Board name')&&button('Folder',en)&&!en.querySelector('input[type=radio]')&&en.scrollWidth<=en.clientWidth+1&&r.bottom<=innerHeight,'English scaled board dialog');await Promise.all(en.closest('.dialog-backdrop').getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})));await paint();check(getComputedStyle(en.closest('.dialog-backdrop')).opacity==='1','Dialog entrance did not settle');await auditBridge().capture('new-board-en-light-150');await key('Escape');
await wait(()=>!visible('.new-task-dialog'),'English dialog closed');
await click(button('Hide task panel',visible('.workbench-task-panel')));
await wait(()=>!visible('.workbench-task-panel'),'Canvas drawer closed');
await click(nav('Templates'));await wait(()=>visible('.templates-header'),'English templates');await auditBridge().capture('templates-page-en-light-150');await click(nav('Assets'));await wait(()=>visible('.workbench-library'),'English library');await auditBridge().capture('library-en-light-150');
return {fullApp:true,requests:requests.length,imeProtected:true,failurePreserved:true,folderKeyboard:true,focusRestored:true,paidCalls:0};});`

it('accepts compact board creation and library partitions through the complete App with an isolated bridge', async () => {
  const { result } = await runElectronRendererAudit({ label:'feedback-pages-app', module, width:1280, height:800, timeoutMs:90000 })
  expect(result).toMatchObject({ fullApp:true, requests:2, imeProtected:true, failurePreserved:true, folderKeyboard:true, focusRestored:true, paidCalls:0 })
}, 120000)
