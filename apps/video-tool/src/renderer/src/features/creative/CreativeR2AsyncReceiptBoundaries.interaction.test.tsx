import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('deduplicates actual streamed and durable Workspace bodies and rejects a previous A epoch after A to B to A navigation', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'r2-workspace-events-snapshot-epoch',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    width: 1280, height: 820, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-17T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at},calls=[],errors=[],listeners=new Set(),retiredListeners=[];
const user=id=>({id:'user-'+id,role:'user',text:'Original user goal '+id,turnId:'turn-'+id,createdAt:at}),makeSession=id=>({...base,id,kind:'session',projectId:'P-epoch',value:{title:'Actual conversation '+id,workspaceId:'workspace-'+id,role:'primary',lifecycle:'active',draft:'Preserve draft '+id,messages:[user(id)],messageCount:1}});
const A=makeSession('A-epoch'),B=makeSession('B-epoch'),state={projects:[{...base,id:'P-epoch',kind:'project',value:{title:'Public async boundaries',creationMode:'mixed',brief:'',lifecycle:'active'}}],sessions:[A,B],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const text=(sessionId,sequence,messageId,value,final=false)=>({projectId:'P-epoch',sessionId,turnId:'turn-'+sessionId,sequence,type:'assistant_text',messageId,text:value,final});
let pages={'A-epoch':[text('A-epoch',1,'answer-A','Streaming A first')],'B-epoch':[text('B-epoch',1,'answer-B','Current B own answer')]},nextAHold;
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return{promise,resolve}};
const api={onCreativeConversation:fn=>{listeners.add(fn);return()=>{listeners.delete(fn);retiredListeners.push(fn)}},creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'fixture'},effectiveModel:{modelConfigId:'fixture',label:'Local fixture',source:'settings'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],controls:{canStart:true,canQueue:false,canStop:false,canResume:false},run:{state:'completed',turnId:'turn-'+request.sessionId,unresolvedOperationIds:[]},queue:[]}};
 if(['recentProjectFolders','inspectCanvasOriginal','toolApprovals','effectGates','nativeContinuations'].includes(request.type))return{result:[]};
 if(request.type==='reviewLocations')return{result:{items:[]}};
 if(request.type==='conversationEvents'){
  if(request.sessionId==='A-epoch'&&nextAHold){const hold=nextAHold;nextAHold=undefined;return hold.promise;}
  const events=structuredClone(pages[request.sessionId]??[]);
  // A deliberately injected foreign event must not advance the owning Main cursor.
  return{result:{events,lastSequence:Math.max(0,...events.filter(row=>row.sessionId===request.sessionId).map(row=>row.sequence))}};
 }
 throw Error('Unexpected async-boundary write or read '+request.type);
}};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='width:100vw;height:100vh;display:flex;min-width:0';const root=createRoot(host),render=()=>flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));
const body=id=>host.querySelector('[data-message-id="'+id+'"]'),composer=()=>host.querySelector('.creative-composer'),notify=id=>{for(const fn of [...listeners])fn({sessionId:id})},readCount=id=>calls.filter(call=>call.type==='conversationEvents'&&call.sessionId===id).length;
runRendererAudit(async()=>{
 sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P-epoch');sessionStorage.setItem('creative-session',A.id);render();
 await wait(()=>body('answer-A')?.textContent.includes('Streaming A first')&&composer()?.dataset.sessionId===A.id,'initial public stream owns one actual answer body');const originalNode=body('answer-A');
 A.value.messages.push({id:'answer-A',role:'assistant',text:'Durable final A',turnId:'turn-'+A.id,createdAt:at});A.value.messageCount=2;A.revision++;
 const final=text(A.id,2,'answer-A','Durable final A',true);pages[A.id]=[pages[A.id][0],final,final,text(B.id,99,'foreign-A-page','FOREIGN SESSION MUST NOT APPEAR',true)];
 const beforeFinal=readCount(A.id);notify(A.id);await wait(()=>readCount(A.id)>beforeFinal&&body('answer-A')?.textContent.includes('Durable final A'),'final event triggers durable snapshot handoff');await paint();
 check(host.querySelectorAll('[data-message-id="answer-A"]').length===1&&body('answer-A')===originalNode,'Duplicate public event plus durable snapshot updates the same actual DOM answer body');
 check(!host.textContent.includes('Streaming A first')&&!host.textContent.includes('FOREIGN SESSION MUST NOT APPEAR'),'Durable text supersedes old stream and a foreign-session public page cannot leak');
 const replayReads=readCount(A.id);notify(A.id);await wait(()=>readCount(A.id)>replayReads,'explicit original public-event replay consumed');await paint();check(body('answer-A')===originalNode&&host.querySelectorAll('[data-message-id="answer-A"]').length===1,'Replayed exact event sequences never append a second body');
 const hold=deferred();nextAHold=hold;const beforeHold=readCount(A.id);notify(A.id);await wait(()=>readCount(A.id)>beforeHold&&!nextAHold,'previous A epoch has an actual in-flight public cursor read');
 await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+B.id+'"]'));await wait(()=>composer()?.dataset.sessionId===B.id&&body('answer-B')?.textContent.includes('Current B own answer'),'actual sidebar navigates to B');check(!body('answer-A')&&host.querySelector('.creative-composer textarea').value==='Preserve draft '+B.id,'A answers/draft do not enter B');
 pages[A.id]=[final,text(A.id,3,'answer-A-next','Fresh current A epoch answer')];await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+A.id+'"]'));await wait(()=>composer()?.dataset.sessionId===A.id&&body('answer-A-next')?.textContent.includes('Fresh current A epoch answer'),'sidebar returns to a new A subscription epoch');
 const snapshotReads=calls.filter(call=>call.type==='snapshot').length,oldAReadCount=readCount(A.id);
 hold.resolve({result:{events:[text(A.id,999,'answer-A-old-epoch','OLD EPOCH RESPONSE MUST NEVER RENDER',true)],lastSequence:999}});await paint();await paint();
 check(!body('answer-A-old-epoch')&&!host.textContent.includes('OLD EPOCH RESPONSE MUST NEVER RENDER')&&body('answer-A-next')?.textContent.includes('Fresh current A epoch answer'),'Late public A response cannot enter a later A epoch even after returning to the same session ID');
 check(calls.filter(call=>call.type==='snapshot').length===snapshotReads,'A disposed epoch cannot invoke its old settled callback to refresh the new selection');
 for(const fn of retiredListeners)fn({sessionId:A.id});await paint();check(readCount(A.id)===oldAReadCount,'Disposed listener callbacks cannot restart their old cursor reads');
 check(host.querySelectorAll('[data-message-id="answer-A"]').length===1&&host.querySelectorAll('[data-message-id="answer-A-next"]').length===1&&host.querySelector('.creative-composer textarea').value==='Preserve draft '+A.id,'Fresh A retains exact unique durable/current bodies and its own draft');
 check(!errors.length&&!calls.some(call=>['send','control','resolveToolApproval','resolveEffectGate'].includes(call.type)),'Public projection and navigation perform no execution or human-review write');await auditBridge().capture('public-events-snapshot-dedupe-old-a-epoch-excluded');
 const evidence={calls:structuredClone(calls),retiredSubscriptions:retiredListeners.length,currentSubscriptionCount:listeners.size};flushSync(()=>root.unmount());return{status:'Passed',streamSnapshotSameBody:true,duplicateSequencesDoNotAppend:true,foreignSessionExcluded:true,AtoBtoAOldEpochExcluded:true,disposedEpochCannotRefresh:true,retiredCallbacksCannotRead:true,ownDraftRetained:true,evidence,boundary:'Actual production Workspace, conversation hook, projection, sidebar and CSS in an owned Electron Renderer. Public DTO pages deliberately replay exact sequences and defer the original A request; no private React state injection, production IPC disconnect/Main dispatch, package, supplier or physical IME claim.'};
});`,
  })
  expect(result).toMatchObject({ status: 'Passed', streamSnapshotSameBody: true, duplicateSequencesDoNotAppend: true, foreignSessionExcluded: true, AtoBtoAOldEpochExcluded: true, disposedEpochCannotRefresh: true, retiredCallbacksCannotRead: true, ownDraftRetained: true })
}, 75_000)

it('hydrates a newly located original decision before the global poll, retries only a new provenance read, and discards a departed hydration epoch', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'r2-new-decision-scoped-hydration',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    width: 1280, height: 820, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-17T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at},calls=[],errors=[],decisions=[],reads=[],deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return{promise,resolve}};
const messages=Array.from({length:36},(_,index)=>({id:'history-'+index,role:index%2?'assistant':'user',text:'Existing creative conversation '+index+'\\nPreserve this native editable work.\\nA useful original reading paragraph.',turnId:'history-turn-'+index,createdAt:at})),makeSession=id=>({...base,id,kind:'session',projectId:'P-hydration',value:{title:'Scoped decision '+id,workspaceId:'W-'+id,role:'primary',lifecycle:'active',draft:'Keep current draft '+id,messages:structuredClone(messages),messageCount:messages.length}});
const A=makeSession('A-hydration'),B=makeSession('B-hydration'),state={projects:[{...base,id:'P-hydration',kind:'project',value:{title:'Timely actual decision',creationMode:'mixed',brief:'',lifecycle:'active'}}],sessions:[A,B],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const first={...base,id:'choice-original',kind:'document',projectId:'P-hydration',value:{kind:'decision',sessionId:A.id,status:'pending',question:'Keep which original canvas?',choices:[{id:'opening',label:'Opening original'},{id:'ending',label:'Ending original'}]}};
const second={...base,id:'choice-later',kind:'document',projectId:'P-hydration',value:{kind:'decision',sessionId:A.id,status:'pending',question:'Which original scene follows?',choices:[{id:'first',label:'First native scene'},{id:'second',label:'Second native scene'}]}};
let failNextHydration=false,holdNextHydration,heldStarted=false,publicSnapshotCount=0;
const api={onCreativeConversation:()=>()=>{},creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='snapshot'){
  publicSnapshotCount++;reads.push({at:performance.now(),decisions:decisions.map(row=>row.id)});
  if(failNextHydration){failNextHydration=false;throw Error('Read-only new decision snapshot temporarily unavailable');}
  if(holdNextHydration){const hold=holdNextHydration;holdNextHydration=undefined;heldStarted=true;const stale=structuredClone(state);stale.sessions.find(row=>row.id===B.id).value.draft='STALE DEPARTED A RESPONSE MUST NOT REPLACE B';return hold.promise.then(()=>({snapshot:stale}));}
  return{snapshot:structuredClone(state)};
 }
 if(request.type==='reviewLocations')return{result:{items:decisions.filter(row=>row.value.sessionId===request.sessionId).map((row,index)=>({id:row.id,kind:'decision',turnId:'history-turn-'+(index?5:3),pending:true}))}};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'fixture'},effectiveModel:{modelConfigId:'fixture',label:'Local fixture',source:'settings'},model:{state:'ready'},models:[],canSubmit:false,blockers:[],controls:{canStart:false,canQueue:false,canStop:false,canResume:false},run:{state:'waiting_user',turnId:'history-turn-3',waitingReason:'decision'},queue:[]}};
 if(['toolApprovals','effectGates','nativeContinuations'].includes(request.type))return{result:[]};if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 throw Error('Unexpected decision hydration mutation '+request.type);
}};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='width:100vw;height:100vh;display:flex;min-width:0';const root=createRoot(host),composer=()=>host.querySelector('.creative-composer'),card=id=>host.querySelector('[data-decision-id="'+id+'"]');
runRendererAudit(async()=>{
 sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P-hydration');sessionStorage.setItem('creative-session',A.id);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));
 await wait(()=>composer()?.dataset.sessionId===A.id&&publicSnapshotCount===1&&calls.some(call=>call.type==='reviewLocations'),'initial actual Workspace has no decision snapshot or provenance');await paint();
 const published=performance.now(),before=publicSnapshotCount;decisions.push(first);state.documents.push(first);failNextHydration=true;
 await wait(()=>publicSnapshotCount>before&&!failNextHydration,'first new-provenance snapshot read fails once');check(!card(first.id),'No invented choice card is rendered from an ID alone');
 await wait(()=>card(first.id)?.querySelector('[aria-haspopup="listbox"]'),'next actual provenance read retries and hydrates exact choice card',9000);const elapsed=performance.now()-published;
 check(elapsed<10000&&publicSnapshotCount===before+2,'Decision becomes usable via two coalesced read-only attempts before the twelve-second global snapshot poll: '+JSON.stringify({elapsed,publicSnapshotCount,before}));
 check(host.querySelectorAll('[data-decision-id="'+first.id+'"]').length===1&&card(first.id).closest('[data-review-id]').dataset.turnId==='history-turn-3','Hydrated original choice has one exact owning-turn card');
 const scroll=host.querySelector('.creative-messages');scroll.scrollTop=scroll.scrollHeight;scroll.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();await wait(()=>host.querySelector('.creative-pending-shortcut'),'offscreen original decision exposes actual locator');await click(host.querySelector('.creative-pending-shortcut'));check(card(first.id).contains(document.activeElement)&&document.activeElement.getAttribute('aria-label')==='Decision choice: Keep which original canvas?','One-step locator reaches the now hydrated actual shared choice control');
 const hold=deferred();holdNextHydration=hold;decisions.push(second);state.documents.push(second);
 await wait(()=>heldStarted,'new second original decision starts one actual hydration read',6000);
 await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+B.id+'"]'));await wait(()=>composer()?.dataset.sessionId===B.id&&host.querySelector('.creative-composer textarea').value==='Keep current draft '+B.id,'human selects B before the A hydration returns');
 const bEditor=host.querySelector('.creative-composer textarea');hold.resolve();await paint();await paint();check(composer().dataset.sessionId===B.id&&host.querySelector('.creative-composer textarea')===bEditor&&bEditor.value==='Keep current draft '+B.id&&!card(first.id)&&!card(second.id),'Departed A hydration cannot adopt its stale global snapshot, replace B draft, focus or display either foreign decision');
 await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+A.id+'"]'));await wait(()=>composer()?.dataset.sessionId===A.id&&card(second.id),'return A performs a current scoped hydration instead of trusting its departed response',6000);check(card(first.id)&&host.querySelectorAll('[data-decision-id="'+second.id+'"]').length===1&&host.querySelector('.creative-composer textarea').value==='Keep current draft '+A.id,'Return keeps both exact Main decisions once and current own draft');
 check(!calls.some(call=>['send','control','answerDecision','resolveDecisionReview','resolveToolApproval','resolveEffectGate'].includes(call.type))&&!errors.length,'Discovery hydration performs only public reads and no human verdict or model request');await auditBridge().capture('new-original-decision-hydrated-scope-epoch-safe');const facts={elapsedBeforeGlobalPollMs:elapsed,publicSnapshotCount,reads:structuredClone(reads),calls:structuredClone(calls)};flushSync(()=>root.unmount());return{status:'Passed',newDecisionHydratedBeforeGlobalPoll:true,failedReadRetriesOnlyOnNewProvenance:true,oneOriginalChoiceCard:true,locatorFocusesActualChoice:true,departedHydrationCannotReplaceB:true,newAReadAdoptsBothOnce:true,noVerdictOrExecutionWrite:true,facts,boundary:'Actual production Workspace/review hook/shared FormSelect/CSS with controlled public Main snapshot/provenance pages. One real public read fails and one old-scope public snapshot is delayed. No React private state, MCP business reissue, Main authority, packaged App or real model claim.'};
});`,
  })
  expect(result).toMatchObject({ status: 'Passed', newDecisionHydratedBeforeGlobalPoll: true, failedReadRetriesOnlyOnNewProvenance: true, oneOriginalChoiceCard: true, locatorFocusesActualChoice: true, departedHydrationCannotReplaceB: true, newAReadAdoptsBothOnce: true, noVerdictOrExecutionWrite: true })
}, 75_000)
