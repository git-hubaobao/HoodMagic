import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {ImageAssetWorkflowNode,VideoAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {ImageGenerationWorkflowNode} from '/src/renderer/src/components/workflow/ImageGenerationWorkflowNode.tsx';
import {VideoGenerationWorkflowNode} from '/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx';
import {ImportedResultWorkflowNode} from '/src/renderer/src/features/projects/ImportedResultWorkflowNode.tsx';
import {ImportedOriginalView} from '/src/renderer/src/features/projects/ImportedResultControls.tsx';
import {ImportedCanvasResultsProvider} from '/src/renderer/src/features/projects/ImportedCanvasResultsContext.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {MediaWorkspaceDialog} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceDialog.tsx';
import {mediaWorkspace,withMediaWorkspace} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceCoordinator.ts';
import {parseOpenCanvasMediaWindow} from '/src/shared/ipc/canvasMediaWindow.ts';
import {getCopy} from '/src/renderer/src/i18n';
import {auditBridge,runRendererAudit,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton} from '/src/test-support/rendererAuditClient.ts';
import {realClick} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';

const clone=value=>structuredClone(value);
const urls={image:'hoodmagic-image://artifact/asset-preview-image',video:'hoodmagic-media://artifact/asset-preview-video'};
const importedUrls={image:'hoodmagic-image://workbench/'+('a'.repeat(64))+'.png',video:'hoodmagic-media://workbench/'+('b'.repeat(64))+'.mp4'};
const importedReference=kind=>({snapshotId:'snapshot-'+kind,outputId:'output-'+kind});
const imageEditLabel=getCopy('en').generate.messageStream.mediaViewer.maskedEdit.open;
const checks={},failures=[],requests=[],downloads=[],playbacks=[],sessions=new Map(),listeners=new Set();
let scenario,graph,sequence=0;
const scoped={
 readSession:async id=>clone(sessions.get(id)),
 onSessionChanged:callback=>{listeners.add(callback);return()=>listeners.delete(callback)},
 onPlaybackChanged:()=>()=>{},
 notifyPlayback:async(id,value)=>playbacks.push({id,...value}),
 listAssets:async()=>[],
 markDraftChanged:async()=>{},
 download:async id=>{downloads.push(id);return{cancelled:true}},
 close:async()=>{},
 setMode:async(id,{mode})=>{
  const session={...sessions.get(id),mode};sessions.set(id,session);
  for(const listener of listeners)listener(clone(session));
  return clone(session);
 },
};
const openCanvas=async input=>{
 check(!Object.keys(input).some(key=>/presentation|previewEditAllowed/.test(key)),'Presentation policy leaked into IPC');
 const request=parseOpenCanvasMediaWindow(input);
 requests.push({scenario:scenario.name,request:clone(request)});
 const expectedSource=scenario.imported
  ?{kind:'imported_result',...importedReference(scenario.kind)}
  :scenario.output
  ?{kind:'generation_artifact',runId:scenario.kind+'-output-run',artifactId:scenario.kind+'-output-artifact'}
  :{kind:'asset',assetId:scenario.kind+'-asset'};
 check(JSON.stringify(request.source)===JSON.stringify(expectedSource),scenario.name+': clicked source identity changed');
 check(request.nodeId===(scenario.editor&&scenario.kind==='video'?'pinned-source':'clicked-node'),scenario.name+': clicked source node changed');
 check(request.target.kind===(scenario.editor?'existing':'derived'),scenario.name+': preview target changed');
 if(scenario.editor)check(request.target.nodeId==='clicked-node',scenario.name+': existing editor target changed');
 const sessionId='canvas-asset-preview-'+(++sequence);
 const session={
  ...request,sessionId,kind:scenario.kind,mediaUrl:(scenario.imported?importedUrls:urls)[scenario.kind],title:scenario.name,
  mode:request.initialMode,language:'en',theme:'dark',availability:'available',models:[],
  draftRevision:0,workflowRevision:graph.revision,submission:{status:'idle'},
  ...(scenario.kind==='video'?{primarySource:clone(request.source),durationSeconds:2}:{}),
 };
 sessions.set(sessionId,session);
 return{sessionId};
};
const raw={
 chatMediaSessions:scoped,canvasMediaSessions:scoped,
 openCanvasMediaWindow:openCanvas,
 openChatMediaWindow:async()=>{throw Error('Canvas preview crossed into Chat')},
 listImportedCanvasResults:async()=>[],
 previewImportedCanvasResult:async(_workflowId,reference)=>({reference,availability:'available',mediaKind:scenario.kind,
  name:scenario.name,sourceLabel:'Imported project',mediaUrl:importedUrls[scenario.kind],width:160,height:90}),
 getChatResultCanvasLegacySource:async()=>undefined,
 onChatResultCanvasTransferred:()=>()=>{},
 getWorkflowForCanvasItem:async()=>graph,
};
const api=withMediaWorkspace(raw);
window.videoTool=raw;
const host=document.createElement('main');
host.style.cssText='width:720px;max-width:calc(100vw - 32px);margin:24px auto';
document.body.append(host);
const root=createRoot(host);
const flowProps={deletable:true,draggable:true,dragging:false,isConnectable:true,positionAbsoluteX:0,positionAbsoluteY:0,selected:false,selectable:true,zIndex:0};

function content(value){
 const {kind,asset,editor,output}=value;
 const base=createPrimaryWorkflow('asset-preview-regression');
 const source={kind:'asset',assetId:kind+'-asset'};
 const data={
  assetId:source.assetId,assetUrl:urls[kind],previewUrl:urls[kind],name:'Pinned '+kind,
  namespace:'hoodmagic',status:'Active',width:160,height:90,
  ...(kind==='video'?{videoInputMediaFacts:{state:'measured',durationSeconds:2,displayWidth:160,displayHeight:90}}:{}),
 };
 const generated=kind==='image'
  ?{type:'image_generation',data:{label:'Image',prompt:'Pinned prompt',provider:'hoodmagic',model:'fixture-model',size:'auto',quality:'auto',outputFormat:'png'}}
  :base.nodes.find(node=>node.type==='video_generation');
 const node=value.imported&&!value.generationHistory
  ?{id:'clicked-node',type:'imported_result',position:{x:0,y:0},data:{name:value.name,mediaKind:kind,reference:importedReference(kind)}}
  :asset
  ?{id:'clicked-node',type:kind+'_asset',position:{x:0,y:0},data}
  :{...generated,id:'clicked-node',position:{x:0,y:0},data:{
   ...generated.data,label:'Clicked '+kind,functionMode:value.extensionFunction?'video_extender':editor?kind+'_editor':undefined,
   generationMode:kind==='video'?(value.extensionGeneration?'extend':editor?'edit':'text_only'):undefined,
   ...(editor?{sourceAsset:data}:{}),
   ...(editor&&kind==='image'?{invocationInputs:[{kind:'asset',assetId:source.assetId,role:'image'}]}:{}),
   ...(editor&&kind==='video'?{primarySource:source,primarySourceNodeId:'pinned-source'}:{}),
  }};
 graph={...base,revision:2,nodes:[{id:'pinned-source',type:kind+'_asset',position:{x:0,y:0},data},node],edges:[]};
 const artifact={
  id:kind+'-output-artifact',runId:kind+'-output-run',workflowId:graph.id,nodeId:node.id,
  mediaKind:kind,availability:'available',locator:{kind:'controlled_local',url:urls[kind]},
  metadata:{width:160,height:90},
 };
 const view={runtimeV2Enabled:true,runs:[],artifacts:[artifact],activeArtifact:artifact,
  selection:{nodeId:node.id,runId:artifact.runId,artifactId:artifact.id,availability:'available',revision:1}};
 const actions={
  language:'en',workflow:graph,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),
  mutationsDisabled:false,imageArtifacts:[],imageModelOptions:[],videoModelOptions:[],
  imageGenerationViews:new Map(output&&kind==='image'?[[node.id,view]]:[]),
  videoGenerationViews:new Map(output&&kind==='video'?[[node.id,view]]:[]),
  getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},
  onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,
 };
 const Component=value.imported&&!value.history
  ?ImportedResultWorkflowNode
  :asset
  ?kind==='image'?ImageAssetWorkflowNode:VideoAssetWorkflowNode
  :kind==='image'?ImageGenerationWorkflowNode:VideoGenerationWorkflowNode;
 const body=h('div',{className:'canvas-workbench',style:{position:'relative',width:320,height:256,marginTop:80}},
  h('div',{className:'react-flow__node react-flow__node-'+node.type,style:{position:'relative',width:320,height:256}},
   value.history?h(ImportedOriginalView,{nodeId:node.id,reference:importedReference(kind)}):h(Component,{...flowProps,id:node.id,type:node.type,data:node.data})));
 const importedBody=value.imported?h(ImportedCanvasResultsProvider,{api:raw,workflow:graph,language:'en',readWorkflow:()=>graph,
  flushWorkflow:async()=>graph,adoptWorkflow:()=>{throw Error('Preview must not adopt graph')}},body):body;
 return h(ReactFlowProvider,null,
  h(CanvasMediaWindowEntryProvider,{api,workflow:graph,readWorkflow:()=>graph,flushWorkflow:async()=>graph,language:'en'},
   h(WorkflowNodeActionsProvider,{value:actions},importedBody)));
}
const click=async button=>{
 check(button&&!button.disabled,'Missing or disabled control: '+scenario.name);
 button.scrollIntoView({block:'nearest'});await paint();await realClick(button);
};
const render=value=>flushSync(()=>root.render(h('div',null,content(value),h(MediaWorkspaceDialog))));

