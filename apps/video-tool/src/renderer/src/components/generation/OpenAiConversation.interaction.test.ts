import { expect,it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module=`
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {OpenAiConversationPicker} from '/src/renderer/src/components/generation/OpenAiConversationPicker.tsx';
import {OpenAiConversationSettings} from '/src/renderer/src/components/settings/OpenAiConversationSettings.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,clickAudit,auditButton,setAuditValue,waitForAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:16px;font-family:sans-serif;max-width:900px';const root=createRoot(host);
const id='37f8e64e-0121-43d1-adef-427e912f02ed',scope='a'.repeat(64),resource={receiptId:id,label:'Explicit fixture context',state:'ready',createdAt:1};
const state={remoteCalls:0,localReads:0,value:'',checks:{}},api={
 listOpenAiConversationModels:async()=>[{id:'model',label:'OpenAI fixture'}],
 listOpenAiConversations:async()=>{state.localReads++;return {scope,resources:[resource]}},
 createOpenAiConversation:async request=>{state.remoteCalls++;check(request.confirmed&&request.purpose==='responses-context','Explicit purpose missing');check(request.initialText==='Only this field','Unselected history uploaded');throw Error('Synthetic uncertain acceptance')},
 attachOpenAiConversation:async()=>{throw Error('Unexpected attach')},refreshOpenAiConversation:async()=>{throw Error('Unexpected refresh')},
 updateOpenAiConversation:async()=>{throw Error('Unexpected update')},deleteOpenAiConversation:async()=>{throw Error('Unexpected delete')}
};
const render=()=>flushSync(()=>root.render(h(OpenAiConversationPicker,{api,modelConfigId:'model',value:state.value,onChange:value=>{state.value=value;render()},chinese:false})));
runRendererAudit(async()=>{
 render();await waitForAudit(()=>host.textContent.includes('Explicit remote context'),'main capability');
 check(state.remoteCalls===0&&state.localReads===0,'Opening context picker performed a remote operation');state.checks.explicitOnly=true;
 await clickAudit(auditButton('Read local context receipts'));await waitForAudit(()=>host.querySelector('option[value="'+id+'"]'),'opaque option');
 await setAuditValue(host.querySelector('select'),id);check(state.value===id,'Opaque receipt selection not retained');state.checks.opaqueReference=true;
 await setAuditValue(host.querySelector('select'),'');check(state.value==='','Explicit removal failed');
 flushSync(()=>root.render(h(OpenAiConversationSettings,{api,chinese:false})));await paint();host.querySelector('details').open=true;await paint();
 check(host.textContent.includes('store:false')&&host.textContent.includes('Local chat history is never read'),'Remote retention disclosure missing');state.checks.retentionDisclosed=true;
 await clickAudit(auditButton('Read configured official Responses models'));await waitForAudit(()=>host.querySelector('option[value=model]'),'models');
 await setAuditValue(host.querySelector('select'),'model');await clickAudit(auditButton('Read local conversation receipts'));await waitForAudit(()=>!host.querySelector('fieldset').disabled,'local context scope');
 await setAuditValue(host.querySelector('input[maxlength="128"]'),'Fixture purpose');await setAuditValue(host.querySelector('textarea'),'Only this field');
 check(auditButton('Create remote conversation and send the text above').disabled,'Creation lacked consent gate');state.checks.explicitConsent=true;
 await clickAudit(host.querySelector('input[type=checkbox]'));await clickAudit(auditButton('Create remote conversation and send the text above'));await waitForAudit(()=>host.querySelector('[role=alert]'),'unknown create');
 check(auditButton('Create remote conversation and send the text above').disabled&&state.remoteCalls===1,'Unknown creation automatically retried');state.checks.noRetry=true;
 check(host.textContent.includes('Delete conversation object (not items)'),'Deletion semantics missing');state.checks.deleteIsNotItemErasure=true;
 await auditBridge().capture('openai-context-explicit-fixture');return state;
});
`
it('requires explicit remote context purpose and preserves opaque selections in isolated Electron',async()=>{
 const {result}=await runElectronRendererAudit<{checks:Record<string,boolean>;remoteCalls:number}>({label:'openai-explicit-conversation',module,width:1100,height:1200,timeoutMs:30000})
 expect(result.checks).toEqual({explicitOnly:true,opaqueReference:true,retentionDisclosed:true,explicitConsent:true,noRetry:true,deleteIsNotItemErasure:true});expect(result.remoteCalls).toBe(1)
},45000)
