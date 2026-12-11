import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps review stages factual, details single-scroll, and uncertain acknowledgements read-only', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-review-factual-stages',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    width: 800,
    height: 640,
    graphics: 'warp',
    timeoutMs: 65_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeReconciliation} from '/src/renderer/src/features/creative/CreativeReconciliation.tsx';
import {CreativeToolApprovals} from '/src/renderer/src/features/creative/CreativeToolApprovals.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,escapeAudit as escape,assertWithinViewport as fits,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-11-16T00:00:00.000Z',base={revision:4,createdAt:at,updatedAt:at},calls=[],states=[],layouts=[];
const gate={...base,id:'original-gate',kind:'operation',projectId:'P',value:{kind:'effect_reconciliation_gate',level:'session',targetId:'A',sessionId:'A',active:true,unknownEffects:Array.from({length:24},(_,index)=>({operationId:'ORIGINAL-OPERATION-'+index+'-'+'x'.repeat(100),tool:index%2?'canvas_apply':'chat_text_write',reason:'response_lost',recordedAt:at}))}};
const approval=id=>({id,revision:4,projectId:'P',sessionId:'A',toolName:'canvas_apply',summary:{zh:'修改画板“雨夜街角”的文字节点，保留原图。',en:'Change the text node in “Rainy street corner”; keep the original image.'},status:'pending',createdAt:at,updatedAt:at});
const approvals=[approval('approval-lost'),approval('approval-refresh')];
let mode='gate',language='en',failParentRefresh=false,releaseWrite,approvalWrite,resolved=0,allowReleaseReceipt=false,allowApprovalReceipt=false;
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
const api={creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='effectGates')return{result:[structuredClone(gate)]};
 if(request.type==='resolveEffectGate'){releaseWrite=deferred();return releaseWrite.promise;}
 if(request.type==='readEffectGateRelease'){const original=calls.find(call=>call.type==='resolveEffectGate');check(JSON.stringify({...request,type:'resolveEffectGate'})===JSON.stringify(original),'Read-back uses the exact original operation, scope, revision and finding');if(!allowReleaseReceipt)throw Error('Original receipt temporarily unavailable');return{result:{state:'applied',gate:structuredClone(gate),receipt:{gateId:gate.id,revision:5,resumedByHuman:true}}};}
 if(request.type==='toolApprovals')return{result:structuredClone(approvals)};
 if(request.type==='resolveToolApproval'){const item=approvals.find(item=>item.id===request.approvalId);check(item&&item.revision===request.expectedRevision&&request.sessionId==='A'&&request.projectId==='P','Approval retains original scope and CAS');item.revision++;item.status=request.decision==='approve'?'approved':'rejected';if(item.id==='approval-lost'){approvalWrite=deferred();return approvalWrite.promise;}failParentRefresh=true;return{result:structuredClone(item)};}
 if(request.type==='readToolApprovalResolution'){const original=calls.find(call=>call.type==='resolveToolApproval'&&call.operationId===request.original.operationId);const{type,...identity}=original;check(JSON.stringify(request.original)===JSON.stringify(identity),'Review read uses the complete original human operation');if(!allowApprovalReceipt)throw Error('Original review receipt temporarily unavailable');return{result:{state:'applied',receipt:structuredClone(approvals.find(item=>item.id===request.original.approvalId))}};}
 throw Error('Unexpected review request '+request.type);
}};
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='height:100vh;overflow:auto;box-sizing:border-box;padding:16px;max-width:800px;margin:auto';const root=createRoot(host);
const after=async()=>{resolved++;if(failParentRefresh)throw Error('Fixture view refresh failed after the authoritative receipt');};
const render=()=>flushSync(()=>root.render(mode==='gate'?h(CreativeReconciliation,{key:'gate',api,projectId:'P',sessionId:'A',language,onResolved:after,onReviewStateChange:state=>states.push(structuredClone(state))}):h(CreativeToolApprovals,{key:'approvals',api,projectId:'P',sessionId:'A',language,onResolved:after,onReviewStateChange:state=>states.push(structuredClone(state))})));
const gateCard=()=>host.querySelector('[data-gate-id="original-gate"]'),approvalCard=id=>host.querySelector('[data-approval-id="'+id+'"]');
runRendererAudit(async()=>{
 localStorage.clear();render();await wait(()=>gateCard(),'unknown original gate');
 for(const theme of ['dark','light'])for(const locale of ['zh','en'])for(const zoom of [1,1.25]){
  language=locale;document.documentElement.dataset.theme=theme;await auditBridge().viewport({width:800,height:640,zoom});render();await paint();
  const card=gateCard(),confirm=card.querySelector('[data-testid="creative-reconciliation-confirm"]');fits(confirm,'Unperformed check action');check(!confirm.textContent.includes('已核对')&&!confirm.textContent.includes('Reconciled;'),'An unperformed action never claims a completed check');
  check(!card.textContent.includes('ORIGINAL-OPERATION-')&&!card.querySelector('input'),'Default card hides identifiers and optional note');check(card.scrollHeight<=card.clientHeight+1&&host.querySelector('.creative-review-list').scrollHeight<=host.querySelector('.creative-review-list').clientHeight+1,'Card/list have no nested scroll');
  const opener=card.querySelector('[data-testid="creative-reconciliation-details"]');await click(opener);const dialog=await wait(()=>document.querySelector('.creative-review-dialog'),'public details modal'),body=dialog.querySelector('.creative-review-dialog-body'),footer=dialog.querySelector('footer button');
  check(dialog.querySelectorAll('li').length===24&&dialog.textContent.includes(gate.value.unknownEffects[23].operationId),'Details retain all original identities without truncation');fits(dialog,'Details dialog');fits(footer,'Details primary action');
  const scrollables=[...dialog.querySelectorAll('*')].filter(element=>['auto','scroll'].includes(getComputedStyle(element).overflowY)&&element.scrollHeight>element.clientHeight+1);check(scrollables.length===1&&scrollables[0]===body,'Only the details body scrolls');
  if(theme==='dark'&&locale==='en'&&zoom===1.25)await auditBridge().capture('review-originals-one-scroll');
  await escape();check(!document.querySelector('.creative-review-dialog')&&document.activeElement===opener,'Escape returns focus to the original details action');
  layouts.push({theme,language:locale,zoom,noNestedCardScroll:true,oneDetailScroll:true,footerVisible:true,focusReturned:true});
 }
 language='en';render();await click(gateCard().querySelector('[data-testid="creative-reconciliation-details"]'));await value(document.querySelector('.creative-review-dialog input'),'Inspected the original canvas.');await click(button('Close check details',document.querySelector('.creative-review-dialog')));
 await click(gateCard().querySelector('[data-testid="creative-reconciliation-confirm"]'));check(gateCard().dataset.reviewPhase==='submitting'&&gateCard().querySelector('button[data-testid="creative-reconciliation-confirm"]').disabled,'Submitting remains a disabled action, not a completed state');await auditBridge().capture('review-check-submitting');
 releaseWrite.reject(Error('Fixture acknowledgement lost'));await wait(()=>gateCard()?.dataset.reviewPhase==='unknown','lost check receipt');check(!gateCard().querySelector('[data-testid="creative-reconciliation-confirm"]'),'Unknown check has no duplicate write action');
 gate.revision=5;gate.value.active=false;gate.value.unknownEffects=[];await wait(()=>calls.filter(call=>call.type==='effectGates').length>=2,'background check poll',5000);check(gateCard()&&calls.filter(call=>call.type==='resolveEffectGate').length===1,'Polling a resolved gate does not acknowledge or replay the original check');
 failParentRefresh=true;allowReleaseReceipt=true;await click(button('Read reconciliation result',gateCard()));await wait(()=>gateCard()?.dataset.reviewPhase==='recorded','recorded check with failed parent refresh');check(gateCard().textContent.includes('Check recorded')&&!gateCard().textContent.includes('Check receipt unknown')&&!gateCard().querySelector('[data-testid="creative-reconciliation-confirm"]'),'Recorded receipt and subsequent view failure remain distinct');await auditBridge().capture('review-check-recorded-refresh-needed');
 failParentRefresh=false;await click(button('Refresh chat state',gateCard()));await wait(()=>!gateCard(),'explicit read-only refresh retires recorded card');check(calls.filter(call=>call.type==='resolveEffectGate').length===1,'Refreshing cannot write the check twice');
 mode='approval';render();await wait(()=>approvalCard('approval-lost'),'actual review');const lost=approvalCard('approval-lost');check(lost.textContent.includes('Rainy street corner')&&lost.querySelector('.primary-button').textContent==='Approve action'&&lost.querySelector('.ghost-button').textContent==='Reject action','Actual target and clear approve/reject hierarchy are visible');
 await click(button('Approve action',lost));check(lost.dataset.reviewPhase==='submitting'&&lost.textContent.includes('Submitting review'),'Approval submission is factual');approvalWrite.reject(Error('Fixture approval acknowledgement lost'));await wait(()=>approvalCard('approval-lost')?.dataset.reviewPhase==='unknown','approval receipt unknown');
 await wait(()=>calls.filter(call=>call.type==='toolApprovals').length>=2,'resolved background approval poll',5000);check(approvalCard('approval-lost')?.dataset.reviewPhase==='unknown'&&approvalCard('approval-lost').querySelectorAll('button').length===1,'A terminal polling snapshot cannot hide a lost review receipt');await auditBridge().capture('review-approval-unknown-read-only');
 const approvalWrites=calls.filter(call=>call.type==='resolveToolApproval').length;allowApprovalReceipt=true;await click(button('Read review result',approvalCard('approval-lost')));await wait(()=>!approvalCard('approval-lost'),'explicit original review read');check(calls.filter(call=>call.type==='resolveToolApproval').length===approvalWrites,'Read-back never resubmits approval');
 await click(button('Reject action',approvalCard('approval-refresh')));await wait(()=>approvalCard('approval-refresh')?.dataset.reviewPhase==='recorded','known rejection followed by failed view refresh');check(!host.querySelector('[data-review-phase="unknown"]'),'Known review receipt does not turn unknown because parent refresh failed');failParentRefresh=false;await click(button('Refresh chat state',approvalCard('approval-refresh')));await wait(()=>!approvalCard('approval-refresh'),'read-only refresh retires the recorded rejection');
 check(calls.every(call=>['effectGates','resolveEffectGate','readEffectGateRelease','toolApprovals','resolveToolApproval','readToolApprovalResolution'].includes(call.type)),'No model send/control/original tool replay is possible');check(states.some(state=>state.phase==='submitting')&&states.some(state=>state.phase==='unknown')&&states.some(state=>state.phase==='recorded')&&states.every(state=>state.projectId==='P'&&state.sessionId==='A'),'Optional parent state callback keeps exact scope and factual phases');
 flushSync(()=>root.unmount());return{unperformedActionNotCompleted:true,defaultIdsHidden:true,singleDetailScroll:true,focusRestored:true,layouts,submittingDistinct:true,unknownReadOnly:true,pollCannotAcknowledge:true,receiptDistinctFromRefreshFailure:true,approvalTargetAndHierarchy:true,approvalUnknownRetained:true,callbackScoped:true,checkWrites:calls.filter(call=>call.type==='resolveEffectGate'),approvalWrites:calls.filter(call=>call.type==='resolveToolApproval'),resolved,boundary:'Production review React components, public ModalSurface and current CSS in a test-owned isolated Electron Renderer with controlled public API receipts. No production Main/App, packaged UI, real model/media supplier or physical IME claim.'};
});`,
  })
  expect(result).toMatchObject({
    unperformedActionNotCompleted: true,
    defaultIdsHidden: true,
    singleDetailScroll: true,
    focusRestored: true,
    submittingDistinct: true,
    unknownReadOnly: true,
    pollCannotAcknowledge: true,
    receiptDistinctFromRefreshFailure: true,
    approvalTargetAndHierarchy: true,
    approvalUnknownRetained: true,
    callbackScoped: true,
  })
}, 80_000)
