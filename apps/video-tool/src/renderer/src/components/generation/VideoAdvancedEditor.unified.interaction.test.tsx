import { cp, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const fixture = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit,auditButton,clickAudit,auditBridge,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
runRendererAudit(async()=>{
 const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
 const source={kind:'asset',assetId:'original-video'}, image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7ba7b7"/></svg>');
 const initial={prompt:'先写的宿主正文',annotationPrompt:{schemaVersion:1,bindings:[]},source,modelConfigId:'model-original',referenceAssetIds:['ordinary-image'],duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward'};
 const saves=[],requests=[],captures=[];let annotationDocument,fail=false,closed=0;
 const api={
 captureVideoAnnotationFrame:async({timestamp})=>{const f={id:'frame-'+captures.length,sourceRevision:'revision',timestamp,requestedTimestamp:timestamp,width:640,height:360,durationSeconds:8,previewUrl:image};captures.push(f);return f},
 loadVideoAnnotationDocument:async()=>annotationDocument,
 saveVideoAnnotationDocument:async request=>{requests.push(structuredClone(request));if(fail)throw Error('fixture save failure');const reference={id:'document',version:requests.length,sourceRevision:'revision'};annotationDocument={schemaVersion:2,reference,source,keyframes:request.keyframes.map(item=>({...item,frame:captures.find(f=>f.id===item.frameId)}))};return reference}
 };
 let props={draft:initial,contextKey:'chat-unified-target',presentation:'embedded',api,closeOnSave:false,onSave:value=>saves.push(structuredClone(value)),onClose:()=>closed++};
 const mount=async()=>{flushSync(()=>root.render(h(VideoAdvancedEditor,props)));await paint()};
 const body=()=>host.querySelector('[contenteditable]:not([contenteditable="false"])');
 const setText=async value=>{const field=body();field.focus();field.textContent=value;field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));await paint()};
 await mount();
 check(host.querySelectorAll('[contenteditable]:not([contenteditable="false"])').length===1&&!host.querySelector('textarea'),'Expected exactly one prompt editing host');
 check(body().innerText==='先写的宿主正文','Advanced editor must load the complete host prompt before a frame exists');
 await setText('零帧自由正文最后字');check(!auditButton('保存').disabled,'Text-only draft must be saveable');
 await clickAudit(auditButton('保存'));await wait(()=>saves.length===1,'text-only save');
 check(saves[0].prompt==='零帧自由正文最后字'&&captures.length===0,'Text save depended on Add or lost the final character');
 check(saves[0].modelConfigId==='model-original'&&saves[0].referenceAssetIds[0]==='ordinary-image','Save discarded host configuration');
 const saved=saves[0];root.unmount();const nextRoot=createRoot(host);flushSync(()=>nextRoot.render(h(VideoAdvancedEditor,{...props,draft:saved})));await paint();
 check(body().innerText===saved.prompt,'Reopen split or discarded the complete prompt');
 await auditBridge().capture('advanced-zero-frame-prompt');
 nextRoot.unmount();return {checks:{singleHost:true,fullHostPrompt:true,zeroFrameSave:true,lastCharacter:true,reopen:true,configurationPreserved:true},saves,requests,captures,closed,nativeWindowsIme:'Unrun'};
});`

it('loads, saves and reopens the complete host prompt with zero frames in Electron', async () => {
  const result = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'video-advanced-unified-zero-frame',
    module: fixture,
    graphics: 'warp',
  })
  const directory = resolve(process.cwd(), '../../output/video-edit-unified-prompt-repair-2026-10-12')
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'advanced-audit.json'), JSON.stringify(result, null, 2))
  expect(Object.values(result.result.checks).every(Boolean)).toBe(true)
}, 90_000)

const historyFixture = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {createVideoAnnotationPromptBinding,encodeWorkflowMaterialMention} from '@hoodmagic/video-core';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit,auditButton,clickAudit,auditBridge,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const source={kind:'asset',assetId:'history-original'},reference={id:'history-document',version:1,sourceRevision:'revision'};
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7ba7b7"/></svg>');
const frame={id:'history-frame',sourceRevision:'revision',timestamp:1,requestedTimestamp:1,width:640,height:360,durationSeconds:8,previewUrl:image};
const object={id:'original-rectangle',type:'rectangle',color:'#ff0000',width:.01,points:[{x:.05,y:.05},{x:.15,y:.15}]};
const original={entryId:'history-entry',frame,objects:[object],description:''};
const binding=createVideoAnnotationPromptBinding(original),marker=encodeWorkflowMaterialMention(binding.bindingId);
const requests=[],saves=[],events=[];let root,host;
const api={
 captureVideoAnnotationFrame:async()=>frame,
 loadVideoAnnotationDocument:async()=>({schemaVersion:3,reference,source,keyframes:[original]}),
 saveVideoAnnotationSnapshot:async(request,snapshot)=>{requests.push({request:structuredClone(request),snapshot:structuredClone(snapshot)});return {...reference,version:requests.length+1}},
 saveVideoAnnotationDocument:async()=>{throw Error('Unified save must use its prompt snapshot')}
};
const mount=async(saved=false)=>{
 host=document.createElement('main');document.body.append(host);root=createRoot(host);
 const draft={prompt:saved?'前文'+marker+'后文':'前文后文',annotationPrompt:{schemaVersion:1,bindings:saved?[binding]:[]},source,modelConfigId:'model',referenceAssetIds:[],...(saved?{annotationDocument:reference}:{})};
 flushSync(()=>root.render(h(VideoAdvancedEditor,{draft,contextKey:'history-target',presentation:'embedded',api,closeOnSave:false,onSave:value=>saves.push(structuredClone(value)),onClose:()=>{}})));
 await wait(()=>!auditButton('选择').disabled,'annotation load');await paint();
};
const body=()=>host.querySelector('.unified-video-prompt-editor__body');
const canvas=()=>host.querySelector('.video-annotation-canvas');
const chips=()=>body().querySelectorAll('[data-binding-id]');
const shapeCount=()=>new Set([...canvas()?.querySelectorAll('[data-annotation-id]')??[]].map(element=>element.getAttribute('data-annotation-id'))).size;
const pointerEvents=[];
for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])document.addEventListener(type,event=>{
 if(!canvas()?.contains(event.target))return;
 pointerEvents.push({type,trusted:event.isTrusted,x:event.clientX,y:event.clientY,button:event.button,buttons:event.buttons,pointerId:event.pointerId,tool:canvas()?.getAttribute('data-tool'),shapes:shapeCount()});
}, {capture:true,passive:true});
const traceInputAck=type=>pointerEvents.push({type,tool:canvas()?.getAttribute('data-tool'),shapes:shapeCount(),undoDisabled:auditButton('撤销标注').disabled});
const key=async(code,modifiers=['control'])=>{
 body().focus();await auditBridge().input({type:'keyDown',keyCode:code,modifiers});await auditBridge().input({type:'keyUp',keyCode:code,modifiers});await paint();
};
const draw=async()=>{
 try{
  await clickAudit(auditButton('矩形'));await wait(()=>canvas()?.getAttribute('data-tool')==='rectangle'&&canvas(),'rectangle tool');
  const r=canvas().getBoundingClientRect(),before=new Set([...canvas().querySelectorAll('[data-annotation-id]')].map(element=>element.getAttribute('data-annotation-id'))),start=pointerEvents.length;
  const from={x:r.left+r.width*.3,y:r.top+r.height*.3},to={x:r.left+r.width*.6,y:r.top+r.height*.6};
  const received=type=>pointerEvents.slice(start).find(event=>event.type===type&&event.trusted&&event.pointerId===down?.pointerId&&event.x===Math.round(to.x)&&event.y===Math.round(to.y));
  check(r.width>0&&r.height>0,'Working canvas has no drawable area');
  await auditBridge().input({type:'mouseMove',...from});traceInputAck('ack:initial-move');
  await auditBridge().input({type:'mouseDown',...from,button:'left'});traceInputAck('ack:down');
  const down=await wait(()=>pointerEvents.slice(start).find(event=>event.type==='pointerdown'&&event.trusted&&event.buttons===1)&&shapeCount()===before.size+1&&pointerEvents.slice(start).find(event=>event.type==='pointerdown'&&event.trusted),'trusted drawing start');
  // The bridge waits for RAF, which does not acknowledge consumption of a
  // coalescible pointer move. Release only after the real drag changes geometry.
  await auditBridge().input({type:'mouseMove',...to,modifiers:['leftButtonDown']});traceInputAck('ack:draw-move');
  await wait(()=>{
   const rectangle=[...canvas().querySelectorAll('[data-annotation-id]')].find(element=>!before.has(element.getAttribute('data-annotation-id')))?.querySelector('rect');
   return received('pointermove')?.buttons===1&&rectangle&&Number(rectangle.getAttribute('width'))>1&&Number(rectangle.getAttribute('height'))>1;
  },'trusted drag and expanded rectangle');traceInputAck('observed:draw-move');
  await auditBridge().input({type:'mouseUp',...to,button:'left'});traceInputAck('ack:up');
  await wait(()=>received('pointerup')&&shapeCount()===before.size+1&&!auditButton('撤销标注').disabled,'committed drawing history');
  traceInputAck('observed:history');await paint();
 }finally{console.info('[drawing-pointer-trace] '+JSON.stringify(pointerEvents))}
};
const openReference=async()=>{
 const chip=chips()[0];check(chip,'Frame label disappeared');
 chip.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));chip.click();await wait(canvas,'reopened frame');await paint();
};
document.addEventListener('keydown',event=>events.push({key:event.key,trusted:event.isTrusted,shift:event.shiftKey}),true);
`

