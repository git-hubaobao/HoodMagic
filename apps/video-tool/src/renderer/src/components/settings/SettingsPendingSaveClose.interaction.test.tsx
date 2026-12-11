import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('protects pending Settings saves from close and window leave, retaining failed drafts and retry identity', async () => {
  const { result } = await runElectronRendererAudit<{
    scenarios: { language: string; theme: string; cleanSaveProtected: boolean; retryPayloadPreserved: boolean; closes: number; submissions: unknown[]; windowCloseRejections: number }[]
    supplierCalls: number
    nativeWindowCloses: number
  }>({
    label: 'settings-pending-save-close', evidenceDirectory: 'creative-assistant-ux-2026-11-09',
    width: 1180, height: 820, timeoutMs: 45_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {SettingsSessionBoundary} from '/src/renderer/src/components/settings/SettingsSessionBoundary.tsx';
import {ObjectStorageSettings} from '/src/renderer/src/components/settings/ObjectStorageSettings.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as setValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const base={connectionId:'pending-close-local',name:'Local connection',enabled:true,vendor:'aliyun-oss',authMode:'long_term_key',region:'oss-cn-beijing',endpoint:'oss-cn-beijing.aliyuncs.com',bucket:'local-fixture',keyPrefix:'hoodmagic',generatePublicUrl:true,credentialRefreshBeforeExpireSeconds:300,autoCreateSeedanceAsset:false,autoPollAssetActive:false};
const copy=value=>structuredClone(value),host=document.body.appendChild(document.createElement('main')),root=createRoot(host),scenarios=[];
host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';
const panel=()=>document.querySelector('.settings-discard-panel'),save=()=>host.querySelector('.settings-save-button'),name=()=>host.querySelector('.object-storage-panel > label.field input');
runRendererAudit(async()=>{
 for(const [language,theme] of [['zh','light'],['en','dark']]){
  document.documentElement.dataset.theme=theme;document.documentElement.lang=language;
  const zh=language==='zh',closeLabel=zh?'关闭设置':'Close Settings',continueLabel=zh?'继续编辑':'Continue editing',discardLabel=zh?'放弃未保存修改':'Discard unsaved changes',pendingTitle=zh?'设置正在保存':'Settings are being saved',dirtyTitle=zh?'保留未保存的修改？':'Keep your unsaved changes?';
  let current=copy(base),pending,closes=0,windowCloseRejections=0;const submissions=[],errors=[],saved=[],unexpected=[],reads=[];
  const api={
   listObjectStorageConnections:async()=>{reads.push('list');return[copy(current)]},
   getObjectStorageConfig:async()=>{reads.push('default');return copy(current)},
   saveObjectStorageConnection:value=>{
    check(!pending,'one actual public-API save in flight');submissions.push(copy(value));
    return new Promise((resolve,reject)=>{
     pending={value:copy(value),resolve:()=>{current=copy(value);pending=undefined;resolve(copy(current))},reject:()=>{pending=undefined;reject(Error('Controlled local save failure'))}};
    });
   },
   testObjectStorageConnection:async()=>{unexpected.push('connection-test');throw Error('Unexpected external action')},
   testObjectStorageSts:async()=>{unexpected.push('sts-test');throw Error('Unexpected external action')},
   testObjectStorageUploadFile:async()=>{unexpected.push('upload');throw Error('Unexpected external action')},
   setDefaultObjectStorageConnection:async()=>{unexpected.push('set-default');throw Error('Unexpected configuration write')},
   archiveObjectStorageConnection:async()=>{unexpected.push('archive');throw Error('Unexpected configuration write')},
  };
  function Harness(){const[open,setOpen]=useState(true);return open?h(SettingsSessionBoundary,{language,onClose(){closes++;setOpen(false)}},requestClose=>h('section',{className:'settings-modal',style:{position:'fixed',inset:20,overflow:'auto',padding:20,background:'var(--surface-1)'}},h('header',{className:'settings-dialog-header'},h('h1',null,zh?'设置':'Settings'),h('button',{type:'button',className:'secondary-button',onClick:requestClose},closeLabel)),h(ObjectStorageSettings,{api,initialConfig:current,language,onSaved:value=>saved.push(copy(value)),onToast:()=>{},onError:message=>errors.push(message)}))):h('output',{'data-settings-closed':true},'Settings closed')}
  async function mount(key){flushSync(()=>root.render(h(Harness,{key})));await wait(()=>save()&&reads.length>0,'actual storage Settings mounted');await paint()}
  async function assertPendingClose(label){await wait(()=>panel()?.querySelector('h2')?.textContent===pendingTitle,label+' pending heading');check(![...panel().querySelectorAll('button')].some(item=>item.textContent.trim()===discardLabel),label+' offers no discard while saving');check(closes===0&&host.querySelector('.object-storage-panel'),label+' retains Settings owner');check(panel().contains(document.activeElement),label+' confirmation owns focus');check(save().disabled&&save().getAttribute('aria-busy')==='true',label+' retains actual pending save');}
  async function windowCloseBlocked(label){let rejected=false;try{await workspaceLeaveBarrier.prepare('window-close')}catch(error){rejected=String(error).includes('unsaved edits or a pending save')}check(rejected,label+' actual production window-close barrier rejects');windowCloseRejections++;await paint();await assertPendingClose(label)}
  // An unchanged draft still owns an unresolved save: busy alone must protect it.
  await mount(language+'-clean');await click(save());await wait(()=>pending&&submissions.length===1,'clean deferred public API save');
  check(JSON.stringify(submissions[0])===JSON.stringify(base),'clean save captures unchanged real connection identity');
  await click(button(closeLabel,host));await assertPendingClose('clean Settings close');await auditBridge().capture(language+'-pending-clean-close');await click(button(continueLabel,panel()));await wait(()=>!panel(),'continue returns from pending close');
  await windowCloseBlocked('clean window close');await click(button(continueLabel,panel()));await wait(()=>!panel(),'continue returns from window-close barrier');
  check(name().value===base.name,'clean pending save retains connection fields');await click(save());check(submissions.length===1,'disabled repeated activation does not duplicate the pending save');
  pending.resolve();await wait(()=>saved.length===1&&save()?.getAttribute('aria-busy')==='false'&&!save().disabled,'clean save accepted and refreshed');
  await workspaceLeaveBarrier.prepare('window-close');await click(button(closeLabel,host));await wait(()=>closes===1&&host.querySelector('[data-settings-closed]'),'accepted clean save closes safely');check(!panel(),'accepted clean close has no stale discard prompt');await workspaceLeaveBarrier.prepare('window-close');
  flushSync(()=>root.render(null));await paint();closes=0;
  // A failed edited save keeps the same draft, then retries that exact connection.
  await mount(language+'-retry');const edited=zh?'保留失败草稿':'Retain failed draft';await setValue(name(),edited);await click(save());await wait(()=>pending&&submissions.length===2,'edited deferred save');
  const failedPayload=copy(submissions[1]);check(failedPayload.name===edited&&failedPayload.connectionId===base.connectionId,'edited save pins the existing connection identity');
  await click(button(closeLabel,host));await assertPendingClose('edited Settings close');await click(button(continueLabel,panel()));await wait(()=>!panel(),'edited pending close returned');
  await windowCloseBlocked('edited window close');pending.reject();await wait(()=>errors.length===1&&save()?.classList.contains('save-button-error')&&!save().disabled,'actual failed save feedback settled');
  await wait(()=>panel()?.querySelector('h2')?.textContent===dirtyTitle,'failed save restores unsaved-draft decision');check(button(discardLabel,panel()),'discard appears only after failure settles');check(closes===0&&name().value===edited,'failed save preserves edited draft and mounted owner');await auditBridge().capture(language+'-failed-draft-close');
  await click(button(continueLabel,panel()));await wait(()=>!panel(),'continue preserves failed draft');check(name().value===edited,'continued failed draft is editable');await click(save());await wait(()=>pending&&submissions.length===3,'explicit retry captured');
  check(JSON.stringify(submissions[2])===JSON.stringify(failedPayload),'retry preserves exact failed payload and connection ID');await click(save());check(submissions.length===3,'pending retry suppresses duplicate activation');
  await click(button(closeLabel,host));await assertPendingClose('retry Settings close');await click(button(continueLabel,panel()));await wait(()=>!panel(),'return to pending retry');pending.resolve();
  await wait(()=>saved.length===2&&save()?.getAttribute('aria-busy')==='false'&&!save().disabled,'retry accepted once and refreshed');check(name().value===edited&&current.name===edited&&errors.length===1,'accepted retry preserves field and one failure report');
  await workspaceLeaveBarrier.prepare('window-close');await click(button(closeLabel,host));await wait(()=>closes===1&&host.querySelector('[data-settings-closed]'),'accepted retry closes safely');check(!panel(),'saved retry has no dirty confirmation');await workspaceLeaveBarrier.prepare('window-close');
  check(unexpected.length===0,'no supplier test/upload or unrelated configuration mutation');scenarios.push({language,theme,cleanSaveProtected:true,retryPayloadPreserved:true,closes,submissions,windowCloseRejections,errors,acceptedReceipts:saved,readRefreshes:reads,unexpected});flushSync(()=>root.render(null));await paint();
 }
 root.unmount();await workspaceLeaveBarrier.prepare('window-close');return{scenarios,supplierCalls:0,nativeWindowCloses:0,classification:'Actual SettingsSessionBoundary, SettingsDraftSession, ModalSurface, ObjectStorageSettings and renderer window-close barrier in isolated Electron; deferred public save API fixture; DOM input only. No production Main persistence, supplier request, OS window close or close IPC.'};
});`,
  })
  expect(result.scenarios).toHaveLength(2)
  for (const scenario of result.scenarios) {
    expect(scenario.cleanSaveProtected).toBe(true)
    expect(scenario.retryPayloadPreserved).toBe(true)
    expect(scenario.closes).toBe(1)
    expect(scenario.submissions).toHaveLength(3)
    expect(scenario.windowCloseRejections).toBe(2)
  }
  expect(result.supplierCalls).toBe(0)
  expect(result.nativeWindowCloses).toBe(0)
}, 60_000)
