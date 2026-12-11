import { beforeAll, describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type FailureFocusAudit = Readonly<{ checks: Record<string, boolean> }>

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ImageMaskEditor} from '/src/renderer/src/components/generation/ImageMaskEditor.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import '/src/renderer/src/features/mediaWindow/mediaWindow.css';
import '/src/renderer/src/features/mediaWorkspace/mediaWorkspace.css';
import {auditBridge as bridge,nextPaint as paint,waitForAudit as wait,clickAudit as click,auditButton as button,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const copy={toolbarLabel:'Mask tools',brush:'Brush',eraser:'Eraser',brushSize:'Brush size',undo:'Undo',redo:'Redo',clear:'Clear',canvasLabel:'Edit image',promptLabel:'Prompt',promptPlaceholder:'Describe the change',cancel:'Cancel',submit:'Generate',submitting:'Submitting',saveDraft:'Save draft',savingDraft:'Saving',maskRequired:'Mask required',promptRequired:'Prompt required',imageLoadFailed:'Image load failed',maskTooLarge:'Mask too large',submitFailed:'Submit failed'};
const source='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="36"><rect width="64" height="36" fill="#708890"/></svg>');
const seed=document.createElement('canvas');seed.width=64;seed.height=36;
const seedContext=seed.getContext('2d');seedContext.fillRect(0,0,64,36);seedContext.clearRect(16,9,32,18);
const initialMask={base64:seed.toDataURL('image/png').split(',')[1],mimeType:'image/png'};
const host=document.createElement('div');document.body.append(host);const root=createRoot(host),boundaryRef={current:null};
let session=0,leaveOpen=false;
let parameters={providerProfileId:'fixture',modelConfigId:'model-a',size:'1024x1024',quality:'auto',outputFormat:'png'};
const requests=[],dirty=[],checks={};
const request=(kind,draft,identity)=>new Promise((resolve,reject)=>requests.push({kind,draft,identity,resolve,reject}));
const render=()=>{const identity=session;flushSync(()=>root.render(
  h(ModalSurface,{open:true,portal:true,labelledBy:'focus-audit-title',backdropClassName:'media-workspace-backdrop',surfaceClassName:'media-workspace-dialog',onClose:()=>{}},
    h('h2',{id:'focus-audit-title',className:'media-workspace-dialog__accessible-title'},'Image editor focus'),
    h('div',{className:'media-workspace-dialog__body',ref:boundaryRef},
      h(PopoverBoundaryProvider,{boundaryRef},
        h('main',{className:'media-window'},
          h('header',{className:'media-window__edit-toolbar'},h('strong',null,'Edit image'),h('input',{'aria-label':'Host notes',defaultValue:'Other editing control'})),
          h('div',{className:'media-window__editor'},
            h(ImageMaskEditor,{key:identity,presentation:'embedded',src:source,alt:'Fixture image',copy,initialPrompt:'Initial',initialParameters:parameters,initialMask,
              parameterControls:h(SelectMenu,{appearance:'text',ariaLabel:'Image quality',value:parameters.quality,options:[{value:'auto',label:'Auto'},{value:'high',label:'High'}],onChange:quality=>{parameters={...parameters,quality};render()}}),
              onDirtyChanged:changed=>dirty.push({identity,changed}),onCancel:()=>{},
              onSaveDraft:draft=>request('save',draft,identity),onSubmit:draft=>request('generate',draft,identity)})),
          leaveOpen?h(ModalSurface,{open:true,portal:true,labelledBy:'leave-audit-title',backdropClassName:'focus-audit-leave',surfaceClassName:'media-window__leave',onClose:()=>{}},
            h('h2',{id:'leave-audit-title'},'Unsaved edits'),h('button',{type:'button'},'Keep editing')):null))))));};
const prompt=()=>document.querySelector('.image-mask-editor textarea');
const hostNotes=()=>document.querySelector('[aria-label="Host notes"]');
// Error text may resize the display canvas; compare normalized selection semantics,
// not display-resolution PNG bytes. Native exported PNGs are also read back below.
const mask=()=>{const canvas=document.querySelector('.image-mask-editor canvas'),context=canvas.getContext('2d');return JSON.stringify([.125,.5,.875].map(fraction=>context.getImageData(Math.floor(canvas.width*fraction),Math.floor(canvas.height*.5),1,1).data[3]));};
const lastDirty=()=>dirty.filter(entry=>entry.identity===session).at(-1)?.changed;
const mount=async()=>{session++;leaveOpen=false;render();await wait(()=>document.querySelector('.image-mask-editor img')?.naturalWidth===64,'source ready');
  await wait(()=>{const canvas=document.querySelector('.image-mask-editor canvas');return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((pixel,index)=>index%4===3&&pixel>0)},'restored mask ready');await paint();};
