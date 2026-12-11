import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasFlowStage} from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import {ImageAssetWorkflowNode,VideoAssetWorkflowNode,AudioAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {ImageGenerationWorkflowNode} from '/src/renderer/src/components/workflow/ImageGenerationWorkflowNode.tsx';
import {useCanvasWorkbenchOverlayState} from '/src/renderer/src/features/canvas/hooks/useCanvasWorkbenchOverlayState.ts';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {createCanvasFlowStageEventProps} from '/src/renderer/src/features/canvas/hooks/createCanvasFlowStageEventProps.ts';
import {useCanvasGraphChangeActions} from '/src/renderer/src/features/canvas/hooks/useCanvasGraphChangeActions.ts';
import {useCanvasStageKeyboardActions} from '/src/renderer/src/features/canvas/hooks/useCanvasStageKeyboardActions.ts';
import {createCanvasNodeController,transitionCanvasNodes} from '/src/renderer/src/workflow/canvasNodeController.ts';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import {executeCanvasSemanticDelete} from '/src/renderer/src/features/canvas/application/executeCanvasSemanticDelete.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const initial={...createPrimaryWorkflow('asset-keyboard','2026-10-15T00:00:00Z'),nodes:[
 {id:'image',type:'image_asset',position:{x:90,y:110},data:{assetId:'original-image',assetUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=',name:'Still',namespace:'hoodmagic',status:'Active',width:240,height:160}},
 {id:'video',type:'video_asset',position:{x:440,y:110},data:{assetId:'original-video',assetUrl:'hoodmagic-media://asset/owned-video',name:'Clip',namespace:'hoodmagic',status:'Active',width:240,height:160}},
 {id:'audio',type:'audio_asset',position:{x:90,y:390},data:{assetId:'original-audio',assetUrl:'hoodmagic-media://asset/owned-audio',name:'Sound',namespace:'hoodmagic',status:'Active'}}
 ,{id:'adopted',type:'image_generation',position:{x:440,y:390},data:{label:'Adopted source',providerProfileId:'provider',modelConfigId:'model',size:'1024x1024',quality:'auto',outputFormat:'png',count:1,
   sourceAsset:{assetId:'adopted-original',assetUrl:'hoodmagic-image://artifact/ui-image-0',name:'Adopted still',namespace:'hoodmagic',status:'Active'}}}
],edges:[]};
// This fixture never exposes asset deletion. Node commands may remove graph references only.
const originals=new Map(initial.nodes.filter(n=>n.type.endsWith('_asset')).map(n=>[n.data.assetId,JSON.stringify(n.data)])),commands=[],focus=[];
const adoptedArtifact={id:'adopted-artifact',runId:'adopted-run',workflowId:initial.id,nodeId:'adopted',mediaKind:'image',origin:'uploaded_asset',role:'uploaded_asset',availability:'available',isPrimary:true,outputIndex:0,locator:{kind:'controlled_local',url:'hoodmagic-image://artifact/ui-image-0'},metadata:{width:240,height:160},createdAt:'2026-10-15T00:00:00Z'};
const adoptedView={runtimeV2Enabled:true,runs:[{id:'adopted-run',purpose:'asset_adoption',status:'succeeded',artifactIds:[adoptedArtifact.id]}],artifacts:[adoptedArtifact],activeArtifact:adoptedArtifact,selection:{artifactId:adoptedArtifact.id,runId:'adopted-run',availability:'available'}};
window.videoTool={notifyCanvasMediaPlayback:async()=>{},onCanvasMediaPlayback:()=>()=>{}};
let api;
const noop=()=>{},nodeTypes={image_asset:ImageAssetWorkflowNode,video_asset:VideoAssetWorkflowNode,audio_asset:AudioAssetWorkflowNode,image_generation:ImageGenerationWorkflowNode};
function App(){
 const stageRef=useRef(null),historyRef=useRef(createHistory(initial)),controllerRef=useRef(createCanvasNodeController(initial.nodes));
 const [controller,setController]=useState(controllerRef.current),[workflow,setWorkflow]=useState(initial);
 const [modal,setModal]=useState(false),[disabled,setDisabled]=useState(false);
 const selectedEdges=useRef(new Set()),gesture=useRef(false),generation=useRef(0),persistence=useRef({status:'idle',acknowledgedRevision:1});
 const apply=t=>{controllerRef.current=t.controller;historyRef.current=t.history;setController(t.controller);setWorkflow(t.history.present)};
 const select=(nodeIds,primarySelectedNodeId)=>apply(transitionCanvasNodes(controllerRef.current,historyRef.current,{type:'select',nodeIds,primarySelectedNodeId}));
 const overlay=useCanvasWorkbenchOverlayState({selectCanvasNodes:select});
 const commitDocument=(document,operations)=>{apply(transitionCanvasNodes(controllerRef.current,commitHistory(historyRef.current,document,operations),{type:'reconcile'}));return true};
 const command=c=>{
  commands.push(c.type);
  if(c.type==='undo'||c.type==='redo'){apply(transitionCanvasNodes(controllerRef.current,(c.type==='undo'?undoHistory:redoHistory)(historyRef.current),{type:'reconcile'}));return}
  executeCanvasSemanticDelete({command:c,commitDocument,workflow:historyRef.current.present,selectedEdgeIds:selectedEdges.current,selectedNodeIds:new Set(controllerRef.current.flowNodes.filter(n=>n.selected).map(n=>n.id))});
 };
 const events=createCanvasFlowStageEventProps({applyNodeTransition:apply,cancelPointer:noop,canvasElementRef:stageRef,closeCanvasMenu:noop,closeNodeComposer:noop,
 closeMultiSelectionToolbar:noop,closeReferencePicker:noop,historyRef,mutationsDisabled:disabled,connectionCapabilities:{imageModels:[],videoModels:[]},
 nodeControllerRef:controllerRef,persistenceRef:persistence,selectCanvasNodes:select,selectedEdgeIdsRef:selectedEdges,selectionGestureActiveRef:gesture,selectionToolbarGenerationRef:generation,
 setMultiSelectionToolbar:noop,setPortCreateMenu:noop,setSelectedEdgeIds:noop,setSelectionGestureActive:noop,showCanvasMenu:noop});
 const changes=useCanvasGraphChangeActions({applyNodeTransition:apply,cancelPointer:noop,commitDocument,historyRef,nodeControllerRef:controllerRef,persistenceRef:persistence,
 selectCanvasNodes:select,selectedEdgeIdsRef:selectedEdges,selectionGestureActiveRef:gesture,setSelectedEdgeIds:noop});
 const keyboard=useCanvasStageKeyboardActions({canvasElementRef:stageRef,executeCanvasCommand:command,historyRef,mutationsDisabled:disabled,showCanvasMenu:noop,stageCenterClientPoint:()=>({x:0,y:0})});
 api={historyRef,controllerRef,select,command,setModal,setDisabled,reset:()=>apply({controller:createCanvasNodeController(initial.nodes),history:createHistory(initial)})};
 const actions={language:'en',workflow,mutationsDisabled:disabled,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,
 onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,onRenameNode:()=>true,
 imageGenerationViews:new Map([['adopted',adoptedView]]),onOpenNodeComposer:overlay.openNodeComposer,onCloseNodeComposer:overlay.closeNodeComposer};
 return h(CanvasWorkflowNodeActionsProvider,{value:{workflow:actions,audio:{views:new Map(),enabled:false,modelOptions:[],onUpdate:noop,onCancel:noop,onRetry:noop}}},
 h('div',{className:'canvas-workbench',style:{height:'100vh',width:'100vw'}},
 h('button',{id:'outside',style:{position:'fixed',right:8,top:8}},'Outside'),
 h(CanvasFlowStage,{...events,stageRef,stageAriaLabel:'Canvas',stageOnKeyDown:keyboard,spacePanActive:false,nodes:controller.flowNodes,edges:[],nodeTypes,onNodesChange:changes.handleNodesChange,
 defaultViewport:{x:0,y:0,zoom:1},deleteKeyCode:null,panOnDrag:[1],selectionOnDrag:true},
 h('textarea',{id:'body-editor',className:'nodrag nokey',defaultValue:'Preserve editable body',style:{position:'absolute',left:760,top:120,zIndex:10}}),
 h('div',{id:'rich-editor',contentEditable:true,suppressContentEditableWarning:true,style:{position:'absolute',left:760,top:240,zIndex:10}},'Rich document'),
 modal?h('dialog',{open:true,style:{position:'absolute',left:700,top:340,zIndex:20}},h('button',{id:'modal-button'},'Modal control')):null)));
}
const host=document.createElement('main');document.body.append(host);createRoot(host).render(h(ReactFlowProvider,null,h(App)));
const node=id=>document.querySelector('.react-flow__node[data-id="'+id+'"]');
const selected=id=>api.controllerRef.current.flowNodes.find(n=>n.id===id)?.selected;
const key=async(keyCode,modifiers)=>{await auditBridge().input({type:'keyDown',keyCode,modifiers});await auditBridge().input({type:'keyUp',keyCode,modifiers});await paint()};
const click=async element=>{const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(r.width>0&&r.height>0,'Native target has no geometry');
 await auditBridge().input({type:'mouseMove',x,y});await auditBridge().input({type:'mouseDown',x,y,button:'left'});await auditBridge().input({type:'mouseUp',x,y,button:'left'});await paint()};
runRendererAudit(async()=>{
 await wait(()=>api&&node('image')?.getBoundingClientRect().height>80,'measured asset node');
 const deleted=[];
 for(const id of ['image','video','audio','adopted']){
  api.reset();await paint();
  // Start with focus outside Canvas. A real pointer click must establish the keyboard owner.
  await click(document.querySelector('#outside'));
  await wait(()=>node(id),'reset '+id);
  const surface=id==='image'||id==='adopted'?node(id).querySelector('img'):id==='video'?node(id).querySelector('.workflow-node-thumbnail'):node(id).querySelector('.workflow-node-header > svg');
  await click(surface);await wait(()=>selected(id),'selected '+id);
  const active=document.activeElement;focus.push({id,tag:active.tagName,className:active.className,nodeId:active.closest?.('[data-id]')?.dataset.id});
  await key('Delete');
  check(!api.historyRef.current.present.nodes.some(n=>n.id===id),'Native Delete did not remove '+id+'; focus='+JSON.stringify(focus.at(-1)));
  await wait(()=>!node(id),'removed node DOM');
  check(api.historyRef.current.past.length===1,'Delete must be exactly one history entry');
  await key('Z',['control']);await wait(()=>node(id),'native undo');
  check(JSON.stringify(api.historyRef.current.present.nodes.find(n=>n.id===id))===JSON.stringify(initial.nodes.find(n=>n.id===id)),'Undo did not restore exact original binding');
  await key('Z',['control','shift']);await wait(()=>!node(id),'native redo');
  deleted.push(id);
 }
 api.reset();await paint();api.select(['image'],'image');await paint();
 const before=commands.length;
 await click(document.querySelector('#body-editor'));await key('Delete');
 await click(document.querySelector('#rich-editor'));await key('Delete');
 await click(node('image').querySelector('.workflow-node-name__button'));
 await wait(()=>node('image').querySelector('input'),'rename editor');await key('Delete');
 check(commands.length===before&&api.historyRef.current.present.nodes.length===initial.nodes.length,'Editable target deleted graph node');
 await key('Escape');api.setModal(true);await paint();await click(document.querySelector('#modal-button'));await key('Delete');
 check(commands.length===before&&api.historyRef.current.present.nodes.length===initial.nodes.length,'Modal target deleted background graph');
 api.setModal(false);api.setDisabled(true);await paint();await click(node('image').querySelector('img'));await key('Delete');
 check(api.historyRef.current.present.nodes.length===initial.nodes.length,'Disabled mutations removed a node');
 check([...originals].every(([id,data])=>data===JSON.stringify(initial.nodes.find(n=>n.data.assetId===id).data)),'Node deletion mutated source originals');
 await auditBridge().capture('asset-native-delete-undo-protections');
 return {deleted,focus,nativeKeyboard:true,exactUndoRedo:true,editorsProtected:true,modalProtected:true,mutationsProtected:true,originalsPreserved:true};
});
`

it('routes native Delete from selected material previews through Canvas history without escaping editors or modals', async () => {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'material-keyboard-originals-'))
  const video = join(directory, 'original-video.mp4')
  const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  const created = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=c=blue:s=240x160:r=10', '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video], { windowsHide: true })
  if (created.status !== 0) throw new Error(created.stderr.toString())
  const audio = join(directory, 'original-audio.wav')
  const wav = Buffer.alloc(44 + 16000)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16000, 40)
  await writeFile(audio, wav)
  const beforeVideo = await readFile(video)
  const { result } = await runElectronRendererAudit<Record<string, unknown>>({
    label: 'canvas-asset-native-delete',
    module,
    width: 1264,
    height: 820,
    timeoutMs: 80_000,
    mediaFixtures: {
      'hoodmagic-media://asset/owned-video': { filePath: video, mimeType: 'video/mp4' },
      'hoodmagic-media://asset/owned-audio': { filePath: audio, mimeType: 'audio/wav' },
    },
  })
  expect(result).toMatchObject({
    deleted: ['image', 'video', 'audio', 'adopted'],
    nativeKeyboard: true,
    exactUndoRedo: true,
    editorsProtected: true,
    modalProtected: true,
    mutationsProtected: true,
    originalsPreserved: true,
  })
  expect(await readFile(video)).toEqual(beforeVideo)
  expect(await readFile(audio)).toEqual(wav)
}, 90_000)
