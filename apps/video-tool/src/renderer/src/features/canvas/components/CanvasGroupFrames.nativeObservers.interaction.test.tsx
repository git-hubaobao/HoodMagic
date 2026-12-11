import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

// Native Chromium RO and MO, actual React Flow measurement and GroupFrames.
// Instrument observe/disconnect only; constructors and callback timing are NOT
// replaced, and no window error is suppressed. The audit bootstrap fails on any
// native undelivered-notifications error. This is not formal App acceptance.
const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlow,ReactFlowProvider,useReactFlow} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasGroupFrames} from '/src/renderer/src/features/canvas/components/CanvasGroupFrames.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const NativeRO=window.ResizeObserver,NativeMO=window.MutationObserver;
const roObserve=NativeRO.prototype.observe,roDisconnect=NativeRO.prototype.disconnect;
const moObserve=NativeMO.prototype.observe,moDisconnect=NativeMO.prototype.disconnect;
const stageObservers=new Set(),nodeObservers=new Set();
let stageBindings=0,nodeBindings=0,stageDisconnects=0,nodeDisconnects=0,nativeDeliveries=0,probe;
const nativeErrors=[];
window.addEventListener('error',event=>nativeErrors.push(event.message));
NativeRO.prototype.observe=function(target,options){
 if(this!==probe&&target.classList.contains('canvas-stage')){stageBindings++;stageObservers.add(this)}
 return roObserve.call(this,target,options);
};
NativeRO.prototype.disconnect=function(){
 if(stageObservers.delete(this))stageDisconnects++;
 return roDisconnect.call(this);
};
NativeMO.prototype.observe=function(target,options){
 if(target.classList.contains('react-flow__nodes')){nodeBindings++;nodeObservers.add(this)}
 return moObserve.call(this,target,options);
};
NativeMO.prototype.disconnect=function(){
 if(nodeObservers.delete(this))nodeDisconnects++;
 return moDisconnect.call(this);
};
const mixed=[
 {id:'text',size:[360,240],position:{x:80,y:140}},
 {id:'image',size:[256,256],position:{x:520,y:140}},
 {id:'video',size:[256,144],position:{x:80,y:460}},
 {id:'audio',size:[256,132],position:{x:520,y:460}}
];
const base={...createPrimaryWorkflow('native-group-frames','2026-10-04T00:00:00Z'),nodes:[],edges:[],groups:[{id:'g',name:'Native observer fixture'}]};
const nodesFor=count=>mixed.slice(0,count).map(item=>({id:item.id,type:'text_generation',groupId:'g',position:item.position,data:{label:item.id,documentText:'Synthetic content'}}));
function FixtureNode({data}){
 return h('article',{className:'workflow-node',style:{width:data.size[0],height:data.size[1]},'data-canvas-node-interaction-region':'content'},
  h('header',{className:'workflow-node-title'},h('span',null,data.label)),
  h('div',null,'Synthetic geometry '+data.label));
}
const nodeTypes={fixture:FixtureNode};
const actions={openGroupSelection(){},startGroupPointer(){return false},moveGroupPointer(){},stopGroupPointer(){},cancelGroupPointer(){},consumeGroupPointerClick(){return false},moveGroupByKeyboard(){}};
let api,readCount=0;
function App(){
 const flow=useReactFlow(),stageRef=useRef(null);
 const [workflow,setWorkflow]=useState(base),[selected,setSelected]=useState([]),[stageVersion,setStageVersion]=useState(0);
 // A projection refresh changes GroupFrames inputs, not the controlled Flow
 // graph. Keep unchanged Flow props stable so the native probe does not itself
 // force unrelated React Flow node observers to reobserve during a delivery.
 const flowSignature=JSON.stringify(workflow.nodes.map(node=>({id:node.id,position:node.position,selected:selected.includes(node.id)})));
 const flowNodes=useMemo(()=>workflow.nodes.map(node=>({id:node.id,type:'fixture',position:node.position,selected:selected.includes(node.id),data:{label:node.id,size:mixed.find(item=>item.id===node.id).size}})),[flowSignature]);
 api={stageRef,flow,get workflow(){return workflow},get selected(){return selected},
  create:count=>setWorkflow(current=>({...current,nodes:nodesFor(count)})),
  createUngrouped:count=>setWorkflow(current=>({...current,nodes:nodesFor(count).map(({groupId,...node})=>node)})),
  createImplicitGroup:count=>setWorkflow(current=>({...current,groups:[],nodes:nodesFor(count)})),
  select:ids=>setSelected([...ids]),
  refresh:()=>setWorkflow(current=>({...current,nodes:[...current.nodes],viewport:{...current.viewport}})),
  move:()=>setWorkflow(current=>({...current,nodes:current.nodes.map(node=>({...node,position:{x:node.position.x+25,y:node.position.y+15}}))})),
  regroup:()=>setWorkflow(current=>({...current,nodes:current.nodes.map(node=>({...node,groupId:'latest-group'})),groups:[{id:'latest-group',name:'Latest group'}]})),
  replaceStage:()=>setStageVersion(current=>current+1)};
 // The stage element can be replaced while the GroupFrames component and ref
 // object survive; ordinary projection changes must not do this re-subscribe.
 return h('div',{className:'canvas-workbench',style:{height:'100vh',width:'100vw'}},
  h('div',{key:stageVersion,ref:stageRef,className:'canvas-stage',style:{height:'100%',width:'100%'}},
   h(ReactFlow,{nodes:flowNodes,edges:[],nodeTypes,defaultViewport:{x:0,y:0,zoom:1},minZoom:0.25,maxZoom:2})),
  h(CanvasGroupFrames,{actions,mutationsDisabled:false,stageRef,workflow,selectedNodeIds:selected}));
}
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);root.render(h(ReactFlowProvider,null,h(App)));
const frames=()=>[...document.querySelectorAll('.canvas-group-frame')];
const assertGeometry=label=>{
 const frame=frames()[0];check(frame,'Frame missing '+label);
 const stage=api.stageRef.current.getBoundingClientRect();
 const bounds=api.workflow.nodes.map(node=>{
  const element=api.stageRef.current.querySelector('.react-flow__node[data-id="'+node.id+'"]');
  const body=element.getBoundingClientRect(),title=element.querySelector('.workflow-node-title').getBoundingClientRect();
  return {left:Math.min(body.left,title.left),top:Math.min(body.top,title.top),right:Math.max(body.right,title.right),bottom:Math.max(body.bottom,title.bottom)};
 });
 const expected={left:Math.min(...bounds.map(r=>r.left))-stage.left-12,top:Math.min(...bounds.map(r=>r.top))-stage.top-12};
 expected.width=Math.max(...bounds.map(r=>r.right))-stage.left+12-expected.left;
 expected.height=Math.max(...bounds.map(r=>r.bottom))-stage.top+12-expected.top;
 for(const field of ['left','top','width','height'])check(Math.abs(parseFloat(frame.style[field])-expected[field])<0.6,'Stale '+field+' geometry '+label);
 readCount++;
};
runRendererAudit(async()=>{
 await wait(()=>api&&api.stageRef.current,'stage');
 for(let count=1;count<=4;count++){
  flushSync(()=>api.create(count));await paint();await paint();
  await wait(()=>api.stageRef.current.querySelectorAll('.react-flow__node').length===count,'native measured nodes');
 }
 await wait(()=>frames().length===1,'group frame');
 assertGeometry('initial mixed nodes');
 const baseline={stageBindings,nodeBindings,stageDisconnects,nodeDisconnects};
 check(stageObservers.size===1&&nodeObservers.size===1,'Initial observers missing or duplicated');
 // This is a real synchronous native notification. A projection rerender from
 // that delivery must not reconstruct/reobserve a shallower stage observer.
 probe=new NativeRO(()=>{nativeDeliveries++;flushSync(()=>api.refresh())});
 probe.observe(api.stageRef.current.querySelector('.react-flow__node'));
 await wait(()=>nativeDeliveries>0,'native RO delivery');
 for(let index=0;index<18;index++){
  flushSync(()=>{api.refresh();api.select(index%2?['text']:mixed.map(node=>node.id))});
  await paint();
  check(frames()[0].dataset.selected===(index%2?'false':'true'),'Selection ref stale');
  assertGeometry('projection '+index);
 }
 for(const zoom of [0.5,1,2]){
  await api.flow.setViewport({x:40,y:25,zoom});await paint();await paint();
  assertGeometry('viewport '+zoom);
 }
 flushSync(()=>api.move());await paint();await paint();assertGeometry('node move');
 flushSync(()=>api.regroup());await paint();await paint();
 check(frames()[0].dataset.groupId==='latest-group','Workflow membership ref stale');
 assertGeometry('latest workflow');
 await auditBridge().viewport({width:980,height:640,zoom:1});await paint();assertGeometry('native stage resize');
 check(window.ResizeObserver===NativeRO&&window.MutationObserver===NativeMO,'Native constructors replaced');
 check(stageBindings===baseline.stageBindings&&nodeBindings===baseline.nodeBindings&&stageDisconnects===baseline.stageDisconnects&&nodeDisconnects===baseline.nodeDisconnects,
  'Geometry inputs reconstructed observers: '+JSON.stringify({baseline,stageBindings,nodeBindings,stageDisconnects,nodeDisconnects}));
 check(stageBindings===1&&nodeBindings===1,'Initial stage/root attachment was not stable');
 await auditBridge().capture('native-group-geometry');
 probe.disconnect();
 flushSync(()=>api.replaceStage());await paint();await paint();
 await wait(()=>stageObservers.size===1&&nodeObservers.size===1,'replacement stage subscribed');
 check(stageBindings===2&&nodeBindings===2&&stageDisconnects===1&&nodeDisconnects===1,'DOM identity replacement did not reconnect exactly once');
 assertGeometry('replacement stage');
 flushSync(()=>root.unmount());await paint();await paint();
 check(stageObservers.size===0&&nodeObservers.size===0&&stageDisconnects===2&&nodeDisconnects===2,'Unmount leaked observers');
 check(nativeErrors.length===0,'Native errors '+JSON.stringify(nativeErrors));
 NativeRO.prototype.observe=roObserve;NativeRO.prototype.disconnect=roDisconnect;
 NativeMO.prototype.observe=moObserve;NativeMO.prototype.disconnect=moDisconnect;
 return {nativeConstructors:true,nativeDeliveries,loopErrors:0,stableSubscriptions:true,domReplacement:true,cleanup:true,geometryChecks:readCount};
});
`

it('keeps native observer subscriptions stable while measuring latest group geometry each RAF', async () => {
  const { result } = await runElectronRendererAudit<{
    nativeConstructors: boolean
    nativeDeliveries: number
    loopErrors: number
    stableSubscriptions: boolean
    domReplacement: boolean
    cleanup: boolean
    geometryChecks: number
  }>({
    label: 'canvas-group-native-observers',
    module,
    width: 1264,
    height: 780,
    timeoutMs: 60_000,
    evidenceDirectory: 'ui-optimization',
  })
  expect(result).toMatchObject({
    nativeConstructors: true,
    loopErrors: 0,
    stableSubscriptions: true,
    domReplacement: true,
    cleanup: true,
  })
  expect(result.nativeDeliveries).toBeGreaterThan(0)
  expect(result.geometryChecks).toBeGreaterThanOrEqual(25)
}, 90_000)

it('does not observe or read frame geometry until the workflow can paint a group or multi-selection frame', async () => {
  const { result } = await runElectronRendererAudit<{ nativeTransitions: number }>({
    label: 'canvas-group-idle-admission',
    module: module.slice(0, module.indexOf('runRendererAudit(async()=>{')) + `
