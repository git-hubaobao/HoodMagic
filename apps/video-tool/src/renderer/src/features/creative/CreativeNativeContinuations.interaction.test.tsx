import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('projects owning native follow-ups, reconciles only the exact six original identities and isolates late scope responses without new input', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'native-continuations', evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui', graphics: 'warp', timeoutMs: 60_000,
    module: `
import{createElement as h}from'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';
import{CreativeNativeContinuations}from'/src/renderer/src/features/creative/CreativeNativeContinuations.tsx';
import{assertAudit as check,waitForAudit as wait,clickAudit as click,runRendererAudit,auditBridge,assertWithinViewport}from'/src/test-support/rendererAuditClient.ts';
import'/src/renderer/src/styles/renderer.css';import'/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='height:100vh;display:block;overflow:auto;padding:16px';const root=createRoot(host);
runRendererAudit(async()=>{
 const requests=[],opened=[],states=['waiting_native','waiting_original','ready','dispatching','paused','waiting_user','reconciliation_required','completed','cancelled'];let projectId='P',sessionId='A',language='en',version=0,rows=[],oldResolve,releaseReconcile,rejectReconcile,reconcileMode='ready';
 const target={kind:'chat_message',id:'real-native-message',parentId:'real-native-chat',revision:4};
 const row=(state,owner='A',project='P',suffix=state)=>({kind:'continuation',id:'follow-'+suffix,projectId:project,revision:3,createdAt:'2026-11-12',updatedAt:'2026-11-12',value:{sessionId:owner,turnId:'original-turn',sourceOperationId:'native-original-operation',objective:'Continue the exact native work',state,sourceTargets:[target],...(state==='waiting_original'?{error:'original_unavailable'}:{})}});
 const claimed=(owner='A',project='P')=>({...row('reconciliation_required',owner,project,'claimed-'+owner),revision:7,value:{...row('reconciliation_required',owner,project).value,runtimeInputOperationId:'continue-original-'+owner,dispatchClaimId:'original-claim-'+owner,error:'continuation_input_unknown'}});
 const api={creative:async request=>{
  requests.push(structuredClone(request));
  if(request.type==='nativeContinuations'){if(request.sessionId==='old')return new Promise(resolve=>{oldResolve=resolve});return{result:structuredClone(rows)}}
  if(request.type==='artifactPresentation')return{result:request.refs.map(ref=>({ref,title:'Actual native Chat',state:'available',openable:true,readOnly:false,sourceRevision:4}))};
  check(request.type==='reconcileNativeContinuation','No send, resume, task creation, generate, retry or replacement input request is allowed');
  check(JSON.stringify(Object.keys(request).sort())===JSON.stringify(['continuationId','dispatchClaimId','expectedRevision','projectId','runtimeInputOperationId','sessionId','type']),'Reconciliation sends exactly six fixed identities and its request type');
  if(reconcileMode==='hold')return new Promise((resolve,reject)=>{releaseReconcile=resolve;rejectReconcile=reject});
  if(reconcileMode==='failed')throw Error('Original continuation identity changed');
  rows=rows.map(item=>item.id===request.continuationId?{...item,revision:item.revision+1,value:{...item.value,state:'completed'}}:item);return{result:{state:'completed',runtimeInputOperationId:request.runtimeInputOperationId}};
 }};
 const render=()=>flushSync(()=>root.render(h(CreativeNativeContinuations,{api,projectId,sessionId,refreshVersion:version,language,onOpen:(...args)=>opened.push(args)})));
 const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 const reconcileRequests=()=>requests.filter(request=>request.type==='reconcileNativeContinuation');
 const inspectButton=detail=>[...detail.querySelectorAll('button')].find(button=>button.textContent==='Inspect original input'||button.textContent==='核对原输入'||button.textContent==='Checking…'||button.textContent==='正在核对…');
 try{
  for(const locale of ['en','zh']){language=locale;document.documentElement.dataset.theme=locale==='en'?'dark':'light';rows=[...states.map(state=>row(state)),row('ready','B'),row('ready','A','Other')];version++;render();await wait(()=>host.querySelectorAll('[data-continuation-id]').length===states.length,'exact scoped follow-up states');
   check(!host.textContent.includes('native-original-operation'),'Original identity stays in folded diagnostics');check(!host.querySelector('button'),'Folded statuses add no parallel action controls');check(!requests.some(request=>request.type==='artifactPresentation'),'Collapsed state does not load native presentations');
   for(const state of states)check(host.querySelector('[data-continuation-state='+state+'] summary').textContent.includes('Continue the exact native work'),'Readable state and objective retained');
   await auditBridge().capture('continuations-'+locale);
  }
  const original=host.querySelector('[data-continuation-state=waiting_original]');await click(original.querySelector('summary'));await wait(()=>original.querySelector('.creative-artifact-locator button:not(:disabled)'),'lazy exact native original');
  const locator=original.querySelector('.creative-artifact-locator button');assertWithinViewport(locator,'Native follow-up source action');await click(locator);
  check(JSON.stringify(opened)===JSON.stringify([['chat_message','real-native-message','P',target]]),'Native source action preserves kind, exact ID, parent and revision');
  const diagnostics=original.querySelector('details');await click(diagnostics.querySelector('summary'));check(diagnostics.textContent.includes('native-original-operation')&&diagnostics.textContent.includes('原件暂不可用'),'Folded safe reason and original operation identity retained');
  check(!host.textContent.includes('original_unavailable'),'Raw diagnostic codes do not replace localized reasons');

  language='en';const inputOnly={...row('waiting_user','A','P','input-only'),value:{...row('waiting_user').value,runtimeInputOperationId:'continue-without-claim'}};
  rows=[claimed(),inputOnly,{...claimed(),id:'follow-completed',value:{...claimed().value,state:'completed'}},{...claimed(),id:'follow-cancelled',value:{...claimed().value,state:'cancelled'}}];version++;render();await wait(()=>host.querySelector('[data-continuation-id=follow-claimed-A]'),'claimed original rendered');
  check(!host.querySelector('button'),'Even claimed original reconciliation is lazy while folded');
  for(const id of ['follow-input-only','follow-completed','follow-cancelled']){const detail=host.querySelector('[data-continuation-id='+id+']');await click(detail.querySelector('summary'));await paint();check(!inspectButton(detail),'Missing claim and terminal states never offer original-input reconciliation')}
  const claim=host.querySelector('[data-continuation-id=follow-claimed-A]');await click(claim.querySelector('summary'));await wait(()=>inspectButton(claim),'explicit original-input control');
  reconcileMode='hold';await click(inspectButton(claim));await wait(()=>releaseReconcile,'original reconciliation pending');
  check(inspectButton(claim).disabled,'Pending original read disables duplicate checks');inspectButton(claim).click();check(reconcileRequests().length===1,'One deliberate click creates one original reconciliation request');
  const exact={type:'reconcileNativeContinuation',projectId:'P',sessionId:'A',continuationId:'follow-claimed-A',expectedRevision:7,runtimeInputOperationId:'continue-original-A',dispatchClaimId:'original-claim-A'};
  check(JSON.stringify(reconcileRequests()[0])===JSON.stringify(exact),'All six original identities match the clicked Main record without replacement');
  projectId='Q';sessionId='B';rows=[row('paused','B','Q','B')];version++;render();await wait(()=>host.querySelector('[data-session-id=B] [data-continuation-id=follow-B]'),'new project/session visible');
  releaseReconcile({result:{state:'completed'}});await paint();check(!host.querySelector('[data-session-id=A]')&&!host.querySelector('[data-continuation-id=follow-claimed-A]')&&!host.querySelector('[role=alert]'),'Late old-scope success cannot replace or annotate current conversation');
  check(reconcileRequests().length===1,'Late success cannot trigger a second mutation or replacement input');

  projectId='P';sessionId='A';rows=[claimed()];releaseReconcile=undefined;rejectReconcile=undefined;version++;render();await wait(()=>host.querySelector('[data-continuation-id=follow-claimed-A]'),'original scope restored');
  const oldClaim=host.querySelector('[data-continuation-id=follow-claimed-A]');await click(oldClaim.querySelector('summary'));await wait(()=>inspectButton(oldClaim),'restored exact original control');await click(inspectButton(oldClaim));await wait(()=>rejectReconcile,'second exact check pending');
  projectId='Q';sessionId='B';rows=[row('paused','B','Q','B')];version++;render();await wait(()=>host.querySelector('[data-session-id=B]'),'new scope after pending check');rejectReconcile(Error('Late old-scope reconcile failure'));await paint();
  check(!host.querySelector('[role=alert]')&&reconcileRequests().length===2,'Late previous-scope failure cannot overwrite current scope or cause retries');

  sessionId='old';version++;render();await wait(()=>oldResolve,'old continuation list pending');sessionId='B';version++;render();await wait(()=>host.querySelector('[data-session-id=B]'),'current continuation list restored');oldResolve({result:[row('completed','old','Q')]});await paint();
  check(!host.querySelector('[data-session-id=old]'),'Late old list cannot replace current conversation');

  projectId='P';sessionId='A';rows=[claimed()];reconcileMode='ready';version++;render();await wait(()=>host.querySelector('[data-continuation-id=follow-claimed-A]'),'final exact original rendered');
  const final=host.querySelector('[data-continuation-id=follow-claimed-A]');await click(final.querySelector('summary'));await wait(()=>inspectButton(final),'final exact original control');await click(inspectButton(final));await wait(()=>host.querySelector('[data-continuation-id=follow-claimed-A][data-continuation-state=completed]'),'authoritative original result refreshed');
  check(!inspectButton(host.querySelector('[data-continuation-id=follow-claimed-A]')),'Completed exact record offers no repeated reconciliation');
  check(reconcileRequests().length===3&&reconcileRequests().every(request=>JSON.stringify(request)===JSON.stringify(exact)),'Every deliberate check reuses original six identities; no new logical input or source task');
  check(requests.every(request=>['nativeContinuations','artifactPresentation','reconcileNativeContinuation'].includes(request.type)),'Projection and checks never send, resume, retry, generate, create task or replace runtime input');
  await auditBridge().capture('continuation-exact-input-reconciled');
  return{Passed:true,bothLanguages:true,states:states.length,lazyNativeLocation:true,scopeIsolation:true,lateListIsolated:true,exactSixIdentities:true,duplicateCheckSuppressed:true,lateReconcileSuccessIsolated:true,lateReconcileFailureIsolated:true,noInputCreationOrReplay:true,requests,opened,boundary:'Production continuation and native-locator Renderer in isolated Electron with controlled public Main API responses. Does not prove Main reconciliation persistence, actual runtime input, packaged App restart or provider outcome.'};
 }finally{root.unmount()}
});`,
  })
  expect(result).toMatchObject({ Passed: true, states: 9, bothLanguages: true, lazyNativeLocation: true, scopeIsolation: true, lateListIsolated: true, exactSixIdentities: true, duplicateCheckSuppressed: true, lateReconcileSuccessIsolated: true, lateReconcileFailureIsolated: true, noInputCreationOrReplay: true })
}, 90_000)