async function runHistoryAudit(label: string, module: string) {
  const repository = resolve(process.cwd(), '../..')
  const directory = resolve(repository, 'output/video-edit-unified-prompt-repair-2026-10-12')
  await mkdir(directory, { recursive: true })
  try {
    const audit = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
      label,
      module,
      graphics: 'warp',
    })
    await cp(resolve(repository, audit.directory), resolve(directory, label), { recursive: true })
    expect(Object.values(audit.result.checks).every(Boolean)).toBe(true)
  } catch (error) {
    const evidence = String(error).match(/output[\\/]renderer-audits[\\/][^\r\n]+/)?.[0]
    if (evidence)
      await cp(resolve(repository, evidence), resolve(directory, `${label}-failed-${Date.now()}`), { recursive: true })
    throw error
  }
}

it('starts ordinary marking from a clean frame and restores saved marks only through an explicit frame reference', async () => {
  await runHistoryAudit(
    'video-unified-fresh-marking',
    `${historyFixture}
runRendererAudit(async()=>{
 await mount(true);
 const initialPrompt=body().innerText;
 check(!canvas(),'Opening advanced edit restored a marking workspace');
 await clickAudit(auditButton('矩形'));await wait(canvas,'fresh marking frame');await paint();
 check(shapeCount()===0,'Ordinary marking automatically restored the previous saved rectangle');
 check(body().innerText===initialPrompt&&chips().length===1,'Starting a new marking operation discarded saved prompt content');
 await auditBridge().capture('ordinary-marking-fresh');
 await clickAudit(auditButton('取消'));await paint();
 await openReference();check(shapeCount()===1,'Explicit frame reference no longer restores its saved rectangle');
 check(body().innerText===initialPrompt,'Explicit frame editing changed surrounding text');
 await auditBridge().capture('explicit-saved-frame');
 root.unmount();await mount(true);
 await clickAudit(auditButton('矩形'));await wait(canvas,'fresh marking after reopen');await paint();
 check(shapeCount()===0,'Closing and reopening restored an implicit marking draft');
 root.unmount();return {checks:{freshDefault:true,savedPromptPreserved:true,explicitReferenceRestores:true,reopenFresh:true},requests,events};
});`,
  )
}, 90_000)

