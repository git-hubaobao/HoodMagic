import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps one reconciliation in its owning turn and automatically reads a lost human receipt without replay', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-reconciliation-current-chat', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 1280, height: 820, graphics: 'warp', timeoutMs: 70_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,assertWithinViewport as fits,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-12T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const makeSession=id=>({...base,id,kind:'session',projectId:'P',value:{title:'Chat '+id,workspaceId:'workspace-'+id,role:'primary',draft:'Retain '+id+' draft',messages:Array.from({length:24},(_,i)=>({id:id+'-'+i,role:i%2?'assistant':'user',text:'Visible conversation '+i+' with enough content to need scrolling. '.repeat(3),turnId:id+'-turn-'+Math.floor(i/2),createdAt:at}))}});
const state={projects:[{...base,id:'P',kind:'project',value:{title:'Real project',brief:'',lifecycle:'active',creationMode:'mixed'}}],sessions:[makeSession('A'),makeSession('B')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const gate=id=>({...base,id:'gate-'+id,kind:'operation',projectId:'P',value:{kind:'effect_reconciliation_gate',level:'session',targetId:id,sessionId:id,active:true,unknownEffects:[{operationId:'unknown-'+id,tool:'canvas_apply',reason:'response_lost',recordedAt:at}]}});
const gates=[gate('A'),gate('B')],calls=[],writes=[],errors=[];let loseReceipt=true,allowReceiptRead=false,lang='en',resolved=0,automaticReceiptReads=0;
const api={creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 if(request.type==='nativeContinuations'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='reviewLocations')return{result:{items:gates.filter(item=>item.value.sessionId===request.sessionId).map(item=>({id:item.id,kind:'gate',turnId:request.sessionId+'-turn-0',pending:item.value.active}))}};
 if(request.type==='effectGates')return{result:structuredClone(gates.filter(item=>request.includeResolved||item.value.active))};
 if(request.type==='readEffectGateRelease'){automaticReceiptReads++;check(writes.length===1&&request.operationId===writes[0].operationId&&request.gateId===writes[0].gateId&&request.expectedRevision===writes[0].expectedRevision&&request.reason===writes[0].reason,'Receipt read retains every original release identity field');if(!allowReceiptRead)throw Error('Exact original human receipt temporarily unavailable');const current=gates.find(item=>item.id===request.gateId),applied=current?.value.lastRelease?.operationId===request.operationId;return{result:{state:applied?'applied':'not_recorded',gate:structuredClone(current),...(applied?{receipt:{gateId:current.id,revision:request.expectedRevision+1,resumedByHuman:true}}:{})}};}
 if(request.type==='readiness'){const active=gates.some(item=>item.value.targetId===request.sessionId&&item.value.active);return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'local',label:'Local model',source:'settings'},model:{state:'ready'},models:[],canSubmit:!active,blockers:active?[{code:'creative_effect_reconciliation_required',scope:'session',messageZh:'请核对当前执行。',messageEn:'Reconcile this execution.',retryable:false,action:'review_operation'}]:[],run:{state:active?'reconciliation_required':'completed'},queue:[]}};}
 if(request.type==='resolveEffectGate'){
  writes.push(structuredClone(request));const current=gates.find(item=>item.id===request.gateId);
  check(current&&current.revision===request.expectedRevision&&request.reason==='','Human release retains the exact scope, CAS and optional empty reason');
  current.revision++;current.value.active=false;current.value.lastRelease={operationId:request.operationId,releasedAt:at,effectOperationIds:current.value.unknownEffects.map(item=>item.operationId)};current.value.unknownEffects=[];resolved++;
  if(loseReceipt){loseReceipt=false;throw Error('Lost human release acknowledgement');}
  return{result:{gateId:current.id,revision:current.revision,resumedByHuman:true}};
 }
 throw Error('Unexpected reconciliation audit request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P');sessionStorage.setItem('creative-session','A');
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';const root=createRoot(host);
const render=()=>flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:lang,items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:e=>errors.push(e),onPublished:async()=>{},onOpenObject(){}})));
const card=()=>host.querySelector('[data-gate-id="gate-A"]'),composer=()=>host.querySelector('.creative-composer');
runRendererAudit(async()=>{
 render();await wait(()=>card()&&composer()?.dataset.runState==='reconciliation_required','A unknown state and concrete action');
 check(!card().closest('.creative-composer-dock')&&card().closest('[data-review-id]').dataset.turnId==='A-turn-0'&&host.querySelectorAll('[data-gate-id=gate-A]').length===1,'One original review lives at its exact owning turn');
 const layouts=[];for(const theme of ['dark','light'])for(const locale of ['zh','en']){
  lang=locale;document.documentElement.dataset.theme=theme;render();await auditBridge().viewport({width:800,height:768,zoom:1.25});await paint();
  const action=button(locale==='zh'?'确认核对并解除阻塞':'Confirm check and unblock',card());action.scrollIntoView({block:'nearest'});await paint();fits(action,'Human reconciliation action');fits(composer(),'Chat composer');
  check(!host.querySelector('[data-gate-id="gate-B"]')&&!action.disabled,'Only the current chat is actionable');
  check(!card().querySelector('input')&&!document.querySelector('.creative-review-dialog'),'The optional note stays in an on-demand dialog');
  const transcript=host.querySelector('.creative-messages');transcript.scrollTop=0;await paint();fits(composer(),'Composer stays visible while reading older messages');action.scrollIntoView({block:'nearest'});await paint();
  check(document.documentElement.scrollWidth<=innerWidth+1,'Reconciliation does not overflow the narrow window');
  layouts.push({theme,language:locale});await auditBridge().capture('reconciliation-dock-'+theme+'-'+locale);
 }
 lang='en';render();await auditBridge().viewport({width:1280,height:820,zoom:1});await paint();
 await click(button('Confirm check and unblock',card()));
 await wait(()=>card()?.querySelector('[data-testid="creative-reconciliation-readback"]'),'Lost acknowledgement keeps the same card and explicit read action');
 check(writes.length===1&&resolved===1&&gates[1].value.active,'A release does not touch B or submit twice');
 check(!card().querySelector('[data-testid="creative-reconciliation-confirm"]')&&card().dataset.reviewPhase==='unknown','Unknown acknowledgement exposes only the original read action');
 await new Promise(resolve=>setTimeout(resolve,1800));await paint();
 check(card()&&writes.length===1&&automaticReceiptReads>0,'Automatic read uses the original identity while an unavailable receipt remains unresolved; no second release');
 allowReceiptRead=true;await wait(()=>!card()&&composer()?.dataset.runState==='completed','Automatic exact released-operation read unlocks the composer without another human continue action',6000);
 check(writes.length===1&&gates[1].value.active,'Reading the release never repeats the original or changes B');
 check(host.querySelector('textarea[aria-label="Creative request"]').value==='Retain A draft','Gate resolution preserves the human draft');
 check(calls.filter(call=>call.type==='effectGates').every(call=>call.sessionId==='A'&&call.includeResolved===true),'Read-back uses the exact current chat and includes resolved state');
 check(!calls.some(call=>['send','control','testAgentModel','runtimeCheck'].includes(call.type)),'Presentation and reconciliation do not call a model, resume work or replay unknown operations');
 check(!errors.length,'No error escapes this owned flow');await auditBridge().capture('reconciliation-readback-unlocked');flushSync(()=>root.unmount());
 return{singleOwningTurnReview:true,narrowThemeLanguageLayouts:layouts,optionalNoteOnDemand:true,lostReceiptRetained:true,automaticExactReleaseReadback:true,exactReleaseReadback:true,noAutomaticReplay:true,draftPreserved:true,sessionIsolation:true,evidence:'Production React/CSS in isolated Electron; Main and runtime validation are separate.'};
});`,
  })
  expect(result).toMatchObject({ singleOwningTurnReview: true, optionalNoteOnDemand: true, lostReceiptRetained: true, automaticExactReleaseReadback: true, exactReleaseReadback: true, noAutomaticReplay: true, draftPreserved: true, sessionIsolation: true })
}, 85_000)

it('keeps extreme reference labels and the gate queue composer combination usable at the supported minimum window', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-supported-compact-dock', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 800, height: 640, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/app/app-layout.css';
const at='2026-11-12T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at},reference={kind:'object',id:'exact-native-canvas',revision:9,objectKind:'canvas',label:'L'.repeat(512)+'.png'};
const humanDraft='Human long draft 中文 remains editable.\\n'.repeat(28),session={...base,id:'A',kind:'session',projectId:'P',value:{title:'Current chat',workspaceId:'workspace-A',role:'primary',draft:humanDraft,draftContext:[reference],messages:[{id:'original-user-input',turnId:'original-user-turn',role:'user',text:'Preserve the original native reference',inputReferences:[reference],createdAt:at}]}};
const state={projects:[{...base,id:'P',kind:'project',value:{title:'Actual project',brief:'',lifecycle:'active',creationMode:'mixed'}}],sessions:[session],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const gate={...base,id:'gate-A',kind:'operation',projectId:'P',value:{kind:'effect_reconciliation_gate',level:'session',targetId:'A',sessionId:'A',active:true,unknownEffects:[{operationId:'original-unknown-action',tool:'canvas_apply',reason:'response_lost',recordedAt:at}]}};
const queue=Array.from({length:5},(_,index)=>({id:'queued-'+index,operationId:'queued-'+index,revision:1,sessionId:'A',text:'Queued creative direction '+index+' with preserved user wording. '.repeat(4),context:[reference],state:'queued',createdAt:at}));
const calls=[],errors=[],previews=[];let language='en',runState='reconciliation_required',gatesVisible=true,showQueue=true;
const api={creative:async request=>{calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 if(request.type==='nativeContinuations'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='reviewLocations')return{result:{items:[{id:gate.id,kind:'gate',turnId:'original-user-turn',pending:gatesVisible}]}};
 if(request.type==='effectGates')return{result:gatesVisible?[structuredClone(gate)]:[]};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'local',label:'Existing local model',source:'settings'},model:{state:'ready'},models:[],canSubmit:!gatesVisible,blockers:gatesVisible?[{code:'creative_effect_reconciliation_required',scope:'session',messageZh:'请核对当前执行。',messageEn:'Reconcile this execution.',retryable:false}]:[],run:{state:runState},queue:showQueue?structuredClone(queue):[]}};
 if(request.type==='saveSessionDraft'){check(request.sessionId==='A'&&request.expectedRevision===session.revision,'Only the human draft uses its existing exact CAS');session.revision++;session.value.draft=request.draft;session.value.draftContext=request.context;return{result:{sessionId:'A',revision:session.revision}};}
 if(request.type==='inputReferencePreview'){previews.push(structuredClone(request));return{result:{reference:request.reference,title:'Exact original',kind:'object',state:'available',target:{kind:'canvas_node',id:'exact-native-canvas',revision:9}}};}
 throw Error('Unexpected compact-layout request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P');sessionStorage.setItem('creative-session','A');
const host=document.body.appendChild(document.createElement('main'));host.className='app-workspace view-stage';host.style.cssText='height:calc(100vh - 28px);width:calc(100vw - 56px);margin:28px 0 0 56px;display:flex;min-width:0;overflow:hidden';const root=createRoot(host);
const render=()=>flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language,items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));
const composer=()=>host.querySelector('.creative-composer'),input=()=>composer()?.querySelector('textarea'),queuePane=()=>host.querySelector('.creative-input-queue'),gatePane=()=>host.querySelector('.creative-reconciliation');
const within=(child,parent)=>{const a=child.getBoundingClientRect(),b=parent.getBoundingClientRect();return a.width>0&&a.height>0&&a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1};
const hittable=element=>{const box=element.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return hit===element||element.contains(hit)};
const referenceFit=scope=>{const chip=scope.querySelector('.creative-input-reference'),open=chip.querySelector('.creative-input-reference-open'),remove=chip.querySelector('.creative-input-reference-remove'),text=open.querySelector('span'),cb=chip.getBoundingClientRect(),pb=scope.getBoundingClientRect(),ob=open.getBoundingClientRect(),rb=remove?.getBoundingClientRect();return{contained:cb.left>=pb.left-1&&cb.right<=pb.right+1&&ob.right<=cb.right+1&&(!rb||rb.right<=cb.right+1),removeVisible:!remove||(rb.width>=28&&rb.left>=cb.left&&rb.right<=cb.right+1&&ob.right<=rb.left+1),labelEllipsized:text.scrollWidth>text.clientWidth&&getComputedStyle(text).textOverflow==='ellipsis',labelLength:text.textContent.length}};
runRendererAudit(async()=>{
 render();await wait(()=>composer()&&queuePane()&&gatePane(),'All real gate, queue and composer components mounted');await paint();
 const layouts=[];for(const theme of ['dark','light'])for(const locale of ['zh','en'])for(const viewport of [{width:800,height:640,zoom:1},{width:800,height:640,zoom:1.25},{width:420,height:820,zoom:1}]){
  language=locale;document.documentElement.dataset.theme=theme;await auditBridge().viewport(viewport);render();await paint();
  const dock=host.querySelector('.creative-composer-dock'),gateAction=button(locale==='zh'?'确认核对并解除阻塞':'Confirm check and unblock',gatePane()),queueFirst=queuePane().querySelector('.creative-queue-card'),queueEdit=button(locale==='zh'?'编辑':'Edit',queueFirst),model=button(locale==='zh'?'会话模型':'Chat model',composer());
  const refs={draft:referenceFit(composer()),message:referenceFit(host.querySelector('[data-message-id=original-user-input]')),queue:referenceFit(queueFirst)};
  const transcript=host.querySelector('.creative-messages'),remove=composer().querySelector('.creative-input-reference-remove');
  check(gatePane().closest('[data-review-id]')?.dataset.turnId==='original-user-turn'&&!dock.querySelector('[data-gate-id]')&&host.querySelectorAll('[data-gate-id=gate-A]').length===1,'Exact gate has one owning-turn card outside the dock');
  const locator=host.querySelector('.creative-execution-attention');await click(locator);gateAction.scrollIntoView({block:'nearest'});await paint();
  const record={theme,locale,...viewport,innerWidth,innerHeight,contentWidth:host.clientWidth,contentHeight:host.clientHeight,supported:viewport.width===800,refs,horizontalFits:document.documentElement.scrollWidth<=innerWidth+1&&host.scrollWidth<=host.clientWidth+1,dockWithin:within(dock,host),dockScrollTop:dock.scrollTop,gateActionVisible:within(gateAction,host)&&within(gateAction,transcript)&&hittable(gateAction),queueFirstActionVisible:within(queueEdit,host)&&within(queueEdit,queuePane())&&hittable(queueEdit),modelVisible:within(model,host)&&hittable(model),removeHittable:hittable(remove),inputVisible:within(input(),host),transcriptHeight:transcript.clientHeight,transcriptScrollable:transcript.clientHeight>=48&&transcript.scrollHeight>transcript.clientHeight,queueHeight:queuePane().clientHeight,gateHeight:gatePane().clientHeight,promptHeight:input().clientHeight,dockHeight:dock.clientHeight,hostScrollHeight:host.scrollHeight};
  layouts.push(record);check(input().value===humanDraft,'Layout changes preserve the full human draft');
  await auditBridge().capture('compact-'+theme+'-'+locale+'-'+viewport.width+'-'+Math.round(viewport.zoom*100));
 }
 const allReferenceLabelsContained=layouts.every(layout=>Object.values(layout.refs).every(ref=>ref.contained&&ref.removeVisible&&ref.labelEllipsized&&ref.labelLength===reference.label.length));
 const supportedControlsVisible=layouts.filter(layout=>layout.supported).every(layout=>layout.horizontalFits&&layout.dockWithin&&layout.dockScrollTop===0&&layout.gateActionVisible&&layout.queueFirstActionVisible&&layout.modelVisible&&layout.removeHittable&&layout.inputVisible&&layout.transcriptScrollable);
 const extraPressureControlsVisible=layouts.filter(layout=>!layout.supported).every(layout=>layout.horizontalFits&&layout.dockWithin&&layout.dockScrollTop===0&&layout.gateActionVisible&&layout.queueFirstActionVisible&&layout.modelVisible&&layout.removeHittable&&layout.inputVisible&&layout.transcriptScrollable);
 language='en';document.documentElement.dataset.theme='dark';await auditBridge().viewport({width:800,height:640,zoom:1.25});render();await paint();
 await click(button('Edit',queuePane().querySelector('.creative-queue-card')));const queueEditor=queuePane().querySelector('textarea');await value(queueEditor,'Human queue edit remains reachable in a short window');const queueSave=button('Save queued input',queuePane());queueSave.scrollIntoView({block:'nearest'});await paint();
 const queueEditorControlsReachable=within(queueSave,queuePane())&&within(queueSave,host)&&hittable(queueSave)&&host.querySelector('.creative-composer-dock').scrollTop===0&&input().value===humanDraft;check(queueEditorControlsReachable,'Saving an edited queue entry is reachable by scrolling only its own queue pane');await auditBridge().capture('compact-queue-editor-save-800-125');await click(button('Cancel edit',queuePane()));
 const primaryStates=[];for(const next of ['running','idle']){
  gatesVisible=false;runState=next;showQueue=next==='running';window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'));await wait(()=>composer()?.dataset.runState===next&&!gatePane()&&!!queuePane()===showQueue,'Main state clears the gate and projects '+next);
  for(const zoom of [1,1.25]){await auditBridge().viewport({width:800,height:640,zoom});render();await paint();const dock=host.querySelector('.creative-composer-dock'),primary=button(next==='running'?'Stop this chat':'Send',composer()),model=button('Chat model',composer());const record={state:next,zoom,dockScrollTop:dock.scrollTop,primaryVisible:within(primary,host)&&hittable(primary),modelVisible:within(model,host)&&hittable(model),promptVisible:within(input(),host),draftPreserved:input().value===humanDraft,queueControlVisible:next!=='running'||within(button('Queue input',composer()),host)&&hittable(button('Queue input',composer()))};primaryStates.push(record);await auditBridge().capture('compact-'+next+'-800-'+Math.round(zoom*100));}
 }
 const primaryControlsInitiallyVisible=primaryStates.every(row=>row.dockScrollTop===0&&row.primaryVisible&&row.modelVisible&&row.promptVisible&&row.draftPreserved&&row.queueControlVisible);
 check(!calls.some(request=>['send','control','resolveEffectGate','updateQueuedInput','testAgentModel','runtimeCheck'].includes(request.type)),'Measuring layout never submits, reconciles, controls or mutates queue');check(errors.length===0,'No error escapes layout reads');
 flushSync(()=>root.unmount());return{allReferenceLabelsContained,supportedControlsVisible,extraPressureControlsVisible,queueEditorControlsReachable,primaryControlsInitiallyVisible,primaryStates,layouts,minimumMainWindow:{width:800,height:640,source:'src/main/security/ElectronMainWindow.ts:43-44'},shellReservation:{railCssPx:56,titlebarCssPx:28},boundary:'Real production CreativeAssistantWorkspace, gate, queue, message and composer React/shared CSS in isolated Electron with controlled public reads. Native Main min window is 800x640; 125% zoom tests the effective content boundary. 420px cases are extra component pressure, not a product min-window support claim. No provider/runtime/package acceptance claim.'};
});`,
  })
  expect(result).toMatchObject({ allReferenceLabelsContained: true, supportedControlsVisible: true, extraPressureControlsVisible: true, queueEditorControlsReachable: true, primaryControlsInitiallyVisible: true })
}, 75_000)
