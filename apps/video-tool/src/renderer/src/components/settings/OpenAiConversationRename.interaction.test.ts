import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {OpenAiConversationSettings} from '/src/renderer/src/components/settings/OpenAiConversationSettings.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,clickAudit,auditButton,setAuditValue,waitForAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:20px;max-width:900px';
const scope='a'.repeat(64),receiptId='37f8e64e-0121-43d1-adef-427e912f02ed';
let label='Original context';const calls=[];
const rows=()=>({scope,resources:[{receiptId,label,state:'ready',createdAt:1}]});
const api={listOpenAiConversationModels:async()=>[{id:'model',label:'Isolated model'}],listOpenAiConversations:async()=>rows(),
updateOpenAiConversation:async request=>{calls.push(request);label=request.label;return rows()},
createOpenAiConversation:async()=>{throw Error('Unexpected create')},attachOpenAiConversation:async()=>{throw Error('Unexpected attach')},refreshOpenAiConversation:async()=>{throw Error('Unexpected refresh')},deleteOpenAiConversation:async()=>{throw Error('Unexpected delete')}};
createRoot(host).render(h(OpenAiConversationSettings,{api,chinese:false}));
runRendererAudit(async()=>{
 await waitForAudit(()=>host.querySelector('details'),'settings');host.querySelector('details').open=true;await paint();
 await clickAudit(auditButton('Read configured official Responses models'));await waitForAudit(()=>host.querySelector('option[value=model]'),'models');
 await setAuditValue(host.querySelector('select'),'model');await clickAudit(auditButton('Read local conversation receipts'));
 await waitForAudit(()=>auditButton('Update remote label'),'resource');
 await clickAudit(auditButton('Update remote label'));await waitForAudit(()=>document.querySelector('.text-input-dialog'),'rename dialog');
 let dialog=document.querySelector('.text-input-dialog');
 check(dialog.textContent.includes('selected OpenAI account'),'Destination disclosure missing');
 check(calls.length===0,'Opening dialog transmitted data');
 await Promise.all(dialog.closest('.dialog-backdrop').getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})));await paint();
 await auditBridge().capture('openai-rename-dialog-open');
 await setAuditValue(dialog.querySelector('input'),'Cancelled label');await clickAudit(auditButton('Cancel',dialog));
 await waitForAudit(()=>!document.querySelector('.text-input-dialog'),'cancel');check(calls.length===0,'Cancel transmitted data');
 await clickAudit(auditButton('Update remote label'));await waitForAudit(()=>document.querySelector('.text-input-dialog'),'reopen');
 dialog=document.querySelector('.text-input-dialog');check(dialog.querySelector('input').value==='Original context','Cancelled text retained');
 await setAuditValue(dialog.querySelector('input'),'  Updated context  ');
 await clickAudit(auditButton('Confirm and send new label',dialog));await waitForAudit(()=>!document.querySelector('.text-input-dialog'),'submit');
 check(calls.length===1,'Duplicate update');const request=calls[0];
 check(request.modelConfigId==='model'&&request.expectedScope===scope&&request.receiptId===receiptId&&request.confirmed===true&&request.label==='Updated context','Exact scoped update mismatch');
 await clickAudit(auditButton('Update remote label'));await waitForAudit(()=>document.querySelector('.text-input-dialog'),'unchanged reopen');
 await clickAudit(auditButton('Confirm and send new label',document.querySelector('.text-input-dialog')));await waitForAudit(()=>!document.querySelector('.text-input-dialog'),'unchanged close');
 check(calls.length===1,'Unchanged label transmitted');await auditBridge().capture('openai-rename-explicit-modal');
 return {cancelNoCall:true,exactScope:true,trimmed:true,unchangedNoCall:true,updates:calls.length};
});`
it('uses explicit scoped rename submission and keeps cancellation local',async()=>{
 const {result}=await runElectronRendererAudit({label:'openai-rename-modal',module,width:1200,height:1400,timeoutMs:45000})
 expect(result).toEqual({cancelNoCall:true,exactScope:true,trimmed:true,unchangedNoCall:true,updates:1})
},60000)
