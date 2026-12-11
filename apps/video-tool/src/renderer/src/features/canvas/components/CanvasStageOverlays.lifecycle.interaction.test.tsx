import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {CanvasFlowStage} from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import {CanvasStageOverlays} from '/src/renderer/src/features/canvas/components/CanvasStageOverlays.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const node={id:'text-fixture',type:'text_generation',position:{x:80,y:100},data:{label:'Text fixture',prompt:'Local prompt',generationPrompt:'Local prompt',documentText:'',providerId:'local',model:'local',temperature:0.7,maxTokens:512}};
const workflow={...createPrimaryWorkflow('popover-lifecycle','2026-10-04T00:00:00.000Z'),nodes:[node],edges:[]};
let closes=0,resizeObserverLoops=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
const Fixture=()=>h('div',{style:{width:120,height:100}},'Local node');
const nodeTypes={fixture:Fixture};
function App(){
 const stage=useRef(null),[mode,setMode]=useState(null),[missing,setMissing]=useState(false);
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[{id:'local',label:'Local',providerId:'local',model:'local'}],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,onUpdateText:()=>{}};
 const close=()=>{closes++;setMode(null)};
 return h(CanvasWorkflowNodeActionsProvider,{value:{workflow:actions,audio:{views:new Map(),enabled:true,modelOptions:[],onUpdate:()=>{},onCancel:()=>{},onRetry:()=>{}}}},
 h('main',null,
  h('nav',{style:{position:'fixed',left:12,top:12}},
   h('button',{id:'open-composer',onClick:()=>setMode('composer')},'Open composer'),
   h('button',{id:'open-missing',onClick:()=>{setMissing(true);setMode('composer')}},'Open with missing anchor'),
   h('button',{id:'virtualize',onClick:()=>setMissing(true)},'Virtualize node'),
   h('button',{id:'restore',onClick:()=>{setMissing(false);setMode(null)}},'Restore'),
   h('button',{id:'context-node',onClick:()=>setMode('context')},'Node menu')),
  h('section',{className:'canvas-workbench',style:{position:'fixed',left:220,top:120,width:640,height:540}},
   h(CanvasFlowStage,{stageRef:stage,stageAriaLabel:'Lifecycle stage',stageOnKeyDown:()=>{},spacePanActive:false,nodes:missing?[]:[{id:node.id,type:'fixture',position:node.position,data:{}}],edges:[],nodeTypes},
    h(CanvasStageOverlays,{
      nodeComposer:mode==='composer'?{activeComposer:{nodeId:node.id,focusPrimaryControl:false,opener:document.querySelector('#open-composer')},api:{createTextLibraryItem:async()=>{throw Error('Unrun')},exportTextDocument:async()=>({cancelled:true})},onClose:close,onError:()=>{},onToast:()=>{},onTextLibraryChanged:async()=>{},stageRef:stage,workflow}:undefined,
      contextMenu:mode==='context'?{language:'en',mutationsDisabled:false,state:{target:{kind:'node',id:node.id,nodeType:'text_generation'},clientPoint:{x:340,y:250},flowPoint:{x:120,y:130}},stageElement:stage.current,onCommand:()=>{},onClose:close}:undefined
    })))));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const click=async id=>{document.querySelector('#'+id).click();await paint();};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.react-flow__node[data-id="text-fixture"]'),'live node');
 const stage=document.querySelector('.canvas-stage'),readStage=stage.getBoundingClientRect.bind(stage);let anchorReads=0;
 stage.getBoundingClientRect=()=>{anchorReads++;return readStage()};
 for(let i=0;i<5;i++)await paint();
 check(anchorReads===0,'Idle canvas still samples overlay anchors every frame');
 await click('open-composer');await wait(()=>document.querySelector('.canvas-node-composer'),'composer');
 await wait(()=>anchorReads>0,'Opened composer reactivates anchor tracking');
 await click('virtualize');await wait(()=>!document.querySelector('.canvas-node-composer'),'removed/virtualized node closes composer');check(closes===1,'Missing node did not close exactly once');
 await click('restore');await click('open-missing');await wait(()=>closes===2,'initial missing anchor closes');check(!document.querySelector('.canvas-node-composer'),'Missing anchor left composer');
 await click('restore');await wait(()=>document.querySelector('.react-flow__node[data-id="text-fixture"]'),'restored node');await click('open-composer');await wait(()=>document.querySelector('.canvas-node-composer'),'second composer');
 document.querySelector('.react-flow__node[data-id="text-fixture"]').style.transform='translate(1200px,100px)';await wait(()=>!document.querySelector('.canvas-node-composer'),'offstage node closes composer');check(closes===3,'Offstage node close count');
 await click('restore');document.querySelector('.react-flow__node[data-id="text-fixture"]').style.transform='translate(80px,100px)';await click('context-node');await wait(()=>document.querySelector('.canvas-context-menu'),'node context');
 await click('virtualize');await wait(()=>!document.querySelector('.canvas-context-menu'),'deleted node context closes');check(closes===4,'Deleted context close count');
 await auditBridge().capture('invalid-anchors-closed');
 for(let i=0;i<4;i++)await paint();check(resizeObserverLoops===0,'ResizeObserver loop during anchor lifecycle: '+resizeObserverLoops);
 const afterClose=anchorReads;
 for(let i=0;i<5;i++)await paint();
 check(anchorReads===afterClose,'Closed overlays left a running anchor tracker');
 return {removedNode:true,initialMissingNode:true,offstageNode:true,nodeContext:true,idleTrackingStops:true,closes,resizeObserverLoops};
});
`

const referenceModule = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CanvasFlowStage} from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import {CanvasStageOverlays} from '/src/renderer/src/features/canvas/components/CanvasStageOverlays.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let closes=0,resizeObserverLoops=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
const Fixture=()=>h('div',{style:{width:120,height:100}},'Reference target');
const nodeTypes={fixture:Fixture};
function App(){
 const stage=useRef(null),[open,setOpen]=useState(false),[missing,setMissing]=useState(false),[session,setSession]=useState(0),[targetNodeId,setTargetNodeId]=useState('reference-target');
 const show=(target='reference-target')=>{setTargetNodeId(target);setSession(current=>current+1);setOpen(true)};
 return h('main',null,
  h('nav',{style:{position:'fixed',left:12,top:12}},
   h('button',{id:'open-reference',onClick:()=>show()},'Open reference picker'),
   h('button',{id:'open-missing-reference',onClick:()=>show('missing-target')},'Open missing reference target'),
   h('button',{id:'virtualize-reference',onClick:()=>setMissing(true)},'Virtualize reference target'),
   h('button',{id:'restore-reference',onClick:()=>{setMissing(false);setOpen(false)}},'Restore target')),
  h('section',{className:'canvas-workbench',style:{position:'fixed',left:220,top:120,width:640,height:540}},
   h(CanvasFlowStage,{stageRef:stage,stageAriaLabel:'Reference lifecycle stage',stageOnKeyDown:()=>{},spacePanActive:false,nodes:missing?[]:[{id:'reference-target',type:'fixture',position:{x:80,y:100},data:{}}],edges:[],nodeTypes},
    h(CanvasStageOverlays,{referencePicker:open?{
      key:'reference-session-'+session,targetNodeId,
      props:{language:'en',mediaType:'Image',assets:[],currentCount:0,position:{x:300,y:260},onSelect:()=>{},onRefresh:()=>{},onClose:()=>{closes++;setOpen(false)}}
    }:undefined}))));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const click=async id=>{document.querySelector('#'+id).click();await paint();};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.react-flow__node[data-id="reference-target"]'),'reference target');
 await click('open-missing-reference');await wait(()=>closes===1,'missing reference target closes picker');check(!document.querySelector('.canvas-reference-picker'),'Missing reference target left picker open');
 await click('open-reference');await wait(()=>document.querySelector('.canvas-reference-picker'),'valid reference picker');await click('virtualize-reference');await wait(()=>!document.querySelector('.canvas-reference-picker'),'virtualized reference target closes picker');check(closes===2,'Virtualized reference target did not close exactly once');
 await click('restore-reference');await wait(()=>document.querySelector('.react-flow__node[data-id="reference-target"]'),'restored reference target');await click('open-reference');await wait(()=>document.querySelector('.canvas-reference-picker'),'reference picker before pan');
 document.querySelector('.react-flow__node[data-id="reference-target"]').style.transform='translate(1200px,100px)';await wait(()=>!document.querySelector('.canvas-reference-picker'),'offstage reference target closes picker');check(closes===3,'Offstage reference target did not close exactly once');
 for(let i=0;i<4;i++)await paint();check(resizeObserverLoops===0,'ResizeObserver loop during reference target lifecycle: '+resizeObserverLoops);
 await auditBridge().capture('reference-invalid-targets-closed');
 return {missingTarget:true,virtualizedTarget:true,offstageTarget:true,closes,resizeObserverLoops};
});
`

describe('Canvas overlay invalid anchor lifecycle', () => {
  it('closes composers and node menus for missing, virtualized and offstage DOM anchors', async () => {
    const { result } = await runElectronRendererAudit<Record<string, boolean | number>>({
      label: 'canvas-overlay-invalid-anchors',
      module,
      width: 1180,
      height: 820,
      graphics: 'warp',
    })
    expect(result).toEqual({
      removedNode: true,
      initialMissingNode: true,
      offstageNode: true,
      nodeContext: true,
      idleTrackingStops: true,
      closes: 4,
      resizeObserverLoops: 0,
    })
  }, 90000)

  it('closes reference pickers for missing, virtualized and offstage target-node metadata', async () => {
    const { result } = await runElectronRendererAudit<Record<string, boolean | number>>({
      label: 'canvas-reference-invalid-targets',
      module: referenceModule,
      width: 1180,
      height: 820,
      graphics: 'warp',
    })
    expect(result).toEqual({
      missingTarget: true,
      virtualizedTarget: true,
      offstageTarget: true,
      closes: 3,
      resizeObserverLoops: 0,
    })
  }, 90000)
})
