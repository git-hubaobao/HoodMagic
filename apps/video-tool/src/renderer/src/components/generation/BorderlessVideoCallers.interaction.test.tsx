import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {useCanvasNodeUpdateActions} from '/src/renderer/src/features/canvas/hooks/useCanvasNodeUpdateActions.ts';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,setAuditValue as fill,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const noop=()=>{};const host=document.createElement('main');host.style.cssText='position:fixed;left:80px;bottom:70px;width:650px';document.body.append(host);const root=createRoot(host);
window.videoTool={listAssets:async()=>({items:[]})};
const base={supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:12,operations:{reference:'ready',edit:'ready'},annotationEditing:true,outputFormats:['mp4']};
const models=Array.from({length:40},(_,i)=>({...base,id:'model-'+i,model:'provider-'+i,label:'Video Model '+i}));
const seed=createPrimaryWorkflow('borderless-callers');
const original=seed.nodes.find(n=>n.type==='video_generation');
const historyRef={current:createHistory(seed)};
let calls=[],revision=noop;
function Harness(){
  const [,tick]=useState(0);
  revision=()=>tick(n=>n+1);
  const commitDocument=next=>{historyRef.current=createHistory(next);revision();return true};
  const updates=useCanvasNodeUpdateActions({historyRef,persistenceRef:{current:{status:'idle'}},imageModelOptions:[],videoModelOptions:models,commitDocument});
  const node=historyRef.current.present.nodes[0];
  const actions={language:'zh',workflow:historyRef.current.present,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),
    videoModelOptions:models,getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,
    getRunDisabledReason:()=>undefined,onRunNode:noop,onUpdateVideo:(id,patch)=>{calls.push(patch.modelConfigId);updates.updateVideo(id,patch)}};
  return h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{node,disabled:false,onError:m=>{throw Error(m)}}));
}
runRendererAudit(async()=>{
  const records=[];
  for(const generationMode of ['reference','edit']){
    calls=[];
    const route='canvas-'+generationMode;
    historyRef.current=createHistory({...seed,nodes:[{...original,data:{...original.data,modelConfigId:'model-39',generationMode}}],edges:[]});
    flushSync(()=>root.render(h(Harness,{key:route})));
    await paint();
    host.querySelector('.media-composer__model button').click();
    await paint();await new Promise(r=>setTimeout(r,120));
    const panel=document.querySelector('.select-menu-popover');
    const search=panel.querySelector('input[type=search]');
    check(search&&document.activeElement===search,'Long model list must open with search focused');
    check(panel.querySelectorAll('[role=option]').length===40,'Caller dropped models');
    const current=panel.querySelector('[aria-selected=true]'),list=panel.querySelector('.select-menu-options');
    check(current?.dataset.value==='model-39','Current model identity');
    const a=current.getBoundingClientRect(),b=list.getBoundingClientRect();
    check(a.top>=b.top-1&&a.bottom<=b.bottom+1,'Current item was not scrolled into view');
    await auditBridge().capture(route+'-forty-models');
    await fill(search,'No matching model');
    const clear=panel.querySelector('.select-menu-empty button');
    check(clear&&!panel.querySelector('[role=option]')&&!calls.length,'Empty search implicitly selected a model');
    clear.click();await paint();
    check(search.value===''&&document.activeElement===search&&panel.querySelector('[aria-selected=true]')===panel.querySelector('[data-value="model-39"]')&&panel.querySelectorAll('[role=option]').length===40,'Clearing search lost selection or focus');
    await fill(search,'Video Model 17');
    const match=panel.querySelector('[role=option]');
    check(panel.querySelectorAll('[role=option]').length===1&&match.dataset.value==='model-17'&&!calls.length,'Search changed model identity');
    match.click();await paint();
    check(!panel.isConnected&&document.activeElement===host.querySelector('.media-composer__model button'),'Model selection must close and restore focus');
    check(calls.join()==='model-17','Wrong caller selection callback');
    const updated=historyRef.current.present;
    check(updated.nodes[0].data.modelConfigId==='model-17','Caller failed to store selected model');
    check(updated.nodes[0].data.generationMode===generationMode,'Model selection changed the video mode');
    historyRef.current=createHistory({...updated,nodes:updated.nodes.map(n=>({...n,data:{...n.data,modelConfigId:'missing-historical'}}))});
    flushSync(()=>revision());await paint();
    host.querySelector('.media-composer__model button').click();await paint();
    check(document.querySelectorAll('[role=option]').length===40&&document.querySelector('.select-menu-search').value==='','Search was not cleared on reopen');
    check(!document.querySelector('[role=option][aria-selected=true]'),'Invalid current silently selected another option');
    check(calls.length===1,'Invalid current generated callback');
    check(historyRef.current.present.nodes[0].data.modelConfigId==='missing-historical','Invalid historical ID mutated');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await paint();
    records.push({route,generationMode,caller:'CanvasVideoOperationComposer',count:40,searchFiltered:true,currentScrolled:true,selected:'model-17',invalidRetained:true});
  }
  root.unmount();host.remove();return {records};
});
`
it('searches long lists in both Canvas video modes while preserving selected model identity', async () => {
  const {result}=await runElectronRendererAudit<{records:{generationMode:string}[]}>({label:'borderless-video-callers',module,width:1266,height:813,evidenceDirectory:'borderless'})
  expect(result.records.map(record => record.generationMode)).toEqual(['reference', 'edit'])
},90000)
