import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/management.css';
import {createElement as h,useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {ProviderInstallationRemovalDialog} from '/src/renderer/src/components/settings/ProviderInstallationRemovalDialog.tsx';
import {getMediaCatalogCopy} from '/src/renderer/src/components/settings/mediaCatalogSettingsCopy.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';

const copy=getMediaCatalogCopy('zh');
const installation={id:'fixture-installation',providerDefinitionId:'openai-compatible',connectionKind:'custom',vendorGroupId:'openai',providerLabel:'OpenAI',label:'受控测试供应商',mediaKinds:['text'],modelCount:1,fieldStatuses:[],credentialState:'configured',enabled:true};
const models=[{id:'fixture-model',installationId:installation.id,providerLabel:installation.providerLabel,label:'Fixture text',upstreamModel:'fixture-text',mediaKind:'text',availability:'available',catalogSource:'manual',supportState:'supported',lifecycle:'managed',runtimeReadiness:'ready',enabled:true,isDefault:true}];
let inspections=0,removals=0,settledRemovals=0,holdRemoval=false,releaseRemoval,inspectionState='allowed',holdInspection=false,releaseInspection,rejectRemoval=false;
const acknowledgedOwners=[],refreshedOwners=[];
const publicApi={
  inspectProviderInstallationRemoval:async()=>{inspections++;const state=inspectionState;if(holdInspection)await new Promise(resolve=>{releaseInspection=resolve});return {providerInstallationId:installation.id,state,historicalUnknownCount:0,activeTaskCount:state==='active_execution'?2:0,confirmationToken:'fixture-confirmation'}},
  removeProviderInstallation:async()=>{removals++;if(holdRemoval)await new Promise(resolve=>{releaseRemoval=resolve});if(rejectRemoval)throw new Error('provider_configuration_state_changed');settledRemovals++},
};
const settings={busy:false,refresh:async()=>{},run:async operation=>operation(),runRemoval:async(_id,operation,options)=>{try{return await operation()}catch(error){options.onError(error.message);return false}}};
const nativeClick=async element=>{
  check(element,'Missing native pointer target');
  const rect=element.getBoundingClientRect(),x=Math.round(rect.x+rect.width/2),y=Math.round(rect.y+rect.height/2);
  const hit=document.elementFromPoint(x,y);
  check(hit===element||element.contains(hit),'Native pointer target is occluded');
  await auditBridge().input({type:'mouseMove',x,y});
  await auditBridge().input({type:'mouseDown',x,y,button:'left'});
  await auditBridge().input({type:'mouseUp',x,y,button:'left'});
  await paint();
};
const nativeKey=async keyCode=>{
  await auditBridge().input({type:'keyDown',keyCode});
  await auditBridge().input({type:'keyUp',keyCode});
  await paint();
};
const isInert=element=>{
  for(let current=element;current instanceof HTMLElement;current=current.parentElement)
    if(current.inert||current.hasAttribute('inert'))return true;
  return false;
};
const button=(text,parent=document)=>[...parent.querySelectorAll('button')].find(item=>item.textContent.trim()===text||item.getAttribute('aria-label')===text);
function InlineHarness({ownerVersion=0}={}){
  const [open,setOpen]=useState(true);
  const [removalOpen,setRemovalOpen]=useState(false);
  const [removed,setRemoved]=useState(false);
  return h(ModalSurface,{open,labelledBy:'settings-title',backdropClassName:'settings-dialog-backdrop',surfaceClassName:'settings-dialog',onClose:()=>{}},
    h('h2',{id:'settings-title'},'供应商设置'),
    h('input',{id:'parent-draft',defaultValue:'保留父设置草稿'}),
    h('button',{id:'open-removal',type:'button',onClick:()=>setRemovalOpen(true)},'打开移除确认'),
    removed?h('output',{id:'removed-state'},'已移除'):null,
    removalOpen?h(ProviderInstallationRemovalDialog,{copy,publicApi,settings:{...settings,refresh:async()=>{refreshedOwners.push(ownerVersion)}},installation,models,onClose:()=>setRemovalOpen(false),onRemoved:()=>{acknowledgedOwners.push(ownerVersion);setRemoved(true);setRemovalOpen(false)}}):null
  );
}
function PortalHarness(){
  const [open,setOpen]=useState(true);
  const [childOpen,setChildOpen]=useState(true);
  return h(ModalSurface,{open,labelledBy:'portal-parent-title',backdropClassName:'settings-dialog-backdrop',surfaceClassName:'settings-dialog',onClose:()=>{}},
    h('h2',{id:'portal-parent-title'},'Portal parent'),
    h('input',{id:'portal-parent-input',defaultValue:'parent'}),
    childOpen?h(ModalSurface,{open:true,portal:true,labelledBy:'portal-child-title',backdropClassName:'settings-dialog-backdrop',surfaceClassName:'settings-dialog',onClose:()=>setChildOpen(false)},
      h('h2',{id:'portal-child-title'},'Portal child'),
      h('input',{id:'portal-child-input',defaultValue:'child'}),
      h('button',{id:'portal-close',type:'button',onClick:()=>setChildOpen(false)},'关闭子模态')
    ):null
  );
}
const host=document.createElement('main');
host.style.cssText='width:900px;height:650px;padding:24px;box-sizing:border-box;background:var(--surface-app)';
document.body.append(host);
const root=createRoot(host);
runRendererAudit(async()=>{
  const result={};
  flushSync(()=>root.render(h(InlineHarness)));
  await paint();
  await nativeClick(document.getElementById('open-removal'));
  await wait(()=>document.querySelector('[role=dialog] .settings-dialog-body'),'inline removal dialog');
  await wait(()=>inspections===1,'initial removal inspection');
  const removalDialog=document.querySelector('[role=dialog] .settings-dialog-body').closest('[role=dialog]');
  const parentDraft=document.getElementById('parent-draft');
  check(isInert(parentDraft),'Inline parent branch must stay inert');
  result.inlineParentBlocked=true;
  const checkAgain=button('重新检查',removalDialog);
  await nativeClick(checkAgain);
  await wait(()=>inspections===2,'native check-again click');
  result.inlineNativeMouse=true;
  const cancel=button('取消',removalDialog);
  cancel.focus();
  await nativeKey('Enter');
  await wait(()=>!document.querySelector('[role=dialog] .settings-dialog-body'),'native keyboard cancel');
  result.inlineNativeKeyboard=true;
  await nativeClick(document.getElementById('open-removal'));
  await wait(()=>document.querySelector('[role=dialog] .settings-dialog-body'),'reopened removal dialog');
  await wait(()=>inspections===3,'reopened removal inspection');
  const remove=button('移除供应商',document.querySelector('[role=dialog]'));
  holdRemoval=true;
  await nativeClick(remove);
  await wait(()=>removals===1&&remove.disabled,'native removal submit');
  await wait(()=>button('取消',document.querySelector('[role=dialog]'))?.disabled===false,'long removal can leave');
  result.inlineNativeRemoval=true;
  result.longRemovalCanLeave=true;
  await nativeClick(button('取消',document.querySelector('[role=dialog]')));
  await wait(()=>!document.querySelector('[role=dialog] .settings-dialog-body'),'leave pending removal');
  check(removals===1,'Leaving the removal wait must not submit again');
  releaseRemoval();
  await wait(()=>settledRemovals===1,'detached removal settled');
  holdRemoval=false;
  flushSync(()=>root.render(h(InlineHarness)));
  await paint();
  await nativeClick(document.getElementById('open-removal'));
  await wait(()=>document.querySelector('[role=dialog] .settings-dialog-body'),'successful removal dialog');
  await wait(()=>inspections===4,'successful removal inspection');
  await nativeClick(button('移除供应商',document.querySelector('[role=dialog]')));
  await wait(()=>removals===2&&document.getElementById('removed-state'),'successful removal completion');
  result.inlineNativeRemovalSuccess=true;
  // Main can publish removal while the original IPC response is still pending.
  // Querying that result must complete the UI without a second mutation.
  flushSync(()=>root.render(h(InlineHarness,{key:'query-recovery'})));
  await paint();
  await nativeClick(document.getElementById('open-removal'));
  await wait(()=>inspections===5,'result-query initial inspection');
  holdRemoval=true;
  await nativeClick(button('移除供应商',document.querySelector('[role=dialog]')));
  await wait(()=>removals===3&&button('取消',document.querySelector('[role=dialog]'))?.disabled===false,'result-query waiting');
  // A Settings refresh may change callbacks while the original Main invocation
  // is pending. It must not reset the inspection lifetime or leave timer.
  flushSync(()=>root.render(h(InlineHarness,{key:'query-recovery',ownerVersion:1})));
  await paint();
  check(inspections===5&&removals===3,'Parent callback refresh restarted the pending inspection or mutation');
  check(button('取消',document.querySelector('[role=dialog]'))?.disabled===false,'Parent refresh locked the wait screen');
  inspectionState='removed';
  await nativeClick(button('查询提交结果',document.querySelector('[role=dialog]')));
  await wait(()=>document.getElementById('removed-state')&&!document.querySelector('[role=dialog] .settings-dialog-body'),'query recovers published removal');
  check(removals===3,'Result query must never repeat removal');
  releaseRemoval();
  await wait(()=>settledRemovals===3,'late queried removal acknowledgement');
  check(acknowledgedOwners.at(-1)===1&&refreshedOwners.at(-1)===1,'Query completion did not use the latest Settings owner');
  result.queryRecoversWithoutResubmission=true;
  result.parentCallbackRefreshKeepsPendingIdentity=true;
  holdRemoval=false;
  inspectionState='allowed';
  flushSync(()=>root.render(h(PortalHarness)));
  await paint();
  const portalInput=document.getElementById('portal-child-input');
  const portalClose=document.getElementById('portal-close');
  const portalParentInput=document.getElementById('portal-parent-input');
  check(isInert(portalParentInput),'Portal parent branch must stay inert '+JSON.stringify([...document.querySelectorAll('.modal-surface-backdrop')].map(backdrop=>({top:backdrop.getAttribute('data-modal-top'),inert:backdrop.inert,html:backdrop.parentElement?.outerHTML.slice(0,300)}))));
  portalInput.focus();
  await nativeKey('End');
  result.portalInputKeptFocus=document.activeElement===portalInput;
  await nativeClick(portalClose);
  await wait(()=>!document.getElementById('portal-close'),'native portal close');
  result.portalNativeMouse=true;
  for(const state of ['active_execution','inspection_failed']){
    inspectionState=state;
    flushSync(()=>root.render(h(InlineHarness,{key:state})));
    await paint();
    await nativeClick(document.getElementById('open-removal'));
    await wait(()=>document.querySelector('.settings-dialog-body [role=alert]'),'native blocked removal state '+state);
    const dialog=document.querySelector('.settings-dialog-body').closest('[role=dialog]');
    check(button('移除供应商',dialog).disabled,'Blocked inspection permits removal');
    check(!button('取消',dialog).disabled,'Blocked inspection cannot be cancelled');
    await nativeClick(button('取消',dialog));
    await wait(()=>!document.querySelector('.settings-dialog-body'),'cancel blocked inspection '+state);
  }
  result.nativeBlockedAndFailedInspectionCancel=true;
  inspectionState='inspection_failed';
  holdInspection=true;
  flushSync(()=>root.render(h(InlineHarness,{key:'checking-cancel'})));
  await paint();
  await nativeClick(document.getElementById('open-removal'));
  await wait(()=>releaseInspection&&document.querySelector('.settings-dialog-body output:not([role=alert])'),'pending inspection');
  await nativeClick(button('取消',document.querySelector('.settings-dialog-body').closest('[role=dialog]')));
  check(!document.querySelector('.settings-dialog-body'),'Checking dialog cannot be cancelled');
  holdInspection=false;
  inspectionState='allowed';
  await nativeClick(document.getElementById('open-removal'));
  await wait(()=>!button('移除供应商',document.querySelector('.settings-dialog-body').closest('[role=dialog]'))?.disabled,'fresh inspection after cancellation');
  releaseInspection();
  await paint();
  check(!document.querySelector('.settings-dialog-body [role=alert]'),'Late cancelled inspection contaminated the new dialog');
  rejectRemoval=true;
  await nativeClick(button('移除供应商',document.querySelector('.settings-dialog-body').closest('[role=dialog]')));
  await wait(()=>document.querySelector('.settings-dialog-body [role=alert]'),'removal publication failure');
  const failed=document.querySelector('.settings-dialog-body').closest('[role=dialog]');
  check(!button('取消',failed).disabled,'Failed submission cannot be cancelled');
  await nativeClick(button('取消',failed));
  result.nativeCheckingCancelAndLateIsolation=true;
  result.nativeSubmissionFailureCancel=true;
  root.unmount();
  host.remove();
  return result;
});
`

it('accepts native mouse and keyboard input in nested inline and portal modals while isolating the parent', async () => {
  const { result } = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'provider-removal-nested-native-input',
    module,
    width: 1024,
    height: 768,
    graphics: 'software',
    evidenceDirectory: 'ui-optimization',
  })

  expect(result).toEqual({
    inlineParentBlocked: true,
    inlineNativeMouse: true,
    inlineNativeKeyboard: true,
    inlineNativeRemoval: true,
    longRemovalCanLeave: true,
    inlineNativeRemovalSuccess: true,
    queryRecoversWithoutResubmission: true,
    parentCallbackRefreshKeepsPendingIdentity: true,
    portalInputKeptFocus: true,
    portalNativeMouse: true,
    nativeBlockedAndFailedInspectionCancel: true,
    nativeCheckingCancelAndLateIsolation: true,
    nativeSubmissionFailureCancel: true,
  })
}, 90_000)
