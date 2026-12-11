import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type Audit = { checks: Record<string, boolean>; submissions: unknown[]; layouts: unknown[]; playback: unknown[] }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const repository = resolve(appRoot, '../..')
const browserModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import '/src/renderer/src/styles/tokens.css';import '/src/renderer/src/styles/base/reset.css';import '/src/renderer/src/styles/base/interaction.css';import '/src/renderer/src/app-design-system.css';
import {MediaWindowApp} from '/src/renderer/src/features/mediaWindow/MediaWindowApp.tsx';
import {CanvasMediaWindowApp} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowApp.tsx';
import {activeVideoAnnotationPromptBindings,getVideoModelInputRules} from '@hoodmagic/video-core';
import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {parseVideoPromptMaterialMentionSegments} from '/src/renderer/src/components/workflow/videoPromptMaterialMentionModel.ts';
const clone=value=>JSON.parse(JSON.stringify(value));
window.__mediaWindowAudit=async()=>{
 const report={checks:{},submissions:[],layouts:[],playback:[]};window.__mediaWindowReport=report;
 Object.defineProperty(window,'videoTool',{configurable:true,get(){throw Error('Child must never access complete VideoToolApi')}});
 Object.defineProperty(window,'chatMediaWindow',{configurable:true,get(){throw Error('Canvas must never access Chat child bridge')}});
 const frame=document.createElement('canvas');frame.width=160;frame.height=288;const paint=frame.getContext('2d');paint.fillStyle='#5c7989';paint.fillRect(0,0,160,288);paint.fillStyle='#efd0a9';paint.fillRect(32,65,70,85);const mediaUrl=frame.toDataURL();
 const imageModel=owner=>({modelConfigId:owner+'-image-model',mediaKind:'image',display:{groupLabel:owner+' provider',modelLabel:owner+' image edit'},readiness:'ready',surfaces:{chat:owner==='Chat'?'ready':'unavailable',canvas:owner==='Canvas'?'ready':'unavailable'},capabilities:{maskedEdit:true,textToImage:true,referenceImage:true,maxReferenceImages:1,supportedSizes:['auto'],supportedQualities:['auto'],supportedFormats:['png'],maxOutputCount:1}});
 function fixture(owner,kind='image'){
  const canvas=owner==='Canvas',source=canvas?{kind:'generation_artifact',runId:'V1-run',artifactId:kind==='image'?'V1-image':'V1-video'}:{kind:'image_artifact',artifactId:'Chat-original'};
  return{sessionId:owner+'-'+kind,workspaceItemId:canvas?'Canvas-original-project':'Chat-original-project',workflowId:'Canvas-original-workflow',nodeId:'Canvas-source-node',target:{kind:'derived'},initialMode:'edit',draftRevision:0,workflowRevision:10,kind,source,title:owner+' pinned original',mediaUrl,mode:'edit',theme:'light',language:'en',models:[imageModel(owner)],originalModelConfigId:owner+'-image-model',availability:'available',submission:{status:'idle'}};
 }
 function bridge(owner,base){
  let session=clone(base),changed,playing,unknown=false,failSave=false,failMissing=false,failDownload=false,annotation;
  const calls={saves:[],imports:[],annotations:[],targetAttempts:[],captures:[],close:0,dirty:[],removed:0,recover:0,playback:[]},assets=[],frames=new Map();
  const publish=patch=>{session={...session,...patch};changed?.(clone(session));};
  const api={readSession:async()=>clone(session),onSessionChanged:fn=>{changed=fn;return()=>{changed=undefined;calls.removed++}},onPlaybackChanged:fn=>{playing=fn;return()=>{playing=undefined;calls.removed++}},
   setMode:async({mode})=>{publish({mode});return clone(session)},markDraftChanged:async value=>{calls.dirty.push(value.dirty)},
   listAssets:async()=>clone(assets),importVideoDocument:async()=>({cancelled:true}),
   importLocalAssets:async request=>{calls.imports.push(clone(request));const asset={id:owner+'-reference',assetType:'Image',name:owner+' reference',namespace:'hoodmagic',status:'Active',libraryKind:'local',assetUrl:mediaUrl,url:mediaUrl};assets.push(asset);return{cancelled:false,items:[clone(asset)]}},
   saveDraft:async({draft,expectedDraftRevision})=>{if(failSave)throw Error('private save error');if(owner==='Canvas'&&expectedDraftRevision!==session.draftRevision)throw Error('Canvas stale revision');calls.saves.push(clone(draft));publish({draft:clone(draft),draftRevision:session.draftRevision+1,draftMatchesSubmission:false});return clone(session)},
   submit:async request=>{report.submissions.push({...clone(request),owner,source:clone(session.source),workspaceItemId:session.workspaceItemId,workflowId:session.workflowId});if(unknown)throw Error('unknown upstream outcome');const submission={status:'accepted',commandId:request.commandId,taskId:owner+'-new-run',...(owner==='Canvas'?{runId:'Canvas-new-run',workflowId:session.workflowId,nodeId:'Canvas-derived-editor',runStatus:'running'}:{})};publish({submission,draftMatchesSubmission:true});return clone(submission)},
   recoverSubmission:async()=>{calls.recover++;const submission=unknown?{status:'acceptance_unknown'}:session.submission;publish({submission});return clone(submission)},cancelGeneration:async()=>session.submission,
   close:async()=>{calls.close++},download:async()=>{if(failDownload)throw Error('private original path');return{cancelled:true}},notifyPlayback:async value=>{calls.playback.push(value)},
   captureVideoAnnotationFrame:async request=>{calls.captures.push(clone(request));const frame={id:'Canvas-frame',sourceRevision:'Canvas-original-revision',timestamp:request.timestamp,requestedTimestamp:request.timestamp,width:160,height:288,durationSeconds:3,previewUrl:mediaUrl};frames.set(frame.id,frame);return frame},
   loadVideoAnnotationDocument:async()=>clone(annotation),
   saveVideoAnnotationDocument:async()=>{throw Error('Native windows must use target annotation save')},
   saveVideoAnnotationTarget:async request=>{calls.targetAttempts.push(clone(request));if(failMissing&&!request.saveAsNew)throw Error('annotation_target_missing');if(failSave)throw Error('private target save error');if(typeof request.prompt!=='string'||request.annotationPrompt?.schemaVersion!==1)throw Error('Missing unified prompt snapshot');calls.annotations.push(clone(request.annotation));const reference={id:'Canvas-annotation',version:calls.annotations.length,sourceRevision:'Canvas-original-revision'};annotation={schemaVersion:2,reference,source:request.annotation.source,keyframes:request.annotation.keyframes.map(item=>({entryId:item.entryId,description:item.description??'',frame:frames.get(item.frameId),objects:item.objects}))};publish({targetNodeId:request.saveAsNew?'Canvas-new-derived-editor':'Canvas-derived-editor',draft:{kind:'video',operationDraft:{source:session.source,modelConfigId:'',duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',...session.draft?.operationDraft,prompt:request.prompt,annotationPrompt:clone(request.annotationPrompt),annotationDocument:reference}},draftRevision:session.draftRevision+1});return{operationId:request.operationId,document:reference,materials:[],targetRevision:session.draftRevision,prompt:request.prompt,annotationPrompt:clone(request.annotationPrompt),targetNodeId:request.saveAsNew?'Canvas-new-derived-editor':'Canvas-derived-editor'}}
  };
  return{api,calls,publish,playbackEvent:event=>playing?.(event),session:()=>session,setUnknown:value=>{unknown=value},setFailSave:value=>{failSave=value},setFailMissing:value=>{failMissing=value},setFailDownload:value=>{failDownload=value}};
 }
 const shell=document.createElement('div');shell.style.cssText='height:100%;width:100%;display:flex;gap:12px';document.body.append(shell);
 const canvasHost=document.createElement('div'),chatHost=document.createElement('div');for(const host of [canvasHost,chatHost]){host.style.cssText='height:100%;width:calc(50% - 6px);min-width:0';shell.append(host)}
 let canvas=bridge('Canvas',fixture('Canvas')),canvasRoot=createRoot(canvasHost);const chat=bridge('Chat',fixture('Chat')),chatRoot=createRoot(chatHost);
 const settle=()=>new Promise(r=>setTimeout(r,100));
 const waitFor=async(predicate,label)=>{for(let i=0;i<40;i++){if(predicate())return;await settle()}throw Error('Timed out waiting for '+label)};
 const settledSubmission=async(host)=>{for(let i=0;i<40;i++){if(!host.querySelector('.image-mask-editor__button--primary[disabled]')?.textContent.includes('Creating task')&&!host.textContent.includes('Creating task…'))return;await settle()}throw Error('Submission did not settle')};
 const button=(host,label)=>[...(host.querySelector('[role=alertdialog]')??host).querySelectorAll('button')].find(el=>el.getAttribute('aria-label')===label||el.textContent.trim()===label);
 const nativeClick=async el=>{if(!el||el.disabled)throw Error('Missing/disabled '+el?.textContent);el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);if(!el.contains(hit))throw Error('Covered control '+el.textContent);await window.mediaAuditPointer([{type:'mouseDown',button:'left',clickCount:1,x,y},{type:'mouseUp',button:'left',clickCount:1,x,y}]);await settle()};
 const click=(host,label)=>nativeClick(button(host,label));
 const prompt=host=>host.querySelector('.unified-video-prompt-editor__body');
 const promptValue=host=>serializePromptMentionEditor(prompt(host));
 const value=host=>prompt(host)?parseVideoPromptMaterialMentionSegments(promptValue(host)).filter(segment=>segment.type==='text').map(segment=>segment.text).join(''):host.querySelector('textarea')?.value;
 const write=async(host,text)=>{const field=prompt(host)??host.querySelector('textarea');if(!field)throw Error('Prompt missing');field.focus();if(field instanceof HTMLTextAreaElement)field.select();else{const range=document.createRange(),tail=field.lastChild;if(tail?.nodeType===Node.TEXT_NODE)range.selectNodeContents(tail);else{range.selectNodeContents(field);range.collapse(false)}getSelection().removeAllRanges();getSelection().addRange(range)}await window.mediaAuditText(text);await settle()};
 const gesture=async(host,selector)=>{const el=host.querySelector(selector);if(!el)throw Error('Draw surface missing '+selector);const r=el.getBoundingClientRect(),sx=r.left+r.width*.2,sy=r.top+r.height*.25,ex=r.left+r.width*.65,ey=r.top+r.height*.58;await window.mediaAuditPointer([{type:'mouseMove',x:sx,y:sy},{type:'mouseDown',button:'left',clickCount:1,x:sx,y:sy},...Array.from({length:6},(_,i)=>({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:sx+(ex-sx)*(i+1)/6,y:sy+(ey-sy)*(i+1)/6})),{type:'mouseUp',button:'left',clickCount:1,x:ex,y:ey}]);await settle()};
 try{
  flushSync(()=>{canvasRoot.render(h(CanvasMediaWindowApp,{api:canvas.api}));chatRoot.render(h(MediaWindowApp,{api:chat.api}))});await settle();
  report.checks.embeddedCanvasAndChat=!!canvasHost.querySelector('.image-mask-editor--embedded')&&!!chatHost.querySelector('.image-mask-editor--embedded')&&!document.querySelector('[aria-modal=true]');
  await write(canvasHost,'Canvas V1 authored prompt');await click(canvasHost,'Paint');await gesture(canvasHost,'.image-mask-editor__canvas');await click(canvasHost,'Save draft');
  report.checks.canvasSaveNoGenerate=report.submissions.length===0&&canvas.calls.saves.length===1&&canvas.calls.saves[0].mask?.base64.length>10;
  report.checks.canvasSaveIsolated=chat.calls.saves.length===0&&chatHost.querySelector('textarea').value===''&&canvasHost.querySelector('textarea').value==='Canvas V1 authored prompt';
  await write(chatHost,'Chat independent prompt');await click(chatHost,'Paint');await gesture(chatHost,'.image-mask-editor__canvas');await click(chatHost,'Save draft');
  report.checks.chatSaveIsolated=chat.calls.saves.length===1&&canvas.calls.saves.length===1&&canvasHost.querySelector('textarea').value==='Canvas V1 authored prompt'&&chat.calls.saves[0].modelConfigId==='Chat-image-model';
  await window.mediaAuditScreenshot('parallel-canvas-chat-image-edit');
  report.checks.compactSaveReachable=true;
  for(const surface of [{width:1280,height:720,zoom:1.25,name:'parallel-image-compact-125'},{width:1280,height:720,zoom:1.5,name:'parallel-image-compact-150'}]){
   await window.mediaAuditSurface(surface);await settle();
   for(const host of [canvasHost,chatHost]){
    const save=host.querySelector('.image-mask-editor__save');save.scrollIntoView({block:'nearest'});const rect=save.getBoundingClientRect(),hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
    report.checks.compactSaveReachable&&=rect.left>=0&&rect.top>=0&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1&&save.contains(hit);
    await nativeClick(save);
   }
   report.layouts.push({surface,viewport:[innerWidth,innerHeight]});await window.mediaAuditScreenshot(surface.name);
  }
  await window.mediaAuditSurface({width:1100,height:820,zoom:1,name:'parallel-normal'});await settle();
  await click(canvasHost,'Generate');await settledSubmission(canvasHost);await click(chatHost,'Generate');await settledSubmission(chatHost);
  const imageRequest=report.submissions.find(item=>item.owner==='Canvas'),chatRequest=report.submissions.find(item=>item.owner==='Chat');
  report.checks.distinctResultOwners=imageRequest.workspaceItemId==='Canvas-original-project'&&imageRequest.workflowId==='Canvas-original-workflow'&&imageRequest.source.artifactId==='V1-image'&&chatRequest.workspaceItemId==='Chat-original-project'&&chatRequest.source.artifactId==='Chat-original';
  report.checks.acceptedRepeatedDisabled=button(canvasHost,'Generate').disabled&&button(chatHost,'Generate').disabled;
  // Neither a new main-window selection nor its newer output is part of the child state.
  window.__activeMainProject='another-project';window.__activeMainVersion='V3';canvas.publish({workflowRevision:12});await settle();
  report.checks.mainSelectionDoesNotRebind=canvas.session().source.artifactId==='V1-image'&&canvasHost.querySelector('textarea').value==='Canvas V1 authored prompt';
  await write(canvasHost,'Unsaved Canvas revision');await click(canvasHost,'Back to preview');
  report.checks.localLeaveGuard=!!canvasHost.querySelector('[role=alertdialog]')&&chatHost.querySelector('textarea').value==='Chat independent prompt';
  await click(canvasHost,'Save draft');await settle();
  report.checks.saveBeforePreview=canvas.session().mode==='preview'&&canvas.calls.saves.at(-1).prompt==='Unsaved Canvas revision'&&!canvasHost.querySelector('[role=alertdialog]')&&report.submissions.length===2;
  canvas.setFailDownload(true);await click(canvasHost,'Download image');report.checks.localSafeDownloadError=canvasHost.textContent.includes('Download or original recovery failed')&&!canvasHost.textContent.includes('private original');
  await click(canvasHost,'Dismiss notification');report.checks.localErrorDismissible=!canvasHost.textContent.includes('Download or original recovery failed');canvas.setFailDownload(false);
  await click(canvasHost,'Edit image');await write(canvasHost,'Unknown acceptance Canvas draft');canvas.setUnknown(true);await click(canvasHost,'Generate');
  report.checks.unknownQueryOnly=canvas.calls.recover===1&&button(canvasHost,'Generate').disabled&&report.submissions.length===3;
  await click(canvasHost,'Check generation status');report.checks.explicitQueryDoesNotResubmit=canvas.calls.recover===2&&report.submissions.length===3;
  await window.mediaAuditScreenshot('canvas-unknown-acceptance');canvasRoot.unmount();await settle();report.checks.imageSubscriptionsReleased=canvas.calls.removed===2;
  const videoBase=fixture('Canvas','video');videoBase.mediaUrl='/__media-window-test-video';videoBase.durationSeconds=3;videoBase.width=160;videoBase.height=288;videoBase.primarySource=clone(videoBase.source);videoBase.models=[];videoBase.originalModelConfigId='unavailable-video-model';
  canvas=bridge('Canvas',videoBase);canvasRoot=createRoot(canvasHost);flushSync(()=>canvasRoot.render(h(CanvasMediaWindowApp,{api:canvas.api})));await settle();
  await waitFor(()=>canvasHost.querySelector('video')?.readyState>=2,'initial Canvas video decode');
  report.checks.canvasVideoLocalOnly=!!button(canvasHost,'Save')&&button(canvasHost,'Save').disabled&&!button(canvasHost,'Generate')&&!button(canvasHost,'Editing model')&&!button(canvasHost,'Add extra material')&&!button(canvasHost,'Rectangle').disabled&&!!prompt(canvasHost)&&promptValue(canvasHost)===''&&canvasHost.querySelectorAll('[contenteditable="true"]').length===1&&!canvasHost.querySelector('[data-annotation-description]');
  const pristineVideo=canvasHost.querySelector('video');for(let frameWait=0;frameWait<80&&pristineVideo.readyState<3;frameWait++)await settle();report.checks.editorDoesNotAutoplay=pristineVideo.paused&&!canvas.calls.playback.some(item=>item.playing);await pristineVideo.play();await new Promise(resolve=>setTimeout(resolve,350));pristineVideo.pause();await settle();
  await window.mediaAuditScreenshot('canvas-video-local-editor');
  await click(canvasHost,'Rectangle');await gesture(canvasHost,'.video-annotation-canvas');await click(canvasHost,'Add to input');await write(canvasHost,'Canvas video continuous prompt');
  const authored=value(canvasHost),authoredPrompt=promptValue(canvasHost),promptHost=prompt(canvasHost),objectCount=canvasHost.querySelectorAll('[data-annotation-id]').length,closeCount=canvas.calls.close;
  canvas.setFailSave(true);await click(canvasHost,'Save');
  report.checks.canvasFailedTargetRetainsContent=canvas.calls.annotations.length===0&&canvas.calls.targetAttempts.length===1&&canvas.calls.close===closeCount&&canvas.calls.dirty.at(-1)===true&&prompt(canvasHost)===promptHost&&value(canvasHost)===authored&&promptValue(canvasHost)===authoredPrompt&&canvasHost.querySelectorAll('[data-annotation-id]').length===objectCount&&canvasHost.textContent.includes('Save failed. Your edits are preserved')&&!canvasHost.textContent.includes('private target');
  canvas.setFailSave(false);await click(canvasHost,'Save');
  const annotation=canvas.calls.annotations[0];
  report.checks.videoNoModelTargetSave=canvas.session().models.length===0&&canvas.calls.annotations.length===1&&canvas.calls.captures[0].source.artifactId==='V1-video'&&annotation.source.artifactId==='V1-video'&&canvas.calls.targetAttempts.at(-1).prompt===authoredPrompt&&canvas.session().draft.operationDraft.prompt===authoredPrompt&&activeVideoAnnotationPromptBindings(authoredPrompt,canvas.session().draft.operationDraft.annotationPrompt).length===1&&canvas.session().draft.operationDraft.annotationPrompt.bindings[0].frameId===annotation.keyframes[0].frameId&&!Object.hasOwn(annotation.keyframes[0],'description')&&annotation.keyframes[0].objects.length===1&&canvas.session().draft.operationDraft.annotationDocument.id==='Canvas-annotation'&&canvas.calls.saves.length===0&&report.submissions.length===3&&canvas.calls.close===closeCount+1;
  report.checks.canvasTargetRetryIdempotent=JSON.stringify(canvas.calls.targetAttempts[0])===JSON.stringify(canvas.calls.targetAttempts[1])&&!!canvas.calls.targetAttempts[0].operationId;
  report.checks.videoLocalNoticeLifecycle=canvasHost.textContent.includes('Edits saved. Return to the node to generate.');await click(canvasHost,'Dismiss notification');report.checks.videoLocalNoticeLifecycle&&=!canvasHost.textContent.includes('Edits saved. Return to the node to generate.');
  await write(canvasHost,'New target after deletion');canvas.setFailMissing(true);await click(canvasHost,'Save');
  const missingAttempt=canvas.calls.targetAttempts.at(-1),beforeReplacement=canvas.calls.annotations.length;
  report.checks.deletedTargetHasExplicitAction=!!button(canvasHost,'Save as a new edit node')&&value(canvasHost)==='New target after deletion';
  await click(canvasHost,'Save as a new edit node');
  report.checks.explicitNewTargetUsesNewOperation=canvas.calls.annotations.length===beforeReplacement+1&&canvas.calls.targetAttempts.at(-1).saveAsNew===true&&canvas.calls.targetAttempts.at(-1).operationId!==missingAttempt.operationId&&canvas.session().targetNodeId==='Canvas-new-derived-editor'&&canvas.calls.dirty.at(-1)===false;
  canvas.setFailMissing(false);
  report.checks.chatUntouchedByCanvasVideo=chatHost.querySelector('textarea').value==='Chat independent prompt'&&chat.calls.saves.length===4&&chat.session().source.artifactId==='Chat-original';
  await window.mediaAuditScreenshot('parallel-canvas-video-chat-image');
  canvas.publish({submission:{status:'failed',error:'video_edit_source_duration_invalid'}});await settle();
  report.checks.safeSingleSubmitFailure=canvasHost.querySelectorAll('[role=alert]').length===1&&canvasHost.textContent.includes('Editing requires a 4–30 second video.')&&!canvasHost.textContent.includes('Edit submission failed.')&&!button(canvasHost,'Generate');
  canvas.publish({submission:{status:'failed',error:'https://private.invalid/signed?secret=unsafe'}});await settle();
  report.checks.unknownErrorNeverLeaks=canvasHost.querySelectorAll('[role=alert]').length===1&&!canvasHost.textContent.includes('secret=unsafe')&&canvasHost.textContent.includes('Edit submission failed.');
  canvas.publish({submission:{status:'acceptance_unknown',runStatus:'submission_unknown'}});await settle();
  report.checks.canvasUnknownCanRecover=!!button(canvasHost,'Check generation status')&&!button(canvasHost,'Generate')&&canvasHost.textContent.includes('Check the original command to recover its state.');
  const submitsBeforeRecovery=report.submissions.length;await click(canvasHost,'Check generation status');report.checks.canvasVideoRecoveryNeverResubmits=canvas.calls.recover===1&&report.submissions.length===submitsBeforeRecovery;
  canvas.publish({language:'zh'});await settle();report.checks.canvasUnknownLocalized=!!button(canvasHost,'查询生成状态')&&!button(canvasHost,'生成')&&canvasHost.textContent.includes('查询原命令恢复状态');canvas.publish({language:'en'});await settle();
  canvas.publish({submission:{status:'idle'}});await settle();
  const savedVideo=JSON.stringify(canvas.session().draft),savedSource=JSON.stringify(canvas.session().source),savedCalls=canvas.calls.saves.length,annotationCalls=canvas.calls.annotations.length,chatPlaybackCalls=chat.calls.playback.length;
  const playbackSnapshot=(phase,video)=>report.playback.push({phase,mode:canvas.session().mode,paused:video.paused,currentTime:video.currentTime,readyState:video.readyState,lastNotification:clone(canvas.calls.playback.at(-1)),source:clone(canvas.session().source)});
  const editorVideo=canvasHost.querySelector('video');await waitFor(()=>editorVideo?.readyState>=2,'editor video decode');
  report.checks.editorPausedAfterFixturePreview=editorVideo.paused;
  await click(canvasHost,'Play');await waitFor(()=>!editorVideo.paused&&editorVideo.currentTime>0.03,'editor normal playback');
  const ownPlayer=canvas.calls.playback.findLast(item=>item.playing)?.playerId;
  report.checks.editorNormalPlayback=!!ownPlayer&&editorVideo.currentTime>0.03;playbackSnapshot('editor-normal-play',editorVideo);
  canvas.playbackEvent({playerId:ownPlayer,webContentsId:2});await settle();
  report.checks.editorOwnEchoKeepsPlaying=!editorVideo.paused;playbackSnapshot('editor-own-echo',editorVideo);
  canvas.playbackEvent({playerId:'chat-media-window:foreign-preview',webContentsId:3});await waitFor(()=>editorVideo.paused,'foreign playback pauses editor');await settle();
  report.checks.editorForeignEventPausesVideo=editorVideo.paused&&canvas.calls.playback.at(-1)?.playing===false;playbackSnapshot('editor-foreign-pause',editorVideo);
  const pausedEditorTime=editorVideo.currentTime;await settle();
  report.checks.editorForeignPauseStopsTime=editorVideo.currentTime===pausedEditorTime;
  await click(canvasHost,'Play');await waitFor(()=>!editorVideo.paused&&editorVideo.currentTime>pausedEditorTime,'editor replay after arbitration');
  report.checks.editorReplayAfterArbitration=canvas.calls.playback.at(-1)?.playing===true;playbackSnapshot('editor-resume',editorVideo);
  await click(canvasHost,'Back to preview');await waitFor(()=>canvas.session().mode==='preview','clean video preview');
  const previewVideo=canvasHost.querySelector('video');await waitFor(()=>previewVideo?.readyState>=2,'preview video decode');
  report.checks.modeChangePausesPreviousVideo=editorVideo.paused&&!editorVideo.isConnected;
  report.checks.previewDoesNotAutoplay=previewVideo.paused;playbackSnapshot('preview-initial-paused',previewVideo);
  // Real HTMLVideoElement playback supplements the editor's pointer-driven Play control.
  // Neither play nor pause is mocked: Chromium must decode and advance the MP4 fixture.
  await previewVideo.play();await waitFor(()=>!previewVideo.paused&&previewVideo.currentTime>0.03,'preview normal playback');
  report.checks.previewNormalPlayback=canvas.calls.playback.at(-1)?.playing===true;playbackSnapshot('preview-normal-play',previewVideo);
  canvas.playbackEvent({playerId:ownPlayer,webContentsId:2});await settle();
  report.checks.previewOwnEchoKeepsPlaying=!previewVideo.paused;playbackSnapshot('preview-own-echo',previewVideo);
  canvas.playbackEvent({playerId:'main-canvas:foreign-node',webContentsId:1});await waitFor(()=>previewVideo.paused,'foreign playback pauses preview');await settle();
  report.checks.previewForeignEventPausesVideo=previewVideo.paused&&canvas.calls.playback.at(-1)?.playing===false;playbackSnapshot('preview-foreign-pause',previewVideo);
  const pausedPreviewTime=previewVideo.currentTime;await settle();
  report.checks.previewForeignPauseStopsTime=previewVideo.currentTime===pausedPreviewTime;
  await previewVideo.play();await waitFor(()=>!previewVideo.paused&&previewVideo.currentTime>pausedPreviewTime,'preview replay after arbitration');
  report.checks.previewReplayAfterArbitration=canvas.calls.playback.at(-1)?.playing===true;playbackSnapshot('preview-resume',previewVideo);
  await click(canvasHost,'Edit video');await waitFor(()=>canvas.session().mode==='edit','return to saved video editor');
  report.checks.playbackNeverMutatesBusinessState=JSON.stringify(canvas.session().draft)===savedVideo&&JSON.stringify(canvas.session().source)===savedSource&&canvas.calls.saves.length===savedCalls&&canvas.calls.annotations.length===annotationCalls&&report.submissions.length===3&&chat.calls.playback.length===chatPlaybackCalls&&chatHost.querySelector('textarea').value==='Chat independent prompt';
  report.checks.previewDisposalPausesVideo=previewVideo.paused&&!previewVideo.isConnected;
  await write(canvasHost,'未保存的画板提示词');canvas.publish({language:'zh',theme:'light'});await settle();report.checks.preferencesKeepDraft=value(canvasHost)==='未保存的画板提示词'&&!!button(canvasHost,'保存')&&canvas.session().source.artifactId==='V1-video';
  await click(canvasHost,'返回预览');await click(canvasHost,'继续编辑');report.checks.localGuardCancelled=value(canvasHost)==='未保存的画板提示词'&&!canvasHost.querySelector('[role=alertdialog]');
  report.layouts.push({width:innerWidth,height:innerHeight,canvas:canvasHost.getBoundingClientRect().toJSON(),chat:chatHost.getBoundingClientRect().toJSON()});
  canvasRoot.unmount();chatRoot.unmount();await settle();report.checks.subscriptionsCleaned=canvas.calls.removed===2&&chat.calls.removed===2;return report;
 }catch(error){await window.mediaAuditScreenshot('failure');throw error}finally{shell.remove();delete window.videoTool;delete window.chatMediaWindow}
};
`

async function runAudit(): Promise<Audit> {
  const temporaryRoot = join(repository, 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporary = await mkdtemp(join(temporaryRoot, 'media-window-'))
  const output = join(
    repository,
    'output',
    'video-edit-unified-prompt-repair-2026-10-12',
    'updated-canvas-host',
    basename(temporary),
  )
  await mkdir(output, { recursive: true })
  console.info('[renderer audit]', output)
  const videoPath = join(temporary, 'portrait.mp4')
  const ffmpeg = join(appRoot, 'node_modules', '@ffmpeg-installer', 'win32-x64', 'ffmpeg.exe')
  const clip = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x527484:s=160x288:r=12',
      '-t',
      '3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      videoPath,
    ],
    { windowsHide: true },
  )
  if (clip.status !== 0) throw Error(`Synthetic video fixture failed: ${clip.stderr?.toString()}`)
  const moduleId = 'virtual:hoodmagic-media-window-interaction.tsx'
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(temporary, 'vite-cache'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'media-window-interaction',
        resolveId(id) {
          return id === moduleId ? `\0${moduleId}` : undefined
        },
        load(id) {
          return id === `\0${moduleId}` ? browserModule : undefined
        },
        configureServer(dev) {
          dev.middlewares.use(async (request, response, next) => {
            if (request.url === '/__media-window-test-video') {
              const bytes = await readFile(videoPath)
              response.setHeader('Content-Type', 'video/mp4')
              response.setHeader('Content-Length', bytes.length)
              response.end(bytes)
            } else if (request.url === '/__media-window-test') {
              const html = await dev.transformIndexHtml(
                request.url,
                `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
              )
              response.setHeader('Content-Type', 'text/html; charset=utf-8')
              response.end(html)
            } else next()
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const preload = `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('mediaAuditPointer',value=>ipcRenderer.invoke('pointer',value));contextBridge.exposeInMainWorld('mediaAuditText',value=>ipcRenderer.invoke('text',value));contextBridge.exposeInMainWorld('mediaAuditKey',value=>ipcRenderer.invoke('key',value));contextBridge.exposeInMainWorld('mediaAuditSurface',value=>ipcRenderer.invoke('surface',value));contextBridge.exposeInMainWorld('mediaAuditScreenshot',value=>ipcRenderer.invoke('screenshot',value));`
  const main = `
const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('fs').promises,path=require('path');
app.setPath('userData',path.join(__dirname,'profile'));if(process.platform==='win32')app.commandLine.appendSwitch('use-angle','d3d11-warp');else app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:true,frame:false,x:0,y:0,width:1100,height:820,webPreferences:{preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false}}),messages=[];
 win.webContents.on('console-message',detail=>messages.push(detail.message));
 ipcMain.handle('pointer',async(_,events)=>{const zoom=win.webContents.getZoomFactor();for(const event of events){win.webContents.sendInputEvent({...event,x:Math.round(event.x*zoom),y:Math.round(event.y*zoom)});await new Promise(r=>setTimeout(r,12));}});
 ipcMain.handle('text',(_,text)=>win.webContents.insertText(text));
 ipcMain.handle('key',(_,key)=>{win.webContents.sendInputEvent({type:'keyDown',keyCode:key});win.webContents.sendInputEvent({type:'keyUp',keyCode:key});});
 ipcMain.handle('surface',async(_,s)=>{
  win.webContents.setZoomFactor(1);win.setContentSize(s.width,s.height);await new Promise(r=>setTimeout(r,80));
  // Windows frameless resize borders can disagree with getContentSize. Calibrate
  // against the actual Chromium viewport, never weaken the geometry assertions.
  for(let i=0;i<3;i++){
   const actual=await win.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})');
   if(actual.width===s.width&&actual.height===s.height)break;
   const [width,height]=win.getSize();win.setSize(width+s.width-actual.width,height+s.height-actual.height);
   await new Promise(r=>setTimeout(r,80));
  }
  win.webContents.setZoomFactor(s.zoom);await new Promise(r=>setTimeout(r,80));
 });
 ipcMain.handle('screenshot',async(_,name)=>fs.writeFile(path.join(${JSON.stringify(output)},name+'.png'),(await win.webContents.capturePage()).toPNG()));
 await win.loadURL(process.env.HOODMAGIC_MEDIA_WINDOW_AUDIT_URL);
 for(let i=0;i<200;i++){if(await win.webContents.executeJavaScript("typeof window.__mediaWindowAudit==='function'"))break;await new Promise(r=>setTimeout(r,25));}
 const result=await win.webContents.executeJavaScript('window.__mediaWindowAudit().catch(error=>({...window.__mediaWindowReport,error:String(error),stack:error.stack,body:document.body.innerText}))',true);
 await fs.writeFile(path.join(${JSON.stringify(output)},'audit.json'),JSON.stringify(result,null,2));
 process.stdout.write('MEDIA_WINDOW_AUDIT:'+JSON.stringify(result)+'\\n');app.exit(0);
}).catch(error=>{process.stderr.write(String(error.stack||error));app.exit(1)});
`
  try {
    await writeFile(join(temporary, 'preload.cjs'), preload, 'utf8')
    await writeFile(join(temporary, 'main.cjs'), main, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw Error('Renderer test server port unavailable')
    const result = await new Promise<string>((accept, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [join(temporary, 'main.cjs')], {
        cwd: appRoot,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          HOODMAGIC_MEDIA_WINDOW_AUDIT_URL: `http://127.0.0.1:${address.port}/__media-window-test`,
        },
      })
      let stdout = '',
        stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error(`Media-window interaction timed out: ${stderr}`))
      }, 60_000)
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString()
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString()
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) accept(stdout)
        else reject(Error(`Media-window interaction exited ${code}: ${stderr}`))
      })
    })
    const line = result.split(/\r?\n/u).find((value) => value.startsWith('MEDIA_WINDOW_AUDIT:'))
    if (!line) throw Error(`Media-window interaction result missing: ${result}`)
    return JSON.parse(line.slice('MEDIA_WINDOW_AUDIT:'.length)) as Audit
  } finally {
    await server.close()
    const resolvedTemporary = resolve(temporary)
    if (resolvedTemporary.startsWith(`${resolve(temporaryRoot)}${process.platform === 'win32' ? '\\' : '/'}`)) {
      await rm(resolvedTemporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  }
}

it('isolates Canvas and Chat editors, saves pinned video annotations locally and preserves image generation', async () => {
  const audit = await runAudit()
  if ('error' in audit) throw Error(JSON.stringify(audit))
  expect(
    Object.entries(audit.checks).filter(([, passed]) => !passed),
    JSON.stringify(audit),
  ).toEqual([])
  expect(audit.submissions).toHaveLength(3)
  expect(audit.layouts).toHaveLength(3)
  expect(audit.playback).toHaveLength(9)
}, 90_000)