const edit=async text=>{await value(prompt(),text);prompt().focus();prompt().setSelectionRange(3,8);await paint();};
const begin=async(kind,text)=>{await edit(text);const input=prompt(),selection=[input.selectionStart,input.selectionEnd,input.selectionDirection],preview=mask(),count=requests.length;
  let focusEvents=0;input.addEventListener('focus',()=>focusEvents++);
  await click(button(kind==='save'?'Save draft':'Generate'));
  const operation=await wait(()=>requests.length===count+1&&requests.at(-1),'deferred '+kind+' callback');
  return {input,selection,preview,count,operation,focusEvents:()=>focusEvents};};
const settleFailure=async(start,message)=>{start.operation.reject(Error(message));await wait(()=>!start.input.disabled&&document.querySelector('.image-mask-editor [role=alert]')?.textContent===message,'async failure surfaced');await paint();};
const unchanged=start=>prompt()===start.input&&mask()===start.preview&&JSON.stringify([start.input.selectionStart,start.input.selectionEnd,start.input.selectionDirection])===JSON.stringify(start.selection);
const pngHasSelection=async bytes=>{const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const context=canvas.getContext('2d');context.drawImage(bitmap,0,0);const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;bitmap.close();return pixels.some((pixel,index)=>index%4===3&&pixel===0)&&pixels.some((pixel,index)=>index%4===3&&pixel===255);};
runRendererAudit(async()=>{
  await mount();await value(document.querySelector('[aria-label="Image quality"]'),'high');
  const save=await begin('save','Latest save 字尾😀');
  checks.saveBusyLostFocus=save.input.disabled&&document.activeElement===document.body;
  checks.saveLatestSnapshot=save.operation.draft.prompt==='Latest save 字尾😀'&&save.operation.draft.parameters?.quality==='high'&&await pngHasSelection(save.operation.draft.maskBytes);
  await settleFailure(save,'Deferred save failed');
  // This fails on the old implementation: disabled actions leave activeElement at body.
  checks.saveFailureFocus=document.activeElement===save.input&&save.focusEvents()===1;
  checks.saveFailureRetains=unchanged(save)&&save.input.value==='Latest save 字尾😀'&&lastDirty()===true&&requests.length===save.count+1;
  await bridge().capture('image-save-failure-focus');
  const generate=await begin('generate','Latest generate 字尾😀');
  checks.generateLatestSnapshot=generate.operation.draft.prompt==='Latest generate 字尾😀'&&generate.operation.draft.parameters?.quality==='high'&&generate.operation.draft.width===64&&generate.operation.draft.height===36&&await pngHasSelection(generate.operation.draft.maskBytes);
  await settleFailure(generate,'Deferred generation failed');
  checks.generateFailureFocus=document.activeElement===generate.input&&generate.focusEvents()===1;
  checks.generateFailureRetains=unchanged(generate)&&generate.input.value==='Latest generate 字尾😀'&&lastDirty()===true&&requests.length===generate.count+1;
  const success=await begin('save','Successful draft');
  success.operation.resolve();await wait(()=>!success.input.disabled,'successful save finished');await paint();
  checks.successDoesNotRecover=success.focusEvents()===0&&document.activeElement!==success.input&&lastDirty()===false;

  await mount();const moved=await begin('save','Keep explicit focus');
  hostNotes().focus();hostNotes().setSelectionRange(2,5);hostNotes().blur();
  await settleFailure(moved,'Failure after user focus move');
  checks.intentionalFocusNotStolen=document.activeElement===document.body&&moved.focusEvents()===0&&unchanged(moved)&&hostNotes().selectionStart===2&&hostNotes().selectionEnd===5;

  await mount();const composing=await begin('save','Keep composing selection');
  // Synthetic composition lifecycle/race coverage only, NOT real Windows IME validation.
  composing.input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'}));
  await settleFailure(composing,'Failure during composition');
  checks.compositionNotInterrupted=document.activeElement===document.body&&composing.focusEvents()===0&&unchanged(composing);
  composing.input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'}));await paint();
  checks.compositionHasNoDelayedFocus=composing.focusEvents()===0&&document.activeElement===document.body;

  await mount();const decision=await begin('save','Keep decision focus');
  leaveOpen=true;render();await paint();const keep=button('Keep editing');keep.focus();
  await settleFailure(decision,'Failure under leave decision');
  checks.decisionOwnsFocus=document.activeElement===keep&&decision.focusEvents()===0&&unchanged(decision)&&!!decision.input.closest('[inert]');
  leaveOpen=false;render();await paint();

  await mount();const unavailable=await begin('save','Unavailable editor');
  const editor=unavailable.input.closest('.image-mask-editor__window');editor.inert=true;
  await settleFailure(unavailable,'Failure in inert editor');
  checks.inertNotFocused=unavailable.focusEvents()===0&&document.activeElement===document.body&&unchanged(unavailable);
  editor.inert=false;await paint();checks.inertHasNoDelayedFocus=unavailable.focusEvents()===0;

  await mount();const old=await begin('save','Old session draft');
  await mount();const replacement=prompt();await edit('New session draft');const activeNotes=hostNotes();activeNotes.focus();
  old.operation.reject(Error('Late old failure'));await paint();
  checks.lateFailureIsolated=!old.input.isConnected&&prompt()===replacement&&replacement.value==='New session draft'&&document.activeElement===activeNotes&&!document.querySelector('.image-mask-editor [role=alert]')&&old.focusEvents()===0;

  await mount();await edit('Retain after encoding failure');const exportInput=prompt(),exportCount=requests.length,exportMask=mask(),originalToBlob=HTMLCanvasElement.prototype.toBlob;
  try{
    HTMLCanvasElement.prototype.toBlob=function(callback){queueMicrotask(()=>callback(null));};
    await click(button('Save draft'));await wait(()=>!exportInput.disabled&&document.querySelector('.image-mask-editor [role=alert]')?.textContent==='image_mask_png_encoding_failed','encoding failure');
    checks.encodingFailureFocus=document.activeElement===exportInput&&prompt()===exportInput&&exportInput.value==='Retain after encoding failure'&&mask()===exportMask&&lastDirty()===true&&requests.length===exportCount;
    HTMLCanvasElement.prototype.toBlob=function(callback){queueMicrotask(()=>callback(new Blob([new Uint8Array(4*1024*1024)],{type:'image/png'})));};
    await click(button('Generate'));await wait(()=>!exportInput.disabled&&document.querySelector('.image-mask-editor [role=alert]')?.textContent==='Mask too large','oversized export');
    checks.oversizedFailureFocus=document.activeElement===exportInput&&prompt()===exportInput&&mask()===exportMask&&lastDirty()===true&&requests.length===exportCount;
  }finally{HTMLCanvasElement.prototype.toBlob=originalToBlob;}
  await bridge().capture('image-generation-failure-focus');
  flushSync(()=>root.unmount());host.remove();return {checks};
});
`

describe('ImageMaskEditor async failure focus recovery', () => {
  let audit: FailureFocusAudit

  beforeAll(async () => {
    const run = await runElectronRendererAudit<FailureFocusAudit>({
      label: 'image-editor-failure-focus',
      module,
      width: 1266,
      height: 813,
      graphics: 'warp',
      timeoutMs: 60_000,
    })
    audit = run.result
  }, 70_000)

  it('restores the same prompt and native selection after a deferred save failure without losing the latest draft', () => {
    for (const name of ['saveBusyLostFocus', 'saveLatestSnapshot', 'saveFailureFocus', 'saveFailureRetains'])
      expect(audit.checks[name], name).toBe(true)
  })

  it('restores editing focus after generation/export failures without retrying or changing mask/parameters/dirty', () => {
    for (const name of [
      'generateLatestSnapshot',
      'generateFailureFocus',
      'generateFailureRetains',
      'encodingFailureFocus',
      'oversizedFailureFocus',
    ])
      expect(audit.checks[name], name).toBe(true)
  })

  it('does not run failure recovery for successful operations', () => {
    expect(audit.checks.successDoesNotRecover).toBe(true)
  })

  it('never overrides an intentional focus transfer or an active synthetic composition lifecycle', () => {
    for (const name of ['intentionalFocusNotStolen', 'compositionNotInterrupted', 'compositionHasNoDelayedFocus'])
      expect(audit.checks[name], name).toBe(true)
  })

  it('respects the parent leave decision and unavailable editor instead of queuing a later focus steal', () => {
    for (const name of ['decisionOwnsFocus', 'inertNotFocused', 'inertHasNoDelayedFocus'])
      expect(audit.checks[name], name).toBe(true)
  })

  it('cannot restore focus or write an error into the replacement session after a late rejection', () => {
    expect(audit.checks.lateFailureIsolated).toBe(true)
  })
})
