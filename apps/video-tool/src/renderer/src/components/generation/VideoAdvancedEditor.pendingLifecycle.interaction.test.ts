import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('releases a production frame text Save on in-place source invalidation while preserving the composition DOM', async () => {
  const audit = await runElectronRendererAudit<{
    checks: Record<string, boolean>
    realWindowsIme: 'Unrun'
    composition: 'synthetic'
  }>({
    label: 'video-editor-frame-text-invalidation',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {assertAudit as check,auditButton as button,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#ddd"/></svg>');
const host=document.createElement('main');host.style.cssText='height:620px';document.body.append(host);const root=createRoot(host);
let source='frame-text-source',context='frame-text-owner';const captures=[],documentSaves=[],hostSaves=[],dirty=[],events=[],snapshots=[],checks={};
const draft=()=>({prompt:'外部总体要求',modelConfigId:'',source:{kind:'asset',assetId:source},duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward'});
const api={captureVideoAnnotationFrame:async request=>{captures.push(request);return{id:'frame-text-frame',sourceRevision:'frame-text-revision',timestamp:0,requestedTimestamp:0,width:360,height:640,durationSeconds:5,previewUrl:image}},loadVideoAnnotationDocument:async()=>{throw Error('unexpected load')},saveVideoAnnotationDocument:async request=>{documentSaves.push(request);return{id:'frame-text-document',version:1,sourceRevision:'frame-text-revision'}}};
const input=()=>host.querySelector('.video-annotation-text-edit textarea'),canvas=()=>host.querySelector('.video-annotation-canvas'),save=()=>host.querySelector('[data-video-editor-save]');
for(const kind of ['pointerdown','click','beforeinput','input','compositionstart','compositionend','focusin','focusout'])
  document.addEventListener(kind,event=>events.push({type:kind,trusted:event.isTrusted,data:event.data,inputType:event.inputType,composing:event.isComposing,target:event.target.tagName,active:document.activeElement?.tagName,value:input()?.value}),true);
function render(){flushSync(()=>root.render(h(VideoAdvancedEditor,{key:'same-editor-instance',draft:draft(),contextKey:context,presentation:'embedded',chinese:true,api,onClose:()=>{},onSave:value=>hostSaves.push(value),onDirtyChanged:value=>dirty.push(value)})))}
async function pointer(element,xRatio=.5,yRatio=.5){
  element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),p={x:Math.round(r.left+r.width*xRatio),y:Math.round(r.top+r.height*yRatio)};
  check(element.contains(document.elementFromPoint(p.x,p.y)),'Native pointer target is clipped or occluded: '+element.tagName);
  for(const type of ['mouseMove','mouseDown','mouseUp'])await window.__hoodmagicAudit.input({type,...p,...(type==='mouseMove'?{}:{button:'left'})});await paint();
}
function candidate(element,value,composing){
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(element,value);
  flushSync(()=>element.dispatchEvent(new InputEvent('input',{bubbles:true,data:value,inputType:'insertCompositionText',isComposing:composing})));
}
function snapshot(phase,originalInput,originalCanvas){
  const row={phase,saveLabel:save().textContent.trim(),saveDisabled:save().disabled,sameInput:input()===originalInput,sameCanvas:canvas()===originalCanvas,value:input()?.value,active:document.activeElement?.tagName,entries:host.querySelectorAll('[data-entry-id]').length,undoDisabled:button('撤销标注',host).disabled,documentSaves:documentSaves.length,hostSaves:hostSaves.length};
  snapshots.push(row);console.info('[frame-text-invalidation] '+JSON.stringify(row));return row;
}
runRendererAudit(async()=>{
  render();await paint();await pointer(button('文字',host));await wait(canvas,'production annotation canvas');
  await pointer(canvas(),.3,.3);const originalInput=await wait(input,'production frame textarea'),originalCanvas=canvas();
  check(document.activeElement===originalInput&&captures.length===1,'Native Text entry did not focus the production textarea');
  check(button('撤销标注',host).disabled&&host.querySelectorAll('[data-entry-id]').length===0,'Fixture did not begin with an uncommitted frame');
  originalInput.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  candidate(originalInput,'帧内候选尚未完成',true);await paint();
  check(!save().disabled,'Working text has no reachable Save action');await pointer(save());await paint();
  const waiting=snapshot('save-waiting',originalInput,originalCanvas);
  check(waiting.saveLabel.includes('等待输入完成')&&waiting.sameInput&&waiting.documentSaves===0&&waiting.hostSaves===0,'Save did not wait for the active frame composition');
  const focusBeforeInvalidation=document.activeElement;
  source='frame-text-source-invalid';context='frame-text-owner-invalid';render();
  // A fixed number of paints tests cancellation directly, without waiting for an operation timeout.
  await paint();await paint();
  const invalid=snapshot('invalid-source',originalInput,originalCanvas);
  checks.waitReleased=invalid.saveLabel==='保存';
  checks.candidateDomRetained=invalid.sameInput&&invalid.sameCanvas&&invalid.value==='帧内候选尚未完成';
  checks.noPersistence=invalid.documentSaves===0&&invalid.hostSaves===0&&invalid.entries===0;
  checks.noFocusTheft=document.activeElement===focusBeforeInvalidation;
  await window.__hoodmagicAudit.capture('01-invalid-source-frame-candidate');
  check(Object.values(checks).every(Boolean),'In-place invalidation failed: '+JSON.stringify({checks,invalid}));
  // Restore validity before the ending events: a validity guard alone must not mask a surviving old Save.
  source='frame-text-source';context='frame-text-owner';render();await paint();
  originalInput.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'完成'}));
  candidate(originalInput,'帧内候选完成末字',false);await paint();await paint();
  const ended=snapshot('composition-ended-after-validity-restored',originalInput,originalCanvas);
  checks.oldSaveDoesNotResume=ended.saveLabel==='保存'&&ended.documentSaves===0&&ended.hostSaves===0&&!host.querySelector('[data-window-close-decision]');
  checks.noFrameObjectTransaction=ended.sameInput&&ended.undoDisabled&&ended.entries===0;
  checks.finalCandidateRetained=ended.value==='帧内候选完成末字'&&ended.sameCanvas;
  checks.dirtyRetained=dirty.at(-1)===true;
  checks.nativePointerObserved=events.some(event=>event.type==='pointerdown'&&event.trusted&&event.target==='svg')&&events.some(event=>event.type==='click'&&event.trusted);
  checks.syntheticCompositionObserved=events.filter(event=>event.type.startsWith('composition')).length===2&&events.filter(event=>event.type.startsWith('composition')).every(event=>!event.trusted);
  await window.__hoodmagicAudit.capture('02-ended-candidate-no-stale-save');
  check(Object.values(checks).every(Boolean),'An invalidated frame commit resumed or changed its model: '+JSON.stringify({checks,ended}));
  root.unmount();host.remove();return{checks,snapshots,events,captures,documentSaves,hostSaves,composition:'synthetic',realWindowsIme:'Unrun'};
});`,
  })
  expect(Object.values(audit.result.checks).every(Boolean)).toBe(true)
  expect(audit.result.composition).toBe('synthetic')
  expect(audit.result.realWindowsIme).toBe('Unrun')
}, 60_000)

it('cancels only production canvas commit waiters without writing objects or disturbing the active text candidate', async () => {
  const audit = await runElectronRendererAudit<{
    checks: Record<string, boolean>
    realWindowsIme: 'Unrun'
    composition: 'synthetic'
  }>({
    label: 'video-canvas-pending-commit-cancel',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAnnotationCanvas} from '/src/renderer/src/components/generation/VideoAnnotationCanvas.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/components/generation/video-annotation-editor.css';
const host=document.createElement('main');host.style.cssText='position:relative;width:800px;height:500px;display:flex;align-items:center;justify-content:center';document.body.append(host);const root=createRoot(host);
const frame={id:'cancel-pending-text-frame',sourceRevision:'revision',timestamp:1,requestedTimestamp:1,width:800,height:450,durationSeconds:5,previewUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#ddd"/></svg>')};
const objects=[],commits=[],interactions=[],events=[],checks={};let control;
for(const kind of ['pointerdown','compositionstart','compositionend','input','focusin','focusout'])document.addEventListener(kind,event=>events.push({type:kind,trusted:event.isTrusted,target:event.target.tagName}),true);
const input=()=>host.querySelector('.video-annotation-text-edit textarea');
function candidate(element,value,composing){Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(element,value);flushSync(()=>element.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:value,isComposing:composing})))}
runRendererAudit(async()=>{
  flushSync(()=>root.render(h(VideoAnnotationCanvas,{frame,objects,tool:'text',color:'#ff4d5e',width:.006,fontSize:.045,disabled:false,chinese:true,controllerRef:value=>control=value,onChange:value=>commits.push(value),onEditingChange:()=>{},onInteractionChange:value=>interactions.push(value)})));await paint();
  const canvas=host.querySelector('.video-annotation-canvas'),r=canvas.getBoundingClientRect(),p={x:Math.round(r.left+r.width*.3),y:Math.round(r.top+r.height*.3)};
  check(canvas.contains(document.elementFromPoint(p.x,p.y)),'Production canvas pointer target is clipped or occluded');
  for(const type of ['mouseMove','mouseDown','mouseUp'])await window.__hoodmagicAudit.input({type,...p,...(type==='mouseMove'?{}:{button:'left'})});await paint();
  const original=input();check(original&&document.activeElement===original,'Native pointer did not enter production textEdit');
  original.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));candidate(original,'不提交的候选',true);await paint();
  const resolutions=[];void control.commit().then(value=>resolutions.push(value));void control.commit().then(value=>resolutions.push(value));
  await paint();check(resolutions.length===0&&commits.length===0,'Composition did not hold both commit requests');
  control.cancelPendingCommit();await paint();await paint();
  checks.allWaitersReturnFalse=resolutions.length===2&&resolutions.every(value=>value===false);
  checks.noObjectWrites=commits.length===0&&objects.length===0;
  checks.sameTextDom=input()===original&&original.value==='不提交的候选';
  checks.focusAndInteractionRetained=document.activeElement===original&&interactions.at(-1)==='text';
  console.info('[canvas-pending-cancel] '+JSON.stringify({checks,resolutions,commits,interactions}));
  await window.__hoodmagicAudit.capture('01-cancelled-waiters-text-candidate-retained');
  check(Object.values(checks).every(Boolean),'Cancellation disturbed active text or did not reject waiters: '+JSON.stringify({checks,resolutions}));
  original.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'末字'}));candidate(original,'不提交的候选末字',false);await paint();await paint();
  checks.endDoesNotWriteObjects=commits.length===0&&objects.length===0&&resolutions.length===2;
  checks.finalInputStaysEditable=input()===original&&original.value==='不提交的候选末字'&&document.activeElement===original&&interactions.at(-1)==='text';
  // Preserve the existing unmount cancellation contract for a later composition.
  original.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const unmounted=[];void control.commit().then(value=>unmounted.push(value));
  await paint();check(unmounted.length===0,'Unmount fixture did not have a pending commit');root.unmount();await paint();
  checks.unmountStillReturnsFalse=unmounted.length===1&&unmounted[0]===false&&commits.length===0;
  checks.nativeTextEntry=events.some(event=>event.type==='pointerdown'&&event.trusted&&event.target==='svg');
  checks.syntheticComposition=events.filter(event=>event.type.startsWith('composition')).every(event=>!event.trusted);
  check(Object.values(checks).every(Boolean),'Ending or unmounting the cancelled candidate wrote objects: '+JSON.stringify({checks,commits,resolutions,unmounted}));
  host.remove();return{checks,resolutions,unmounted,commits,objects,interactions,events,composition:'synthetic',realWindowsIme:'Unrun'};
});`,
  })
  expect(Object.values(audit.result.checks).every(Boolean)).toBe(true)
  expect(audit.result.composition).toBe('synthetic')
  expect(audit.result.realWindowsIme).toBe('Unrun')
}, 60_000)

