import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type Audit = { checks: Record<string, boolean>; submissions: unknown[]; layouts: unknown[] }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const repository = resolve(appRoot, '../..')
const browserModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import '/src/renderer/src/styles/tokens.css';import '/src/renderer/src/styles/base/reset.css';import '/src/renderer/src/styles/base/interaction.css';import '/src/renderer/src/app-design-system.css';
import {MediaWindowApp} from '/src/renderer/src/features/mediaWindow/MediaWindowApp.tsx';
import {activeVideoAnnotationPromptBindings,getVideoModelInputRules} from '@hoodmagic/video-core';
import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {parseVideoPromptMaterialMentionSegments} from '/src/renderer/src/components/workflow/videoPromptMaterialMentionModel.ts';
const clone=value=>JSON.parse(JSON.stringify(value));
window.__mediaWindowAudit=async()=>{
 const report={checks:{},submissions:[],layouts:[]}, calls={captures:[],annotations:[],targetAttempts:[],saves:[],downloads:0,close:0,dirty:[],playback:[]},frames=new Map();window.__mediaWindowReport=report;
 Object.defineProperty(window,'videoTool',{configurable:true,get(){throw Error('The full VideoToolApi must never be accessed')}});
 const model={modelConfigId:'edit-model',mediaKind:'video',display:{groupLabel:'Original provider',modelLabel:'Reviewed editing model'},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{operations:{edit:'ready'},annotationEditing:true,outputFormats:['mp4','mov'],inputRules:getVideoModelInputRules('doubao-seedance-2-5-260628'),supportedResolutions:['720p','1080p'],supportedRatios:['adaptive','16:9','9:16'],durationMin:4,durationMax:30,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:false,supportsLastFrame:false,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true}};
 const source={kind:'video_task',taskId:'original-task'};
 const base={sessionId:'session-A',workspaceItemId:'original-chat',source,primarySource:source,kind:'video',title:'Original portrait video',mediaUrl:'/__media-window-test-video',width:160,height:288,durationSeconds:3,mode:'preview',theme:'dark',language:'en',models:[],originalModelConfigId:'unavailable-model',availability:'available',submission:{status:'idle'}};
 let session=clone(base), changed, playbackChanged, subscribed=0, removed=0, savedSubmission, annotationDocument, cancelDownload=true, failDraftSave=false, failTargetSave=false, failAnnotationLoad=false, publishAccepted=true, pendingDownload;
 const referenceLibrary=[],importedReference={id:'fresh-imported-image',name:'Fresh imported reference',assetType:'Image',status:'Active',libraryKind:'local',assetUrl:'hoodmagic-image://artifact/fresh-imported-image',width:160,height:288};
 const preview=document.createElement('canvas');preview.width=160;preview.height=288;const painter=preview.getContext('2d');painter.fillStyle='#527484';painter.fillRect(0,0,160,288);painter.fillStyle='#f7d3a0';painter.fillRect(32,60,60,80);const frameImage=preview.toDataURL();
 const publish=()=>changed?.(clone(session));
 const api={
  readSession:async()=>clone(session),setMode:async({mode})=>{session.mode=mode;publish();return clone(session)},
  onSessionChanged:callback=>{changed=callback;subscribed++;return()=>{changed=undefined;removed++}},
  onPlaybackChanged:callback=>{playbackChanged=callback;subscribed++;return()=>{playbackChanged=undefined;removed++}},
  markDraftChanged:async value=>{calls.dirty.push(value.dirty)},
  listAssets:async()=>clone(referenceLibrary),importVideoDocument:async()=>({cancelled:true}),
  importLocalAssets:async request=>{if(request.assetType!=='Image'||request.allowMultiple!==false)throw Error('Wrong narrow import request');referenceLibrary.push(clone(importedReference));return{cancelled:false,items:[clone(importedReference)]}},
  notifyPlayback:async value=>{calls.playback.push(value)},
  close:async()=>{calls.close++},
  download:async()=>{calls.downloads++;return pendingDownload?await pendingDownload:{cancelled:cancelDownload}},
  saveDraft:async({draft})=>{if(failDraftSave)throw Error('Synthetic host save failure');calls.saves.push(clone(draft));session.draft=clone(draft);session.savedDraftSourceChanged=false;session.draftMatchesSubmission=JSON.stringify(draft)===JSON.stringify(savedSubmission);publish();return clone(session)},
  submit:async request=>{report.submissions.push({...clone(request),ownerWorkspaceItemId:session.workspaceItemId});await new Promise(r=>setTimeout(r,60));savedSubmission=clone(request.draft);session.draftMatchesSubmission=true;session.submission={status:'accepted',taskId:'edited-task-'+report.submissions.length};if(publishAccepted)publish();return clone(session.submission)},
  captureVideoAnnotationFrame:async request=>{calls.captures.push(clone(request));const frame={id:'frame-'+calls.captures.length,sourceRevision:'original-revision',timestamp:request.timestamp,requestedTimestamp:request.timestamp,width:160,height:288,durationSeconds:3,previewUrl:frameImage};frames.set(frame.id,frame);return frame},
  loadVideoAnnotationDocument:async()=>{if(failAnnotationLoad)throw Error('Synthetic Main rejection of stale annotation revision');return clone(annotationDocument)},
  saveVideoAnnotationDocument:async()=>{throw Error('Native windows must save through their pinned target')},
  saveVideoAnnotationTarget:async request=>{calls.targetAttempts.push(clone(request));if(failTargetSave)throw Error('Synthetic private target save failure');if(typeof request.prompt!=='string'||request.annotationPrompt?.schemaVersion!==1)throw Error('Missing unified prompt snapshot');calls.annotations.push(clone(request.annotation));const reference={id:'doc',version:calls.annotations.length,sourceRevision:'original-revision'};annotationDocument={schemaVersion:2,reference,source,keyframes:request.annotation.keyframes.map(item=>({entryId:item.entryId,description:item.description??'',frame:frames.get(item.frameId),objects:item.objects}))};session.draft={kind:'video',operationDraft:{source,modelConfigId:'',duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',...session.draft?.operationDraft,prompt:request.prompt,annotationPrompt:clone(request.annotationPrompt),annotationDocument:reference}};session.draftRevision=(session.draftRevision??0)+1;session.savedDraftSourceChanged=false;publish();return{operationId:request.operationId,document:reference,materials:[],targetRevision:session.draftRevision,prompt:request.prompt,annotationPrompt:clone(request.annotationPrompt)}}
 };
 const host=document.createElement('div');host.style.height='100%';document.body.append(host);const root=createRoot(host);let key=0;
 const settle=()=>new Promise(r=>setTimeout(r,80));
 const settledSubmission=async()=>{for(let i=0;i<50;i++){if(!document.body.textContent.includes('Creating task…'))return;await settle()}throw Error('Submission did not settle')};
 const render=async()=>{flushSync(()=>root.render(h(MediaWindowApp,{key:key++,api})));await settle()};
 const button=label=>[...document.querySelectorAll('button')].find(el=>el.getAttribute('aria-label')===label||el.textContent.trim()===label);
 const nativeClick=async el=>{if(!el)throw Error('Missing control');if(el.disabled)throw Error('Disabled control '+el.textContent);el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const hit=document.elementFromPoint(x,y);if(!el.contains(hit))throw Error('Control covered '+el.textContent);await window.mediaAuditPointer([{type:'mouseDown',button:'left',clickCount:1,x,y},{type:'mouseUp',button:'left',clickCount:1,x,y}]);await settle()};
 const click=label=>{const el=button(label);if(!el)throw Error('Missing control '+label);return nativeClick(el)};
 const prompt=()=>host.querySelector('.unified-video-prompt-editor__body');
 const promptValue=()=>serializePromptMentionEditor(prompt());
 const promptText=()=>parseVideoPromptMaterialMentionSegments(promptValue()).filter(segment=>segment.type==='text').map(segment=>segment.text).join('');
 const write=async value=>{const field=prompt()??document.querySelector('textarea');if(!field)throw Error('Prompt missing');field.focus();if(field instanceof HTMLTextAreaElement)field.select();else{const range=document.createRange(),tail=field.lastChild;if(tail?.nodeType===Node.TEXT_NODE)range.selectNodeContents(tail);else{range.selectNodeContents(field);range.collapse(false)}getSelection().removeAllRanges();getSelection().addRange(range)}await window.mediaAuditText(value);await settle()};
 const escape=async()=>{await window.mediaAuditKey('Escape');await settle()};
 const gesture=async(selector)=>{const el=document.querySelector(selector),r=el.getBoundingClientRect(),sx=r.left+r.width*.2,sy=r.top+r.height*.25,ex=r.left+r.width*.6,ey=r.top+r.height*.55;await window.mediaAuditPointer([{type:'mouseMove',x:sx,y:sy},{type:'mouseDown',button:'left',clickCount:1,x:sx,y:sy},...Array.from({length:6},(_,i)=>({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:sx+(ex-sx)*(i+1)/6,y:sy+(ey-sy)*(i+1)/6})),{type:'mouseUp',button:'left',clickCount:1,x:ex,y:ey}]);await settle()};
 const selectionExtent=()=>{const canvas=document.querySelector('.image-mask-editor__canvas'),pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let minX=canvas.width,minY=canvas.height,maxX=0,maxY=0;for(let index=3;index<pixels.length;index+=4){if(pixels[index]>0){const point=(index-3)/4,x=point%canvas.width,y=Math.floor(point/canvas.width);minX=Math.min(x,minX);minY=Math.min(y,minY);maxX=Math.max(x,maxX);maxY=Math.max(y,maxY)}}return{width:(maxX-minX)/canvas.width,height:(maxY-minY)/canvas.height}};
 const feedbackText=()=>document.querySelector('.media-preview__status,.media-window__feedback')?.textContent??'';
 try{
  await render();report.checks.previewWithoutModel=!!button('Download video')&&document.querySelector('video')?.controls===true;
  report.checks.noHint=!document.querySelector('.media-viewer__hint');
  await click('Download video');report.checks.cancelNotFailure=!document.querySelector('[role=alert]')&&document.body.textContent.includes('Save cancelled');
  session.language='zh';session.theme='light';publish();await settle();report.checks.cancelFeedbackRelocalized=feedbackText().includes('已取消保存。')&&!feedbackText().includes('Save cancelled')&&document.documentElement.lang==='zh-CN'&&document.documentElement.dataset.theme==='light';await window.mediaAuditScreenshot('preview-cancel-feedback-zh');
  session.language='en';session.theme='dark';publish();await settle();report.checks.cancelFeedbackSwitchBack=feedbackText().includes('Save cancelled.')&&!feedbackText().includes('已取消保存');
  cancelDownload=false;await click('Download video');report.checks.explicitDownload=calls.downloads===2&&document.body.textContent.includes('Original saved');
  session.language='zh';publish();await settle();report.checks.savedFeedbackRelocalized=feedbackText().includes('原件已保存。')&&!feedbackText().includes('Original saved');session.language='en';publish();await settle();
  let finishDownload;pendingDownload=new Promise(resolve=>{finishDownload=resolve});await click('Download video');session.language='zh';publish();await settle();finishDownload({cancelled:true});await settle();pendingDownload=undefined;report.checks.lateDownloadUsesCurrentLanguage=feedbackText().includes('已取消保存。')&&!feedbackText().includes('Save cancelled');await window.mediaAuditScreenshot('preview-late-cancel-feedback-zh');
  session.language='en';publish();await settle();let failDownload;pendingDownload=new Promise((_,reject)=>{failDownload=reject});await click('Download video');session.language='zh';publish();await settle();failDownload(Error('Synthetic private download failure'));await settle();pendingDownload=undefined;report.checks.downloadErrorRelocalized=feedbackText().includes('下载或本地保存恢复失败')&&!feedbackText().includes('Download or local-save recovery failed')&&!feedbackText().includes('Synthetic private');session.language='en';publish();await settle();report.checks.downloadErrorSwitchBack=feedbackText().includes('Download or local-save recovery failed')&&!feedbackText().includes('下载或本地保存恢复失败');await click('Download video');
  await click('Edit video');report.checks.embeddedEditor=!document.querySelector('[aria-modal=true]')&&!!document.querySelector('.video-advanced-editor--embedded');
  report.checks.localSaveOnly=!!button('Save')&&button('Save').disabled&&!button('Generate')&&!button('Editing model')&&!button('Add extra material')&&!!prompt()&&promptValue()===''&&host.querySelectorAll('[contenteditable="true"]').length===1&&!host.querySelector('textarea')&&!host.querySelector('[data-annotation-description]')&&!!button('Video actions');
  report.checks.noModelRequired=session.models.length===0&&!button('Rectangle').disabled&&!host.querySelector('[data-field=prompt]');
  const pristineVideo=host.querySelector('video');for(let frameWait=0;frameWait<80&&pristineVideo.readyState<3;frameWait++)await settle();await pristineVideo.play();await new Promise(resolve=>setTimeout(resolve,350));pristineVideo.pause();await settle();
  await window.mediaAuditScreenshot('chat-video-local-editor');
  await click('Rectangle');await gesture('.video-annotation-canvas');
  report.checks.annotationSource=calls.captures.length===1&&JSON.stringify(calls.captures[0].source)===JSON.stringify(source);
  report.checks.annotationDrawn=!!document.querySelector('[data-annotation-id] rect')&&!!button('Add to input')&&calls.annotations.length===0;
  await click('Add to input');await write('Replace the sky in this frame with warm sunset');
  const authored=promptValue(),promptHost=prompt(),objects=host.querySelectorAll('[data-annotation-id]').length,closedBeforeSave=calls.close;
  failTargetSave=true;await click('Save');
  report.checks.targetFailureKeepsContent=calls.targetAttempts.length===1&&calls.annotations.length===0&&calls.close===closedBeforeSave&&calls.dirty.at(-1)===true&&prompt()===promptHost&&promptValue()===authored&&host.querySelectorAll('[data-annotation-id]').length===objects&&!!host.querySelector('[role=alert]')&&!host.textContent.includes('Synthetic private');
  failTargetSave=false;await click('Save');
  report.checks.noModelTargetSave=calls.annotations.length===1&&calls.targetAttempts.at(-1).prompt===authored&&session.draft.operationDraft.prompt===authored&&activeVideoAnnotationPromptBindings(authored,session.draft.operationDraft.annotationPrompt).length===1&&session.draft.operationDraft.annotationPrompt.bindings[0].frameId===calls.annotations[0].keyframes[0].frameId&&!Object.hasOwn(calls.annotations[0].keyframes[0],'description')&&calls.annotations[0].keyframes[0].objects.length===1&&calls.saves.length===0&&report.submissions.length===0&&calls.close===closedBeforeSave+1&&calls.dirty.at(-1)===false;
  report.checks.retryKeepsOperation=JSON.stringify(calls.targetAttempts[0])===JSON.stringify(calls.targetAttempts[1])&&!!calls.targetAttempts[0].operationId&&calls.targetAttempts[0].expectedAnnotationDocument===undefined;
  await render();report.checks.reopenedAnnotations=promptValue()===authored&&prompt().querySelectorAll('[data-video-frame-reference]').length===1&&!!host.querySelector('.video-annotation-session-input__stack svg')&&!host.querySelector('.video-annotation-canvas')&&annotationDocument.keyframes[0].objects.length===1&&session.draft.operationDraft.annotationDocument.version===1&&!button('Generate');
  await write('Second saved continuous prompt');const secondPrompt=promptValue(),save=button('Save');save.click();save.click();await new Promise(r=>setTimeout(r,200));
  report.checks.repeatedSaveExactlyOnce=calls.annotations.length===2&&calls.targetAttempts.length===3&&calls.targetAttempts[2].expectedAnnotationDocument.version===1&&calls.targetAttempts[2].annotation.previous.version===1&&calls.targetAttempts[2].expectedPrompt===authored&&calls.targetAttempts[2].prompt===secondPrompt&&promptText()==='Second saved continuous prompt'&&activeVideoAnnotationPromptBindings(secondPrompt,calls.targetAttempts[2].annotationPrompt).length===1&&session.draft.operationDraft.prompt===secondPrompt&&calls.saves.length===0&&report.submissions.length===0;
  session.submission={status:'acceptance_unknown',taskId:'legacy-uncertain-task'};session.savedDraftSourceChanged=true;publish();await settle();
  report.checks.legacyUnknownStatusPreserved=document.body.textContent.includes('Acceptance unknown')&&document.body.textContent.includes('Your previous draft is preserved')&&!button('Generate')&&report.submissions.length===0;
  session.theme='light';session.language='zh';publish();await settle();report.checks.environmentSync=document.documentElement.dataset.theme==='light'&&document.documentElement.lang==='zh-CN'&&!!button('保存')&&!!button('视频操作');
  report.checks.responsive=true;report.checks.requestedViewports=true;
  for(const surface of [{width:1264,height:781,zoom:1,name:'video-edit-1264-light-zh'},{width:1536,height:864,zoom:1,name:'video-edit-1536'},{width:1920,height:1080,zoom:1,name:'video-edit-1920'},{width:1264,height:781,zoom:1.25,name:'video-edit-125'},{width:1264,height:781,zoom:1.5,name:'video-edit-150'}]){
   await window.mediaAuditSurface(surface);await settle();const el=button('保存');el.scrollIntoView({block:'nearest'});const r=el.getBoundingClientRect();report.layouts.push({surface,viewport:[innerWidth,innerHeight],save:r.toJSON()});const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);report.checks.responsive&&=r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&el.contains(hit);report.checks.requestedViewports&&=Math.abs(innerWidth-surface.width/surface.zoom)<2&&Math.abs(innerHeight-surface.height/surface.zoom)<2;await window.mediaAuditScreenshot(surface.name);
  }
  session.language='en';failAnnotationLoad=true;const staleDraft=JSON.stringify(session.draft),annotationCount=calls.annotations.length;await render();
  report.checks.staleAnnotationsNotAutoReplaced=JSON.stringify(session.draft)===staleDraft&&calls.annotations.length===annotationCount&&calls.saves.length===0&&button('Save').disabled&&host.textContent.includes('Existing records are preserved');
  await window.mediaAuditScreenshot('video-source-changed');failAnnotationLoad=false;
  await window.mediaAuditSurface({width:900,height:720,zoom:1,name:'image'});root.unmount();await settle();report.checks.subscriptionsCleaned=subscribed===removed;
  const newRoot=createRoot(host);session={...clone(base),sessionId:'image-session',source:{kind:'image_artifact',artifactId:'second-image'},primarySource:undefined,kind:'image',title:'Selected second image',mediaUrl:frameImage,models:[{modelConfigId:'image-edit',mediaKind:'image',display:{groupLabel:'Original image provider',modelLabel:'Image edit'},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{maskedEdit:true,textToImage:true,referenceImage:true,maxReferenceImages:1,supportedSizes:['auto'],supportedQualities:['auto'],supportedFormats:['png'],maxOutputCount:1}}],originalModelConfigId:'image-edit'};flushSync(()=>newRoot.render(h(MediaWindowApp,{api})));await settle();
  await click('Zoom in');report.checks.imageZoom=document.querySelector('.media-preview__heading output').textContent==='125%';await gesture('.media-preview__stage');report.checks.imagePan=document.querySelector('.media-preview__image').style.transform.includes('125')===false&& !document.querySelector('.media-preview__image').style.transform.includes('translate3d(0px, 0px');
  const stage=document.querySelector('.media-preview__stage'),r=stage.getBoundingClientRect();await window.mediaAuditPointer([{type:'mouseDown',button:'left',clickCount:2,x:r.left+r.width/2,y:r.top+r.height/2},{type:'mouseUp',button:'left',clickCount:2,x:r.left+r.width/2,y:r.top+r.height/2}]);await settle();report.checks.imageDoubleReset=document.querySelector('.media-preview__heading output').textContent==='100%';
  const closes=calls.close;stage.dispatchEvent(new MouseEvent('click',{bubbles:true}));report.checks.blankStageDoesNotClose=calls.close===closes;await window.mediaAuditScreenshot('image-preview');
  await click('Edit image');await write('Change the selected area');await click('Paint');await gesture('.image-mask-editor__canvas');const extent=selectionExtent();report.checks.imageContinuousStroke=extent.width>.3&&extent.height>.2;
  await click('Save draft');report.checks.imageSaveMask=calls.saves.at(-1).kind==='image'&&calls.saves.at(-1).mask.mimeType==='image/png'&&calls.saves.at(-1).mask.base64.length>10;await window.mediaAuditScreenshot('image-edit');
  await click('Generate');await settledSubmission();report.checks.imageAcceptedUnchangedDisabled=report.submissions.length===1&&report.submissions.at(-1).draft.kind==='image'&&report.submissions.at(-1).draft.mask.base64.length>10&&button('Generate').disabled;
  await write('A new image revision');report.checks.imageAcceptedCanEdit=!button('Generate').disabled;await click('Save draft');newRoot.unmount();await settle();const restoredRoot=createRoot(host);flushSync(()=>restoredRoot.render(h(MediaWindowApp,{api})));await settle();const restoredExtent=selectionExtent();report.checks.imageRestoredMask=restoredExtent.width>.3&&restoredExtent.height>.2&&document.querySelector('textarea').value==='A new image revision'&&!button('Generate').disabled;
  await click('Clear mask');await click('Save draft');report.checks.imageClearMaskExplicit=session.draft.mask===undefined&&report.submissions.length===1;restoredRoot.unmount();delete window.videoTool;return report;
 }catch(error){await window.mediaAuditScreenshot('failure');throw error}finally{host.remove()}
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
    'updated-chat-host',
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

it('uses the narrow bridge in Electron, saves local video annotations and preserves explicit image generation', async () => {
  const audit = await runAudit()
  if ('error' in audit) throw Error(JSON.stringify(audit))
  expect(
    Object.entries(audit.checks).filter(([, passed]) => !passed),
    JSON.stringify(audit),
  ).toEqual([])
  expect(audit.submissions).toHaveLength(1)
  expect(audit.layouts).toHaveLength(5)
}, 90_000)