async function verify(value){
 scenario=value;render(value);await paint();
 if(value.kind==='image')await wait(()=>{const image=host.querySelector('img');return image?.complete&&image.naturalWidth>0},value.name+' inline image loaded');
 else await wait(()=>{const video=host.querySelector('video');return video?.readyState>=1&&video.videoWidth>0},value.name+' inline video metadata');
 const previous=requests.length;
 await click(host.querySelector('[data-media-viewer-trigger='+value.kind+']'));
 await wait(()=>requests.length===previous+1&&mediaWorkspace.getSnapshot(),value.name+' opens scoped preview');
 await wait(()=>document.querySelector('.media-preview'),value.name+' modal mounted');
 if(value.kind==='image')await wait(()=>{const image=document.querySelector('.media-preview img');return image?.complete&&image.naturalWidth>0},value.name+' preview image loaded');
 else await wait(()=>{const video=document.querySelector('.media-preview video');return video?.readyState>=1&&video.videoWidth>0},value.name+' preview video metadata');
 await paint();
 const editLabel=value.kind==='image'?imageEditLabel:'Edit video';
 const edit=[...document.querySelectorAll('.media-preview__actions button')].find(button=>button.textContent.trim()===editLabel);
 const editAllowed=!value.asset&&!value.extensionFunction&&!value.extensionGeneration&&(!value.imported||value.generationHistory===true);
 const matches=editAllowed?Boolean(edit&&!edit.disabled):!edit;
 if(!matches)failures.push(value.name+': '+(editAllowed?'legal '+editLabel+' entry missing or disabled':'expected no '+editLabel+' button, but it is present'));
 checks[value.name]={editAllowed,editPresent:Boolean(edit),editEnabled:Boolean(edit&&!edit.disabled),permission:mediaWorkspace.getSnapshot().previewEditAllowed,editMatches:matches};
 if(value.kind==='image'){
  const zoom=()=>Number(document.querySelector('.media-preview__heading output').textContent.replace('%',''));
  const before=zoom(),copy=getCopy('en').generate.messageStream.mediaViewer;
  await click(auditButton(copy.zoomIn));await wait(()=>zoom()>before,value.name+' zoom in');
  await click(auditButton(copy.reset));await wait(()=>zoom()===before,value.name+' reset zoom');
  checks[value.name].zoomPreserved=true;
 }else{
  const video=document.querySelector('.media-preview video');
  await click(auditButton('Play video',document.querySelector('[data-media-workspace-video-controls]')));
  await wait(()=>video.readyState>=2&&!video.paused&&video.currentTime>0,value.name+' decoded playback');
  await click(auditButton('Pause video',document.querySelector('[data-media-workspace-video-controls]')));
  await wait(()=>video.paused,value.name+' paused');
  checks[value.name].playbackPreserved=true;
 }
 const sessionId=mediaWorkspace.getSnapshot().session.sessionId;
 await click(auditButton(value.kind==='image'?'Download image':'Download video'));
 await wait(()=>downloads.at(-1)===sessionId,value.name+' scoped download');
 checks[value.name].downloadPreserved=true;
 await auditBridge().capture(value.name);
 await click(auditButton(getCopy('en').generate.messageStream.mediaViewer.close));
 await wait(()=>!mediaWorkspace.getSnapshot()&&!document.querySelector('.media-workspace-dialog'),value.name+' closed');
 checks[value.name].closePreserved=true;
}

