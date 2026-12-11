import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {KlingElementPicker} from '/src/renderer/src/components/generation/KlingElementPicker.tsx';
import {KlingElementResourceSettings} from '/src/renderer/src/components/settings/KlingElementResourceSettings.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,clickAudit,auditButton,setAuditValue,waitForAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:20px;max-width:850px;font-family:sans-serif';
const root=createRoot(host),id='1fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80',scope='a'.repeat(64);
const state={list:0,sync:0,create:0,selected:[],checks:{}};
const ready={receiptId:id,name:'Fixture subject',description:'Synthetic test resource',referenceType:'image_refer',kind:'custom',state:'ready',canDelete:true,stale:false};
const api={
 listKlingElementModels:async()=>[{id:'model',label:'Fixture account',supportsVoice:false}],
 listKlingElements:async()=>{state.list++;return{scope,resources:[ready,{...ready,receiptId:'2fd8ea66-e21e-4bbf-aa9c-96a9fd9a4e80',name:'Stale fixture',stale:true}]};},
 syncKlingElements:async()=>{state.sync++;return{scope,resources:[ready]};},
 createKlingElement:async request=>{state.create++;check(request.consentConfirmed===true,'Missing explicit consent');throw Error('Synthetic uncertain acceptance');},
 refreshKlingElement:async()=>({scope,resources:[ready]}),deleteKlingElement:async()=>{throw Error('Unexpected delete');},
 getVoiceResourceScope:async()=>scope,syncVoiceResources:async()=>[]
};
const renderPicker=()=>flushSync(()=>root.render(h(KlingElementPicker,{api,modelConfigId:'model',value:state.selected,onChange:value=>{state.selected=value;renderPicker();}})));
runRendererAudit(async()=>{
 renderPicker();await paint();
 check(state.list===0&&state.sync===0,'Opening picker contacted provider');state.checks.noAutomaticRequests=true;
 await clickAudit(auditButton('读取本地主体'));await waitForAudit(()=>host.textContent.includes('Fixture subject'),'local receipt');
 check(!host.textContent.includes('Stale fixture'),'Expired resource selectable');
 await clickAudit(host.querySelector('input[type=checkbox]'));
 check(state.selected.length===1&&state.selected[0].receiptId===id&&state.selected[0].alias==='element_1','Opaque selection not frozen');state.checks.opaqueSelection=true;
 check(!JSON.stringify(state.selected).includes('elementId'),'Remote identity exposed');
 await clickAudit(auditButton('同步自定义主体（联网）'));check(state.sync===1,'Explicit sync missing');state.checks.explicitSync=true;
 await clickAudit(auditButton('移除'));check(state.selected.length===0,'Removal failed');
 flushSync(()=>root.render(h(KlingElementResourceSettings,{api})));await paint();host.querySelector('details').open=true;await paint();
 await clickAudit(auditButton('读取已配置账号'));await waitForAudit(()=>host.querySelector('select option[value=model]'),'models');
 await setAuditValue(host.querySelector('select'),'model');
 await clickAudit(auditButton('读取本地资源'));await waitForAudit(()=>!host.querySelector('fieldset').disabled,'resource account');
 const textInput=host.querySelector('input[maxlength="20"]');await setAuditValue(textInput,'Fixture');
 await setAuditValue(host.querySelector('textarea'),'Authorized fixture');
 check(auditButton('选择素材并创建主体').disabled,'Creation before consent');state.checks.requiresConsent=true;
 await clickAudit(host.querySelector('input[type=checkbox]'));await clickAudit(auditButton('选择素材并创建主体'));
 await waitForAudit(()=>host.querySelector('[role=alert]'),'uncertain result');
 check(host.querySelector('fieldset').disabled&&state.create===1,'Unknown submission can repeat');state.checks.unknownSubmissionLocked=true;
 await auditBridge().capture('kling-elements-uncertain-fixture');
 return state;
});
`
it('uses an isolated Electron fixture to select opaque elements and lock uncertain creation',async()=>{
 const {result}=await runElectronRendererAudit<{checks:Record<string,boolean>;create:number;sync:number}>({label:'kling-elements-explicit-resource',module,width:1000,height:1000,timeoutMs:30000})
 expect(result.checks).toEqual({noAutomaticRequests:true,opaqueSelection:true,explicitSync:true,requiresConsent:true,unknownSubmissionLocked:true})
 expect(result.create).toBe(1);expect(result.sync).toBe(1)
},45000)
