import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps automatic followups in FIFO while exposing only withdrawal and exact lost-withdrawal recovery', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-automatic-followup-queue',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    width: 800, height: 640, zoom: 1.25, graphics: 'warp', timeoutMs: 40_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeInputQueue,CreativeWithdrawnInputCard} from '/src/renderer/src/features/creative/CreativeInputQueue.tsx';
import {CreativeQueuedInputDrafts} from '/src/renderer/src/features/creative/CreativeQueuedInputDrafts.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-11-17T00:00:00Z',writes=[],reads=[],receipts=new Map(),facts=[];let host,root,language='en',drafts,mode='lost-after',inputs,restoreCalls=0;
const make=(id,origin)=>({id,operationId:id,sessionId:'A',revision:4,text:origin?'INTERNAL_OBJECTIVE_JSON {schemaVersion:1,contract:do-not-edit}':'Original human queued input',state:'queued',context:[],createdAt:at,...(origin?{origin}:{} )});
const withdrawn={...make('cancelled-auto','goal_repair'),state:'withdrawn',withdrawalReason:'session_stop'};
const request=async input=>{if(input.type==='inputQueue')return{result:structuredClone(inputs)};if(input.type==='readQueuedInputChange'){reads.push(structuredClone(input));const receipt=receipts.get(input.original.operationId);if(receipt){check(JSON.stringify(receipt.original)===JSON.stringify(input.original),'Withdrawal read uses the complete original scope/CAS/remove identity');return{result:{state:'applied',receipt:receipt.value}};}return{result:{state:'not_recorded'}};}check(input.type==='updateQueuedInput'&&input.remove===true&&!('text' in input),'Automatic queue permits withdrawal only, never a text mutation');writes.push(structuredClone(input));check(input.sessionId==='A'&&input.inputOperationId==='auto-'+mode&&input.expectedRevision===4,'Exact original FIFO input and CAS retained');if(mode==='lost-before'&&writes.filter(item=>item.inputOperationId===input.inputOperationId).length===1)throw Error('Before-withdraw acknowledgement unavailable');inputs=inputs.filter(item=>item.operationId!==input.inputOperationId);const value={operationId:input.inputOperationId,state:'withdrawn'};receipts.set(input.operationId,{original:structuredClone(input),value});if(mode==='lost-after')throw Error('Withdrawal applied but response lost');return{result:value};};
const render=()=>flushSync(()=>root.render(h('section',{className:'creative-conversation'},h('div',{className:'creative-composer-dock'},h(CreativeInputQueue,{sessionId:'A',inputs,language,request,drafts,onChanged:async()=>render(),onUseDraft:async()=>{restoreCalls++}}),h(CreativeWithdrawnInputCard,{input:withdrawn,language,disabled:false,onRestore:async()=>{restoreCalls++}})))));
const mount=()=>{drafts=new CreativeQueuedInputDrafts(localStorage);host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='width:100vw;height:100vh';root=createRoot(host);render()};const dispose=()=>{flushSync(()=>root.unmount());host.remove()};const card=id=>host.querySelector('[data-input-operation="'+id+'"]');const absent=(scope,text)=>![...scope.querySelectorAll('button')].some(item=>item.textContent===text);
const restricted=element=>{check(element?.dataset.inputOrigin==='goal_repair'&&!element.querySelector('textarea'),'Automatic origin survives without an editable draft');check(absent(element,language==='zh'?'编辑':'Edit')&&absent(element,language==='zh'?'作为新草稿':'Use as new draft')&&absent(element,language==='zh'?'保存排队输入':'Save queued input'),'Automatic objective cannot become a human text edit or recovered draft');check(!host.textContent.includes('INTERNAL_OBJECTIVE_JSON')&&!host.textContent.includes('schemaVersion'),'Only concise localized followup intent reaches the interface');};
runRendererAudit(async()=>{localStorage.clear();for(const scenario of ['lost-after','lost-before']){mode=scenario;const id='auto-'+mode;inputs=[make('human-before'),make(id,'goal_repair'),make('human-after')];mount();await paint();check([...host.querySelectorAll('[data-input-operation]')].map(item=>item.dataset.inputOperation).join(',')==='human-before,'+id+',human-after','Automatic followup keeps the actual Main FIFO position');restricted(card(id));check(button('Edit',card('human-before'))&&!host.querySelector('[data-testid=creative-withdrawn-recover]'),'Human queue stays editable while cancelled automatic followup cannot restore');
 for(const theme of ['dark','light'])for(const locale of ['zh','en']){language=locale;document.documentElement.dataset.theme=theme;render();await paint();restricted(card(id));check(card(id).textContent.includes(locale==='zh'?'自动补缺':'Automatic follow-up')&&document.documentElement.scrollWidth<=innerWidth+1,'Automatic description follows locale and fits narrow zoomed queue');await auditBridge().capture('automatic-'+scenario+'-'+theme+'-'+locale);}
 language='en';render();await click(button('Withdraw',card(id)));await wait(()=>card(id)?.dataset.draftState==='unconfirmed','withdrawal original receipt unknown');render();await paint();restricted(card(id));check(absent(card(id),'Withdraw')&&button('Read original change result',card(id)),'Unknown withdrawal exposes a read, not another unconfirmed write');const original=writes.at(-1);dispose();mount();await paint();restricted(card(id));check(card(id).dataset.draftState==='unconfirmed'&&drafts.get('A',id).origin==='goal_repair','Full remount retains automatic origin and original withdrawal');await click(button('Read original change result',card(id)));
 if(scenario==='lost-after'){await wait(()=>!card(id),'applied withdrawal read retires only original automatic row');check(writes.filter(item=>item.inputOperationId===id).length===1,'Lost applied response never repeats withdrawal');}else{await wait(()=>button('Retry original withdrawal',card(id)),'not-recorded permits an explicit original retry');restricted(card(id));const before=writes.length;check(reads.at(-1).original.operationId===original.operationId,'Not-recorded read retains original identity');await click(button('Retry original withdrawal',card(id)));await wait(()=>!card(id),'explicit same-identity withdrawal completes');check(writes.length===before+1&&JSON.stringify(writes.at(-1))===JSON.stringify(original),'Explicit retry reuses the complete original withdrawal identity');}
 check(card('human-before')&&card('human-after')&&restoreCalls===0,'Recovery preserves unrelated FIFO inputs and never creates a new draft');facts.push({scenario,original,reads:reads.filter(item=>item.original.inputOperationId===id),writes:writes.filter(item=>item.inputOperationId===id)});dispose();}return{automaticFIFO:true,localizedConciseIntent:true,noObjectiveJSON:true,noAutomaticEditOrDraftRecovery:true,humanQueueUnchanged:true,lostWithdrawalOriginPersists:true,appliedOriginalReadNoReplay:true,notRecordedExplicitSameIdentity:true,unrelatedFIFOIntact:true,facts,boundary:'Production queue components and durable Renderer journal in isolated Electron with controlled Main DTOs/receipt ledger. Main authorization and scheduler behavior are separate integration evidence.'};
});`,
  })
  expect(result).toMatchObject({ automaticFIFO: true, localizedConciseIntent: true, noObjectiveJSON: true, noAutomaticEditOrDraftRecovery: true, humanQueueUnchanged: true, lostWithdrawalOriginPersists: true, appliedOriginalReadNoReplay: true, notRecordedExplicitSameIdentity: true, unrelatedFIFOIntact: true })
}, 50_000)

it('keeps answer-only and decision followups read-only without hiding their withdrawal', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-internal-input-queue', width: 1000, height: 720, graphics: 'warp', timeoutMs: 25_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeInputQueue,CreativeWithdrawnInputCard} from '/src/renderer/src/features/creative/CreativeInputQueue.tsx';
import {CreativeQueuedInputDrafts} from '/src/renderer/src/features/creative/CreativeQueuedInputDrafts.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const origins=['answer_only','decision_followup'],writes=[],reads=[];let restores=0,legacyPending;
const make=origin=>({id:origin||'human',operationId:origin||'human',sessionId:'s',revision:4,text:origin?'A safe internal follow-up':'Human request',context:[],state:'queued',createdAt:'2026-11-22T00:00:00Z',...(origin?{origin}:{})});
let inputs=[make(undefined),...origins.map(make)];
const drafts=new CreativeQueuedInputDrafts({getItem:()=>null,setItem(){}});
for(const input of inputs.filter(input=>input.origin)){const legacy={...input};delete legacy.origin;drafts.begin(legacy);drafts.edit('s',input.operationId,'Old unsafe editable projection');if(input.origin==='decision_followup')legacyPending=drafts.prepare(legacy,false);}
const host=document.body.appendChild(document.createElement('main')),root=createRoot(host);
const request=async req=>{if(req.type==='inputQueue')return {result:inputs};if(req.type==='readQueuedInputChange'){check(JSON.stringify(req.original)===JSON.stringify(legacyPending),'Legacy read retains its original identity');reads.push(req);return {result:{state:'not_recorded'}};}check(req.type==='updateQueuedInput'&&req.remove===true&&!('text' in req),'Internal rows only send explicit withdrawal');writes.push(req);inputs=inputs.filter(input=>input.operationId!==req.inputOperationId);return {result:{operationId:req.inputOperationId,state:'withdrawn'}}};
const render=()=>flushSync(()=>root.render(h('section',null,h(CreativeInputQueue,{sessionId:'s',inputs,language:'en',request,drafts,onChanged:async()=>render(),onUseDraft:async()=>{restores++}}),...origins.map(origin=>h(CreativeWithdrawnInputCard,{key:origin,input:{...make(origin),state:'withdrawn',withdrawalReason:'session_stop'},language:'en',disabled:false,onRestore:async()=>{restores++}})))));
runRendererAudit(async()=>{
 render();await paint();
 check(button('Edit',host.querySelector('[data-input-operation="human"]')),'Normal human inputs retain Edit');
 for(const origin of origins){
  const row=host.querySelector('[data-input-operation="'+origin+'"]');
  check(row.dataset.inputOrigin===origin&&!row.querySelector('textarea'),'Internal origin remains read-only');
  check(!Array.from(row.querySelectorAll('button')).some(b=>['Edit','Use as new draft','Save queued input'].includes(b.textContent)),'No internal editing or recovery action');
  check(drafts.get('s',origin).origin===origin,'Main origin upgrades an older retained local draft');
  if(origin==='decision_followup'){check(!Array.from(row.querySelectorAll('button')).some(b=>b.textContent==='Discard invalid edit'),'Unknown old edits cannot be discarded before a receipt read');await click(button('Read original change result',row));await wait(()=>Array.from(row.querySelectorAll('button')).find(b=>b.textContent==='Discard invalid edit'),'Unrecorded invalid edit can be discarded');check(!Array.from(row.querySelectorAll('button')).some(b=>b.textContent==='Retry original save'),'An internal text update is never retried');await click(button('Discard invalid edit',row));await paint();}
  check(button('Withdraw',row),'Withdrawal remains available');
 }
 check(!host.querySelector('[data-testid="creative-withdrawn-recover"]'),'Cancelled internal prompts cannot be recovered as ordinary sends');
 check(!host.textContent.includes('Old unsafe editable projection'),'Stale editable text is not exposed');
 for(const origin of origins){await click(button('Withdraw',host.querySelector('[data-input-operation="'+origin+'"]')));await wait(()=>!host.querySelector('[data-input-operation="'+origin+'"]'),'Original internal input withdrawn');}
 check(writes.length===2&&reads.length===1&&restores===0&&inputs.length===1&&inputs[0].operationId==='human','Only the two explicit withdrawals occur; the human queue remains');
 root.unmount();return {internalReadOnly:true,legacyOriginRetained:true,legacyRecoveryReadOnly:true,withdrawals:2,restores:0,humanQueuePreserved:true};
});`,
  })
  expect(result).toMatchObject({ internalReadOnly: true, legacyOriginRetained: true, legacyRecoveryReadOnly: true, withdrawals: 2, restores: 0, humanQueuePreserved: true })
}, 35_000)