it('keeps confirmed Add in prompt history and restores the matching opened preview in Electron', async () => {
  await runHistoryAudit(
    'video-unified-add-history',
    `${historyFixture}
runRendererAudit(async()=>{
 await mount();await clickAudit(auditButton('选择'));await wait(canvas,'captured frame');
 await clickAudit(auditButton('添加至输入框'));await wait(()=>chips().length===1,'added frame label');await paint();
 check(auditButton('撤销标注').disabled&&!canvas(),'Graph undo can remove a confirmed Add independently of the prompt');
 check(auditButton('重做标注').disabled,'Graph redo is available without a working frame');
 await openReference();await key('Z');
 check(chips().length===0&&!canvas(),'Prompt undo left an opened preview for a removed confirmed frame');
 check(body().innerText==='前文后文','Undo Add removed surrounding free text');
 await key('Z',['control','shift']);check(chips().length===1&&canvas(),'Prompt redo did not restore the matching selected frame preview');
 await auditBridge().capture('confirmed-add-restored-preview');
 await clickAudit(auditButton('保存'));await wait(()=>saves.length===1,'save restored Add');
 const savedBinding=requests[0].snapshot.annotationPrompt.bindings[0];
 check(requests[0].request.keyframes.length===1&&savedBinding.entryId===requests[0].request.keyframes[0].entryId&&requests[0].snapshot.prompt.includes(encodeWorkflowMaterialMention(savedBinding.bindingId)),'Prompt redo and saved frame list diverged');
 check(events.some(event=>event.trusted&&event.key.toLowerCase()==='z'&&!event.shift)&&events.some(event=>event.trusted&&event.key.toLowerCase()==='z'&&event.shift),'History was not exercised with native keyboard events');
 root.unmount();return {checks:{graphHistoryLocal:true,promptUndoAdd:true,cleanDeletedPreview:true,redoPreview:true,prosePreserved:true,saveMatches:true,nativeHistoryKeys:true},requests,events};
});`,
  )
}, 90_000)

