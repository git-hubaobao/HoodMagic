import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))

describe('three media → common Canvas transfer in the complete Electron App', () => {
  it('routes a completed second image from a running task, exact video and browsed historical audio through one overlay without navigation or draft replacement', async () => {
    const parent = join(projectRoot, 'tmp', 'canvas-transfer-ui')
    await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'media-'))
    const videoPath = join(directory, 'source.mp4')
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const made = spawnSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=steelblue:s=640x360:r=12',
      '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath,
    ], { windowsHide: true })
    if (made.status !== 0) throw new Error(`Local video fixture creation failed: ${made.stderr.toString()}`)
    const src = `/@fs/${videoPath.replaceAll('\\', '/')}`
    const module = `
import {createElement as h,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';
import {fixtureApi,fixtureSession,fixtureSettings,fixtureTasks,fixtureArtifacts,fixtureAudioMessages,fixtureWorkflow} from '/src/renderer/src/uiOptimizationFixtures.ts';
import {realClick,reveal,key} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import {auditBridge,auditCheckpoint as checkpoint,assertAudit as check,waitForAudit as wait,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
const clone=value=>structuredClone(value),calls=[],listeners=new Set(),receipts=new Map(),legacyCalls=[],navigations=[],audioActions=[];
fixtureSettings.interfaceLanguage='en';fixtureSettings.appearanceTheme='dark';
const image=clone(fixtureTasks[0]);image.request.count=4;image.result={artifactIds:['ui-image-0','ui-image-1','ui-image-2','ui-image-3'],failedOutputCount:0};
image.status='running';
const images=[0,1,2,3].map(index=>({...clone(fixtureArtifacts[index%3]),id:'ui-image-'+index,outputId:'output-'+index,taskId:image.id,outputIndex:index,fileUrl:'hoodmagic-image://artifact/ui-image-'+index}));
const video={id:'exact-video-task',conversationId:'ui-chat',origin:{kind:'quick_generate',conversationId:'ui-chat'},provider:'hoodmagic',model:'Historical video model',status:'succeeded',prompt:'Accepted video prompt',request:{prompt:'Accepted video prompt',mode:'text_only',ratio:'16:9',resolution:'720p',duration:5,content:[]},localFileUrl:${JSON.stringify(src)},localSaveStatus:'succeeded',createdAt:'2026-10-01T10:01:00.000Z',updatedAt:'2026-10-01T10:01:00.000Z'};
const audio=clone(fixtureAudioMessages[0]),old=audio.generation.runs[0],oldArtifact=audio.generation.artifacts[0];
old.id='historical-audio-run-A';old.submissionSequence=1;old.inputSnapshot={prompt:'Accepted historical audio A',creation:{lyrics:'Historical lyrics A'},parameterState:{values:{speed:0.9}}};
oldArtifact.runId=old.id;old.artifactIds=[oldArtifact.id];
const latest={...clone(old),id:'latest-audio-run-B',submissionSequence:2,inputSnapshot:{prompt:'Latest audio B'},artifactIds:['ui-audio-1']},latestArtifact={...clone(oldArtifact),id:'ui-audio-1',runId:latest.id,locator:{kind:'controlled_local',url:'hoodmagic-media://artifact/ui-audio-1'},outputIndex:0};
audio.message.firstRunId=old.id;audio.message.latestRunId=latest.id;audio.message.attemptCount=2;audio.message.prompt='Latest audio B';audio.generation.runs=[latest,old];audio.generation.artifacts=[latestArtifact,oldArtifact];audio.generation.activeArtifact=latestArtifact;audio.generation.selection={...audio.generation.selection,runId:latest.id,artifactId:latestArtifact.id};
const initial=JSON.stringify({image,audio,workflow:fixtureWorkflow});
const entries=[{kind:'image',id:image.id,createdAt:image.createdAt},{kind:'video',id:video.id,createdAt:video.createdAt},{kind:'audio',id:audio.message.id,createdAt:audio.message.createdAt}];
const api=new Proxy(fixtureApi,{get(target,name){
 if(name==='listChatTimeline')return async query=>({workspaceItemId:query.workspaceItemId,items:entries,total:entries.length,hasMore:false});
 if(name==='listImageTasks')return async()=>clone([image]);if(name==='listImageArtifacts')return async()=>clone(images);
 if(name==='listVideoTasks')return async()=>clone([video]);if(name==='getChatAudioMessage')return async()=>clone(audio);
 if(name==='listChatResultCanvasTargets')return async()=>[{workspaceItemId:'ui-canvas',workflowId:fixtureWorkflow.id,title:'Target Canvas',folderTitle:'Test folder',graphRevision:1}];
 if(name==='onChatResultCanvasTransferred')return fn=>{listeners.add(fn);return()=>listeners.delete(fn);};
 if(name==='getChatResultCanvasTransferReceipt')return async id=>receipts.get(id);
 if(name==='addChatResultToCanvas')return async request=>{calls.push(clone(request));const receipt={operationId:request.operationId,state:'published',targetWorkspaceItemId:'ui-canvas',targetTitle:'Target Canvas',workflowId:fixtureWorkflow.id,nodeId:'permanent-node-'+calls.length,runId:'V1-run-'+calls.length,artifactId:'V1-artifact-'+calls.length,graphRevision:2};receipts.set(request.operationId,receipt);for(const listener of listeners)listener({receipt,beforeWorkflow:clone(fixtureWorkflow),workflow:clone(fixtureWorkflow)});return receipt;};
 if(name==='setActiveWorkspaceItem')return async id=>{navigations.push(id);return target[name](id);};
 if(['createWorkspaceItem','applyCanvasCommand','saveWorkflow','addChatAudioArtifactToCanvas'].includes(name))return async()=>{legacyCalls.push(name);throw new Error('Legacy publication must not be used');};
 if(['submitChatAudio','retryChatAudio','pinChatAudioArtifact','resumeChatAudioSelection'].includes(name))return async()=>{audioActions.push(name);throw new Error('Transfer must not alter Chat audio or generate');};
 return target[name];
}});
Object.assign(window,{videoTool:api});const host=document.createElement('div');host.id='root';document.body.append(host);const root=createRoot(host);
const dialog=()=>document.querySelector('.canvas-transfer-dialog'),notice=()=>document.querySelector('.canvas-transfer-notice');
const show=async element=>{await reveal(document.querySelector('.dream-message-area'),element);element.scrollIntoView({block:'center',inline:'nearest'});element.focus();await paint();};
const menuAction=async(trigger,label)=>{await show(trigger);await realClick(trigger);const menu=await wait(()=>document.getElementById(trigger.getAttribute('aria-controls')),'result action menu');await realClick(button(label,menu));};
const submit=async(kind,trigger)=>{
 checkpoint(kind+' first menu begin');
 await menuAction(trigger,'Add to Canvas');await wait(()=>dialog()?.querySelector('button[aria-label="Target Canvas"]'),'common '+kind+' dialog');
 checkpoint(kind+' first dialog ready');
 check(!document.querySelector('.canvas-target-picker,.chat-audio-action-dialog'),'A media-specific target picker is still used');check(!dialog().textContent.includes('Captured revision')&&!dialog().textContent.includes('Adds a result copy'),'Audio internal Canvas hint remains');
 check(navigations.length===0&&fixtureSession.activeWorkspaceItem.id==='ui-chat','Dialog opening navigated');const prior=calls.length;
 await realClick(button('Cancel',dialog()));await wait(()=>!dialog(),'cancel '+kind);check(document.activeElement===trigger,'Cancel did not return to '+kind+' result menu');check(calls.length===prior,'Cancel published '+kind);
 checkpoint(kind+' cancellation complete');
 await menuAction(trigger,'Add to Canvas');await wait(()=>dialog()?.querySelector('button[aria-label="Target Canvas"]'),'reopened '+kind);await auditBridge().capture('fullapp-'+kind+'-canvas-transfer');
 checkpoint(kind+' reopened dialog captured');
 await realClick(button('Add to Canvas',dialog()));await wait(()=>notice()?.textContent.includes('Added to'),'published '+kind);
 check(!dialog()&&document.querySelector('.dream-message-area')&&fixtureSession.activeWorkspaceItem.id==='ui-chat'&&navigations.length===0,'Success did not remain in original Chat');
 check(button('Open Canvas',notice()),'No explicit Open Canvas action');await realClick(button('Close',notice()));
};
runRendererAudit(async()=>{
 await wait(()=>document.visibilityState==='visible','owned transfer audit page activation');checkpoint('App mount');flushSync(()=>root.render(h(StrictMode,null,h(App))));await wait(()=>document.querySelectorAll('[data-compact-message]').length===3,'mixed production timeline');checkpoint('mixed timeline ready');await paint();checkpoint('mixed timeline painted');
 const composer=document.querySelector('.dream-composer-card textarea');check(composer,'Original Chat composer missing');await setValue(composer,'Untouched composer draft C');
 const imageCard=document.querySelector('[data-compact-message="image"]');check(imageCard.querySelectorAll('figure').length===4,'Four image results not rendered');
 const second=imageCard.querySelectorAll('figure')[1];await submit('image',button('More image actions',second));
 await submit('video',button('More video actions',document.querySelector('[data-compact-message="video"]')));
 const card=document.querySelector('[data-compact-message="audio"]');await menuAction(button('More message actions',card),'Switch version');
 const panel=await wait(()=>document.querySelector('.chat-audio-message-panel'),'audio version panel');await setValue(button('Versions',panel),'historical-audio-run-A');await key('Escape');await realClick(button('Close',panel));
 check(card.querySelector('[data-audio-artifact-id="ui-audio-0"]'),'Historical A is not the browsed original');await submit('audio',button('More audio actions',card));
 check(composer.value==='Untouched composer draft C','Adding changed composer draft C');check(JSON.stringify({image,audio,workflow:fixtureWorkflow})===initial,'UI transfer rewrote a historical task, latest audio B, selection, or graph');
 const expectedSources=[
  {kind:'image_artifact',workspaceItemId:'ui-chat',taskId:image.id,artifactId:'ui-image-1'},
  {kind:'video_task',workspaceItemId:'ui-chat',taskId:video.id},
  {kind:'generation_artifact',workspaceItemId:'ui-chat',messageId:audio.message.id,runId:old.id,artifactId:'ui-audio-0'}
 ];check(calls.length===expectedSources.length&&expectedSources.every((expected,index)=>Object.keys(calls[index].source).length===Object.keys(expected).length&&Object.entries(expected).every(([key,value])=>calls[index].source[key]===value)),'Production prop routing lost exact media identity: '+JSON.stringify(calls.map(call=>call.source)));
 check(calls.every(call=>Object.keys(call).sort().join(',')==='operationId,source,target'&&call.target.expectedGraphRevision===1),'IPC includes display/recipe data or lacks list revision');
 check(new Set(calls.map(call=>call.operationId)).size===3,'Explicit independent additions share one operation');
 check(legacyCalls.length===0&&audioActions.length===0&&navigations.length===0,'Legacy insertion, pre-success navigation or supplier action occurred');
 flushSync(()=>root.unmount());await paint();check(listeners.size===0,'App transfer subscription leaked');
 return{calls,legacyCalls,audioActions,navigations,providerCalls:0,evidence:'Complete production App and real Electron interactions; synthetic Main publication/receipts, not end-to-end persistence or supplier validation'};
});
`
    const { result } = await runElectronRendererAudit<{
      calls: Array<{ source: { kind: string; artifactId?: string; runId?: string } }>
      legacyCalls: string[]; audioActions: string[]; navigations: string[]; providerCalls: number
    // Isolate page activation, not DOM focus or business state. The native
    // pointer hits, exact identity checks and all three screenshots remain.
    }>({ label: 'chat-result-canvas-fullapp', module, width: 1264, height: 781, graphics: 'warp', focusIsolation: true, evidenceDirectory: 'ui-optimization', timeoutMs: 100_000 })
    expect(result.calls).toHaveLength(3)
    expect(result.calls[0]?.source.artifactId).toBe('ui-image-1')
    expect(result.calls[2]?.source.runId).toBe('historical-audio-run-A')
    expect(result.legacyCalls).toEqual([])
    expect(result.audioActions).toEqual([])
    expect(result.navigations).toEqual([])
    expect(result.providerCalls).toBe(0)
  }, 110_000)
})
