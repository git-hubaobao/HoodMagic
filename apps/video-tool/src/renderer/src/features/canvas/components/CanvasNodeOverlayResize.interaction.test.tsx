import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const measurementModule = `
import {createElement as h,useLayoutEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {useObservedCanvasOverlaySize} from '/src/renderer/src/features/canvas/components/useCanvasNodeOverlayGeometry.ts';
import {useCanvasNodeComposerPlacement} from '/src/renderer/src/features/canvas/components/useCanvasNodeComposerPlacement.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const NativeResizeObserver=window.ResizeObserver;
let resizeObserverLoops=0,equalRenders=0,boundsReads=0,contentReads=0,stageReads=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
const node={id:'text-size',type:'text_generation',position:{x:80,y:100},data:{label:'Local size fixture',prompt:'Local',generationPrompt:'Local',documentText:'',providerId:'local',model:'local',temperature:0.7,maxTokens:512}};
const stage=document.createElement('div');stage.id='measured-stage';Object.assign(stage.style,{position:'fixed',left:'220px',top:'120px',width:'640px',height:'540px'});document.body.append(stage);
const stageRef={current:stage};
const countGetter=(element,name,count)=>{
 let proto=element,descriptor;while(proto&&!descriptor){descriptor=Object.getOwnPropertyDescriptor(proto,name);proto=Object.getPrototypeOf(proto);}
 Object.defineProperty(element,name,{configurable:true,get(){count();return descriptor.get.call(this);}});
};
countGetter(stage,'clientWidth',()=>stageReads++);countGetter(stage,'clientHeight',()=>stageReads++);
const equalFallback={width:200,height:100},fallback={width:260,height:160};
function EqualSize(){
 equalRenders++;const ref=useRef(null),size=useObservedCanvasOverlaySize(ref,equalFallback);
 return h('div',{id:'equal-size',ref,style:{width:200,height:100},'data-size':JSON.stringify(size)});
}
function Measurements(){
 const ref=useRef(null),size=useObservedCanvasOverlaySize(ref,fallback),placement=useCanvasNodeComposerPlacement({composerRef:ref,node,stageRef});
 useLayoutEffect(()=>{
  const element=ref.current,read=element.getBoundingClientRect.bind(element);
  element.getBoundingClientRect=()=>{boundsReads++;return read();};
  countGetter(element,'scrollHeight',()=>contentReads++);countGetter(element,'clientHeight',()=>contentReads++);
 },[]);
 return h('section',{id:'measured-overlay',ref,style:{position:'absolute',left:40,top:20,width:260,height:160,overflow:'auto'},'data-size':JSON.stringify(size),'data-stage':JSON.stringify(placement.stageSize),'data-constrained':String(placement.composerContentConstrained)},h('div',{style:{height:360,width:120}},'Local content'));
}
const host=document.createElement('div');stage.append(host);const root=createRoot(host);
const show=()=>flushSync(()=>root.render(h(ReactFlowProvider,null,h(Measurements),h(EqualSize))));
show();
const sizes=()=>{const e=document.querySelector('#measured-overlay');return e&&{overlay:JSON.parse(e.dataset.size),stage:JSON.parse(e.dataset.stage),constrained:e.dataset.constrained};};
runRendererAudit(async()=>{
 await wait(()=>sizes()?.constrained==='true','initial content constraint');
 for(let i=0;i<4;i++)await paint();
 check(equalRenders===1,'Same screen size caused redundant renders: '+equalRenders);
 let notify;const observed=new NativeResizeObserver(entries=>notify?.(entries));
 observed.observe(stage);observed.observe(document.querySelector('#measured-overlay'));
 await paint();await paint();
 const before={boundsReads,contentReads,stageReads};let delivery;
 const delivered=new Promise(resolve=>{notify=entries=>{
  if(!entries.some(entry=>entry.target.id==='measured-overlay'&&entry.contentRect.height===480))return;
  delivery={boundsReads,contentReads,stageReads};resolve();
 };});
 const overlay=document.querySelector('#measured-overlay');
 overlay.style.width='300px';overlay.style.height='480px';stage.style.width='520px';stage.style.height='500px';
 await delivered;
 check(JSON.stringify(delivery)===JSON.stringify(before),'RO delivery synchronously measured screen/content sizes: '+JSON.stringify({before,delivery}));
 await wait(()=>{const s=sizes();return s?.overlay.width===300&&s.overlay.height===480&&s.stage.width===520&&s.stage.height===500&&s.constrained==='false';},'coalesced overlay/stage/content resize');
 const settled={boundsReads,contentReads,stageReads,equalRenders};for(let i=0;i<5;i++)await paint();
 check(JSON.stringify(settled)===JSON.stringify({boundsReads,contentReads,stageReads,equalRenders}),'Idle measurements did not settle');
 let unmountReads;
 const unmounted=new Promise(resolve=>{notify=entries=>{
  if(!entries.some(entry=>entry.target.id==='measured-overlay'&&entry.contentRect.height===180))return;
  observed.disconnect();flushSync(()=>root.render(null));unmountReads={boundsReads,contentReads,stageReads};resolve();
 };});
 overlay.style.height='180px';await unmounted;for(let i=0;i<5;i++)await paint();
 check(JSON.stringify(unmountReads)===JSON.stringify({boundsReads,contentReads,stageReads}),'Unmount left pending RAF measurements');
 check(window.ResizeObserver===NativeResizeObserver,'Native ResizeObserver was replaced');
 check(resizeObserverLoops===0,'Native ResizeObserver loop: '+resizeObserverLoops);
 return {deferredDelivery:true,stageResize:true,overlayResize:true,contentConstraint:true,equalSizeRenders:equalRenders,idleStable:true,cancelledOnUnmount:true,nativeObserverUnchanged:true,resizeObserverLoops};
});
`