runRendererAudit(async()=>{
 await wait(()=>api&&api.stageRef.current,'stage');
 const idleCounts=()=>({stageBindings,nodeBindings,stageDisconnects,nodeDisconnects});
 const settle=async()=>{await paint();await paint()};
 const assertIdle=()=>{
  check(stageObservers.size===0&&nodeObservers.size===0,'Idle frame observers still active');
  check(!frames().length&&!document.querySelector('.canvas-selection-frame'),'Idle frame unexpectedly painted');
 };
 assertIdle();
 flushSync(()=>api.createUngrouped(4));await settle();
 const stage=api.stageRef.current,closestStage=stage.getBoundingClientRect.bind(stage);
 let geometryReads=0;
 stage.getBoundingClientRect=()=>{geometryReads++;return closestStage()};
 const initial=idleCounts(),initialReads=geometryReads;
 for(const [selected,zoom] of [[[],.7],[['text'],1.2],[[],1.5]]){
  flushSync(()=>api.select(selected));await api.flow.setViewport({x:36,y:45,zoom});await settle();
  assertIdle();
  check(JSON.stringify(idleCounts())===JSON.stringify(initial),'Idle frame observers were registered');
  check(geometryReads===initialReads,'Idle frame measured stage geometry');
 }
 flushSync(()=>api.select(['text','image']));
 await wait(()=>document.querySelector('.canvas-selection-frame')&&stageObservers.size===1&&nodeObservers.size===1,'multi-selection is admitted');
 const box=document.querySelector('.canvas-selection-frame');
 const before=box.style.width;await api.flow.setViewport({x:70,y:60,zoom:.6});
 await wait(()=>box.style.width!==before,'temporary selection responds to real viewport changes');
 flushSync(()=>api.select(['text']));await settle();
 assertIdle();
 check(stageDisconnects===initial.stageDisconnects+1&&nodeDisconnects===initial.nodeDisconnects+1,'Returning to single selection left observers');
 flushSync(()=>{api.select([]);api.createImplicitGroup(4)});
 await wait(()=>frames().length===1&&stageObservers.size===1&&nodeObservers.size===1,'node membership without catalog is admitted');
 assertGeometry('implicit group under latest viewport');
 await api.flow.setViewport({x:90,y:30,zoom:1});await settle();assertGeometry('live implicit group transform');
 flushSync(()=>api.createUngrouped(4));await settle();assertIdle();
 check(stageDisconnects===initial.stageDisconnects+2&&nodeDisconnects===initial.nodeDisconnects+2,'Ungroup left active observers');
 flushSync(()=>root.unmount());
 check(nativeErrors.length===0,'Native errors '+JSON.stringify(nativeErrors));
 return {nativeTransitions:4};
});`,
    width: 1264,
    height: 780,
    timeoutMs: 60_000,
    evidenceDirectory: 'ui-optimization',
  })
  expect(result.nativeTransitions).toBe(4)
}, 90_000)
