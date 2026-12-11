import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('returns to the clicked Canvas preview or editor after async flush disables its opener', async () => {
  const module = `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import '/src/renderer/src/styles/renderer.css';
import {CanvasMediaWindowEntryProvider,useCanvasMediaWindowEntry} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {CanvasMediaViewerPreview} from '/src/renderer/src/components/workflow/CanvasMediaViewerPreview.tsx';
import {MediaWorkspaceDialog} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceDialog.tsx';
import {mediaWorkspace,withMediaWorkspace} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceCoordinator.ts';
import {parseOpenCanvasMediaWindow} from '/src/shared/ipc/canvasMediaWindow.ts';
import {auditBridge,nextPaint,waitForAudit,assertAudit,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const bridge=auditBridge(),checks={},requests=[],callbacks=new Set(),focusEvents=[];
const picture=document.createElement('canvas');picture.width=320;picture.height=240;picture.getContext('2d').fillRect(0,0,320,240);const url=picture.toDataURL();
const model={modelConfigId:'canvas-edit',mediaKind:'image',display:{groupLabel:'Fixture',modelLabel:'Fixture edit'},readiness:'ready',surfaces:{chat:'unavailable',canvas:'ready'},capabilities:{maskedEdit:true,textToImage:true,referenceImage:true,maxReferenceImages:1,supportedSizes:['1024x1024'],supportedQualities:['auto'],supportedFormats:['png'],maxOutputCount:1}};
const workflow={...createPrimaryWorkflow('canvas-focus'),nodes:[{id:'source',type:'image_asset',position:{x:0,y:0},data:{assetId:'source-image',assetUrl:'hoodmagic-image://artifact/source-image',name:'Source',namespace:'hoodmagic',status:'Active'}},{id:'editor',type:'image_generation',position:{x:400,y:0},data:{functionMode:'image_editor',modelConfigId:'canvas-edit',providerProfileId:'',size:'1024x1024',quality:'auto',outputFormat:'png',count:1}}],edges:[]};
let releaseFlush,current,fallback=false,opens=0,flushes=0;
const scoped={readSession:async()=>structuredClone(current),onSessionChanged:cb=>{callbacks.add(cb);return()=>callbacks.delete(cb)},onPlaybackChanged:()=>()=>{},notifyPlayback:async()=>{},listAssets:async()=>[],markDraftChanged:async()=>{},download:async()=>({cancelled:true}),close:async()=>{},setMode:async(id,{mode})=>{current={...current,mode};callbacks.forEach(cb=>cb(structuredClone(current)));return structuredClone(current)}};
const raw={chatMediaSessions:scoped,canvasMediaSessions:scoped,openCanvasMediaWindow:async request=>{requests.push(parseOpenCanvasMediaWindow(request));current={...request,sessionId:'canvas-focus-'+(++opens),kind:'image',title:'Canvas source',mediaUrl:url,mode:request.initialMode,theme:'dark',language:'en',models:[model],originalModelConfigId:model.modelConfigId,availability:'available',workflowRevision:workflow.revision,draftRevision:0,draft:{kind:'image',modelConfigId:model.modelConfigId,prompt:'Saved prompt',size:'1024x1024',quality:'auto',outputFormat:'png'}};return{sessionId:current.sessionId}}};
const adapted=withMediaWorkspace(raw),legacy={openCanvasMediaWindow:raw.openCanvasMediaWindow};window.videoTool=raw;
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
function DirectEntry(){const entry=useCanvasMediaWindowEntry(),[opening,setOpening]=useState(false);return h('button',{id:'direct-editor',disabled:opening,onClick:()=>{setOpening(true);void entry.open({nodeId:'source',source:{kind:'asset',assetId:'source-image'},target:{kind:'existing',nodeId:'editor'}},'edit').finally(()=>setOpening(false))}},'Edit existing image')}
function Harness(){return h(CanvasMediaWindowEntryProvider,{api:fallback?legacy:adapted,workflow,readWorkflow:()=>workflow,flushWorkflow:()=>{flushes++;return new Promise(resolve=>{releaseFlush=()=>resolve(workflow)})},language:'en'},h('div',null,h('div',{style:{position:'relative',width:320,height:240}},h(CanvasMediaViewerPreview,{nodeId:'source',source:{kind:'asset',assetId:'source-image'},locator:{kind:'url',url,source:'local'},mediaType:'image',label:'Source',language:'en',actionLabel:'Open Canvas image preview'},h('img',{src:url,width:320,height:240}))),h(DirectEntry),h('button',{id:'background'},'Background'),h(MediaWorkspaceDialog)))}
const render=()=>flushSync(()=>root.render(h(Harness)));render();
document.addEventListener('focusin',event=>focusEvents.push({id:event.target.id||event.target.className,inert:!!event.target.closest('[inert]')}));
async function click(element){assertAudit(element,'Missing opener');element.scrollIntoView({block:'nearest'});await nextPaint();const box=element.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;await bridge.input({type:'mouseMove',x,y});await nextPaint();assertAudit(element.contains(document.elementFromPoint(x,y)),'Covered opener');await bridge.input({type:'mouseDown',x,y,button:'left'});await bridge.input({type:'mouseUp',x,y,button:'left'});await nextPaint()}
async function escape(){await bridge.input({type:'keyDown',keyCode:'Escape'});await bridge.input({type:'keyUp',keyCode:'Escape'});await nextPaint()}
const check=(id,value)=>{checks[id]=!!value};
runRendererAudit(async()=>{
 for(const mode of ['preview','edit']){
  const opener=mode==='preview'?document.querySelector('[data-media-viewer-trigger=image]'):document.getElementById('direct-editor');releaseFlush=undefined;
  await click(opener);assertAudit(releaseFlush&&opener.disabled,'Click did not enter async flush: '+JSON.stringify({mode,flushes,disabled:opener.disabled,active:document.activeElement?.tagName}));await nextPaint();
  check(mode+'LostBrowserFocusDuringFlush',document.activeElement===document.body);
  releaseFlush();await waitForAudit(()=>document.querySelector(mode==='preview'?'.media-preview':'.image-mask-editor'),'Canvas media mounted');await nextPaint();
  check(mode+'CapturedOriginalOpener',mediaWorkspace.getSnapshot().opener===opener);
  check(mode+'BackgroundInert',!!opener.closest('[inert]'));
  await bridge.capture(mode+'-opened');
  await escape();await waitForAudit(()=>!document.querySelector('.media-workspace-dialog'),'Canvas modal closed');await nextPaint();await nextPaint();
  check(mode+'FocusReturnedToOriginalOpener',document.activeElement===opener&&!opener.disabled&&!opener.closest('[inert]'));
  await bridge.capture(mode+'-closed');
 }
 fallback=true;render();releaseFlush=undefined;const fallbackOpener=document.getElementById('direct-editor');
 await click(fallbackOpener);await waitForAudit(()=>releaseFlush,'legacy flush');releaseFlush();await waitForAudit(()=>!fallbackOpener.disabled,'legacy open completed');
 check('LegacyApiStillReceivesPlainAcknowledgedRequest',requests.length===3&&requests[2].nodeId==='source'&&requests[2].target.nodeId==='editor'&&requests[2].initialMode==='edit'&&!document.querySelector('.media-workspace-dialog'));
 check('NeverFocusedInertBackground',focusEvents.every(event=>!event.inert));
 root.unmount();return{checks,requests,flushes,focusEvents,classification:'real Electron pointer and Escape; synthetic Main bridge',realWindowsIme:'Unrun',nativeWindowsDpi:'Unrun'};
});
`
  const audit = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'canvas-media-entry-focus', module, graphics: 'warp', width: 1266, height: 813, timeoutMs: 90_000,
  })
  expect(Object.entries(audit.result.checks).filter(([, passed]) => !passed)).toEqual([])
}, 120_000)