runRendererAudit(async()=>{
 for(const value of [
  {name:'image-asset',kind:'image',asset:true},
  {name:'video-asset',kind:'video',asset:true},
  {name:'ordinary-image-output',kind:'image',output:true},
  {name:'ordinary-video-output',kind:'video',output:true},
  {name:'image-editor-source',kind:'image',editor:true},
  {name:'video-editor-source',kind:'video',editor:true},
  {name:'imported-image-node',kind:'image',imported:true},
  {name:'imported-video-node',kind:'video',imported:true},
  {name:'imported-image-history',kind:'image',imported:true,history:true},
  {name:'imported-video-history',kind:'video',imported:true,history:true},
  {name:'generated-image-imported-history',kind:'image',imported:true,history:true,generationHistory:true},
  {name:'generated-video-imported-history',kind:'video',imported:true,history:true,generationHistory:true},
  {name:'video-extender-imported-history',kind:'video',imported:true,history:true,generationHistory:true,extensionFunction:true},
  {name:'video-extend-mode-imported-history',kind:'video',imported:true,history:true,generationHistory:true,extensionGeneration:true},
 ])await verify(value);
 console.info('[asset-preview-regression] '+JSON.stringify({checks,failures,requests,downloads,playbacks}));
 root.unmount();
 check(failures.length===0,failures.join('; '));
 return{checks,requests,downloads,playbacks,classification:'Real Electron Renderer nodes and native pointer input with synthetic scoped Main; no supplier'};
});
`

it('hides editing for Canvas asset/imported material previews and preserves legal result/editor previews', async () => {
  const repository = fileURLToPath(new URL('../../../../../../../', import.meta.url))
  const fixtureDirectory = resolve(repository, 'tmp/asset-preview-renderer-fixture')
  await mkdir(fixtureDirectory, { recursive: true })
  const require = createRequire(import.meta.url)
  const ffmpeg = resolve(require.resolve('@ffmpeg-installer/win32-x64/package.json'), '..', 'ffmpeg.exe')
  const videoPath = resolve(fixtureDirectory, 'preview.mp4')
  const imagePath = resolve(fixtureDirectory, 'preview.png')
  execFileSync(
    ffmpeg,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=160x90:rate=12:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      videoPath,
    ],
    { windowsHide: true, stdio: 'ignore' },
  )
  execFileSync(ffmpeg, ['-y', '-i', videoPath, '-frames:v', '1', imagePath], { windowsHide: true, stdio: 'ignore' })
  const audit = await runElectronRendererAudit<{ checks: Record<string, { editMatches: boolean }> }>({
    label: 'media-workspace-asset-preview',
    module,
    mediaFixtures: {
      'hoodmagic-image://artifact/asset-preview-image': { filePath: imagePath, mimeType: 'image/png' },
      'hoodmagic-media://artifact/asset-preview-video': { filePath: videoPath, mimeType: 'video/mp4' },
      [`hoodmagic-image://workbench/${'a'.repeat(64)}.png`]: { filePath: imagePath, mimeType: 'image/png' },
      [`hoodmagic-media://workbench/${'b'.repeat(64)}.mp4`]: { filePath: videoPath, mimeType: 'video/mp4' },
    },
    graphics: 'warp',
    width: 1266,
    height: 813,
    timeoutMs: 90_000,
  })
  expect(Object.keys(audit.result.checks)).toHaveLength(14)
  expect(Object.values(audit.result.checks).every((value) => value.editMatches)).toBe(true)
}, 110_000)