it('rebases an unchanged open frame when prompt undo restores older confirmed graphics in Electron', async () => {
  await runHistoryAudit(
    'video-unified-open-frame-history',
    `${historyFixture}
runRendererAudit(async()=>{
 await mount(true);await openReference();check(shapeCount()===1,'Initial frame graphic missing');
 await draw();check(shapeCount()===2&&!auditButton('撤销标注').disabled,'Drawing was not added to local graph history: shapes='+shapeCount()+' undoDisabled='+auditButton('撤销标注').disabled);
 await clickAudit(auditButton('添加至输入框'));await wait(()=>!canvas(),'updated frame confirmation');
 await openReference();check(shapeCount()===2,'Updated frame did not reopen');
 const promptBefore=body().innerText;await key('Z');
 check(shapeCount()===1,'Prompt undo restored staged A but kept the clean open working copy B');
 check(body().innerText===promptBefore,'Updating frame graphics moved its label or surrounding text');
 check(auditButton('撤销标注').disabled,'Rebased clean frame retained unrelated graph history');
 await key('Z',['control','shift']);check(shapeCount()===2,'Prompt redo did not rebase the open preview to B');
 await key('Z');body().dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,bubbles:true,cancelable:true}));await paint();
 check(shapeCount()===2,'Ctrl+Y did not rebase the open preview to B');
 await key('Z');await auditBridge().capture('clean-frame-rebased-after-prompt-undo');
 await clickAudit(auditButton('保存'));await wait(()=>saves.length===1,'save restored graphics');
 check(requests[0].request.keyframes[0].objects.length===1&&requests[0].request.keyframes[0].objects[0].id===object.id,'Save persisted graphics different from the restored preview');
 root.unmount();return {checks:{workingGraphUndo:true,cleanUndoRebased:true,redoRebased:true,stablePrompt:true,savePreviewMatches:true},requests,events,pointerEvents};
});`,
  )
}, 90_000)

