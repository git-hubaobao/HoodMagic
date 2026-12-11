import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {VideoTaskMessage} from '/src/renderer/src/components/generation/VideoTaskMessage.tsx';
import {VideoGenerationWorkflowNode} from '/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {MediaWorkspaceDialog} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceDialog.tsx';
import {mediaWorkspace,withMediaWorkspace} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceCoordinator.ts';
import {parseOpenChatMediaWindow} from '/src/shared/ipc/chatMediaWindow.ts';
import {parseOpenCanvasMediaWindow} from '/src/shared/ipc/canvasMediaWindow.ts';
import {auditBridge,runRendererAudit,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton} from '/src/test-support/rendererAuditClient.ts';
import {realClick} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
const clone=v=>structuredClone(v),url='hoodmagic-media://artifact/extend-preview-fixture',outputUrl=url;
const checks={},requests=[],downloads=[],playbacks=[],sessions=new Map(),callbacks=new Set();
const source={kind:'asset',assetId:'fixture-video'};
const assetData={assetId:source.assetId,assetUrl:url,previewUrl:url,name:'Pinned source',namespace:'hoodmagic',status:'Active',videoInputMediaFacts:{state:'measured',durationSeconds:2,displayWidth:160,displayHeight:90}};
const model={modelConfigId:'fixture-model',mediaKind:'video',readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},display:{groupLabel:'Local fixture',modelLabel:'Local fixture'},capabilities:{operations:{edit:'ready',extend:'ready'},annotationEditing:true,outputFormats:['mp4'],supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:2,durationMax:12,allowSmartDuration:true,inputRules:{editDurationFollowsSource:true}}};
let graph,task,scenario='chat-extend',scope='chat',sequence=0;
const scoped={
 readSession:async id=>clone(sessions.get(id)),onSessionChanged:fn=>{callbacks.add(fn);return()=>callbacks.delete(fn)},
 onPlaybackChanged:()=>()=>{},notifyPlayback:async(id,v)=>playbacks.push({id,...v}),listAssets:async()=>[],markDraftChanged:async()=>{},
 download:async id=>{downloads.push(id);return{cancelled:true}},close:async()=>{},
 setMode:async(id,{mode})=>{const next={...sessions.get(id),mode};sessions.set(id,next);callbacks.forEach(fn=>fn(clone(next)));return clone(next)},
};
const opened=async(owner,input)=>{
 const request=owner==='chat'?parseOpenChatMediaWindow(input):parseOpenCanvasMediaWindow(input);requests.push({scenario,owner,request:clone(request)});
 if(owner==='canvas'&&request.target.kind==='existing'){
  const target=graph.nodes.find(n=>n.id===request.target.nodeId);
  check(target?.data.generationMode==='edit'&&target?.data.functionMode==='video_editor','Extension preview leaked into existing edit target');
 }
 const id=owner+'-'+(++sequence),primarySource=request.source.kind==='asset'?source:request.source;
 const session={...request,sessionId:id,kind:'video',mediaUrl:request.source.kind==='generation_artifact'&&request.source.artifactId==='output-artifact'?outputUrl:url,title:'Pinned preview',mode:request.initialMode,language:'en',theme:'dark',availability:'available',models:[model],originalModelConfigId:model.modelConfigId,durationSeconds:2,draftRevision:0,workflowRevision:graph?.revision??1,primarySource,submission:{status:'idle'},draft:{kind:'video',operationDraft:{source:primarySource,modelConfigId:model.modelConfigId,prompt:'Keep authored prompt',duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward'}}};
 sessions.set(id,session);return{sessionId:id};
};
const raw={chatMediaSessions:scoped,canvasMediaSessions:scoped,openChatMediaWindow:r=>opened('chat',r),openCanvasMediaWindow:r=>opened('canvas',r),notifyChatMediaPlayback:async()=>{},onChatMediaPlayback:()=>()=>{}};
const api=withMediaWorkspace(raw);window.videoTool=raw;
const host=document.createElement('main');host.style.cssText='width:720px;max-width:calc(100vw - 32px);margin:24px auto';document.body.append(host);const root=createRoot(host);
const flowProps={deletable:true,draggable:true,dragging:false,isConnectable:true,positionAbsoluteX:0,positionAbsoluteY:0,selected:false,selectable:true,zIndex:0};
function setupCanvas(mode,functionMode,output=false,sourceKind='asset'){
 const primarySource=sourceKind==='asset'?source:sourceKind==='generation_artifact'?{kind:'generation_artifact',runId:'source-run',artifactId:'source-artifact'}:{kind:'video_task',taskId:'source-task'};
 const base=createPrimaryWorkflow('extend-preview-canvas');
 const node={...base.nodes.find(n=>n.type==='video_generation'),id:'clicked-node',position:{x:360,y:0},data:{...base.nodes.find(n=>n.type==='video_generation').data,label:'Clicked node',functionMode,generationMode:mode,primarySource,primarySourceNodeId:'source-node',sourceAsset:assetData,modelConfigId:model.modelConfigId,prompt:'Keep authored prompt',duration:4,resolution:'720p',ratio:'adaptive'}};
 const upstream=sourceKind==='video_task'
  ?{id:'source-node',type:'video_result',position:{x:0,y:0},data:{name:'Pinned task',source:primarySource,snapshot:{id:'source-task-result',availability:'available',localFileUrl:url,width:160,height:90}}}
  :{id:'source-node',type:'video_asset',position:{x:0,y:0},data:assetData};
 graph={...base,revision:2,nodes:[upstream,node],edges:sourceKind==='generation_artifact'?[]:[{
  id:'primary-edge',sourceNodeId:'source-node',sourceHandle:'video',targetNodeId:node.id,targetHandle:'referenceVideos',order:0,
  ...(sourceKind==='asset'?{binding:{mode:'asset',sourceNodeId:'source-node',assetId:source.assetId}}:{}),
 }]};
 const artifact={id:'output-artifact',runId:'output-run',workflowId:graph.id,nodeId:node.id,mediaKind:'video',availability:'available',locator:{kind:'controlled_local',url:outputUrl},metadata:{width:160,height:90}};
 const view=output?{runtimeV2Enabled:true,runs:[],artifacts:[artifact],activeArtifact:artifact,selection:{artifactId:artifact.id,revision:1}}:undefined;
 const views=new Map(view?[[node.id,view]]:[]);
 if(sourceKind==='generation_artifact'){
  const sourceArtifact={...artifact,id:'source-artifact',runId:'source-run',nodeId:'source-node',locator:{kind:'controlled_local',url}};
  views.set('source-node',{runtimeV2Enabled:true,runs:[],artifacts:[sourceArtifact],activeArtifact:sourceArtifact});
 }
 const actions={language:'en',workflow:graph,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),mutationsDisabled:false,videoModelOptions:[],videoGenerationViews:views,getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined};
 return h(ReactFlowProvider,null,h(CanvasMediaWindowEntryProvider,{api,workflow:graph,readWorkflow:()=>graph,flushWorkflow:async()=>graph,language:'en'},h(WorkflowNodeActionsProvider,{value:actions},h('div',{className:'canvas-workbench',style:{position:'relative',width:256,height:144,marginTop:80}},h('div',{className:'react-flow__node react-flow__node-video_generation',style:{position:'relative',width:256,height:144}},h(VideoGenerationWorkflowNode,{...flowProps,id:node.id,type:node.type,data:node.data}))))));
}
const render=content=>flushSync(()=>root.render(h('div',null,content,h(MediaWorkspaceDialog))));
const chatContent=mode=>{
 task={id:'clicked-task',provider:'hoodmagic',status:'succeeded',model:'fixture-model',mode,conversationId:'preview-chat',prompt:'Pinned prompt',localFileUrl:url,createdAt:'2026-10-13T00:00:00Z',updatedAt:'2026-10-13T00:00:01Z'};
 return h(VideoTaskMessage,{task,language:'en',onCopy:async()=>{},onDownload:async()=>{},onCancel:async()=>{},onError:message=>{throw Error(message)}});
};
const click=async button=>{
 check(button&&!button.disabled,'Missing/disabled preview control');button.scrollIntoView({block:'nearest'});await paint();await realClick(button);
};
const edit=()=>[...document.querySelectorAll('.media-preview__actions button')].find(b=>b.textContent.trim()==='Edit video');
const close=()=>document.querySelector('.media-preview__actions button:last-child');
const verify=async(name,allowed)=>{
 const inline=host.querySelector('video');if(inline)await wait(()=>inline.readyState>=1&&inline.videoWidth>0,name+' inline metadata');await paint();
 const count=requests.length;
 const trigger=host.querySelector('[data-media-viewer-trigger=video],.chat-inline-video__preview');
 await click(trigger);await wait(()=>requests.length===count+1&&mediaWorkspace.getSnapshot(),name+' click opens scoped preview');
 await wait(()=>{const video=document.querySelector('.media-preview video');return video?.readyState>=1&&video.videoWidth>0},name+' preview metadata');await paint();
 check(Boolean(edit())===allowed,name+': extend preview must hide Edit video; ordinary/edit must retain it');
 check(mediaWorkspace.getSnapshot().previewEditAllowed===allowed,name+': permission did not reach Coordinator/Modal');
 check(auditButton('Download video')&&close()&&document.querySelector('[data-media-workspace-video-controls]'),name+': playback/download/close lost');
 if(!allowed){
  const video=document.querySelector('.media-preview video'),play=document.querySelector('[data-media-workspace-video-controls] button');
  await click(play);await wait(()=>video.readyState>=2&&!video.paused&&video.currentTime>0,name+' playback decoded frame');await click(play);await wait(()=>video.paused,name+' pause');
  await click(auditButton('Download video'));await wait(()=>downloads.at(-1)===mediaWorkspace.getSnapshot().session.sessionId,name+' download');
 }
 await auditBridge().capture(name);checks[name]=true;await click(close());await wait(()=>!mediaWorkspace.getSnapshot(),'preview closed');await paint();
};
runRendererAudit(async()=>{
 render(chatContent('extend'));await paint();await verify('chat-extend',false);
 scenario='chat-edit';render(chatContent('edit'));await paint();await verify('chat-edit',true);
 scenario='chat-ordinary';render(chatContent('text_only'));await paint();await verify('chat-ordinary',true);
 for(const [name,mode,functionMode,output,allowed,sourceKind] of [
  ['canvas-extender-source','extend','video_extender',false,false,'asset'],
  ['canvas-editor-extend','extend','video_editor',false,false,'asset'],
  ['canvas-generation-extend-source','extend',undefined,false,false,'asset'],
  ['canvas-generation-extend-output','extend',undefined,true,false,'asset'],
  ['canvas-extend-artifact-source','extend','video_extender',false,false,'generation_artifact'],
  ['canvas-extend-task-source','extend','video_extender',false,false,'video_task'],
  ['canvas-edit-source','edit','video_editor',false,true,'asset'],
  ['canvas-ordinary-output','text_only',undefined,true,true,'asset'],
 ]){
  scenario=name;scope='canvas';render(setupCanvas(mode,functionMode,output,sourceKind));await paint();await verify(name,allowed);
  const r=requests.at(-1).request;
  if(name==='canvas-edit-source')check(r.nodeId==='source-node'&&r.target.kind==='existing'&&r.target.nodeId==='clicked-node','Ordinary existing edit target changed');
  if(!allowed){
   check(r.target.kind==='derived','Extension preview did not use a derived target');
   if(output)check(r.nodeId==='clicked-node'&&r.source.runId==='output-run'&&r.source.artifactId==='output-artifact','Derived output identity changed');
   else if(sourceKind==='asset')check(r.nodeId==='clicked-node'&&JSON.stringify(r.source)===JSON.stringify(source),'Asset source must be checked against the extender itself');
   else check(r.nodeId==='source-node'&&JSON.stringify(r.source)===JSON.stringify(graph.nodes.find(n=>n.id==='clicked-node').data.primarySource),'Pinned non-asset source owner/run/artifact/task changed');
  }
 }
 check(requests.every(({request})=>!Object.keys(request).some(k=>/presentation|previewEditAllowed/.test(k))),'Presentation policy leaked into Main requests');
 root.unmount();return{checks,requests,downloads,playbacks,classification:'Real Electron preview controls with synthetic scoped Main; no supplier'};
});
`

it('hides video edit only for clicked Chat/Canvas extension previews while preserving controlled preview actions', async () => {
  const repository = fileURLToPath(new URL('../../../../../../../', import.meta.url))
  const fixtureDirectory = resolve(repository, 'tmp/extend-preview-renderer-fixture')
  await mkdir(fixtureDirectory, { recursive: true })
  const require = createRequire(import.meta.url)
  const ffmpeg = resolve(require.resolve('@ffmpeg-installer/win32-x64/package.json'), '..', 'ffmpeg.exe')
  const filePath = resolve(fixtureDirectory, 'preview.mp4')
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
      filePath,
    ],
    { windowsHide: true, stdio: 'ignore' },
  )
  const audit = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'media-workspace-extend-preview',
    module,
    mediaFixtures: {
      'hoodmagic-media://artifact/extend-preview-fixture': { filePath, mimeType: 'video/mp4' },
      'hoodmagic-media://artifact/extend-preview-output-fixture': { filePath, mimeType: 'video/mp4' },
    },
    graphics: 'warp',
    width: 1266,
    height: 813,
    timeoutMs: 90_000,
  })
  expect(Object.keys(audit.result.checks)).toHaveLength(11)
  expect(Object.values(audit.result.checks).every(Boolean)).toBe(true)
}, 110_000)
