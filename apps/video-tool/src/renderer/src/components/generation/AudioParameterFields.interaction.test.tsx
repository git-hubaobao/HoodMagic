import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ChatAudioParameterFields} from '/src/renderer/src/features/chatAudio/ChatAudioParameterFields.tsx';
import {AudioGenerationComposerControls} from '/src/renderer/src/components/workflow/AudioGenerationComposerControls.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/WorkflowNodes.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as setValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const schema={schemaId:'volcengine_seed_audio_v1',controls:[
 {key:'format',kind:'select',label:'Format',defaultValue:'mp3',options:[{value:'mp3',label:'MP3'},{value:'opus',label:'Opus'}]},
 {key:'sampleRate',kind:'select',label:'Sample rate',defaultValue:24000,options:[{value:24000,label:'24000 Hz'},{value:48000,label:'48000 Hz'}]},
 {key:'speed',kind:'slider',label:'Speed',defaultValue:1,min:0.5,max:2,step:0.1},
 {key:'streaming',kind:'toggle',label:'Streaming',defaultValue:false}
]};
const defaults=()=>({schemaId:schema.schemaId,values:{format:'mp3',sampleRate:24000,speed:1,streaming:false}});
const model={id:'same-model',name:'Same audio model',mode:'speech',parameters:schema};
const option={id:model.id,label:model.name,providerId:'fixture',model:'fixture',parameterSchemaId:schema.schemaId,parameterControls:schema.controls,legacyDisplayBindings:[],legacyOpenAiSpeech:false,audioIntent:'speech'};
let language='en',chat={modelConfigId:model.id,parameterState:defaults()},node={id:'canvas-audio',type:'audio_generation',position:{x:0,y:0},data:{label:'Canvas audio',modelConfigId:model.id,audioIntent:'speech',prompt:'Canvas-only text',parameterState:defaults()}};
let chatChanges=0,canvasChanges=0;
const host=document.createElement('main');host.style.cssText='padding:16px;display:grid;gap:16px;max-width:700px';document.body.append(host);const root=createRoot(host);
const render=()=>flushSync(()=>root.render(h('div',null,
 h('section',{'data-owner':'chat',style:{padding:8}},h('h2',null,'Chat'),h(ChatAudioParameterFields,{model,draft:chat,language,onChange:patch=>{chatChanges++;chat={...chat,...patch};render();}})),
 h('section',{'data-owner':'canvas',className:'canvas-workbench',style:{position:'relative',height:90,padding:8}},h('h2',null,'Canvas'),h(WorkflowNodeActionsProvider,{value:{language,workflow:{nodes:[node],edges:[]},runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set()}},h(AudioGenerationComposerControls,{node,disabled:false,actions:{modelOptions:[option],onUpdate:(id,patch)=>{check(id===node.id,'Wrong Canvas identity');canvasChanges++;node={...node,data:{...node.data,...patch}};render();}}})))
)));
const realClick=async element=>{element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Occluded control '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const trigger=(parent,label)=>[...parent.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')?.startsWith(label+':'));
const choose=async(parent,label,value)=>{await realClick(trigger(parent,label));const menu=await wait(()=>document.querySelector('.select-menu-popover'),'option menu');await realClick([...menu.querySelectorAll('[role=option]')].find(b=>b.textContent.toLowerCase()===value.toLowerCase()));check(menu.isConnected,'Value selection unexpectedly closed persistent menu');await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();check(!document.querySelector('.select-menu-popover'),'Escape did not close value menu');check(parent.isConnected,'Child Escape closed owning parameter surface');};
runRendererAudit(async()=>{
 const layouts=[];
 for(const lang of ['zh','en'])for(const theme of ['dark','light']){
  language=lang;document.documentElement.dataset.theme=theme;chat={...chat,parameterState:defaults()};node={...node,data:{...node.data,parameterState:defaults()}};render();await paint();
  const chatHost=host.querySelector('[data-owner=chat]'),canvasHost=host.querySelector('[data-owner=canvas]');
  const format=lang==='zh'?'输出格式':'Output format',sample=lang==='zh'?'采样率':'Sample rate';
  const before=canvasChanges;await choose(chatHost,format,'opus');
  check(chat.parameterState.values.sampleRate===48000&&typeof chat.parameterState.values.sampleRate==='number','Chat Opus linkage lost primitive type');
  check(canvasChanges===before&&node.data.parameterState.values.sampleRate===24000,'Chat mutated Canvas draft');
  check(trigger(chatHost,sample).disabled,'Chat sample rate remained editable for Opus');
  const chatNumber=chatHost.querySelector('input[type=number]');await realClick(chatNumber);await setValue(chatNumber,'1.8');check(chat.parameterState.values.speed===1.8,'Chat number did not accept finite value');await setValue(chatNumber,'');check(chat.parameterState.values.speed===1&&Number(chatHost.querySelector('input[type=number]').value)===1,'Chat clearing number did not restore schema default');check(node.data.parameterState.values.speed===1&&canvasChanges===before,'Chat numeric reset changed Canvas');
  await realClick(canvasHost.querySelector('.workflow-parameter-control__trigger'));
  const panel=await wait(()=>document.querySelector('.workflow-parameter-panel--portal'),'Canvas parameter panel');
  const count=chatChanges;await choose(panel,format,'opus');
  check(chatChanges===count,'Canvas mutated Chat draft');
  check(JSON.stringify(node.data.parameterState.values)===JSON.stringify(chat.parameterState.values),'Chat/Canvas parameter adapters differ: '+JSON.stringify({chat:chat.parameterState.values,canvas:node.data.parameterState.values,chatChanges,canvasChanges}));
  check(trigger(panel,sample).disabled,'Canvas sample rate remained editable for Opus');
  const canvasNumber=panel.querySelector('input[type=number]');const chatBeforeReset=chatChanges;await realClick(canvasNumber);await setValue(canvasNumber,'1.8');check(node.data.parameterState.values.speed===1.8,'Canvas number did not accept finite value');await setValue(canvasNumber,'');check(node.data.parameterState.values.speed===1&&Number(panel.querySelector('input[type=number]').value)===1,'Canvas clearing number did not restore schema default');check(chatChanges===chatBeforeReset,'Canvas numeric reset changed Chat');
  const chatLabels=[...chatHost.querySelectorAll('.audio-shared-parameter-field>span,.audio-shared-parameter-toggle>span')].map(el=>el.textContent);
  const canvasLabels=[...panel.querySelectorAll('.audio-shared-parameter-field>span,.audio-shared-parameter-toggle>span')].map(el=>el.textContent);
  check(JSON.stringify(chatLabels)===JSON.stringify(canvasLabels),'Parameter labels or order differ');
  const checkbox=panel.querySelector('input[type=checkbox]');await realClick(checkbox);check(node.data.parameterState.values.streaming===true&&chat.parameterState.values.streaming===false,'Toggle draft ownership lost');
  const cb=checkbox.getBoundingClientRect();check(cb.width===16&&cb.height===16,'Checkbox text-input size contamination');
  const rect=panel.getBoundingClientRect();check(rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight,'Parameter panel escaped viewport');
  await auditBridge().capture('audio-parity-'+lang+'-'+theme);
  layouts.push({language:lang,theme,checkbox:[cb.width,cb.height],panel:[rect.x,rect.y,rect.width,rect.height]});
  await realClick(canvasHost.querySelector('.workflow-parameter-control__trigger'));
 }
 // Restored values stay absent until the corresponding control is explicitly edited.
 language='en';node={...node,data:{...node.data,parameterState:{schemaId:schema.schemaId,values:{}},transferRecipe:{version:1,source:'chat_result',missingFields:['parameterState.speed','parameterState.format','parameterState.streaming'],inputs:[]}}};
 const unchanged=JSON.stringify(node.data);const beforeRestore=canvasChanges;render();await paint();
 const restoredHost=host.querySelector('[data-owner=canvas]');
 check(restoredHost.querySelector('.workflow-parameter-control__trigger').textContent.includes('Set parameters'),'Missing values have no local entry');
 check(!restoredHost.textContent.includes('Not recorded:'),'Persistent transfer banner returned');
 await realClick(restoredHost.querySelector('.workflow-parameter-control__trigger'));
 const restoredPanel=await wait(()=>document.querySelector('.workflow-parameter-panel--portal'),'restored parameters');
 check(canvasChanges===beforeRestore&&JSON.stringify(node.data)===unchanged,'Opening parameters silently acknowledged missing fields');
 check(restoredPanel.querySelector('input[type=number]').value==='','Missing speed displays a default');
 await realClick([...restoredPanel.querySelectorAll('button')].find(b=>b.textContent==='Set off'));
 check(node.data.parameterState.values.streaming===false,'Explicit false was not retained');
 check(!Object.hasOwn(node.data.parameterState.values,'speed')&&!Object.hasOwn(node.data.parameterState.values,'format'),'Explicit toggle filled unrelated defaults');
 await setValue(restoredPanel.querySelector('input[type=number]'),'1.4');
 check(node.data.parameterState.values.speed===1.4,'Missing numeric field could not be completed');
 check(!Object.hasOwn(node.data.parameterState.values,'format'),'Numeric change filled missing format');
 await auditBridge().capture('audio-restored-explicit-values');
 flushSync(()=>root.render(null));
 return {layouts,chatChanges,canvasChanges,primitiveTypes:true,ownerIsolation:true,providerCalls:0};
});
`

describe('Chat/Canvas shared audio parameter presentation in Electron', () => {
  it('uses real pointer hits for typed Opus linkage, labels, compact checkboxes and isolated adapters', async () => {
    const { result } = await runElectronRendererAudit<{
      layouts: unknown[]
      primitiveTypes: boolean
      ownerIsolation: boolean
      providerCalls: number
    }>({
      label: 'chat-canvas-audio-parameters',
      module,
      width: 1264,
      height: 781,
      graphics: 'warp',
      evidenceDirectory: 'ui-optimization',
    })
    expect(result.layouts).toHaveLength(4)
    expect(result).toMatchObject({ primitiveTypes: true, ownerIsolation: true, providerCalls: 0 })
  }, 90_000)
})
