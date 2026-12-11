import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {createCanvasNodeController} from '/src/renderer/src/workflow/canvasNodeController.ts';
import {trackCanvasDocumentOperation} from '/src/renderer/src/features/canvas/application/CanvasPendingDocumentOperations.ts';
import {useCanvasSurfaceReload} from '/src/renderer/src/features/canvas/hooks/useCanvasSurfaceReload.ts';
import {CanvasToolbar} from '/src/renderer/src/features/canvas/components/CanvasToolbar.tsx';
import {CanvasQueryClient} from '/src/renderer/src/features/canvas/application/CanvasQueryClient.ts';
import {OwnedNotificationChannels} from '/src/renderer/src/app/NotificationOwnership.ts';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,setAuditValue as setValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100dvh;background:var(--surface-app)';document.body.append(host);
const root=createRoot(host);const clone=value=>structuredClone(value);let currentZoom=1,ordinal=0;
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
const promptText=workflow=>workflow.nodes.find(node=>node.type==='prompt')?.data.text??'';
const withText=(workflow,text)=>({...clone(workflow),nodes:workflow.nodes.map(node=>node.type==='prompt'?{...clone(node),data:{...clone(node.data),text}}:clone(node))});
function fixture(name){
 const initial=createPrimaryWorkflow('reload-'+name+'-'+(++ordinal),'2026-10-14T00:00:00.000Z');
 const previous=withText(initial,'previous'),future=withText(initial,'future');
 const f={name,itemId:initial.projectId,trace:[],errors:[],toasts:[],resets:0,commandResets:0,runtimeApplied:0,retained:0,reads:0,
  flushes:0,assets:0,summaryReads:0,generation:0,phase:'idle',status:'idle',ack:clone(initial),remote:undefined,pending:undefined,
  historyRef:{current:{...createHistory(initial),past:[previous],pastOperations:[undefined],future:[future],futureOperations:[undefined]}},
  mountedRef:{current:true},reloadingRef:{current:false},languageRef:{current:'en'},selectedNodeIdRef:{current:'prompt-1'},
  selectionPromiseRef:{current:undefined},canvasViewStateRef:{current:{viewport:{x:11,y:22,zoom:.8},panelWidth:320}},
  viewport:{x:44,y:55,zoom:.65},appliedViewport:undefined,controller:undefined,
  nodeControllerRef:{current:createCanvasNodeController(initial.nodes,'prompt-1')},pendingDocumentOperationsRef:{current:new Set()},
  uploadingAssetNodeIds:new Set(),detachingAssetNodeIds:new Set(),
 };
 const notices=new OwnedNotificationChannels(),callbacks=notices.bind({kind:'canvas',itemId:f.itemId,sessionId:'visit-'+ordinal});
 f.notices=notices;f.callbacks=callbacks;callbacks.showError('Original canvas error');
 f.autosave={
  getSnapshot:()=>({status:f.status,...(f.rejection?{rejection:f.rejection}:{})}),
  getAcknowledgedWorkflow:()=>f.ack,
  settleInFlight:async()=>{f.trace.push('settle');if(f.settleDeferred)await f.settleDeferred.promise;if(f.settleFailure)throw f.settleFailure},
  flush:async workflow=>{f.trace.push('flush');f.flushes++;f.flushed=clone(workflow);if(f.flushDeferred)await f.flushDeferred.promise;if(f.flushFailure)throw f.flushFailure;
   f.ack={...clone(workflow),revision:f.ack.revision+1};return clone(f.ack)},
  reset:workflow=>{f.trace.push('reset');f.resets++;f.ack=clone(workflow)},
 };
 f.commandClient={exportPendingCommand:()=>f.pending,reset:workflow=>{f.commandResets++;f.lastCommandReset=clone(workflow)}};
 f.queryClient=new CanvasQueryClient({getWorkflowForCanvasItem:async itemId=>{
  f.trace.push('read');f.reads++;check(itemId===f.itemId,'Reload queried another workspace item');
  if(f.readDeferred)return f.readDeferred.promise;
  if(f.readFailure)throw f.readFailure;
  return clone(f.readScript?.shift()??f.remote??f.ack);
 }});
 f.prepareRuns=async(workflow,signal)=>{
  f.trace.push('runtime');f.preparedWorkflow=clone(workflow);if(f.onPrepare)f.onPrepare(workflow);
  if(f.runtimeDeferred)await f.runtimeDeferred.promise;
  if(f.runtimeFailure)throw f.runtimeFailure;
  if(signal.aborted)return;
  return()=>{f.runtimeApplied++;f.trace.push('apply-runtime')};
 };
 f.api={listImportedCanvasResults:async workflowId=>{
  f.summaryReads++;check(workflowId===initial.id,'Imported projections queried another workflow');
  if(f.summaryFailure)throw f.summaryFailure;return[{snapshotId:'summary-'+name}];
 }};
 f.assetsRefresh=async()=>{f.trace.push('assets');f.assets++;if(f.assetsFailure)throw f.assetsFailure};
 f.blurCommit=value=>{
  if(value===promptText(f.historyRef.current.present))return;
  check(!f.reloadingRef.current,'Reload locked editing before the final blur commit');
  f.trace.push('blur');f.historyRef.current={...f.historyRef.current,present:withText(f.historyRef.current.present,value)};
 };
 return f;
}
function Harness({f}){
 const [phase,setPhase]=useState('idle'),[,rerender]=useState(0);
 useEffect(()=>()=>{f.mountedRef.current=false},[f]);
 const reload=useCanvasSurfaceReload({
  assetActions:{closeCanvasMenu:()=>f.trace.push('close-menu'),closeReferencePicker:options=>{check(options.restoreFocus===false,'Reload restored picker focus');f.trace.push('close-picker')}},
  props:{api:f.api,itemId:f.itemId,queryClient:f.queryClient,onRefreshAssets:f.assetsRefresh,captureErrorDismissal:messages=>f.callbacks.captureErrorDismissal(messages),
   onToast:message=>{f.toasts.push(message);f.callbacks.showToast(message)},onError:message=>{f.errors.push(message);f.callbacks.showError(message)}},
  scopes:{
   documentView:{cancelPointer:()=>f.trace.push('cancel-pointer')},
   runtimeModel:{prepareRuns:f.prepareRuns},
   foundation:{
    assetInsertionCoordinatorRef:{current:{clear:()=>f.trace.push('clear-insertion')}},
    canvasViewStateRef:f.canvasViewStateRef,historyRef:f.historyRef,languageRef:f.languageRef,mountedRef:f.mountedRef,
    persistenceActions:{autosave:f.autosave,canvasCommandClient:f.commandClient,clearSaveTimer:()=>f.trace.push('clear-timer'),retainCanvasDraft:async()=>{f.retained++;if(f.retainFailure)throw f.retainFailure}},
    reactFlow:{getViewport:()=>clone(f.viewport),setViewport:(value,options)=>{check(options.duration===0,'Reload animated viewport');f.appliedViewport=clone(value);return Promise.resolve(true)}},
    reloadingRef:f.reloadingRef,
    replaceHistory:history=>{f.trace.push('replace-history');f.historyRef.current=history;rerender(value=>value+1)},
    selection:{nodeControllerRef:f.nodeControllerRef,selectedNodeIdRef:f.selectedNodeIdRef,replaceNodeController:controller=>{f.controller=controller;f.nodeControllerRef.current=controller},
     reconcileSelection:workflow=>{if(!workflow.nodes.some(node=>node.id===f.selectedNodeIdRef.current))f.selectedNodeIdRef.current=undefined}},
    selectionPromiseRef:f.selectionPromiseRef,
    pendingDocumentOperationsRef:f.pendingDocumentOperationsRef,uploadingAssetNodeIds:f.uploadingAssetNodeIds,detachingAssetNodeIds:f.detachingAssetNodeIds,
    setReloadGeneration:update=>{f.generation=typeof update==='function'?update(f.generation):update},
    setReloadImportedSummaries:value=>{f.importedSummaries=value},
    setReloadPhase:value=>{f.phase=value;setPhase(value)},
   },
  },
 });
 f.reload=()=>{const promise=reload();f.latest=promise;return promise};
 return h('section',{className:'canvas-workbench'},
  h(CanvasToolbar,{language:f.languageRef.current,labels:{undo:'Undo',redo:'Redo'},persistenceStatus:f.status,persistenceLabel:'Saved',activeRunsLabel:'0 running',
   mutationsDisabled:f.reloadingRef.current,pastCount:f.historyRef.current.past.length,futureCount:f.historyRef.current.future.length,execute:()=>{},
   reloadPhase:phase,onReload:f.reload}),
  h('textarea',{id:'prompt-editor',defaultValue:promptText(f.historyRef.current.present),onBlur:event=>f.blurCommit(event.currentTarget.value),style:{margin:24,width:320,height:100}}),
  h('output',{'data-audit-reload-phase':phase},phase));
}
const mount=async f=>{flushSync(()=>root.render(h(Harness,{f,key:f.itemId})));await paint()};
const settle=async f=>{await f.latest;await paint()};
const clickReload=async()=>{
 const button=document.querySelector('.canvas-toolbar-icons button:nth-child(3)'),box=button.getBoundingClientRect();
 check(!button.disabled,'Reload unexpectedly disabled');
 const x=box.x+box.width/2,y=box.y+box.height/2;
 check(button.contains(document.elementFromPoint(x,y)),'Reload native pointer target obstructed');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*currentZoom,y:y*currentZoom,button:'left'});
 await paint();
};
const unchanged=(f,history,label)=>{
 check(f.historyRef.current===history,label+' replaced the current history');
 check(f.resets===0&&f.commandResets===0&&f.runtimeApplied===0&&f.generation===0,label+' partially committed a new document/runtime');
 check(f.toasts.length===0,label+' announced false reload success');
};
runRendererAudit(async()=>{
 const results=[];
 // A trusted toolbar pointer must blur and persist the final textarea character before reading.
 for(const language of ['zh','en'])for(const theme of ['dark','light'])for(const zoom of [1,1.25]){
  const f=fixture('blur-'+language+'-'+theme+'-'+zoom);f.languageRef.current=language;document.documentElement.dataset.theme=theme;currentZoom=zoom;
  await auditBridge().viewport({width:zoom===1?1276:980,height:zoom===1?820:680,zoom});await mount(f);
  const input=document.getElementById('prompt-editor');input.focus();input.setSelectionRange(input.value.length,input.value.length);
  await setValue(input,input.value+'z');
  check(input.value.endsWith('z'),'Final textarea fixture character was not entered');
  await clickReload();await settle(f);
  check(/z$/i.test(promptText(f.flushed)),'Flush missed the final blur character');
  check(f.trace.indexOf('blur')<f.trace.indexOf('flush')&&f.trace.indexOf('flush')<f.trace.indexOf('read'),'Reload read before committing and flushing editor');
  check(f.resets===1&&f.commandResets===1&&f.runtimeApplied===1&&f.generation===1,'Reload did not publish one complete state');
  check(f.historyRef.current.past.length===0&&f.historyRef.current.future.length===0,'Success retained obsolete undo/redo baseline');
  check(f.controller.primarySelectedNodeId==='prompt-1'&&f.selectedNodeIdRef.current==='prompt-1','Success lost valid selection');
  check(f.appliedViewport===undefined&&JSON.stringify(f.canvasViewStateRef.current.viewport)===JSON.stringify(f.viewport),'Success changed zoom/pan or scheduled a stale viewport mutation');
  check(f.importedSummaries?.[0]?.snapshotId==='summary-'+f.name,'Success missed imported result projection');
  check(f.toasts[0]===getCopy(language).canvas.canvasReloaded,'Wrong-language success');
  await auditBridge().capture('reload-blur-'+language+'-'+theme+'-'+Math.round(zoom*100));
  results.push({case:'blur-commit',language,theme,zoom});
 }
 currentZoom=1;await auditBridge().viewport({width:1276,height:820,zoom:1});
 for(const failure of ['runtime','assets','summary','save']){
  const f=fixture('failure-'+failure);f[failure==='save'?'flushFailure':failure+'Failure']=new Error(failure+' fixture failure');
  await mount(f);const history=f.historyRef.current;await f.reload();await paint();
  unchanged(f,history,failure);check(f.phase==='failed'&&!f.reloadingRef.current&&f.errors.length===1,failure+' did not expose a retryable failure');
  results.push({case:'failure-'+failure});
 }
 {
  const f=fixture('pending');f.pending={commandId:'original-command'};await mount(f);const history=f.historyRef.current;
  await f.reload();await paint();unchanged(f,history,'unknown receipt');check(f.pending.commandId==='original-command'&&f.reads===0,'Unknown receipt was reset or read past');
  results.push({case:'unknown-command'});
 }
 {
  const f=fixture('rejection');f.rejection={code:'invalid-operation'};await mount(f);const history=f.historyRef.current;
  await f.reload();await paint();unchanged(f,history,'rejection');check(f.flushes===0&&f.reads===0,'Rejected operation was replayed');
  results.push({case:'rejected-command'});
 }
 const originalConfirm=window.confirm;
 try{
  const f=fixture('declined-conflict');f.status='conflict';f.historyRef.current={...f.historyRef.current,present:withText(f.historyRef.current.present,'unsaved conflict')};
  let confirmations=0;window.confirm=()=>{confirmations++;return false};await mount(f);const history=f.historyRef.current;
  await f.reload();await paint();unchanged(f,history,'declined conflict');check(confirmations===1&&f.reads===0&&f.flushes===0&&f.retained===0,'Declined conflict caused side effects');
  results.push({case:'conflict-declined'});
  const accepted=fixture('accepted-conflict');accepted.status='conflict';accepted.remote={...clone(accepted.ack),revision:4};
  accepted.historyRef.current={...accepted.historyRef.current,present:withText(accepted.historyRef.current.present,'discard this draft')};
  window.confirm=()=>true;await mount(accepted);await accepted.reload();await paint();
  check(accepted.retained===1&&accepted.resets===1&&accepted.historyRef.current.present.revision===4,'Explicit discard did not retain draft and load authority');
  results.push({case:'conflict-explicit-discard'});
 }finally{window.confirm=originalConfirm}
 {
  const f=fixture('selection-wait'),selection=deferred();f.selectionPromiseRef.current=selection.promise;await mount(f);
  const first=f.reload(),second=f.reload();check(first===second,'Consecutive reload clicks were not coalesced');
  await paint();check(f.reads===0&&f.flushes===0&&f.phase==='preparing','Reload bypassed in-flight selection');
  check(document.querySelector('.canvas-toolbar-icons button:nth-child(3)').disabled,'Toolbar allowed another in-flight reload');
  selection.resolve(true);await first;await paint();check(f.reads===1&&f.resets===1,'Settled selection did not continue once');
  results.push({case:'selection-wait-and-coalescing'});
 }
 {
  const f=fixture('selection-reject'),selection=deferred();f.selectionPromiseRef.current=selection.promise;await mount(f);
  const history=f.historyRef.current,pending=f.reload();await paint();selection.resolve(false);await pending;await paint();
  unchanged(f,history,'failed selection');check(f.reads===0&&f.errors.length===1,'Failed selection did not stop refresh');
  results.push({case:'selection-failed'});
 }
 {
  const f=fixture('document-operation-wait'),operation=deferred();await mount(f);
  const direct=trackCanvasDocumentOperation(f.pendingDocumentOperationsRef.current,false,async()=>{
   await operation.promise;f.ack={...withText(f.ack,'selected input arrived'),revision:4};
   f.historyRef.current={...f.historyRef.current,present:clone(f.ack)};
  });
  const pending=f.reload();await paint();
  check(f.pendingDocumentOperationsRef.current.size===1&&f.reloadingRef.current&&f.reads===0&&f.flushes===0,'Reload bypassed direct document publication');
  let blocked=false;
  await trackCanvasDocumentOperation(f.pendingDocumentOperationsRef.current,f.reloadingRef.current,async()=>{throw new Error('must not start')}).catch(()=>{blocked=true});
  check(blocked&&f.pendingDocumentOperationsRef.current.size===1,'Reload lock admitted a new direct document operation');
  operation.resolve();await direct;await pending;await paint();
  check(f.resets===1&&promptText(f.historyRef.current.present)==='selected input arrived','Reload lost the settled direct document result');
  results.push({case:'direct-document-operation-wait'});
 }
 {
  const f=fixture('document-operation-failure'),operation=deferred();await mount(f);const history=f.historyRef.current;
  const direct=trackCanvasDocumentOperation(f.pendingDocumentOperationsRef.current,false,()=>operation.promise);
  const caught=direct.catch(error=>error);const pending=f.reload();await paint();
  operation.reject(new Error('direct document rejected'));await caught;await pending;await paint();
  unchanged(f,history,'direct document failure');
  check(f.errors.length===1&&f.reads===0&&!f.reloadingRef.current&&f.pendingDocumentOperationsRef.current.size===0,'Direct document rejection was swallowed or reload remained locked');
  results.push({case:'direct-document-operation-failure'});
 }
 for(const field of ['uploadingAssetNodeIds','detachingAssetNodeIds']){
  const f=fixture(field);f[field].add('asset-1');await mount(f);const history=f.historyRef.current;
  await f.reload();await paint();unchanged(f,history,field);
  check(f.reads===0&&f.errors[0]===getCopy('en').canvas.reloadPending,'Active material operation did not stop authority replacement');
  results.push({case:field});
 }
 {
  const f=fixture('multiple-selection');f.nodeControllerRef.current={
   ...f.nodeControllerRef.current,flowNodes:f.nodeControllerRef.current.flowNodes.map(node=>({...node,selected:true})),
  };
  const ids=f.nodeControllerRef.current.flowNodes.map(node=>node.id);await mount(f);await f.reload();await paint();
  check(f.controller.flowNodes.filter(node=>node.selected).length===ids.length&&f.controller.flowNodes.every(node=>ids.includes(node.id)),'Reload lost a valid multiple selection');
  results.push({case:'multiple-selection'});
 }
 {
  const f=fixture('resolved-read-error');f.callbacks.showError(getCopy('zh').canvas.unavailable);await mount(f);await f.reload();await paint();
  check(!f.notices.getSnapshot().some(notice=>notice.error),'Successful reload retained its resolved read error');
  results.push({case:'resolved-read-error'});
 }
 {
  const f=fixture('original-missing');f.callbacks.showError('Original media is missing');await mount(f);await f.reload();await paint();
  check(f.notices.getSnapshot().some(notice=>notice.error&&notice.message==='Original media is missing'),'Reload hid an unresolved material error');
  results.push({case:'unresolved-material-error'});
 }
 {
  const f=fixture('live-revision');await mount(f);
  const old={...clone(f.ack),revision:2},latest={...withText(f.ack,'Main updated while reading'),revision:3};
  f.readScript=[old,latest];let preparations=0;
  f.onPrepare=()=>{if(++preparations===1){f.ack=clone(latest);f.historyRef.current={...f.historyRef.current,present:clone(latest)}}};
  await f.reload();await paint();
  check(f.reads===2&&f.resets===1&&f.runtimeApplied===1&&f.historyRef.current.present.revision===3,'Stale read overwrote newer Main revision');
  check(promptText(f.historyRef.current.present)==='Main updated while reading','Revision retry mixed document content');
  results.push({case:'newer-main-revision'});
 }
 {
  const f=fixture('new-error'),runtime=deferred();f.runtimeDeferred=runtime;await mount(f);
  const pending=f.reload();await wait(()=>f.phase==='loading','runtime loading');
  f.callbacks.showError('New error during reload');f.viewport={x:120,y:-40,zoom:1.4};runtime.resolve();await pending;await paint();
  check(f.notices.getSnapshot().some(notice=>notice.error&&notice.message==='New error during reload'),'Success erased error delivered during reload');
  check(f.appliedViewport===undefined&&JSON.stringify(f.canvasViewStateRef.current.viewport)===JSON.stringify(f.viewport),'Reload did not preserve final live viewport');
  results.push({case:'new-error-and-live-viewport'});
 }
 {
  const f=fixture('removed-selection');f.remote={...clone(f.ack),revision:8,nodes:f.ack.nodes.filter(node=>node.id!=='prompt-1'),edges:[]};
  await mount(f);await f.reload();await paint();
  check(f.selectedNodeIdRef.current===undefined&&f.controller.primarySelectedNodeId===undefined,'Removed selection survived authority replacement');
  results.push({case:'removed-selection'});
 }
 for(const reject of [false,true]){
  const f=fixture('late-'+reject),read=deferred();f.readDeferred=read;await mount(f);
  const oldHistory=f.historyRef.current,pending=f.reload();await wait(()=>f.reads===1,'old read started');
  const next=fixture('new-item-'+reject);await mount(next);
  if(reject)read.reject(new Error('late IPC error'));else read.resolve(clone(f.ack));
  await pending;await paint();unchanged(f,oldHistory,'late old item');check(f.errors.length===0&&next.errors.length===0&&next.resets===0,'Old reload polluted next canvas');
  await next.reload();await paint();check(next.resets===1,'New item inherited an old reload lock');
  results.push({case:'late-'+(reject?'error':'result')});
 }
 {
  const f=fixture('composition');await mount(f);const input=document.getElementById('prompt-editor');input.focus();
  input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'}));
  const history=f.historyRef.current;await f.reload();await paint();unchanged(f,history,'unfinished IME');
  check(f.errors[0]===getCopy('en').canvas.reloadComposition&&f.reads===0,'Unfinished IME was not preserved');
  input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文'}));await f.reload();await paint();
  check(f.resets===1,'Reload did not recover after composition finished');
  results.push({case:'composition-guard'});
 }
 flushSync(()=>root.render(null));return{results,realHook:true,realToolbar:true,realQueryCancellation:true};
});`

it('executes safe Canvas reload through the real hook and toolbar in isolated Electron', async () => {
  const { result } = await runElectronRendererAudit<{
    results: { case: string }[]
    realHook: boolean
    realToolbar: boolean
    realQueryCancellation: boolean
  }>({ label: 'canvas-safe-reload-hook', module, width: 1276, height: 820, graphics: 'warp', timeoutMs: 90_000 })
  expect(result.results).toHaveLength(31)
  expect(result).toMatchObject({ realHook: true, realToolbar: true, realQueryCancellation: true })
}, 100_000)