const hookHistoryFixture = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {useVideoAnnotations} from '/src/renderer/src/components/generation/useVideoAnnotations.ts';
import {VideoAnnotationThumbnail} from '/src/renderer/src/components/generation/VideoAnnotationObjects.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
const source={kind:'asset',assetId:'restore-source'},reference={id:'restore-document',version:1,sourceRevision:'revision'};
const frame={id:'restore-frame',sourceRevision:'revision',timestamp:1,requestedTimestamp:1,width:640,height:360,durationSeconds:8,previewUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>')};
const object={id:'rectangle',type:'rectangle',color:'#ff0000',width:.01,points:[{x:.1,y:.1},{x:.4,y:.4}]};
const original={entryId:'restore-entry',frame,objects:[object],description:''};let state,unified=true,twoLevel=true;
const requests=[],errors=[],host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const api={loadVideoAnnotationDocument:async()=>({schemaVersion:3,reference,source,keyframes:[original]}),captureVideoAnnotationFrame:async({timestamp})=>({...frame,id:'capture-'+timestamp,timestamp,requestedTimestamp:timestamp}),saveVideoAnnotationDocument:async request=>{requests.push(structuredClone(request));return reference}};
function Probe(){state=useVideoAnnotations({source,reference,contextKey:'restore-target',api,onError:message=>errors.push(message),twoLevelConfirmation:twoLevel,unifiedPrompt:unified});return state.frame?h(VideoAnnotationThumbnail,{frame:state.frame.frame,objects:state.frame.objects,chinese:true}):h('output',null,'No open frame')}
const mount=async()=>{flushSync(()=>root.render(h(Probe)));await wait(()=>state.loaded&&!state.busy,'hook frame load');await paint()};
const change=async(operation)=>{flushSync(operation);await paint()};
const color=()=>host.querySelector('.video-annotation-thumbnail g')?.getAttribute('stroke');
`

it('preserves unconfirmed graphics across restored or removed confirmed baselines in Electron', async () => {
  await runHistoryAudit(
    'video-unified-dirty-frame-restore',
    `${hookHistoryFixture}
runRendererAudit(async()=>{
 await mount();await change(()=>state.select(original.entryId));await change(()=>state.change([{...object,color:'#00ff00'}]));
 const working=structuredClone(state.frame);check(state.hasWorkingChanges()&&color()==='#00ff00','Unconfirmed graphics did not become pending');
 const blue={...original,objects:[{...object,color:'#0000ff'}]};await change(()=>state.replaceStagedEntries([blue]));
 check(JSON.stringify(state.frame)===JSON.stringify(working)&&state.hasWorkingChanges()&&color()==='#00ff00','Prompt restore silently discarded or confirmed pending graphics');
 await change(()=>state.replaceStagedEntries([working]));
 check(state.hasWorkingChanges(),'Equivalent prompt restore silently confirmed an unadded graph edit');
 await change(()=>state.replaceStagedEntries([]));check(state.hasWorkingChanges()&&color()==='#00ff00','Removing staged baseline discarded pending graphics');
 let rejected=false;try{await state.save(undefined)}catch(error){rejected=String(error).includes('annotation_working_unconfirmed')}
 check(rejected&&requests.length===0,'Save bypassed unconfirmed graphics after a prompt restore');
 await change(()=>state.undo());check(state.hasWorkingChanges(),'Graph undo silently accepted a frame whose confirmed baseline was removed');
 await change(()=>state.cancelWorking());check(!state.frame&&!state.hasWorkingChanges(),'Explicit cancellation failed to clear pending restoration');
 await change(()=>state.replaceStagedEntries([original]));await change(()=>state.select(original.entryId));check(color()==='#ff0000'&&!state.hasWorkingChanges(),'Reopened frame did not use the restored confirmed baseline');
 root.unmount();return {checks:{dirtyCopyPreserved:true,explicitAddStillRequired:true,removedBaselinePending:true,saveBlocked:true,cancelClears:true,reopenMatches:true},requests,errors};
});`,
  )
}, 90_000)

it('limits unified graph commands to the current frame without changing legacy owner history in Electron', async () => {
  await runHistoryAudit(
    'video-unified-graph-history-boundary',
    `${hookHistoryFixture}
runRendererAudit(async()=>{
 await mount();await change(()=>state.select(original.entryId));await change(()=>state.change([{...object,color:'#00ff00'}]));
 check(state.canUndo,'Current working graphics cannot undo');await change(()=>state.undo());check(color()==='#ff0000'&&!state.hasWorkingChanges()&&state.canRedo,'Working graph undo did not restore its baseline');
 await change(()=>state.replaceStagedEntries(structuredClone(state.stagedEntries)));check(state.canRedo&&!state.hasWorkingChanges(),'Restoring unchanged prompt metadata discarded independent graph redo');
 await change(()=>state.redo());check(color()==='#00ff00'&&state.hasWorkingChanges(),'Working graph redo did not restore its edit');
 await change(()=>state.addWorking());const confirmed=JSON.stringify(state.stagedEntries);
 check(!state.canUndo&&!state.canRedo,'Unified graph flags include confirmed owner history');
 await change(()=>state.undo());await change(()=>state.redo());check(JSON.stringify(state.stagedEntries)===confirmed,'Graph commands changed a confirmed frame without a prompt transaction');
 await change(()=>state.select(original.entryId));await change(()=>state.replaceStagedEntries([]));check(!state.frame,'Removing a clean confirmed frame kept its stale preview');
 await change(()=>state.replaceStagedEntries(JSON.parse(confirmed)));check(color()==='#00ff00'&&!state.hasWorkingChanges()&&!state.canUndo,'Restoring a removed frame did not restore its clean matching preview');
 await change(()=>state.cancelWorking());await state.capture(3);await paint();const captured=structuredClone(state.frame);
 await change(()=>state.replaceStagedEntries([]));check(JSON.stringify(state.frame)===JSON.stringify(captured),'Prompt restoration discarded a newly captured unadded frame');
 root.unmount();const legacyRoot=createRoot(host);unified=false;flushSync(()=>legacyRoot.render(h(Probe)));await wait(()=>state.loaded&&!state.busy,'legacy load');
 await change(()=>state.select(original.entryId));await change(()=>state.change([{...object,color:'#0000ff'}]));await change(()=>state.addWorking());
 check(state.canUndo,'Legacy two-level owner undo was disabled');await change(()=>state.undo());check(state.stagedEntries[0].objects[0].color==='#ff0000','Legacy two-level owner undo changed behavior');
 legacyRoot.unmount();return {checks:{graphUndoRedo:true,confirmedCommandsNoOp:true,removedPreviewCleared:true,restoredPreviewMatches:true,newCapturePreserved:true,legacyOwnerHistoryPreserved:true}};
});`,
  )
}, 90_000)
