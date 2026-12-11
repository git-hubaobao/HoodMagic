import { spawnSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ChatVideoOperationComposer} from '/src/renderer/src/views/generation/ChatVideoOperationComposer.tsx';
import {chatOperationDraftKey,readChatOperationDraft} from '/src/renderer/src/views/generation/ChatVideoComposerController.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit,waitForAudit as wait,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='margin:80px auto;max-width:760px';document.body.append(host);const root=createRoot(host);
const cap={operations:{edit:'ready',extend:'ready'},outputFormats:['mp4'],supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:30,allowSmartDuration:true,inputRules:{imageMax:3,videoMax:2,editDurationFollowsSource:true}};
const asset={id:'local-video',name:'Primary video',assetType:'Video',status:'Active',assetUrl:'asset://local-video',url:''};
const report={checks:{},requests:[],imports:[],keyboard:[]};let workspace='source-A',operation='edit',resolveImport,rejectImport;
const sourceDrafts=new Map(),sourceActives=new Map();
const api={readChatVideoOperationDraft:async({workspaceItemId,source})=>sourceDrafts.get(workspaceItemId+JSON.stringify(source??sourceActives.get(workspaceItemId)))??{revision:0,materials:[]},
writeChatVideoOperationDraft:async request=>{const key=request.workspaceItemId+JSON.stringify(request.source),previous=sourceDrafts.get(key);if(request.expectedRevision!==(previous?.revision??0))throw Error('fixture revision conflict');const snapshot={revision:(previous?.revision??0)+1,draft:structuredClone(request.draft),materials:[]};sourceDrafts.set(key,snapshot);sourceActives.set(request.workspaceItemId,request.source);return structuredClone(snapshot)},
onChatVideoOperationDraftChanged:()=>()=>{},listAssets:async()=>({items:[asset]}),importLocalAssets:request=>{report.imports.push(request);return new Promise((resolve,reject)=>{resolveImport=resolve;rejectImport=reject})},createVideoTask:async request=>report.requests.push(request)};
const base={language:'en',assets:[asset],tasks:[],videoModelConfigId:'model',runtimeVideoModels:[{model:{modelConfigId:'model',mediaKind:'video',readiness:'ready',capabilities:cap}}],videoModelSelectOptions:[{value:'model',label:'Fixture model'}],setVideoGenerationMode:()=>{},setMediaKind:()=>{},api,onRefreshTasks:async()=>{},text:{submit:'Generate'}};
base.runtimeVideoModels.push({model:{modelConfigId:'model-2',mediaKind:'video',readiness:'ready',capabilities:cap}});base.videoModelSelectOptions.push({value:'model-2',label:'Second fixture model'});
const render=async()=>{flushSync(()=>root.render(h(ChatVideoOperationComposer,{controller:{...base,workspaceItemId:workspace},operation})));await paint()};
const button=text=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===text||el.getAttribute('aria-label')===text);
const click=async el=>{check(el,'Missing source action');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
runRendererAudit(async()=>{
 asset.url=URL.createObjectURL(new Blob([Uint8Array.from(atob('__FIXTURE_VIDEO__'),c=>c.charCodeAt(0))],{type:'video/mp4'}));
 await render();await click(button('Choose primary video'));
 report.checks.compactFirstLayer=!!button('Upload local file')&&!!button('Choose from library')&&!document.querySelector('.asset-reference-grid');await auditBridge().capture('source-first-layer');
 await click(button('Upload local file'));workspace='source-B';await render();resolveImport({cancelled:false,items:[asset]});await paint();await paint();report.checks.staleImportCannotCrossProject=!readChatOperationDraft('source-B','edit','model').source;
 await click(button('Choose primary video'));await click(button('Upload local file'));resolveImport({cancelled:true,items:[]});await paint();report.checks.cancelNoSource=!readChatOperationDraft(workspace,operation,'model').source&&!host.querySelector('[role=alert]');
 await click(button('Choose primary video'));await click(button('Upload local file'));rejectImport(Error('fixture import error'));await paint();report.checks.importFailureVisible=host.textContent.includes('Import failed')&&!readChatOperationDraft(workspace,operation,'model').source;
 await click(button('Choose primary video'));await click(button('Upload local file'));operation='extend';await render();resolveImport({cancelled:false,items:[asset]});await paint();report.checks.staleImportCannotCrossMode=!readChatOperationDraft(workspace,'extend','model').source;
 await click(button('Choose primary video'));await click(button('Upload local file'));const oldResolve=resolveImport;await click(button('Choose primary video'));await click(button('Choose from library'));report.checks.libraryDeferred=!!document.querySelector('.asset-reference-grid')&&!!document.querySelector('[aria-label="Search assets"]');await wait(()=>document.querySelector('.asset-reference-card video')?.readyState>=2,'library video preview decode');report.checks.libraryVideoPreview=document.querySelector('.asset-reference-card video').videoWidth===160;await auditBridge().capture('source-library-video-preview');await setValue(document.querySelector('[aria-label="Search assets"]'),'missing');report.checks.librarySearchWorks=document.querySelectorAll('.asset-reference-card').length===0;await setValue(document.querySelector('[aria-label="Search assets"]'),'Primary');await click(document.querySelector('.asset-reference-card'));oldResolve({cancelled:false,items:[{...asset,id:'stale-local'}]});await paint();report.checks.staleImportCannotReplaceNewTarget=readChatOperationDraft(workspace,'extend','model').source.assetId==='local-video';await auditBridge().capture('source-library-selected');
 await click(button('Choose primary video'));await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();report.checks.escapeDismisses=!document.querySelector('.chat-video-source-menu');
 await click(button('Choose primary video'));await click(button('Upload local file'));const pendingModelImport=resolveImport;await click(button('Video model'));await click(document.querySelector('[role=option][data-value="model-2"]'));pendingModelImport({cancelled:false,items:[{...asset,id:'wrong-model-result'}]});await paint();report.checks.staleImportCannotCrossModel=readChatOperationDraft(workspace,operation,'model').source.assetId==='local-video';
 await click(button('Choose primary video'));
 const menu=document.querySelector('.chat-video-source-menu'),upload=[...menu.querySelectorAll('button')].find(el=>el.textContent.trim()==='Upload local file'),library=[...menu.querySelectorAll('button')].find(el=>el.textContent.trim()==='Rebind source');
 check(upload&&library,'A bound primary source must offer local upload and explicit Rebind source');
 report.checks.boundSourceOffersRebind=readChatOperationDraft(workspace,operation,'model').source.assetId==='local-video'&&!menu.textContent.includes('Choose from library');
 upload.focus();check(document.activeElement===upload,'Native Tab must start at the actual source Upload action');
 const recordKey=event=>report.keyboard.push({type:event.type,key:event.key,trusted:event.isTrusted,target:event.target.getAttribute?.('aria-label')??event.target.textContent?.trim()});
 document.addEventListener('keydown',recordKey,true);document.addEventListener('keyup',recordKey,true);
 try{
  await auditBridge().input({type:'keyDown',keyCode:'Tab'});await auditBridge().input({type:'keyUp',keyCode:'Tab'});await paint();
  report.checks.tabReachesLibrary=document.activeElement===library;
  await auditBridge().input({type:'keyDown',keyCode:'Enter'});await auditBridge().input({type:'keyUp',keyCode:'Enter'});await paint();
  report.checks.enterOpensLibrary=!!document.querySelector('.chat-video-source-library')&&!document.querySelector('.chat-video-source-menu');
  report.checks.trustedSourceKeyboard=['Tab','Enter'].every(key=>['keydown','keyup'].every(type=>report.keyboard.some(event=>event.type===type&&event.key===key&&event.trusted)));
  report.checks.keyboardLibraryKeepsSource=readChatOperationDraft(workspace,operation,'model').source.assetId==='local-video';
 }finally{document.removeEventListener('keydown',recordKey,true);document.removeEventListener('keyup',recordKey,true);}
 report.checks.narrowImport=report.imports.every(request=>request.assetType==='Video'&&request.allowMultiple===false);
 report.checks.noGenerate=report.requests.length===0;root.unmount();return report;
});
`
type Audit = { checks: Record<string, boolean> }
let audit: Audit
beforeAll(async () => {
  const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
  const temporary = resolve(appRoot, '../../tmp/renderer-tests/source-preview')
  await mkdir(temporary, { recursive: true })
  const videoPath = resolve(temporary, 'fixture.mp4')
  const clip = spawnSync(
    resolve(appRoot, 'node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe'),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x527484:s=160x90:r=12',
      '-t',
      '1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      videoPath,
    ],
    { windowsHide: true },
  )
  if (clip.status !== 0) throw Error('Video fixture creation failed')
  const fixtureVideo = (await readFile(videoPath)).toString('base64')
  audit = (
    await runElectronRendererAudit<Audit>({
      label: 'chat-source-selection',
      module: module.replace('__FIXTURE_VIDEO__', fixtureVideo),
      width: 1264,
      height: 781,
      graphics: 'warp',
    })
  ).result
}, 60_000)
describe('Chat source selection intent', () => {
  it('opens compact source actions before browsing assets', () => expect(audit.checks.compactFirstLayer).toBe(true))
  it('ignores an import completing after its target project changed', () =>
    expect(audit.checks.staleImportCannotCrossProject).toBe(true))
  it('preserves cancel, failure, mode, target and search behavior', () => {
    for (const key of [
      'cancelNoSource',
      'importFailureVisible',
      'staleImportCannotCrossMode',
      'libraryDeferred',
      'librarySearchWorks',
      'staleImportCannotReplaceNewTarget',
      'escapeDismisses',
      'libraryVideoPreview',
      'narrowImport',
      'staleImportCannotCrossModel',
      'boundSourceOffersRebind',
      'tabReachesLibrary',
      'enterOpensLibrary',
      'trustedSourceKeyboard',
      'keyboardLibraryKeepsSource',
    ])
      expect(audit.checks[key], key).toBe(true)
  })
  it('never generates on source interactions', () => expect(audit.checks.noGenerate).toBe(true))
})
