import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

// Real React Flow, node components, document capture and command/history hooks.
// All content is synthetic; the owned Electron process has no application Main.
const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,ReactFlowProvider,useReactFlow} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasGroupFrames} from '/src/renderer/src/features/canvas/components/CanvasGroupFrames.tsx';
import {CanvasNodeComposerLayer} from '/src/renderer/src/features/canvas/components/CanvasNodeComposerLayer.tsx';
import {useCanvasWorkbenchOverlayState} from '/src/renderer/src/features/canvas/hooks/useCanvasWorkbenchOverlayState.ts';
import {TextGenerationWorkflowNode} from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import {ImageAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {useCanvasGroupFrameActions} from '/src/renderer/src/features/canvas/hooks/useCanvasGroupFrameActions.ts';
import {createCanvasFlowStageEventProps} from '/src/renderer/src/features/canvas/hooks/createCanvasFlowStageEventProps.ts';
import {useCanvasGraphChangeActions} from '/src/renderer/src/features/canvas/hooks/useCanvasGraphChangeActions.ts';
import {useCanvasStageKeyboardActions} from '/src/renderer/src/features/canvas/hooks/useCanvasStageKeyboardActions.ts';
import {createCanvasNodeController,transitionCanvasNodes} from '/src/renderer/src/workflow/canvasNodeController.ts';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import {getExpandedCanvasSelectionIds} from '/src/renderer/src/workflow/canvasWorkbenchSupport.ts';
import {executeCanvasSemanticDelete} from '/src/renderer/src/features/canvas/application/executeCanvasSemanticDelete.ts';
import {canvasGenerationDeletionImpact,shouldConfirmCanvasGenerationDeletion} from '/src/renderer/src/features/canvas/application/canvasDestructiveActionPolicy.ts';
import {isCanvasNodeInteractionTarget} from '/src/renderer/src/workflow/canvasNodeInteractionRegion.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
// Frame-batch observations in this owned fixture so React Flow's measurement
// update does not recursively deliver a Chromium ResizeObserver notification.
// Do not suppress window errors or modify the production observer.
const NativeResizeObserver=window.ResizeObserver;
window.ResizeObserver=class extends NativeResizeObserver{
 constructor(callback){super((entries,observer)=>requestAnimationFrame(()=>callback(entries,observer)))}
};
const initial={...createPrimaryWorkflow('group-regression','2026-10-04T00:00:00Z'),
  nodes:[
    {id:'first',type:'text_generation',groupId:'g',position:{x:80,y:140},data:{label:'First',documentText:'Synthetic editable document'}},
    {id:'second',type:'text_generation',groupId:'g',position:{x:520,y:140},data:{label:'Second'}},
    {id:'asset',type:'image_asset',groupId:'g',position:{x:80,y:430},data:{name:'Empty asset',placeholder:true,status:'Available',namespace:'local'}}
  ],edges:[],groups:[{id:'g',name:'Synthetic group'}],viewport:{x:0,y:0,zoom:1}};
let api,composer,closed=0,versions=0,commands=[],confirmations=0;
const nodeTypes={text_generation:TextGenerationWorkflowNode,image_asset:ImageAssetWorkflowNode};
function App(){
 const flow=useReactFlow();
 const stageRef=useRef(null),historyRef=useRef(createHistory(initial));
 const controllerRef=useRef(createCanvasNodeController(initial.nodes));
 const [controller,setController]=useState(controllerRef.current),[workflow,setWorkflow]=useState(initial);
 const selectedEdges=useRef(new Set()),gesture=useRef(false),generation=useRef(0);
 const [toolbar,setToolbar]=useState(),persistence=useRef({status:'idle',acknowledgedRevision:1});
 const apply=t=>{controllerRef.current=t.controller;historyRef.current=t.history;setController(t.controller);setWorkflow(t.history.present)};
 const select=(nodeIds,primarySelectedNodeId)=>apply(transitionCanvasNodes(controllerRef.current,historyRef.current,{type:'select',nodeIds,primarySelectedNodeId}));
 const cancel=()=>apply(transitionCanvasNodes(controllerRef.current,historyRef.current,{type:'cancel-pointer'}));
 const noop=()=>{},overlay=useCanvasWorkbenchOverlayState({selectCanvasNodes:select});
 const closeComposer=options=>{composer=undefined;closed++;overlay.closeNodeComposer(options)};
 const commitDocument=(document,operations)=>{const next=commitHistory(historyRef.current,document,operations);apply(transitionCanvasNodes(controllerRef.current,next,{type:'reconcile'}));return true};
 const group=useCanvasGroupFrameActions({applyNodeTransition:apply,historyRef,mutationsDisabled:false,nodeControllerRef:controllerRef,selectCanvasNodes:select,
 closeNodeComposer:closeComposer,selectedEdgeIdsRef:selectedEdges,setSelectedEdgeIds:noop,setMultiSelectionToolbar:setToolbar,workflowRevision:workflow.revision});
 const events=createCanvasFlowStageEventProps({applyNodeTransition:apply,cancelPointer:cancel,canvasElementRef:stageRef,closeCanvasMenu:noop,closeNodeComposer:closeComposer,
 closeMultiSelectionToolbar:()=>setToolbar(undefined),closeReferencePicker:noop,historyRef,mutationsDisabled:false,connectionCapabilities:{imageModels:[],videoModels:[]},
 nodeControllerRef:controllerRef,persistenceRef:persistence,selectCanvasNodes:select,selectedEdgeIdsRef:selectedEdges,selectionGestureActiveRef:gesture,selectionToolbarGenerationRef:generation,
 setMultiSelectionToolbar:setToolbar,setPortCreateMenu:noop,setSelectedEdgeIds:noop,setSelectionGestureActive:noop,showCanvasMenu:noop});
 const changes=useCanvasGraphChangeActions({applyNodeTransition:apply,cancelPointer:cancel,commitDocument,historyRef,nodeControllerRef:controllerRef,persistenceRef:persistence,
 selectCanvasNodes:select,selectedEdgeIdsRef:selectedEdges,selectionGestureActiveRef:gesture,setSelectedEdgeIds:noop});
 const keyboard=useCanvasStageKeyboardActions({canvasElementRef:stageRef,executeCanvasCommand:c=>{
   commands.push(c);if(c.type!=='delete-selection')return;
   executeCanvasSemanticDelete({command:c,commitDocument,workflow:historyRef.current.present,selectedEdgeIds:selectedEdges.current,
    selectedNodeIds:getExpandedCanvasSelectionIds(controllerRef.current,historyRef.current.present),
    confirmNodeRemoval:ids=>{const impact=canvasGenerationDeletionImpact(historyRef.current.present,ids,[]);if(impact&&shouldConfirmCanvasGenerationDeletion(impact)){confirmations++;return false}return true}});
 },historyRef,mutationsDisabled:false,showCanvasMenu:noop,stageCenterClientPoint:()=>({x:0,y:0})});
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),
 getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,
 onOpenNodeComposer:(id,opener)=>{composer=id;overlay.openNodeComposer(id,opener)},onCloseNodeComposer:closeComposer,onOpenGenerationVersions:()=>versions++,onRenameNode:()=>true};
 api={group,stageRef,historyRef,controllerRef,select,flow,
 reset:()=>{composer=undefined;closed=0;overlay.closeNodeComposer({restoreFocus:false});apply({controller:createCanvasNodeController(initial.nodes),history:createHistory(initial)})},
 undo:()=>{const next=undoHistory(historyRef.current);apply(transitionCanvasNodes(controllerRef.current,next,{type:'reconcile'}))},
 redo:()=>{const next=redoHistory(historyRef.current);apply(transitionCanvasNodes(controllerRef.current,next,{type:'reconcile'}))}};
 return h(CanvasWorkflowNodeActionsProvider,{value:{workflow:actions,audio:{views:new Map(),enabled:false,modelOptions:[],onUpdate:noop,onCancel:noop,onRetry:noop,onRecover:noop}}},h('div',{className:'canvas-workbench',style:{height:'100vh',width:'100vw'}},
 h('div',{ref:stageRef,className:'canvas-stage',tabIndex:0,style:{height:'100%',width:'100%'},onKeyDown:keyboard},
 h(ReactFlow,{...events,nodes:controller.flowNodes,edges:[],nodeTypes,onNodesChange:changes.handleNodesChange,
 defaultViewport:{x:0,y:0,zoom:1},deleteKeyCode:null,panOnDrag:[1],selectionOnDrag:true,minZoom:0.25,maxZoom:2}),
 h(CanvasGroupFrames,{actions:group,mutationsDisabled:false,selectedNodeIds:controller.flowNodes.filter(n=>n.selected).map(n=>n.id),stageRef,workflow}),
 overlay.nodeComposer?h(CanvasNodeComposerLayer,{activeComposer:overlay.nodeComposer,api:{createTextLibraryItem:async()=>{},exportTextDocument:async()=>{}},
   onClose:closeComposer,onError:error=>{throw new Error(error)},onTextLibraryChanged:async()=>{},onToast:noop,stageRef,workflow}):null)));
}
const host=document.createElement('main');document.body.append(host);createRoot(host).render(h(ReactFlowProvider,null,h(App)));
const box=id=>document.querySelector('.react-flow__node[data-id="'+id+'"]').getBoundingClientRect();
const pos=()=>Object.fromEntries(api.controllerRef.current.flowNodes.map(n=>[n.id,{...n.position}]));
const model=()=>Object.fromEntries(api.historyRef.current.present.nodes.map(n=>[n.id,{...n.position}]));
const selected=()=>api.controllerRef.current.flowNodes.filter(n=>n.selected).map(n=>n.id);
const mouse=async(type,p)=>{await auditBridge().input({type,x:p.x,y:p.y,button:'left'});await paint()};
const click=async el=>{const r=el.getBoundingClientRect(),p={x:r.x+r.width/2,y:r.y+r.height/2};await mouse('mouseMove',p);await mouse('mouseDown',p);await mouse('mouseUp',p)};
const blank=()=>{const a=box('first'),b=box('second');return {x:(a.right+b.left)/2,y:a.top+a.height/2}};
const startBlank=async()=>{const p=blank();check(document.elementFromPoint(p.x,p.y).classList.contains('react-flow__pane'),'Blank hit not pane');await mouse('mouseMove',p);await mouse('mouseDown',p);return p};
const move=async(p,dx=35)=>{
 for(const fraction of [0.2,0.6,1])await mouse('mouseMove',{x:p.x+dx*fraction,y:p.y+20*fraction});
 return {x:p.x+dx,y:p.y+20};
};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
runRendererAudit(async()=>{
 await wait(()=>api&&document.querySelector('.canvas-group-frame'),'group frame');
 await wait(()=>box('first').height>40,'node measured');
 const content=document.querySelector('[data-id="first"] .workflow-text-preview');
 check(isCanvasNodeInteractionTarget(content),'Body marker missing');
 check(!isCanvasNodeInteractionTarget(document.querySelector('[data-id="first"] .workflow-node-title svg')),'Title blank classified as body');
 check(isCanvasNodeInteractionTarget(document.querySelector('[data-id="first"] .workflow-node-name')),'Name must own input');
 const libraryLabel=document.querySelector('[data-id="asset"] .workflow-node-library-target'),libraryControl=libraryLabel.querySelector('button');
 check(libraryControl.id&&libraryLabel.htmlFor===libraryControl.id&&libraryControl.labels.length===1,'Asset library label is not associated with its actual control');
 check(isCanvasNodeInteractionTarget(libraryControl),'Asset library control must own input');
 api.group.openGroupSelection('g',['first','second','asset'],{x:500,y:80});await paint();
 const beforeClosed=closed;
 await click(content);
 check(composer==='first'&&closed===beforeClosed,'Group captured content click or closed composer');
 check(equal(selected(),['first']),'Content click did not select only current member');
 check(!api.stageRef.current.hasPointerCapture(1),'Content stole pointer capture');
 api.group.openGroupSelection('g',['first','second','asset'],{x:500,y:80});await paint();
 const version=document.querySelector('[data-id="first"] [data-generation-versions-trigger]');
 await click(version);check(versions===1,'History control blocked by selected group');
 await click(document.querySelector('[data-id="first"] .workflow-node-name__button'));
 const name=document.querySelector('[data-id="first"] input');
 check(name&&document.activeElement===name,'Name input blocked');
 for(const key of ['Delete','Backspace','z']){
   name.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:key==='z',bubbles:true,cancelable:true}));
 }
 check(commands.length===0,'Text editing invoked Canvas delete/undo');
 name.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await paint();
 const handle=document.querySelector('[data-id="first"] .react-flow__handle');
 check(isCanvasNodeInteractionTarget(handle),'Port does not own gestures');
 const hr=handle.getBoundingClientRect(),portHit=document.elementFromPoint(hr.x+hr.width/2,hr.y+hr.height/2);
 check(portHit===handle||handle.contains(portHit),'Group overlay blocks port');
 api.reset();await paint();
 api.group.openGroupSelection('g',['first','second','asset'],{x:500,y:80});await paint();
 const before=model(),r=document.querySelector('[data-id="first"] .workflow-text-preview').getBoundingClientRect(),p={x:r.x+r.width/2,y:r.y+r.height/2};
 await mouse('mouseMove',p);await mouse('mouseDown',p);const moved=await move(p,40);await mouse('mouseUp',moved);
 check(!equal(model().first,before.first),'Content node did not drag');
 check(equal(model().second,before.second)&&equal(model().asset,before.asset),'Member drag expanded group');
 check(api.historyRef.current.present.nodes.every(n=>n.groupId==='g'),'Member drag split group');
 check(api.historyRef.current.past.length===1,'Member drag not one undo');
 api.reset();await paint();
 api.group.openGroupSelection('g',['first','second','asset'],{x:500,y:80});await paint();
 const emptyAsset=document.querySelector('[data-id="asset"] .workflow-empty-asset > svg');
 const assetClosed=closed;await click(emptyAsset);
 check(equal(selected(),['asset'])&&closed===assetClosed,'Empty asset content forced/retained group selection');
 check(api.historyRef.current.past.length===0,'Content selection created history');
 api.reset();await paint();
 const original=model(),b=await startBlank(),end=await move(b);await mouse('mouseUp',end);
 check(selected().length===3,'Blank does not select whole group');
 check(api.historyRef.current.past.length===1,'Whole group drag not one undo');
 check(Object.keys(model()).every(id=>model()[id].x===original[id].x+35&&model()[id].y===original[id].y+20),'Whole group delta wrong');
 api.undo();await paint();check(equal(model(),original),'One undo failed group restore');
 api.redo();await paint();check(api.historyRef.current.past.length===1&&!equal(model(),original),'One redo failed');
 const cancellation=[];
 for(const cause of ['Escape','pointercancel','blur','second-touch']){
   api.reset();await paint();const from=model(),p=await startBlank();await move(p);
   check(!equal(pos(),from),'Cancel scenario never moved preview');
   const stage=api.stageRef.current;
   if(cause==='Escape')window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
   if(cause==='pointercancel')stage.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,bubbles:true}));
   if(cause==='blur')window.dispatchEvent(new Event('blur'));
   if(cause==='second-touch')document.body.dispatchEvent(new PointerEvent('pointerdown',{pointerId:22,pointerType:'touch',isPrimary:false,bubbles:true}));
   await paint();await mouse('mouseUp',{x:p.x+35,y:p.y+20});
   check(equal(pos(),from)&&equal(model(),from),'Cancel did not restore '+cause);
   check(api.historyRef.current.past.length===0,'Cancel committed partial history '+cause);
   check(!stage.hasPointerCapture(1)&&document.querySelector('.canvas-group-frame').dataset.dragging==='false','Cancel left capture/drag UI '+cause);
   cancellation.push(cause);
 }
 api.reset();await paint();
 await auditBridge().capture('group-content-event-partition');
 for(const zoom of [0.5,2]){
   api.reset();await api.flow.setViewport({x:0,y:0,zoom});await paint();
   const from=model(),p=await startBlank(),end=await move(p,40);await mouse('mouseUp',end);
   check(api.historyRef.current.past.length===1,'Zoom drag not one undo');
   check(Object.keys(model()).every(id=>model()[id].x===from[id].x+40/zoom&&model()[id].y===from[id].y+20/zoom),'Screen/flow delta wrong at '+zoom);
 }
 await api.flow.setViewport({x:0,y:0,zoom:1});api.reset();
 await auditBridge().viewport({width:980,height:640,zoom:1});await paint();
 api.group.openGroupSelection('g',['first','second','asset'],{x:480,y:80});await paint();
 const narrowClosed=closed;await click(document.querySelector('[data-id="first"] .workflow-text-preview'));
 check(composer==='first'&&closed===narrowClosed&&equal(selected(),['first']),'Narrow resize broke member hit priority');
 await auditBridge().capture('group-event-partition-narrow');
 const editor=document.querySelector('.canvas-node-composer textarea,.canvas-node-composer [contenteditable="true"]');
 check(editor,'Actual Composer prompt missing');editor.focus();await paint();
 await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();
 check(!document.querySelector('.canvas-node-composer')&&equal(selected(),['first']),'Composer Escape cleared member selection');
 api.stageRef.current.focus();await paint();
 check(document.activeElement===api.stageRef.current&&equal(selected(),['first']),'Stage focus cleared member selection');
 api.stageRef.current.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));await paint();
 check(api.historyRef.current.present.nodes.length===2&&api.historyRef.current.present.nodes.some(n=>n.id==='second'),'Escape then Delete did not delete just current member');
 check(confirmations===0,'Fixture with no historical run requested confirmation');
 check(api.historyRef.current.past.length===1,'Delete did not create one undo');
 api.undo();await paint();check(api.historyRef.current.present.nodes.length===3,'Member delete undo failed');
 return {content:true,libraryLabel:true,memberDrag:true,groupDrag:true,oneUndo:true,history:true,name:true,ports:true,textShortcuts:true,cancellation,zoom:[0.5,1,2],windows:[[1264,780],[980,640]],escapeThenDelete:true};
});
`

it('partitions selected-group content and blank gestures with exact member commands and safe cancellation', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'canvas-group-event-partition',
    module,
    width: 1264,
    height: 780,
    timeoutMs: 90_000,
    evidenceDirectory: 'ui-optimization',
  })
  expect(result).toEqual({
    content: true,
    libraryLabel: true,
    memberDrag: true,
    groupDrag: true,
    oneUndo: true,
    history: true,
    name: true,
    ports: true,
    textShortcuts: true,
    cancellation: ['Escape', 'pointercancel', 'blur', 'second-touch'],
    zoom: [0.5, 1, 2],
    windows: [
      [1264, 780],
      [980, 640],
    ],
    escapeThenDelete: true,
  })
}, 120_000)
