import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import type { SharedOperationDraft } from './SharedOperationDraft'

type DocumentPointerAudit = {
  checks: Record<string, boolean>
  imports: number
  localImports: number
  saves: SharedOperationDraft[]
  generations: SharedOperationDraft[]
}

// Isolated Renderer-only bridge mock: no production Main, system picker,
// document bytes, credentials, network, provider or normal user profile.
const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import '/src/renderer/src/styles/tokens.css';
import '/src/renderer/src/styles/base/reset.css';
import '/src/renderer/src/styles/base/interaction.css';
import '/src/renderer/src/app-design-system.css';
import '/src/renderer/src/features/mediaWindow/mediaWindow.css';
import {VideoExtensionEditor as VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoExtensionEditor.tsx';
import {auditBridge,assertAudit as check,auditButton,nextPaint as paint,runRendererAudit,waitForAudit} from '/src/test-support/rendererAuditClient.ts';

const clone=value=>JSON.parse(JSON.stringify(value));
const original={
 source:{kind:'video_task',taskId:'document-pointer-original-video'},
 modelConfigId:'document-pointer-wan-edit-model',prompt:'Preserve these editing instructions',
 duration:4,resolution:'720p',aspectRatio:'16:9',outputFormat:'mp4',direction:'forward',
 attachments:[{kind:'web_link',url:'https://example.test/original-reference'}]
};
const selectedDocument={assetId:'document-pointer-exact-reference',name:'Selected editing reference.pdf'};
const report={checks:{},imports:0,localImports:0,saves:[],generations:[]};
let working=clone(original),resolveImport;
Object.defineProperty(window,'videoTool',{configurable:true,get(){throw Error('Chat editor accessed the full application bridge')}});
const api={
 captureVideoAnnotationFrame:async()=>{throw Error('Unexpected annotation capture')},
 loadVideoAnnotationDocument:async()=>{throw Error('Unexpected annotation load')},
 saveVideoAnnotationDocument:async()=>{throw Error('Unexpected annotation save')},
 importVideoDocument:()=>{report.imports++;return new Promise(resolve=>{resolveImport=resolve})},
 importLocalAssets:async()=>{report.localImports++;throw Error('Unexpected second native selection')}
};
const host=document.createElement('main');
host.className='media-window';
host.style.cssText='height:100vh;width:100vw;min-height:0;min-width:0';
document.documentElement.dataset.theme='light';
document.body.append(host);
const root=createRoot(host);
const nativePointer=async(element,expectedDisabled)=>{
 check(element instanceof HTMLElement,'Missing native pointer target');
 if(expectedDisabled!==undefined)check(element.disabled===expectedDisabled,'Unexpected disabled state: '+element.textContent);
 element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();
 const box=element.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;
 check(box.width>0&&box.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight,'Pointer target outside viewport');
 const hit=document.elementFromPoint(x,y);
 check(element===hit||element.contains(hit),'Pointer target is covered: '+element.textContent);
 for(const type of ['mouseMove','mouseDown','mouseUp'])
  await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});
 await paint();
};
runRendererAudit(async()=>{
 try{
  flushSync(()=>root.render(h('div',{className:'media-window__editor'},h(VideoAdvancedEditor,{
   draft:original,contextKey:'chat-document-pointer-session',presentation:'embedded',
   chinese:false,api,closeOnSave:false,annotationEnabled:false,
   inputRules:{imageMax:3,videoMax:3,audioMax:3,supportsDocumentAttachments:true,supportsWebAttachments:true},
   onDraftChanged:value=>{working=clone(value)},
   onSave:async value=>{report.saves.push(clone(value))},
   onGenerate:async value=>{report.generations.push(clone(value))},
   onClose:()=>{throw Error('The document scenario must not close the editor')}
  }))));
  await paint();
  await nativePointer(auditButton('Add extra material'),false);
  const summary=host.querySelector('.video-advanced-editor__attachments summary');
  await nativePointer(summary);
  await nativePointer(auditButton('Document attachment'),false);
  await waitForAudit(()=>report.imports===1&&auditButton('Save draft').disabled,'document pending barrier');
  const web=host.querySelector('[aria-label="Web attachment"]');
  check(web instanceof HTMLInputElement,'Web attachment field missing');
  report.checks.pendingControlsDisabled=[
   auditButton('Save draft'),auditButton('Generate'),auditButton('Document attachment'),
   auditButton('Remove attachment'),auditButton('Import image'),web
  ].every(element=>element.disabled===true);
  check(report.checks.pendingControlsDisabled,'Pending import did not disable all competing controls');
  check(host.querySelector('output[aria-live=polite]')?.textContent.includes('Wait for completion'),'Pending feedback missing');
  await auditBridge().capture('document-pending');
  for(const label of ['Save draft','Generate','Remove attachment','Document attachment','Import image'])
   await nativePointer(auditButton(label),true);
  await nativePointer(web,true);
  report.checks.disabledWebCannotFocus=document.activeElement!==web;
  report.checks.noPendingDispatch=report.imports===1&&report.localImports===0&&report.saves.length===0&&report.generations.length===0;
  report.checks.pendingDraftUntouched=JSON.stringify(working)===JSON.stringify(original)&&web.value===original.attachments[0].url;
  check(report.checks.noPendingDispatch&&report.checks.pendingDraftUntouched,'Disabled pointer dispatched or replaced the draft');
  check(typeof resolveImport==='function','The delayed bridge did not capture its continuation');
  resolveImport({cancelled:false,document:selectedDocument});
  await waitForAudit(()=>working.attachments.length===1&&working.attachments[0].kind==='document_asset','exact document binding');
  const expected={...clone(original),attachments:[{kind:'document_asset',assetId:selectedDocument.assetId}]};
  report.checks.exactDocumentBound=JSON.stringify(working)===JSON.stringify(expected);
  report.checks.returnDoesNotSaveOrGenerate=report.saves.length===0&&report.generations.length===0;
  report.checks.controlsReleased=!auditButton('Save draft').disabled&&!auditButton('Generate').disabled&&!web.disabled&&!auditButton('Remove attachment').disabled;
  check(report.checks.exactDocumentBound&&report.checks.returnDoesNotSaveOrGenerate&&report.checks.controlsReleased,'Document completion corrupted draft or retained barrier');
  await auditBridge().capture('document-bound');
  await nativePointer(auditButton('Save draft'),false);
  await waitForAudit(()=>report.saves.length===1&&!auditButton('Save draft').disabled,'explicit save completion');
  report.checks.explicitSaveExact=JSON.stringify(report.saves[0])===JSON.stringify(expected)&&report.generations.length===0;
  check(report.checks.explicitSaveExact,'Save did not receive the precise imported attachment and original source');
  await auditBridge().capture('document-saved');
  await nativePointer(auditButton('Generate'),false);
  await waitForAudit(()=>report.generations.length===1&&!auditButton('Generate').disabled,'explicit generation intent');
  report.checks.explicitGenerateSeparate=report.saves.length===1&&JSON.stringify(report.generations[0])===JSON.stringify(expected);
  check(report.checks.explicitGenerateSeparate,'Generate was not a separate exact intent');
  return report;
 }finally{root.unmount();host.remove();delete window.videoTool}
});
`

it('uses native Renderer pointers to enforce pending document barriers and save the exact completed reference', async () => {
  const { result } = await runElectronRendererAudit<DocumentPointerAudit>({
    label: 'video-document-import-pending',
    module,
    width: 1200,
    height: 900,
    timeoutMs: 30_000,
  })
  expect(result.checks).toEqual({
    pendingControlsDisabled: true,
    disabledWebCannotFocus: true,
    noPendingDispatch: true,
    pendingDraftUntouched: true,
    exactDocumentBound: true,
    returnDoesNotSaveOrGenerate: true,
    controlsReleased: true,
    explicitSaveExact: true,
    explicitGenerateSeparate: true,
  })
  expect(result.imports).toBe(1)
  expect(result.localImports).toBe(0)
  expect(result.saves).toHaveLength(1)
  expect(result.generations).toEqual(result.saves)
  expect(result.saves[0]?.attachments).toEqual([
    { kind: 'document_asset', assetId: 'document-pointer-exact-reference' },
  ])
  expect(result.saves[0]?.source).toEqual({ kind: 'video_task', taskId: 'document-pointer-original-video' })
}, 45_000)
