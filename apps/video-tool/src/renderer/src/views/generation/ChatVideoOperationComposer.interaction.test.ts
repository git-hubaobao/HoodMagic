import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type ModeAudit = { checks: Record<string, boolean>; requests: unknown[] }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatVideoOperationComposer } from '/src/renderer/src/views/generation/ChatVideoOperationComposer.tsx';
import { MediaWorkspaceDialog } from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceDialog.tsx';
import { mediaWorkspace, withMediaWorkspace } from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceCoordinator.ts';
import { chatOperationDraftKey, readChatOperationDraft, useChatVideoComposerController } from '/src/renderer/src/views/generation/ChatVideoComposerController.ts';
import { ImageGenerationComposer } from '/src/renderer/src/views/generation/ImageGenerationComposer.tsx';
import { VideoGenerationComposer } from '/src/renderer/src/views/generation/VideoGenerationComposer.tsx';
import { getCopy } from '/src/renderer/src/i18n/index.ts';
import { activeVideoAnnotationPromptBindings } from '@hoodmagic/video-core';
import { formatAnnotationTime } from '/src/renderer/src/components/generation/videoAnnotationModel.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app-design-system.css';
import { VideoTaskMessage } from '/src/renderer/src/components/generation/VideoTaskMessage.tsx';import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
window.__runChatModeAudit = async () => {
 const report={checks:{},requests:[],opens:[],scopedCalls:[],readbacks:[]}; document.documentElement.dataset.theme='dark';let host=document.createElement('div');host.style.cssText='width:760px;max-width:calc(100vw - 48px);margin:24px auto';document.body.append(host);const root=createRoot(host);
 const cap={operations:{edit:'ready',extend:'ready',text_only:'ready'},annotationEditing:true,outputFormats:['mp4','mov'],supportedResolutions:['720p','1080p'],supportedRatios:['adaptive','16:9'],durationMin:4,durationMax:30,allowSmartDuration:true,supportsAudio:true,supportsWatermark:true,inputRules:{imageMax:9,videoMax:3,audioMax:3,editDurationFollowsSource:true}};
 const asset={id:'source',name:'Primary',assetType:'Video',assetUrl:'asset://source',url:'',status:'Active'};
 const secondAsset={...asset,id:'second-source',name:'Second'};
 const slots=new Map(),activeSources=new Map(),documents=new Map(),frames=new Map(),targetCalls=[],listeners=new Set();
 const slotKey=(id,source)=>id+':'+JSON.stringify(source);
 const read=async({workspaceItemId,source})=>structuredClone(slots.get(slotKey(workspaceItemId,source??activeSources.get(workspaceItemId)))??{revision:0,materials:[]});
 const mainApi={
  listAssets:async()=>({items:[asset,secondAsset]}),createVideoTask:async r=>{report.requests.push(r)},
  readChatVideoOperationDraft:read,
  writeChatVideoOperationDraft:async r=>{
    const key=slotKey(r.workspaceItemId,r.source),old=slots.get(key);
    if(r.migrateIfEmpty&&old?.draft){if(r.activate!==false)activeSources.set(r.workspaceItemId,r.source);return structuredClone(old)}
    if(r.expectedRevision!==(old?.revision??0))throw Error('revision conflict');
    const draft=structuredClone(r.draft);
    if(old?.draft&&draft.annotationPrompt===undefined){
      if(old.draft.annotationDocument)draft.annotationDocument=old.draft.annotationDocument;else delete draft.annotationDocument;
    }
    const materials=draft.annotationDocument?await mainApi.projectVideoAnnotationDocument(draft.annotationDocument):[];
    const value={revision:(old?.revision??0)+1,draft,materials};
    slots.set(key,structuredClone(value));if(r.activate!==false)activeSources.set(r.workspaceItemId,r.source);return structuredClone(value);
  },
  onChatVideoOperationDraftChanged:listener=>{listeners.add(listener);return()=>listeners.delete(listener)},
   captureVideoAnnotationFrame:async r=>{
    const frame={id:'frame-'+r.timestamp,sourceRevision:'a'.repeat(64),timestamp:r.timestamp,requestedTimestamp:r.timestamp,width:640,height:360,durationSeconds:8,previewUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#ddd"/></svg>')};
    frames.set(frame.id,{source:structuredClone(r.source),frame});return structuredClone(frame);
   },
  loadVideoAnnotationDocument:async ref=>structuredClone(documents.get(ref.id+':'+ref.version)),
  projectVideoAnnotationDocument:async ref=>[...slots.values()].find(value=>JSON.stringify(value.draft?.annotationDocument)===JSON.stringify(ref))?.materials??[],
  saveChatVideoAnnotationTarget:async r=>{
    targetCalls.push(structuredClone(r));
    const key=slotKey(r.workspaceItemId,r.source),old=slots.get(key);
    if(!old?.draft)throw Error('Missing fixed Chat draft');
    if(JSON.stringify(old?.draft?.annotationDocument)!==JSON.stringify(r.expectedAnnotationDocument))throw Error('annotation conflict');
    if(old.draft.prompt!==r.expectedPrompt||JSON.stringify(old.draft.annotationPrompt)!==JSON.stringify(r.expectedAnnotationPrompt))throw Error('prompt baseline conflict');
     const reference={id:r.annotation.previous?.id??'b'.repeat(64),version:(r.annotation.previous?.version??0)+1,sourceRevision:'a'.repeat(64)};
    const keyframes=r.annotation.keyframes.map(f=>{
      const captured=frames.get(f.frameId);
      if(!captured||JSON.stringify(captured.source)!==JSON.stringify(r.source))throw Error('Foreign or missing captured frame');
      return{entryId:f.entryId,frame:structuredClone(captured.frame),objects:structuredClone(f.objects),description:f.description??''};
    });
    const document={schemaVersion:r.annotationPrompt?3:2,reference,source:r.source,keyframes,...(r.annotation.editRange?{editRange:r.annotation.editRange}:{})};
    documents.set(reference.id+':'+reference.version,document);
    const materials=keyframes.map(f=>({entryId:f.entryId,frameId:f.frame.id,timestamp:f.frame.timestamp,imageAssetId:'png-'+f.frame.id,previewUrl:f.frame.previewUrl,description:f.description??''}));
    for(const binding of activeVideoAnnotationPromptBindings(r.prompt,r.annotationPrompt)){
      if(!materials.some(material=>material.entryId===binding.entryId&&material.frameId===binding.frameId&&material.timestamp===binding.timestamp)||binding.sourceRevision!==reference.sourceRevision)throw Error('Invalid active annotation binding');
    }
    const {annotationDocument:discard,...configuration}=old.draft;
     slots.set(key,{revision:old.revision+1,draft:{...configuration,...(r.prompt!==undefined?{prompt:r.prompt,annotationPrompt:r.annotationPrompt}:{}),...(materials.length?{annotationDocument:reference}:{})},materials});
     const receipt={operationId:r.operationId,document:reference,materials,targetRevision:old.revision+1,...(r.prompt!==undefined?{prompt:r.prompt,annotationPrompt:r.annotationPrompt}:{})};
     listeners.forEach(listener=>listener({workspaceItemId:r.workspaceItemId,source:structuredClone(r.source),revision:receipt.targetRevision,receipt}));
     return receipt;
  },
 };
 const originalTargetSave=mainApi.saveChatVideoAnnotationTarget;
 let saveTarget=originalTargetSave;
 mainApi.saveChatVideoAnnotationTarget=request=>saveTarget(request);
 const model={modelConfigId:'sd25',mediaKind:'video',readiness:'ready',capabilities:cap,surfaces:{chat:'ready',canvas:'ready'},display:{groupLabel:'Local fixture',modelLabel:'Synthetic SD25'}};
 const sessions=new Map(),sessionListeners=new Set();
 let sessionSequence=0;
 const owned=(sessionId,method)=>{
   const entry=sessions.get(sessionId);
   if(!entry)throw Error('Unknown or closed Main session '+sessionId);
   report.scopedCalls.push({method,sessionId,workspaceItemId:entry.request.workspaceItemId,source:structuredClone(entry.request.source)});
   return entry;
 };
 const projection=entry=>{
   const {request}=entry,slot=slots.get(slotKey(request.workspaceItemId,request.source));
   if(!slot?.draft)throw Error('Missing Main video operation draft');
   return structuredClone({...request,sessionId:entry.id,kind:'video',primarySource:request.source,
     mediaUrl:'/__chat-operation-video',title:'Fixed '+request.source.kind,width:640,height:360,durationSeconds:8,
     mode:entry.mode,theme:'dark',language:'zh',models:[model],originalModelConfigId:'sd25',availability:'available',
     frameSelectionRevision:entry.frameSelectionRevision,draft:{kind:'video',operationDraft:slot.draft},draftRevision:slot.revision,submission:{status:'idle'}});
 };
 const publish=entry=>{if(sessions.get(entry.id)===entry){const value=projection(entry);sessionListeners.forEach(listener=>listener(value))}};
 const scopedMain={
   readSession:async id=>projection(owned(id,'readSession')),
   onSessionChanged:listener=>{sessionListeners.add(listener);return()=>sessionListeners.delete(listener)},
   onPlaybackChanged:()=>()=>{},
   notifyPlayback:async(id,value)=>{owned(id,'notifyPlayback')},
   listAssets:async id=>{owned(id,'listAssets');return[asset,secondAsset]},
   markDraftChanged:async(id,value)=>{owned(id,'markDraftChanged').dirty=value.dirty},
   download:async id=>{owned(id,'download');return{cancelled:true}},
   setMode:async(id,value)=>{const entry=owned(id,'setMode');entry.mode=value.mode;publish(entry);return projection(entry)},
   close:async id=>{owned(id,'close');sessions.delete(id)},
   saveDraft:async()=>{throw Error('Annotation Host must save through its target API')},
   submit:async()=>{throw Error('Annotation Host must not generate')},
   captureVideoAnnotationFrame:async(id,value)=>{
     const entry=owned(id,'captureVideoAnnotationFrame');
     if(JSON.stringify(value.source)!==JSON.stringify(entry.request.source))throw Error('Foreign capture source');
     const frame=await mainApi.captureVideoAnnotationFrame(value);entry.frames.add(frame.id);return frame;
   },
   loadVideoAnnotationDocument:async(id,reference)=>{
     const entry=owned(id,'loadVideoAnnotationDocument'),document=await mainApi.loadVideoAnnotationDocument(reference);
     if(JSON.stringify(document.source)!==JSON.stringify(entry.request.source))throw Error('Foreign annotation source');
     document.keyframes.forEach(frame=>entry.frames.add(frame.frame.id));return document;
   },
   projectVideoAnnotationDocument:async(id,reference)=>{
     const entry=owned(id,'projectVideoAnnotationDocument'),document=await mainApi.loadVideoAnnotationDocument(reference);
     if(JSON.stringify(document.source)!==JSON.stringify(entry.request.source))throw Error('Foreign projection source');
     return mainApi.projectVideoAnnotationDocument(reference);
   },
   saveVideoAnnotationTarget:async(id,value)=>{
     const entry=owned(id,'saveVideoAnnotationTarget'),source=entry.request.source;
     if(JSON.stringify(value.annotation.source)!==JSON.stringify(source)||value.annotation.keyframes.some(frame=>!entry.frames.has(frame.frameId)))throw Error('Foreign target source/frame');
     const receipt=await mainApi.saveChatVideoAnnotationTarget({...value,workspaceItemId:entry.request.workspaceItemId,source});
     publish(entry);return receipt;
   },
 };
 Object.assign(mainApi,{
   chatMediaSessions:scopedMain,
   canvasMediaSessions:{readSession:async()=>{throw Error('Chat called Canvas session')}},
   openChatMediaWindow:async request=>{
     report.opens.push(structuredClone(request));
     const key=slotKey(request.workspaceItemId,request.source);
     let entry=[...sessions.values()].find(value=>slotKey(value.request.workspaceItemId,value.request.source)===key);
     if(!entry){entry={id:'chat-main-session-'+(++sessionSequence),request:structuredClone(request),mode:request.initialMode,dirty:false,frames:new Set(),frameSelectionRevision:0};sessions.set(entry.id,entry)}
     else if(request.initialFrameId){entry.request.initialFrameId=request.initialFrameId;entry.frameSelectionRevision++}
     publish(entry);return{sessionId:entry.id};
   },
 });
 const c={language:'zh',workspaceItemId:'A',assets:[asset,secondAsset],tasks:[],videoModelConfigId:'sd25',runtimeVideoModels:[{model}],videoModelSelectOptions:[{value:'sd25',label:'Synthetic SD25'}],setVideoGenerationMode:()=>{},api:withMediaWorkspace(mainApi),onRefreshTasks:async()=>{},text:{submit:'生成'}};
 const settle=async()=>{await new Promise(r=>setTimeout(r,240));}; const render=async(op='edit',id='A')=>{flushSync(()=>root.render(h('div',null,h(ChatVideoOperationComposer,{key:id+op,controller:{...c,workspaceItemId:id},operation:op}),h(MediaWorkspaceDialog))));await settle()};
 const click=async text=>{console.info('CHAT_OPERATION_STEP:click:'+text);const button=[...document.querySelectorAll('button,label')].find(b=>(b.textContent.trim()===text||b.getAttribute('aria-label')===text||(text==='视频参数'&&b.getAttribute('aria-label')?.startsWith('视频参数：'))));if(!button)throw Error('missing '+text+' '+document.body.innerText);flushSync(()=>button.click());await settle()};
 const promptValue=()=>{const field=host.querySelector('.unified-video-prompt-editor__body')??host.querySelector('textarea');return field?.tagName==='TEXTAREA'?field.value:serializePromptMentionEditor(field)};const enter=async(selector,value)=>{const field=document.querySelector(selector==='textarea'&&!host.querySelector('textarea')?'.unified-video-prompt-editor__body':selector);if(!field)throw Error('missing field '+selector);(field.closest('[contenteditable]')??field).focus();if(field.isContentEditable)field.textContent=value;else{const proto=field.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(field,value);}field.dispatchEvent(new Event('input',{bubbles:true}));await settle()};
 const describeInEditor=async value=>{const field=document.querySelector('[role=dialog] .unified-video-prompt-editor__body');if(!field.querySelector('[data-video-frame-reference]')){await click('选择');await click('添加至输入框')}for(const child of [...field.childNodes])if(!child.dataset?.marker)child.remove();field.append(document.createTextNode(value));field.dispatchEvent(new InputEvent('input',{bubbles:true}));await settle()};
 const saved=()=>slots.get(slotKey('A',{kind:'asset',assetId:'source'}));
 await render();report.checks.emptyNoDialog=!document.querySelector('[role=dialog]');report.checks.emptySendDisabled=[...host.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='生成').disabled;
 await enter('textarea','Original instructions');await click('主视频');await click('从素材库选择');await click('VideoPrimary');
 report.checks.sourceLoaded=saved()?.draft.source.assetId==='source';
  await click('高级编辑');report.checks.localOnlyEditor=!document.querySelector('[role=dialog] .select-menu-button')&&![...document.querySelectorAll('[role=dialog] button')].some(b=>b.textContent.trim()==='生成');
  report.checks.sharedAssetHost=document.querySelectorAll('[role=dialog][aria-modal=true]').length===1&&!!document.querySelector('.media-workspace-dialog .video-advanced-editor--embedded')&&JSON.stringify(report.opens[0])===JSON.stringify({workspaceItemId:'A',source:{kind:'asset',assetId:'source'},initialMode:'edit'});
  await describeInEditor('Cancelled description');await window.__annotationScreenshot('chat-asset-shared-host');await click('关闭媒体');await click('放弃未保存更改');report.checks.cancelPreserved=promptValue()==='Original instructions'&&targetCalls.length===0&&!document.querySelector('.media-workspace-dialog');
 await click('高级编辑');await describeInEditor('Change the dog');await click('保存');
  report.checks.saveNoGenerate=promptValue().includes('Change the dog')&&saved().draft.prompt.includes('Change the dog')&&report.requests.length===0&&host.querySelectorAll('[data-video-frame-reference]').length===1&&!document.querySelector('.media-workspace-dialog');
  const savedMaterial=saved().materials[0],savedFrame=savedMaterial.frameId;
  report.checks.activeBindingProjectsSavedFrame=activeVideoAnnotationPromptBindings(saved().draft.prompt,saved().draft.annotationPrompt).some(binding=>binding.entryId===savedMaterial.entryId&&binding.frameId===savedFrame)&&!!host.querySelector('.chat-material-tray');
  await click('继续编辑 '+formatAnnotationTime(savedMaterial.timestamp));
  report.checks.frameChipUsesSharedHost=report.opens.at(-1).initialFrameId===savedFrame&&mediaWorkspace.getSnapshot().session.initialFrameId===savedFrame&&document.querySelectorAll('[role=dialog][aria-modal=true]').length===1;
  await click('关闭媒体');
 report.checks.noEditCacheDualWrite=localStorage.getItem(chatOperationDraftKey('A','edit'))===null;
 await click('视频参数');await enter('.video-operation-extra-settings input[type=number]','1');await enter('.video-operation-extra-settings label:nth-child(2) input','4');await click('应用范围');
 report.checks.externalEditRangeSaved=saved().draft.editRange?.startSeconds===1&&saved().draft.editRange?.endSeconds===4;
 await click('清除范围');report.checks.externalEditRangeCleared=!saved().draft.editRange;await click('视频参数');
 await enter('.unified-video-prompt-editor__body','Inline continuous instructions');
 report.checks.unsavedDescriptionFlushable=!host.querySelector('button[aria-label="生成"]').disabled;
 await settle();report.checks.inlineDescriptionPersisted=saved().draft.prompt==='Inline continuous instructions';
 report.checks.inactiveBindingHidesMaterial=saved().materials.length===1&&activeVideoAnnotationPromptBindings(saved().draft.prompt,saved().draft.annotationPrompt).length===0&&!host.querySelector('.chat-material-tray')&&!!saved().draft.annotationDocument;
 await enter('.unified-video-prompt-editor__body','Change the dog');await settle(); await window.__annotationScreenshot('chat-annotation-saved-dark');

 await click('视频参数');await click('音频');await click('水印');await click('视频参数');await click('生成');
 report.checks.directOperation=report.requests.length===1&&report.requests[0].mode==='edit'&&report.requests[0].primarySource.assetId==='source'&&report.requests[0].annotationPrompt&&report.requests[0].duration===-1&&report.requests[0].generateAudio===true&&report.requests[0].watermark===true;
 await render('extend');report.checks.modeIsolated=promptValue()==='';await render('edit','B');report.checks.conversationIsolated=promptValue()==='';await render();
 report.checks.remountRestored=promptValue()==='Change the dog'&&saved().draft.annotationPrompt.schemaVersion===1;
 await render('extend');await enter('textarea','Continue');await click('主视频');await click('从素材库选择');await click('VideoPrimary');const durationTrigger=[...host.querySelectorAll('button')].find(b=>b.textContent.trim()==='5秒');flushSync(()=>durationTrigger.click());await settle();report.checks.singleDuration=document.querySelectorAll('input[type=range]').length===1;await enter('input[type=number]','12');await click('生成');report.checks.extendRequest=report.requests[1]?.mode==='extend'&&report.requests[1]?.duration===12;
 await render();await click('高级编辑');await describeInEditor('Saved to original after navigation');
  let resolveSave;saveTarget=request=>new Promise(resolve=>{resolveSave=async()=>resolve(await originalTargetSave(request))});
 await click('保存');report.checks.saveWaitsForHost=!!document.querySelector('[role=dialog]')&&saved().draft.prompt==='Change the dog';
  await render('edit','B');await resolveSave();await settle();saveTarget=originalTargetSave;
  report.checks.staleSaveCannotCrossConversation=saved().draft.prompt.includes('Saved to original after navigation')&&promptValue()===''&&!document.querySelector('.media-workspace-dialog');
  await render();await click('高级编辑');await describeInEditor('Retry retained description');let failedRequest;saveTarget=async request=>{failedRequest=request;throw Error('Synthetic target failure')};await click('保存');
 report.checks.saveFailureRetainsEditor=!!document.querySelector('[role=dialog]')&&document.querySelector('[role=dialog] .unified-video-prompt-editor__body').innerText.includes('Retry retained description')&&saved().draft.prompt.includes('Saved to original after navigation');
  saveTarget=async request=>{report.checks.sameOperationOnRetry=request.operationId===failedRequest.operationId;return originalTargetSave(request)};await click('保存');saveTarget=originalTargetSave;
 report.checks.annotationDraftRestores=saved().draft.annotationDocument.version>=2;
  const sourceCalls=report.scopedCalls.filter(call=>call.method==='saveVideoAnnotationTarget'||call.method==='captureVideoAnnotationFrame');
  report.checks.scopedAssetSourceStable=sourceCalls.some(call=>call.method==='saveVideoAnnotationTarget')&&sourceCalls.some(call=>call.method==='captureVideoAnnotationFrame')&&sourceCalls.every(call=>call.sessionId.startsWith('chat-main-session-')&&call.workspaceItemId==='A'&&JSON.stringify(call.source)===JSON.stringify({kind:'asset',assetId:'source'}));
  report.readbacks.push(structuredClone(saved()));
 await click('主视频');await click('重新绑定来源');await click('VideoSecond');
 report.checks.changedSourceInvalidatesAnnotation=promptValue()===''&&host.querySelectorAll('[data-video-frame-reference]').length===0&&saved().draft.prompt.includes('Retry retained description');
 flushSync(()=>root.render(null));await settle();
 const task={id:'result-exact-42',conversationId:'result-chat',modelConfigId:'saved-result-model',status:'succeeded',createdAt:'2026-09-15T12:00:00.000Z',prompt:'Result',request:{prompt:'Result',ratio:'16:9'},localSaveStatus:'saved',localFileUrl:'/__chat-operation-video'};
 const mainDraft={prompt:'Untouched main composer draft',modelConfigId:'other-model',duration:5,resolution:'720p',outputFormat:'mp4',direction:'forward',aspectRatio:'adaptive',source:{kind:'asset',assetId:'main-draft-source'}};
 localStorage.setItem(chatOperationDraftKey('result-chat','edit'),JSON.stringify(mainDraft));const beforeMainDraft=localStorage.getItem(chatOperationDraftKey('result-chat','edit')),windowIntents=[];let canvasCalls=0;
 const resultSource={kind:'video_task',taskId:task.id};
 slots.set(slotKey('result-chat',resultSource),{revision:1,draft:{...mainDraft,source:resultSource,modelConfigId:'sd25',prompt:'Pinned result edit draft'},materials:[]});
 const openResult=mainApi.openChatMediaWindow;
 Object.assign(window,{videoTool:{...mainApi,openChatMediaWindow:async request=>{windowIntents.push(structuredClone(request));return openResult(request)},saveWorkflow:async()=>{canvasCalls++;throw Error('Chat called Canvas save')},startCanvasNodeGeneration:async()=>{canvasCalls++;throw Error('Chat called Canvas generate')}}});
 const ResultHarness=()=>{const [kind,setKind]=useState('image');const [mode,setMode]=useState('text_only');useChatVideoComposerController({conversationId:'result-chat',modelConfigId:'other-model',setMode,setMediaKind:setKind});return h('div',null,h(VideoTaskMessage,{task,language:'zh',onCopy:async()=>{},onDownload:async()=>{},onCancel:async()=>{},onError:message=>{throw Error(message)}}),h('output',{'data-mode':true},kind+':'+mode),h('div',{className:'dream-composer-dock'},h('textarea',{'data-focus-target':true,defaultValue:mainDraft.prompt})),h(MediaWorkspaceDialog));};
 flushSync(()=>root.render(h(ResultHarness)));await settle();await click('视频更多操作');await click('编辑视频');await new Promise(r=>setTimeout(r,1100));
 report.checks.resultWindowLoadsExact=JSON.stringify(windowIntents[0])===JSON.stringify({workspaceItemId:'result-chat',source:{kind:'video_task',taskId:'result-exact-42'},initialMode:'edit'});
 report.checks.resultKeepsComposerMode=host.querySelector('[data-mode]').textContent==='image:text_only';report.checks.resultUsesSharedHost=document.querySelectorAll('[role=dialog][aria-modal=true]').length===1&&!!document.querySelector('.media-workspace-dialog .video-advanced-editor--embedded')&&JSON.stringify(mediaWorkspace.getSnapshot().session.source)===JSON.stringify(resultSource);
 report.checks.resultKeepsComposerDraft=localStorage.getItem(chatOperationDraftKey('result-chat','edit'))===beforeMainDraft&&host.querySelector('[data-focus-target]').value===mainDraft.prompt&&document.activeElement!==host.querySelector('[data-focus-target]');
 report.checks.resultEditDoesNotGenerate=report.requests.length===2&&canvasCalls===0;
 await click('关闭媒体');
 await click('打开预览');report.checks.resultPreviewLoadsExact=windowIntents.length===2&&JSON.stringify(windowIntents[1])===JSON.stringify({workspaceItemId:'result-chat',source:{kind:'video_task',taskId:'result-exact-42'},initialMode:'preview'})&&mediaWorkspace.getSnapshot().session.mode==='preview'&&document.querySelectorAll('[role=dialog][aria-modal=true]').length===1;
 await click(getCopy('zh').generate.messageStream.mediaViewer.close);
 await click('视频更多操作');await click('延长视频');report.checks.resultExtend=host.querySelector('[data-mode]').textContent==='video:extend'&&readChatOperationDraft('result-chat','extend','').source?.taskId==='result-exact-42'&&windowIntents.length===2;
 report.checks.resultExtendFocus=document.activeElement===host.querySelector('[data-focus-target]');
 const labels=getCopy('zh').generate;let imageChoices;
 const ImageHarness=()=>{const[quality,setQuality]=useState('low');const[format,setFormat]=useState('jpeg');const[count,setCount]=useState(1);imageChoices={quality,format,count};return h(ImageGenerationComposer,{controller:{...c,language:'zh',text:labels,imageSubmitting:false,imageReferences:[],maxReferenceImages:2,replaceImageReferences:()=>{},stageImageReferenceReplacement:()=>{},releaseImageReferences:()=>{},setImagePrompt:()=>{},setImageValidationError:()=>{},handleImageKeyDown:()=>{},imagePromptRef:{current:null},imagePrompt:'Image request',imageModelOptions:[{}],selectImageModel:()=>{},imageModelSelectOptions:[{value:'image-model',label:'Long image model configuration'}],imageModelSelectionValue:'image-model',aspectRatio:'1:1',imageSize:'1024x1024',resolutionTier:'2k',setImageSizing:()=>{},selectedImageModel:{supportedQualities:['low','high'],supportedFormats:['jpeg','png'],supportedSizes:['1024x1024'],defaultSize2k:'1024x1024',maxOutputCount:2,maxReferenceImages:2},setImageQuality:setQuality,imageQuality:quality,setImageOutputFormat:setFormat,imageOutputFormat:format,setImageOutputCount:setCount,imageOutputCount:count,canSubmitImage:true,submitImage:async()=>{},setMediaKind:()=>{}}});};
 flushSync(()=>root.render(h(ImageHarness)));await settle();report.checks.imageSharedLayout=!!host.querySelector('.media-composer .media-composer__textarea')&&host.querySelectorAll('.media-composer__identity button').length===2&&!host.textContent.includes(labels.image.composer.quality);
 flushSync(()=>host.querySelector('.image-parameter-picker__trigger').click());await settle();
 await click('高');await click('PNG');await click('2');report.checks.imageSecondarySelection=imageChoices.quality==='high'&&imageChoices.format==='png'&&imageChoices.count===2;
 const normal={...c,text:labels,selectedVideoCapabilities:cap,videoGenerationMode:'text_only',videoReadinessIssue:undefined,prompt:'Video request',handlePromptChange:()=>{},handleKeyDown:()=>{},handlePaste:()=>{},selectedMedia:[],videoModelSelectionValue:'sd25',selectVideoModel:()=>{},videoModelOptions:[{}],videoRatioOptions:['16:9','adaptive'],ratio:'16:9',resolution:'720p',duration:'5',generateAudio:true,watermark:true,seed:'',returnLastFrame:false,useWebSearch:false,canSubmit:true,submitting:false,submitVideo:async()=>{},setMediaKind:()=>{}};
 for(const mode of ['text_only','first_frame','first_last_frame','reference']){flushSync(()=>root.render(h(VideoGenerationComposer,{controller:{...normal,videoGenerationMode:mode}})));await settle();report.checks['normalLayout_'+mode]=!!host.querySelector('.media-composer .media-composer__textarea')&&host.querySelectorAll('.media-composer__identity button').length===3&&!host.textContent.includes(labels.watermark)&&!host.querySelector('output');}
 await click('生成模式');report.checks.topLevelMediaModes=[...document.querySelectorAll('[role=option]')].map(n=>n.textContent.trim()).join('|')==='图片生成|视频生成|音频生成';await click('视频生成');
 await click('视频操作');report.checks.flatOperationMenu=document.querySelectorAll('.media-composer__option-group').length===0;report.checks.operationOrder=[...document.querySelectorAll('[role=option]')].map(n=>n.textContent.trim()).join('|')==='文生视频|全能参考|首帧参考|尾帧参考|首尾帧参考|视频编辑|视频延长|数字人|对嘴型|动作控制';report.checks.unintegratedReason=[...document.querySelectorAll('[role=option]')].some(n=>n.getAttribute('aria-disabled')==='true'&&n.title==='此操作暂未接入');
 const disabledChoice=[...document.querySelectorAll('[role=option]')].find(n=>n.getAttribute('aria-disabled')==='true');await disabledChoice.click();report.checks.disabledStaysOpen=!!document.querySelector('[role=listbox]');
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();
 window.__renderChatModeScreenshot=async(language,width)=>{
  flushSync(()=>root.render(null));await settle();
  document.documentElement.lang=language;host.style.cssText='width:'+Math.min(width-48,760)+'px;margin:180px auto 0;';
  flushSync(()=>root.render(h(VideoGenerationComposer,{controller:{...normal,language,text:getCopy(language).generate,videoGenerationMode:'text_only'}})));await settle();
  const trigger=host.querySelector('[aria-label="'+(language==='zh'?'视频操作':'Video operation')+'"]');trigger.click();await settle();
 };
 return report;
};
`

const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-chat-operation-ui-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'chat-operation-ui-audit-'))
  const videoFile = join(temporaryDirectory, 'source.mp4')
  const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      ffmpeg,
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=gray:s=640x360:r=12:d=8',
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-n',
        videoFile,
      ],
      { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
    )
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`Chat source fixture failed: ${stderr}`))))
  })
  const sourceVideo = await readFile(videoFile)
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-chat-operation-ui-audit',
        enforce: 'pre',
        handleHotUpdate() { return [] },
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] === '/__chat-operation-video') {
              response.statusCode = 200
              response.setHeader('Content-Type', 'video/mp4')
              response.end(sourceVideo)
              return
            }
            if (request.url?.split('?', 1)[0] !== '/__chat-operation-ui-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__chat-operation-ui-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const screenshotRoot = join(
    appRoot,
    '..',
    '..',
    'output',
    'video-edit-unified-prompt-repair-2026-10-12',
    'chat-shared-host',
    temporaryDirectory.slice(temporaryRoot.length + 1),
  )
  await mkdir(screenshotRoot, { recursive: true })
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.setPath("userData", process.env.HOODMAGIC_CHAT_OPERATION_UI_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: true, width: 1100, height: 850, x: 20, y: 20, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => {
    diagnostics.push(details.message);
    if (details.message.startsWith("CHAT_OPERATION_STEP:")) process.stdout.write(details.message + "\\n");
  });
  await window.loadURL(process.env.HOODMAGIC_CHAT_OPERATION_UI_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runChatModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  await window.webContents.executeJavaScript("window.__annotationScreenshot = name => new Promise(resolve => { window.__annotationScreenshotResolve = resolve; console.info('ANNOTATION_CAPTURE:' + name) }); undefined", true);
  window.webContents.on("console-message", async (details) => {
    if (!details.message.startsWith("ANNOTATION_CAPTURE:")) return;
    const name = details.message.slice("ANNOTATION_CAPTURE:".length);
    await window.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))", true);
    await new Promise(resolve => setTimeout(resolve, 150));
    require('node:fs').writeFileSync(require('node:path').join(process.env.HOODMAGIC_CHAT_SCREENSHOTS, name + '.png'), (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript("window.__annotationScreenshotResolve()", true);
  });
  const step = message => {
    process.stdout.write("CHAT_OPERATION_STEP:" + message + "\\n");
    require('node:fs').appendFileSync(require('node:path').join(process.env.HOODMAGIC_CHAT_SCREENSHOTS, 'stages.log'), message + "\\n");
  };
  step('behavior-start');
  const result = await window.webContents.executeJavaScript("window.__runChatModeAudit()", true);
  step('behavior-complete');
  require('node:fs').writeFileSync(require('node:path').join(process.env.HOODMAGIC_CHAT_SCREENSHOTS, 'result.json'), JSON.stringify(result, null, 2));
  for(const [lang,width,height] of [['zh',1264,780],['en',1440,900],['en',800,600]]) {
    step('screenshot-start:' + lang + ':' + width + 'x' + height);
    window.setContentSize(width,height);
    await window.webContents.executeJavaScript('window.__renderChatModeScreenshot('+JSON.stringify(lang)+','+width+')',true);
    await Promise.race([
      window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))',true),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Screenshot paint timed out: ' + lang + ':' + width + 'x' + height)), 5000)),
    ]);
    await new Promise(resolve=>setTimeout(resolve,600));
    require('node:fs').writeFileSync(require('node:path').join(process.env.HOODMAGIC_CHAT_SCREENSHOTS,'chat-'+lang+'-'+width+'x'+height+'.png'),(await window.webContents.capturePage()).toPNG());
    step('screenshot-complete:' + lang + ':' + width + 'x' + height);
  }
  process.stdout.write("HOODMAGIC_CHAT_OPERATION_UI_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Chat mode audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_CHAT_SCREENSHOTS: screenshotRoot,
          HOODMAGIC_CHAT_OPERATION_UI_AUDIT_URL: `http://127.0.0.1:${address.port}/__chat-operation-ui-audit`,
          HOODMAGIC_CHAT_OPERATION_UI_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Chat mode audit timed out: ${stdout}\n${stderr}`))
      }, 50_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Chat mode audit exited ${String(code)}: ${stdout}\n${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_CHAT_OPERATION_UI_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Chat mode audit result missing: ${output}`)
    console.info(`Chat operation shared Host evidence: ${screenshotRoot}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('keeps Chat operation drafts isolated and saves advanced working copies without generating', async () => {
  const audit = await runBrowserAudit()
  expect(audit.checks).toEqual({
    topLevelMediaModes: true,
    flatOperationMenu: true,
    operationOrder: true,
    unintegratedReason: true,
    disabledStaysOpen: true,
    emptyNoDialog: true,
    emptySendDisabled: true,
    sourceLoaded: true,
    localOnlyEditor: true,
    sharedAssetHost: true,
    frameChipUsesSharedHost: true,
    scopedAssetSourceStable: true,
    noEditCacheDualWrite: true,
    externalEditRangeSaved: true,
    externalEditRangeCleared: true,
    unsavedDescriptionFlushable: true,
    inlineDescriptionPersisted: true,
    sameOperationOnRetry: true,
    saveWaitsForHost: true,
    staleSaveCannotCrossConversation: true,
    saveFailureRetainsEditor: true,
    annotationDraftRestores: true,
    changedSourceInvalidatesAnnotation: true,
    cancelPreserved: true,
    saveNoGenerate: true,
    activeBindingProjectsSavedFrame: true,
    inactiveBindingHidesMaterial: true,
    directOperation: true,
    modeIsolated: true,
    conversationIsolated: true,
    remountRestored: true,
    singleDuration: true,
    extendRequest: true,
    resultWindowLoadsExact: true,
    resultKeepsComposerMode: true,
    resultUsesSharedHost: true,
    resultKeepsComposerDraft: true,
    resultEditDoesNotGenerate: true,
    resultPreviewLoadsExact: true,
    resultExtend: true,
    resultExtendFocus: true,
    imageSharedLayout: true,
    imageSecondarySelection: true,
    normalLayout_text_only: true,
    normalLayout_first_frame: true,
    normalLayout_first_last_frame: true,
    normalLayout_reference: true,
  })
  expect(audit.requests).toHaveLength(2)
}, 60_000)