it('releases pending composition on source invalidation and unmount without saving or reusing text in another session', async () => {
  const audit = await runElectronRendererAudit<{
    checks: Record<string, boolean>
    composition: 'synthetic'
    realWindowsIme: 'Unrun'
  }>({
    label: 'video-editor-pending-lifecycle',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {assertAudit as check,clickAudit as click,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='height:620px';document.body.append(host);const root=createRoot(host);
const apiCalls=[],hostSaves=[],dirty=[],events=[],checks={};let source='source-first',context='session-first',key='initial';
const draft=()=>({prompt:'外部总体要求',modelConfigId:'',source:{kind:'asset',assetId:source},duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward'});
const api={captureVideoAnnotationFrame:async()=>{apiCalls.push('capture');throw Error('unexpected capture')},loadVideoAnnotationDocument:async()=>{apiCalls.push('load');throw Error('unexpected load')},saveVideoAnnotationDocument:async()=>{apiCalls.push('save');throw Error('unexpected save')}};
const body=()=>host.querySelector('.unified-video-prompt-editor__body'),save=()=>host.querySelector('[data-video-editor-save]');
for(const kind of ['compositionstart','compositionend','input'])host.addEventListener(kind,event=>events.push({type:kind,trusted:event.isTrusted,data:event.data,composing:event.isComposing}),true);
function render(){flushSync(()=>root.render(h(VideoAdvancedEditor,{key,draft:draft(),contextKey:context,presentation:'embedded',api,onClose:()=>{},onSave:value=>hostSaves.push(value),onDirtyChanged:value=>dirty.push(value)})))}
async function compose(text){
  const field=await wait(body,'unified prompt editor');field.focus();
  flushSync(()=>field.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));
  field.textContent=text;
  flushSync(()=>field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:text,isComposing:true})));
  await paint();return{field,node:field.firstChild};
}
runRendererAudit(async()=>{
  render();await paint();const candidate=await compose('来源一尚未确认的候选');await click(save());
  await wait(()=>save().textContent.includes('等待输入完成'),'composition wait');
  check(dirty.at(-1)===true&&candidate.node.isConnected&&apiCalls.length===0&&hostSaves.length===0,'Composition failed to mark the session dirty or reached persistence');
  source='source-changed';context='invalid-context';render();
  await wait(()=>save().textContent.trim()==='保存','cancelled source wait');await paint();
  checks.invalidationReleasesWait=save().textContent.trim()==='保存'&&save().disabled;
  checks.candidateRetained=body()===candidate.field&&body().firstChild===candidate.node&&candidate.node.textContent==='来源一尚未确认的候选';
  checks.noStaleSave=apiCalls.length===0&&hostSaves.length===0;
  check(Object.values(checks).every(Boolean),'Source invalidation changed the candidate or saved stale text: '+JSON.stringify({checks,text:body().textContent}));
  await window.__hoodmagicAudit.capture('01-invalid-source-candidate-retained');
  // Restore validity before ending composition: the source guard alone must not hide a surviving Save waiter.
  source='source-first';context='session-first';render();await paint();
  checks.restoringValidityDoesNotResumeWait=save().textContent.trim()==='保存'&&body()===candidate.field&&body().firstChild===candidate.node&&apiCalls.length===0&&hostSaves.length===0;
  flushSync(()=>candidate.field.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'来源一候选末字'})));
  candidate.field.textContent='来源一候选末字';
  flushSync(()=>candidate.field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'来源一候选末字',isComposing:false})));
  await paint();await paint();
  checks.endedCandidateDoesNotSave=apiCalls.length===0&&hostSaves.length===0&&save().textContent.trim()==='保存';
  key='fresh-session';source='source-changed';context='session-second';render();await paint();
  checks.newSessionKeepsOwnPrompt=body()!==candidate.field&&body().textContent===draft().prompt&&!body().textContent.includes('来源一')&&host.querySelectorAll('[data-entry-id]').length===0;
  check(checks.newSessionKeepsOwnPrompt,'A new session reused the old source candidate');
  await compose('卸载中的候选');await click(save());await wait(()=>save().textContent.includes('等待输入完成'),'second composition wait');
  root.unmount();await paint();
  checks.unmountReleasesWait=!host.querySelector('[data-video-editor-save]')&&hostSaves.length===0&&apiCalls.length===0;
  checks.syntheticCompositionObserved=events.filter(event=>event.type.startsWith('composition')).length===3&&events.filter(event=>event.type.startsWith('composition')).every(event=>!event.trusted)&&events.some(event=>event.type==='input'&&event.composing);
  check(Object.values(checks).every(Boolean),'Lifecycle cancellation saved or reused candidate text: '+JSON.stringify({checks,apiCalls,hostSaves}));
  host.remove();return{checks,events,composition:'synthetic',realWindowsIme:'Unrun'};
});`,
  })
  expect(Object.values(audit.result.checks).every(Boolean)).toBe(true)
  expect(audit.result.composition).toBe('synthetic')
  expect(audit.result.realWindowsIme).toBe('Unrun')
}, 60_000)
