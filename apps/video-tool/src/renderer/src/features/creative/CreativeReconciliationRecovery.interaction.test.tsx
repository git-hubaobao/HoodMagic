import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('recovers a human release by its original receipt across chats and remounts, and requires a fresh confirmation after a gate CAS change', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-reconciliation-recovery', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 1100, height: 820, timeoutMs: 65_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as setValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-12T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at},facts=[];
const same=(left,right)=>{const normalize=value=>JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))));return normalize(left)===normalize(right);};
const writeIdentity=request=>({...request,type:'resolveEffectGate'});
const allowed=new Set(['recentProjectFolders','inspectCanvasOriginal','snapshot','readiness','effectGates','toolApprovals','conversationEvents','nativeContinuations','reviewLocations','resolveEffectGate','readEffectGateRelease']);
async function scenario(mode){
 const P='P-'+mode,A='A-'+mode,B='B-'+mode,makeSession=id=>({...base,id,kind:'session',projectId:P,value:{title:'Conversation '+id,workspaceId:'workspace-'+id,role:'primary',draft:'Keep this '+id+' draft',messages:[{id:id+'-input',role:'user',text:'Continue the original editable canvas',turnId:id+'-turn',createdAt:at}]}});
 const state={projects:[{...base,id:P,kind:'project',value:{title:'Release recovery '+mode,brief:'',lifecycle:'active',creationMode:'mixed'}}],sessions:[makeSession(A),makeSession(B)],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
 const makeGate=id=>({...base,revision:7,id:'gate-'+id,kind:'operation',projectId:P,value:{kind:'effect_reconciliation_gate',level:'session',targetId:id,sessionId:id,active:true,unknownEffects:[{operationId:'unknown-original-'+id,tool:'canvas_apply',reason:'response_lost',recordedAt:at}]}});
 const gates=[makeGate(A),makeGate(B)],gateA=gates[0],calls=[],writes=[],reads=[],ledger=new Map(),errors=[];let mutations=0,first=true,host,root,allowReads=false;
 const api={onCreativeConversation:()=>()=>{},creative:async request=>{
  calls.push(structuredClone(request));
  if(request.type==='recentProjectFolders'||request.type==='inspectCanvasOriginal')return{result:[]};
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
  if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
  if(request.type==='nativeContinuations'){check(request.projectId===P&&[A,B].includes(request.sessionId),'Read-only follow-up projection remains in the displayed project and conversation');return{result:[]};}
  if(request.type==='reviewLocations')return{result:{items:gates.filter(gate=>gate.value.sessionId===request.sessionId).map(gate=>({id:gate.id,kind:'gate',turnId:gate.value.sessionId+'-turn',pending:gate.value.active}))}};
  if(request.type==='toolApprovals')return{result:[]};
  if(request.type==='effectGates')return{result:structuredClone(gates.filter(gate=>request.includeResolved||gate.value.active))};
  if(request.type==='readiness'){const active=gates.some(gate=>gate.value.targetId===request.sessionId&&gate.value.active);return{result:{runtime:{state:'ready',version:'fixture'},effectiveModel:{modelConfigId:'local-fixture',label:'Local fixture',source:'settings'},model:{state:'ready'},models:[],canSubmit:!active,blockers:active?[{code:'creative_effect_reconciliation_required',scope:'session',messageZh:'请核对当前执行。',messageEn:'Reconcile the current execution.',retryable:false,action:'review_operation'}]:[],run:{state:active?'reconciliation_required':'completed'},queue:[]}};}
  if(request.type==='resolveEffectGate'){
   writes.push(structuredClone(request));check(request.projectId===P&&request.gateId===gateA.id,'Every explicit release keeps exact project and gate identity');
   if(first){first=false;check(request.expectedRevision===7,'First human confirmation uses the displayed CAS revision');
    if(mode==='cas-changed'){gateA.revision++;gateA.value.unknownEffects.push({operationId:'unknown-added-after-confirmation',tool:'canvas_apply',reason:'response_lost',recordedAt:at});throw Error('A new unknown effect changed the gate before release CAS');}
    if(mode==='missing-receipt')return{result:{}};
   }
   check(request.expectedRevision===gateA.revision&&gateA.value.active,'Only an explicit current-revision release may mutate the gate');
   gateA.revision++;gateA.value.active=false;gateA.value.lastRelease={operationId:request.operationId,releasedAt:at,effectOperationIds:gateA.value.unknownEffects.map(effect=>effect.operationId)};gateA.value.unknownEffects=[];mutations++;
   const receipt={gateId:gateA.id,revision:gateA.revision,resumedByHuman:true};ledger.set(request.operationId,{input:structuredClone(request),receipt});
   if(mode==='lost-applied'&&mutations===1)throw Error('Human release applied, but acknowledgement was lost');
   return{result:structuredClone(receipt)};
  }
  if(request.type==='readEffectGateRelease'){
   reads.push(structuredClone(request));const entry=ledger.get(request.operationId),original=writes.find(write=>write.operationId===request.operationId);
   check(original&&same(writeIdentity(request),original),'Every read preserves all original release fields, including operation, CAS and finding');
   if(!allowReads)throw Error('Fixture original receipt temporarily unavailable');
   if(entry){check(same(writeIdentity(request),entry.input),'Read identity matches the actual persisted receipt');return{result:{state:'applied',gate:structuredClone(gateA),receipt:structuredClone(entry.receipt)}};}
   return{result:{state:'not_recorded',gate:structuredClone(gateA)}};
  }
  throw Error('Unexpected release recovery request '+request.type);
 }};
 sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project',P);sessionStorage.setItem('creative-session',A);
 const mount=()=>{host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));};
 const dispose=()=>{flushSync(()=>root.unmount());host.remove();};
 const card=()=>host.querySelector('[data-gate-id="'+gateA.id+'"]'),readButton=()=>card()?.querySelector('[data-testid="creative-reconciliation-readback"]'),confirm=()=>card()?.querySelector('[data-testid="creative-reconciliation-confirm"]'),composer=()=>host.querySelector('.creative-composer');
 const pollCount=()=>calls.filter(call=>call.type==='effectGates').length;
 const noReplay=()=>check(writes.length===1&&reads.every(read=>same(writeIdentity(read),writes[0])),'Unknown release only reads its original identity and never repeats a write');
 mount();await wait(()=>card()&&composer()?.dataset.sessionId===A,'initial current-chat gate');
 await click(card().querySelector('[data-testid="creative-reconciliation-details"]'));await wait(()=>document.querySelector('.creative-review-dialog input'),'finding in shared dialog');await setValue(document.querySelector('.creative-review-dialog input'),'Verified original canvas; continue only.');await click(button('Close check details',document.querySelector('.creative-review-dialog')));await click(confirm());
 await wait(()=>readButton(),'uncertain acknowledgement exposes explicit read control');check(!confirm(),'An unknown release cannot be written again');const original=structuredClone(writes[0]);check(original.reason==='Verified original canvas; continue only.','Human finding is frozen with the original attempt');
 if(mode==='lost-applied'){
  check(mutations===1&&!gateA.value.active,'The acknowledgement failed after Main applied the release');
  await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+B+'"]'));await wait(()=>composer()?.dataset.sessionId===B&&host.querySelector('[data-gate-id="gate-'+B+'"]'),'switch to B');check(!card()&&!host.querySelector('[data-testid="creative-reconciliation-readback"]'),'A uncertain release and read control do not leak into B');noReplay();
  await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+A+'"]'));await wait(()=>composer()?.dataset.sessionId===A&&readButton(),'return A restores the uncertain release despite inactive Main gate');noReplay();
  const retainedStorage=Array.from({length:localStorage.length},(_,index)=>[localStorage.key(index),localStorage.getItem(localStorage.key(index))]);check(retainedStorage.some(([,value])=>value?.includes(original.operationId)),'The original release attempt is durably recoverable from the product storage');
  dispose();mount();await wait(()=>composer()?.dataset.sessionId===A&&readButton(),'new root restores pending release from unchanged localStorage');check(!confirm()&&mutations===1,'Remount preserves uncertainty rather than assuming an empty gate list is an acknowledgement');noReplay();
  const beforePoll=pollCount();await wait(()=>pollCount()>beforePoll,'background gate poll after remount',5000);await paint();check(readButton()&&!confirm(),'Polling cannot silently retire an unconfirmed attempt');noReplay();
  await wait(()=>reads.length>=1,'Background recovery attempted exact read while receipt was unavailable',5000);allowReads=true;await wait(()=>!card()&&composer()?.dataset.runState==='completed','automatic original-operation read observes applied receipt',5000);check(reads.length>=1&&reads.every(read=>same(writeIdentity(read),original))&&writes.length===1&&mutations===1,'Receipt recovery performs original reads and no second write');const settledReads=reads.length;
  dispose();mount();await wait(()=>composer()?.dataset.sessionId===A,'mount after confirmed receipt');const afterMountPoll=pollCount();await wait(()=>pollCount()>afterMountPoll,'confirmed receipt mount reads Main gates',5000);check(!card()&&!host.querySelector('[data-testid="creative-reconciliation-readback"]'),'Applied read removes the old persisted pending attempt');check(writes.length===1&&reads.length===settledReads,'Confirmed attempt does not revive, reread or replay');
 }else{
  check(mutations===0&&gateA.value.active,'The first release did not mutate Main');
  allowReads=true;await wait(()=>card()&&!readButton()&&!confirm().disabled,'automatic not-recorded read permits a new human confirmation',5000);check(reads.length>=1&&writes.length===1,'Read-only recovery itself does not retry the release');const settledReads=reads.length;
  if(mode==='cas-changed'){
   check(gateA.revision===8&&card().dataset.gateRevision==='8','The newly observed gate revision replaces the stale attempted CAS');
   await click(card().querySelector('[data-testid="creative-reconciliation-details"]'));check(document.querySelector('.creative-review-dialog').textContent.includes('unknown-added-after-confirmation'),'User can inspect the newly added unknown operation before confirming');await click(button('Close check details',document.querySelector('.creative-review-dialog')));
  }else check(gateA.revision===7,'A missing acknowledgement without a mutation keeps the same Main revision');
  await paint();check(writes.length===1,'Recovery waits for the next explicit human action');await click(confirm());await wait(()=>!card()&&composer()?.dataset.runState==='completed','explicit subsequent confirmation applies current gate');check(writes.length===2&&mutations===1,'Exactly one deliberate retry follows the read-only check');
  if(mode==='cas-changed')check(writes[1].expectedRevision===8&&writes[1].operationId!==original.operationId,'Changed unknown set requires a fresh CAS and operation identity');
  else check(same(writes[1],original),'Unchanged revision retries the exact original operation and frozen finding');
  check(!ledger.has(original.operationId)||mode==='missing-receipt','A stale unrecorded release is never replayed after the gate changed');
  dispose();mount();await wait(()=>composer()?.dataset.sessionId===A,'remount after explicit confirmation');const beforePoll=pollCount();await wait(()=>pollCount()>beforePoll,'post-confirmation poll',5000);check(!card()&&writes.length===2&&reads.length===settledReads,'Completed recovery cannot restore an obsolete pending confirmation');
 }
 check(gates[1].value.active&&gates[1].revision===7,'All reads and releases leave B unchanged');check(host.querySelector('textarea[aria-label="Creative request"]').value==='Keep this '+A+' draft','Recovery preserves the user draft');check(calls.every(call=>allowed.has(call.type)),'Recovery never sends a model prompt, resumes work, installs runtime, or replays the original unknown canvas operation');check(!errors.length,'No error escapes the scoped recovery flow');
 await auditBridge().capture('release-recovery-'+mode);const fact={mode,writes:structuredClone(writes),reads:structuredClone(reads),mutations,sessionIsolation:true,draftPreserved:true,noAutomaticReplay:true};facts.push(fact);dispose();
}
runRendererAudit(async()=>{await scenario('lost-applied');await scenario('cas-changed');await scenario('missing-receipt');return{lostAppliedReceiptSurvivesChats:true,pendingSurvivesRootRemount:true,originalReleaseReadOnly:true,appliedReadClearsOriginalAttempt:true,newUnknownRequiresFreshConfirmation:true,newUnknownInspectable:true,sameRevisionRetryKeepsIdentity:true,noModelOrUnknownOperationReplay:true,facts,boundary:'Production React Workspace and reconciliation component in isolated Electron; controlled public API ledger, no paid provider or production Main receipt-storage claim.'};});`,
  })
  expect(result).toMatchObject({ lostAppliedReceiptSurvivesChats: true, pendingSurvivesRootRemount: true, originalReleaseReadOnly: true, appliedReadClearsOriginalAttempt: true, newUnknownRequiresFreshConfirmation: true, newUnknownInspectable: true, sameRevisionRetryKeepsIdentity: true, noModelOrUnknownOperationReplay: true })
}, 80_000)
