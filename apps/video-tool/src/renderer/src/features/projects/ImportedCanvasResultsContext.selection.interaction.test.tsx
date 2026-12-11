import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {ImportedCanvasResultsProvider,useImportedCanvasResults} from '/src/renderer/src/features/projects/ImportedCanvasResultsContext.tsx';
import {trackCanvasDocumentOperation} from '/src/renderer/src/features/canvas/application/CanvasPendingDocumentOperations.ts';
import {assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const clone=value=>structuredClone(value),deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
let ordinal=0;
function fixture(name){
 const workflow=createPrimaryWorkflow('imported-select-'+name+'-'+(++ordinal),'2026-10-14T00:00:00.000Z');
 const f={workflow,context:undefined,pending:new Set(),locked:false,adopted:[],flushes:0,requests:[],summaries:0,previews:0,reloadGeneration:0};
 f.api={
  listImportedCanvasResults:async()=>{f.summaries++;return f.summaryDeferred?f.summaryDeferred.promise:[{snapshotId:name}]},
  previewImportedCanvasResult:async()=>{f.previews++;return{availability:'available',mediaUrl:'fixture:'+f.previews}},
  selectImportedCanvasResult:async request=>{f.requests.push(clone(request));if(f.selectFailure)throw f.selectFailure;
   if(f.selectDeferred)return f.selectDeferred.promise;return{...clone(f.workflow),revision:f.workflow.revision+1}},
  getWorkflowForCanvasItem:async()=>{if(f.lookupFailure)throw f.lookupFailure;return f.remote??clone(f.workflow)},
 };
 return f;
}
function Consumer({f}){const context=useImportedCanvasResults();f.context=context;return h('output',null,String(context.selecting))}
const mount=async f=>{flushSync(()=>root.render(h(ImportedCanvasResultsProvider,{
 key:f.workflow.id,api:f.api,workflow:f.workflow,language:'en',
 readWorkflow:()=>f.workflow,
 flushWorkflow:async()=>{f.flushes++;if(f.flushDeferred)await f.flushDeferred.promise;return clone(f.workflow)},
 adoptWorkflow:workflow=>{f.workflow=clone(workflow);f.adopted.push(clone(workflow))},
 trackDocumentOperation:operation=>trackCanvasDocumentOperation(f.pending,f.locked,operation),
 reloadGeneration:f.reloadGeneration,reloadedSummaries:f.reloadedSummaries,
},h(Consumer,{f}))));await paint()};
const selection={snapshotId:'history-1',outputId:'original-1',mode:'pinned'};
runRendererAudit(async()=>{
 const cases=[];
 {
  const f=fixture('publication'),flush=deferred(),select=deferred();f.flushDeferred=flush;f.selectDeferred=select;await mount(f);
  const pending=f.context.select('operation-one','prompt-1',selection);
  check(f.pending.size===1,'Imported selection was not registered before async flush started');
  await paint();check(f.flushes===1&&f.requests.length===0&&f.context.selecting,'Selection bypassed document flush');
  flush.resolve();await wait(()=>f.requests.length===1,'Main selection request');
  check(f.pending.size===1&&f.adopted.length===0,'Tracking ended before Main publication');
  const result={...clone(f.workflow),revision:4};select.resolve(result);await pending;await paint();
  check(f.pending.size===0&&f.adopted.length===1&&f.workflow.revision===4&&!f.context.selecting,'Published selection was not adopted before tracking ended');
  cases.push('track-flush-through-adoption');
 }
 {
  const f=fixture('locked');f.locked=true;await mount(f);
  const error=await f.context.select('blocked','prompt-1',selection).catch(error=>error);
  await paint();check(error instanceof Error&&f.flushes===0&&f.requests.length===0&&f.pending.size===0&&!f.context.selecting,'Reload lock started a new imported selection');
  cases.push('locked-selection');
 }
 {
  const f=fixture('uncertain');f.selectFailure=new Error('fixture IPC lost');f.lookupFailure=new Error('fixture lookup lost');await mount(f);
  const caught=await f.context.select('stable-operation','prompt-1',selection).catch(error=>error);await paint();
  check(caught instanceof Error&&f.pending.size===0&&f.adopted.length===0&&!f.context.selecting,'Failed selection was swallowed or remained pending');
  const first=f.requests[0];f.selectFailure=undefined;f.lookupFailure=undefined;f.workflow={...clone(f.workflow),revision:8};
  await f.context.select('stable-operation','prompt-1',selection);await paint();
  check(f.flushes===1&&JSON.stringify(f.requests[1])===JSON.stringify(first),'Uncertain retry changed original operation payload or revision');
  cases.push('uncertain-operation-identity');
 }
 {
  const f=fixture('concurrent-edit'),select=deferred();f.selectDeferred=select;await mount(f);
  const pending=f.context.select('edit-race','prompt-1',selection);const caught=pending.catch(error=>error);
  await wait(()=>f.requests.length===1,'pending selection');const remote={...clone(f.workflow),revision:5};
  f.workflow={...clone(f.workflow),revision:3,name:'Preserve these current edits'};select.resolve(remote);
  check(await caught instanceof Error,'Selection silently overwrote concurrent local edits');await paint();
  check(f.workflow.name==='Preserve these current edits'&&f.adopted.length===0&&f.pending.size===0,'Concurrent edit protection failed');
  cases.push('concurrent-edits-retained');
 }
 {
  const f=fixture('late-selection'),select=deferred();f.selectDeferred=select;await mount(f);
  const pending=f.context.select('old-item-op','prompt-1',selection);await wait(()=>f.requests.length===1,'old selection');
  const next=fixture('new-canvas');await mount(next);select.resolve({...clone(f.workflow),revision:9});await pending;await paint();
  check(f.adopted.length===0&&next.adopted.length===0&&f.pending.size===0&&!next.context.selecting,'Late selection polluted another Canvas');
  cases.push('late-selection-isolation');
 }
 {
  const f=fixture('reload-generation'),summaries=deferred();f.summaryDeferred=summaries;await mount(f);
  const oldContext=f.context,reference={snapshotId:'history-1',outputId:'original-1'};
  const first=await f.context.preview(reference),cached=await f.context.preview(reference);
  check(first===cached&&f.previews===1,'Initial imported original cache missed');
  f.reloadGeneration=1;f.reloadedSummaries=[{snapshotId:'captured-authority'}];await mount(f);
  check(f.summaries===1&&f.context.summaries[0].snapshotId==='captured-authority'&&!f.context.loading,'Reload discarded prepared authority or triggered an unsynchronized reread');
  const fresh=await f.context.preview(reference);check(fresh.mediaUrl!==first.mediaUrl&&f.previews===2,'Reload retained stale original media URL');
  summaries.resolve([{snapshotId:'late-obsolete-summary'}]);await paint();
  check(f.context.summaries[0].snapshotId==='captured-authority'&&f.context!==oldContext,'Late imported summary overwrote reload authority');
  cases.push('reload-generation-and-original-cache');
 }
 flushSync(()=>root.render(null));return{cases,realProvider:true};
});`

it('tracks imported historical selections through publication and rejects reload or stale ownership races', async () => {
  const { result } = await runElectronRendererAudit<{ cases: string[]; realProvider: boolean }>({
    label: 'canvas-imported-selection-reload',
    module,
    graphics: 'warp',
    timeoutMs: 60_000,
  })
  expect(result.cases).toHaveLength(6)
  expect(result.realProvider).toBe(true)
}, 70_000)