const componentModule = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {CanvasFlowStage} from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import {CanvasStageOverlays} from '/src/renderer/src/features/canvas/components/CanvasStageOverlays.tsx';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const NativeResizeObserver=window.ResizeObserver;let resizeObserverLoops=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
const node={id:'text-resize',type:'text_generation',position:{x:80,y:100},data:{label:'Local text',prompt:'Local prompt',generationPrompt:'Local prompt',documentText:'',providerId:'local',model:'local',temperature:0.7,maxTokens:512}};
const workflow={...createPrimaryWorkflow('overlay-native-ro','2026-10-04T00:00:00.000Z'),nodes:[node],edges:[]};
const Fixture=()=>h('div',{style:{width:120,height:100}},'Local target');
const nodeTypes={fixture:Fixture},nodes=[{id:node.id,type:'fixture',position:node.position,data:{}}];
const controls={};
function App(){
 const stage=useRef(null),[open,setOpen]=useState(false),[session,setSession]=useState(0);
 controls.mount=()=>{setSession(current=>current+1);setOpen(true)};controls.unmount=()=>setOpen(false);
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[{id:'local',label:'Local',providerId:'local',model:'local'}],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,onUpdateText:()=>{}};
 return h(CanvasWorkflowNodeActionsProvider,{value:{workflow:actions,audio:{views:new Map(),enabled:true,modelOptions:[],onUpdate:()=>{},onCancel:()=>{},onRetry:()=>{}}}},
 h('section',{id:'resize-workbench',className:'canvas-workbench',style:{position:'fixed',left:220,top:120,width:640,height:540}},
 h(CanvasFlowStage,{stageRef:stage,stageAriaLabel:'Native observer stage',stageOnKeyDown:()=>{},spacePanActive:false,nodes,edges:[],nodeTypes},
 h(CanvasStageOverlays,{key:session,
  nodeComposer:open?{activeComposer:{nodeId:node.id,focusPrimaryControl:false},api:{createTextLibraryItem:async()=>{throw Error('Unrun')},exportTextDocument:async()=>({cancelled:true})},onClose:()=>setOpen(false),onError:()=>{},onToast:()=>{},onTextLibraryChanged:async()=>{},stageRef:stage,workflow}:undefined,
  nodeTopTools:open?{selectedNodeId:node.id,selectedNodeCount:1,activeComposerNodeId:node.id,selectionGestureActive:false,stageRef:stage,workflow}:undefined
 }))));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const withinStage=element=>{
 const r=element.getBoundingClientRect(),s=document.querySelector('.canvas-stage').getBoundingClientRect();
 return r.width>0&&r.height>0&&r.left>=s.left+11&&r.right<=s.right-11&&r.top>=s.top+11&&r.bottom<=s.bottom-11;
};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.react-flow__node[data-id="text-resize"]'),'target mounted');
 const workbench=document.querySelector('#resize-workbench');let mounts=0;
 for(let cycle=0;cycle<12;cycle++){
  flushSync(()=>controls.mount());mounts++;
  await wait(()=>document.querySelector('.canvas-node-composer')&&document.querySelector('.canvas-node-top-tools'),'real composer and tools');
  workbench.style.width='420px';workbench.style.height='320px';
  await wait(()=>document.querySelector('.canvas-node-composer').style.getPropertyValue('--canvas-node-composer-stage-width')==='420px','real composer receives smaller stage');
  await wait(()=>[...document.querySelectorAll('.canvas-node-composer,.canvas-node-top-tools')].every(withinStage),'resized components constrained');
  const composer=document.querySelector('.canvas-node-composer');
  composer.style.height='180px';composer.style.width='320px';await paint();await paint();
  check(composer.dataset.contentConstrained===String(composer.scrollHeight>composer.clientHeight),'Real composer scroll constraint stale');
  workbench.style.width='640px';workbench.style.height='540px';composer.style.height='';composer.style.width='';
  await wait(()=>composer.style.getPropertyValue('--canvas-node-composer-stage-width')==='640px','stage recovery');
  // Queue a native resize and unmount before its subsequent measurement frame.
  composer.style.height='170px';flushSync(()=>controls.unmount());await paint();await paint();
  check(!document.querySelector('.canvas-node-composer,.canvas-node-top-tools'),'Unmount left node overlays');
 }
 for(let i=0;i<5;i++)await paint();
 check(window.ResizeObserver===NativeResizeObserver,'Native ResizeObserver was replaced');
 check(resizeObserverLoops===0,'Native ResizeObserver loop during real component mounts: '+resizeObserverLoops);
 return {mounts,stageResize:true,overlayResize:true,contentConstraint:true,stageRecovery:true,nativeObserverUnchanged:true,resizeObserverLoops};
});
`

const subscriptionModule = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {CanvasNodeTopToolsLayer} from '/src/renderer/src/features/canvas/components/CanvasNodeTopToolsLayer.tsx';
import {observeCanvasResize} from '/src/renderer/src/features/canvas/components/useCanvasNodeOverlayGeometry.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const NativeResizeObserver=window.ResizeObserver;let resizeObserverLoops=0,mounts=0,microtaskMounts=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
const node={id:'text-subscription',type:'text_generation',position:{x:80,y:100},data:{label:'Local target',prompt:'Local',generationPrompt:'Local',documentText:'',providerId:'local',model:'local',temperature:0.7,maxTokens:512}};
const workflow={...createPrimaryWorkflow('subscription-native-ro','2026-10-04T00:00:00.000Z'),nodes:[node],edges:[]};
const stage=document.createElement('section');stage.className='canvas-stage';Object.assign(stage.style,{position:'fixed',left:'220px',top:'120px',width:'640px',height:'540px'});document.body.append(stage);
const stageRef={current:stage},topToolsRef={current:null};
let branch=stage;for(let i=0;i<4;i++){const next=document.createElement('div');branch.append(next);branch=next;}
const measuredNode=document.createElement('div');Object.assign(measuredNode.style,{width:'120px',height:'100px'});branch.append(measuredNode);
const host=document.createElement('div');stage.append(host);const root=createRoot(host);
const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined};
const providerValue={workflow:actions,audio:{views:new Map(),enabled:true,modelOptions:[],onUpdate:()=>{},onCancel:()=>{},onRetry:()=>{}}};
const render=open=>flushSync(()=>root.render(h(CanvasWorkflowNodeActionsProvider,{value:providerValue},h(ReactFlowProvider,null,open?h(CanvasNodeTopToolsLayer,{selectedNodeId:node.id,selectedNodeCount:1,selectionGestureActive:false,stageRef,topToolsRef,workflow}):null))));
render(false);
let arm=false,deliveries=0;
const measurementObserver=new NativeResizeObserver(entries=>{
 if(!entries.some(entry=>entry.target===measuredNode))return;
 deliveries++;
 if(!arm)return;
 arm=false;
 // Match the downstream microtask/layout mount after a deeper native node measurement.
 // The stage and tools are shallower than measuredNode; their first subscription
 // must not be inserted into this native notification cycle.
 queueMicrotask(()=>{render(true);mounts++;microtaskMounts++;});
});
measurementObserver.observe(measuredNode);
runRendererAudit(async()=>{
 await wait(()=>deliveries>0,'initial native node measurement');await paint();
 for(let cycle=0;cycle<12;cycle++){
  arm=true;measuredNode.style.height=(120+cycle)+'px';
  await wait(()=>document.querySelector('.canvas-node-top-tools'),'tools mounted from measurement microtask');
  await paint();await paint();
  check(resizeObserverLoops===0,'Shallower first subscription caused native loop: '+resizeObserverLoops);
  stage.style.width='520px';
  await wait(()=>document.querySelector('.canvas-node-top-tools').style.getPropertyValue('--canvas-node-overlay-stage-width')==='520px','deferred stage subscription responds');
  render(false);stage.style.width='640px';await paint();await paint();
 }
 measurementObserver.disconnect();
 let updates=0;
 const cancel=observeCanvasResize(stage,()=>updates++);
 check(updates===1,'Initial layout snapshot was not retained');
 cancel();stage.style.width='500px';
 for(let i=0;i<5;i++)await paint();
 check(updates===1,'Cancelled subscription RAF produced a late update');
 check(window.ResizeObserver===NativeResizeObserver,'Native ResizeObserver was replaced');
 check(resizeObserverLoops===0,'Native loop during first subscription: '+resizeObserverLoops);
 root.unmount();
 return {mounts,microtaskMounts,stageResize:true,initialSnapshot:true,cancelledBeforeRegistration:true,nativeObserverUnchanged:true,resizeObserverLoops};
});
`

