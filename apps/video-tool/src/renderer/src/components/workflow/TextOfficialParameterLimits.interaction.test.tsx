import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
it.each([['zh', 'dark'], ['en', 'light']] as const)('keeps text parameter drafts and account restrictions explicit: %s %s', async (language, theme) => {
  const { result } = await runElectronRendererAudit<{ preserved: boolean; calls: number; max: string; inputCases: number; passiveWrites: number; modelDefault: boolean }>({
    label: 'official-text-limits-' + language + '-' + theme, width: 900, height: 720, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createPrimaryWorkflow,resolveWorkflowTextInputPolicy} from '@hoodmagic/video-core';
import {TextGenerationAdvancedControls} from '/src/renderer/src/components/workflow/CanvasGenerationAdvancedControls.tsx';
import {textInputRunDisabledReason} from '/src/renderer/src/components/workflow/textInputPresentation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue} from '/src/test-support/rendererAuditClient.ts';
document.documentElement.dataset.theme='${theme}';document.documentElement.lang='${language}';
let snapshot,calls=0,writes=0;
const initial={id:'text',type:'text_generation',position:{x:0,y:0},data:{label:'Text',prompt:'Describe',modelConfigId:'m',providerId:'p',model:'exact',temperature:0.5,maxTokens:4096,attachments:[]}};
const base=resolveWorkflowTextInputPolicy({supportsImageInput:true});
function Harness(){
 const [node,setNode]=useState(initial),[restricted,setRestricted]=useState(true),[legacy,setLegacy]=useState(false),[open,setOpen]=useState(true),[modelDefault,setModelDefault]=useState(false);snapshot=node;
 const inputPolicy={...base,...(restricted?{parameters:{maxOutputTokens:1500,temperatureMaxExclusive:2,supportsTemperature:!modelDefault}}:{}),...(legacy?{accountRestriction:'existing-active-users-only',regionRestriction:'singapore'}:{})};
 const workflow={...createPrimaryWorkflow('limits'),nodes:[node]},models=[{id:'m',providerId:'p',model:'exact',label:'Exact fixture',inputPolicy}];
 const actions={language:'${language}',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:models,getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{calls++},getRunDisabledReason:()=>undefined,onUpdateText:(_,patch)=>{writes++;setNode(current=>({...current,data:{...current.data,...patch}}))}};
 return h('main',null,h('button',{onClick:()=>setRestricted(v=>!v)},'Switch model'),h('button',{onClick:()=>setLegacy(v=>!v)},'Show legacy access'),h('button',{onClick:()=>setOpen(v=>!v)},'Reopen'),h('button',{onClick:()=>setModelDefault(v=>!v)},'Temperature support'),h('output',{'data-reason':true},textInputRunDisabledReason(workflow,node,models,'${language}')??'ready'),open?h(TextGenerationAdvancedControls,{node,actions,disabled:false}):null);
}
const host=document.createElement('div');host.style.padding='24px';document.body.append(host);createRoot(host).render(h(Harness));
const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent===text);
async function click(element){check(element&&!element.disabled,'click target unavailable');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
runRendererAudit(async()=>{
 await wait(()=>document.querySelectorAll('input[type=number]').length===2,'controls');
 const frozen=JSON.stringify(snapshot), inputs=()=>[...document.querySelectorAll('input[type=number]')];
 check(inputs()[1].max==='1500'&&inputs()[1].value==='1500'&&snapshot.data.maxTokens===4096,'effective token ceiling or retained explicit saved value is incorrect');
 check(document.querySelector('[data-reason]').textContent==='ready','legal saved budget was blocked instead of executing at the current ceiling');
 await click(button('Switch model'));check(document.querySelector('[data-reason]').textContent==='ready','restored compatible model not ready');
 await click(button('Switch model'));await click(button('Reopen'));await click(button('Reopen'));
 check(JSON.stringify(snapshot)===frozen&&writes===0,'passive model/reopen mutated or dirtied saved values');
 const passiveWrites=writes;
 await click(button('Show legacy access'));check(document.querySelector('[role=note]'),'account restriction not visible');
 check(document.body.textContent.includes('${language}'==='zh'?'新加坡':'Singapore'),'exact regional restriction not visible');
 await auditBridge().capture('limits-account-region-draft');
 // The real input controller receives each browser numeric input. Main/IPC
 // rejection and request omission are covered by the separate Main suites.
 const cases=[];
 await click(inputs()[1]);await setAuditValue(inputs()[1],'');
 check(inputs()[1].value===''&&snapshot.data.maxTokens===4096,'empty editing draft rewrote the stored explicit value');
 await click(button('Reopen'));await click(button('Reopen'));
 check(snapshot.data.maxTokens===1500&&inputs()[1].value==='1500','empty blur did not restore the current effective bounded budget');
 cases.push({kind:'empty-and-blur',stored:snapshot.data.maxTokens});
 for(const [raw,expected] of [['-25',1],['7.8',7],['999999999',1500],['1500',1500],['1',1]]){
  await setAuditValue(inputs()[1],raw);check(snapshot.data.maxTokens===expected&&Number(inputs()[1].value)===expected,'token input out of contract: '+raw);cases.push({kind:'tokens',raw,stored:snapshot.data.maxTokens});
 }
 for(const [raw,expected] of [['-1',0],['2.7',1.9],['0.72',0.72]]){
  await setAuditValue(inputs()[0],raw);check(snapshot.data.temperature===expected&&Number(inputs()[0].value)===expected,'temperature input out of contract: '+raw);cases.push({kind:'temperature',raw,stored:snapshot.data.temperature});
 }
 const explicit=JSON.stringify(snapshot),beforeDefaultWrites=writes;await click(button('Temperature support'));
 check(inputs().length===1&&document.body.textContent.includes('${language}'==='zh'?'模型默认':'Model default'),'unsupported temperature did not show model default');
 check(JSON.stringify(snapshot)===explicit&&writes===beforeDefaultWrites,'capability projection changed a saved explicit temperature');
 await click(button('Reopen'));await click(button('Reopen'));
 check(JSON.stringify(snapshot)===explicit&&writes===beforeDefaultWrites,'reopening model-default parameters dirtied the draft');
 await auditBridge().capture('limits-native-controller-input-cases');
 check(calls===0,'passive parameter UI submitted');
 return {preserved:passiveWrites===0,calls,max:inputs()[0].max,inputCases:cases.length,passiveWrites,modelDefault:inputs().length===1};
});
`,
  })
  expect(result).toEqual({ preserved: true, calls: 0, max: '1500', inputCases: 9, passiveWrites: 0, modelDefault: true })
}, 90000)