describe('Canvas node overlay native resize scheduling', () => {
  it('defers native deliveries, deduplicates equal sizes and cancels pending measurements on unmount', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'canvas-overlay-resize-measurements',
      module: measurementModule,
      graphics: 'warp',
    })
    expect(result).toEqual({
      deferredDelivery: true,
      stageResize: true,
      overlayResize: true,
      contentConstraint: true,
      equalSizeRenders: 1,
      idleStable: true,
      cancelledOnUnmount: true,
      nativeObserverUnchanged: true,
      resizeObserverLoops: 0,
    })
  }, 90000)

  it('resizes and repeatedly mounts real composers and node tools with unmodified native observers', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'canvas-overlay-resize-real-components',
      module: componentModule,
      graphics: 'warp',
    })
    expect(result).toEqual({
      mounts: 12,
      stageResize: true,
      overlayResize: true,
      contentConstraint: true,
      stageRecovery: true,
      nativeObserverUnchanged: true,
      resizeObserverLoops: 0,
    })
  }, 90000)

  it('defers shallower first subscriptions when node tools mount after a native node-measurement microtask', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'canvas-overlay-shallower-subscription',
      module: subscriptionModule,
      graphics: 'warp',
    })
    expect(result).toEqual({
      mounts: 12,
      microtaskMounts: 12,
      stageResize: true,
      initialSnapshot: true,
      cancelledBeforeRegistration: true,
      nativeObserverUnchanged: true,
      resizeObserverLoops: 0,
    })
  }, 90000)
})
