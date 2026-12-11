import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const fixture = `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAnnotationSessionInput} from '/src/renderer/src/components/generation/VideoAnnotationSessionInput.tsx';
import {encodeWorkflowMaterialMention,createVideoAnnotationPromptBinding} from '@hoodmagic/video-core';
import {assertAudit as check,nextPaint as paint,runRendererAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#555"/></svg>');
const frames=['one','two'].map((entryId,i)=>({entryId,frame:{id:'frame-'+i,sourceRevision:'r',timestamp:3+i*.04,requestedTimestamp:3+i*.04,width:640,height:360,durationSeconds:5,previewUrl:image},objects:[{id:'mark-'+i,type:'rectangle',color:'#ff0000',width:.01,points:[{x:.1,y:.1},{x:.4,y:.4}]}]}));
const bindings=frames.map(createVideoAnnotationPromptBinding),annotationPrompt={schemaVersion:1,bindings},markers=bindings.map(b=>encodeWorkflowMaterialMention(b.bindingId));
const initial='前文'+markers[0]+'第一帧修改\\n第二行'+markers[1]+'第二帧修改尾文';
let value,control,currentFrames,currentMetadata,setDisabled,restoreCount=0,writes=[];
const host=document.createElement('main');host.style.cssText='width:560px;margin:60px auto';document.body.append(host);const root=createRoot(host);
function Fixture(){const [text,setText]=useState(initial),[metadata,setMetadata]=useState({annotationPrompt,frames}),[disabled,disable]=useState(false);value=text;currentFrames=metadata.frames;currentMetadata=metadata;setDisabled=disable;return h(VideoAnnotationSessionInput,{entries:metadata.frames,value:text,annotationPrompt:metadata.annotationPrompt,onChange:v=>{writes.push(v);setText(v)},chinese:true,disabled,scopeKey:'owner-source-r',historyMetadata:metadata,onRestoreMetadata:m=>{restoreCount++;setMetadata(m)},onEdit:()=>{},onAddFrame:()=>{},controllerRef:c=>control=c,action:h('button',null,'保存')})}
const body=()=>host.querySelector('[contenteditable]');
const key=async(key,ctrlKey=false,shiftKey=false)=>{body().dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey,shiftKey,bubbles:true,cancelable:true}));await paint()};
const setText=async text=>{body().focus();body().textContent=text;body().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));await paint()};
async function mount(){flushSync(()=>root.render(h(Fixture)));await paint();}
`

it('deletes the actual cross-label selection, preserves surrounding prose and undoes the final reference', async () => {
  const audit = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-continuous-selection-history',
    graphics: 'warp',
    width: 700,
    height: 560,
    module:
      fixture +
      `runRendererAudit(async()=>{
 await mount();const firstBody=body();body().focus();
 const start=2+markers[0].length,end=initial.length-'尾文'.length;
 control.restoreSelection({start,end});await key('Delete');
 check(value==='前文'+markers[0]+'尾文','Selection deletion changed text outside the selected range');
 check(host.querySelectorAll('[data-video-frame-reference]').length===1,'Selection did not delete the selected reference');
 await key('z',true);check(value===initial,'One undo did not restore the entire cross-label selection');
 control.restoreSelection({start:0,end:2});await key('Backspace');check(value===initial.slice(2)&&currentFrames.length===2,'Text-only deletion removed a frame image');
 await key('z',true);check(value===initial,'Text undo lost multiline prose');
 control.restoreSelection({start:0,end:value.length});await key('Delete');check(value===''&&body()===firstBody,'Deleting all content unmounted the editor');
 await key('z',true);check(value===initial&&host.querySelectorAll('[data-video-frame-reference]').length===2,'Undo failed after the final reference was deleted');
 control.removeReference(bindings[0].bindingId);control.removeReference(bindings[1].bindingId);await paint();
 check(value==='前文第一帧修改\\n第二行第二帧修改尾文','Reference removal deleted free text');await key('z',true);check(value.includes(markers[1]),'Last reference cannot be restored');
 await auditBridge().capture('continuous-selection-restored');root.unmount();return {crossLabelSelection:true,oneUndo:true,textKeepsImages:true,multiline:true,lastReferenceUndo:true,stableHost:true};
});`,
  })
  expect(Object.values(audit.result).every(Boolean)).toBe(true)
}, 60_000)

it('isolates readonly keyboard, deletion, clipboard and undo events from owner state', async () => {
  const audit = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-continuous-readonly',
    graphics: 'warp',
    module:
      fixture +
      `runRendererAudit(async()=>{
 await mount();body().focus();control.restoreSelection({start:0,end:2});await key('Delete');
 const before=value,steps=writes.length;flushSync(()=>setDisabled(true));await paint();
 for(const event of [new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}),new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}),new InputEvent('beforeinput',{inputType:'deleteContentBackward',bubbles:true,cancelable:true})])body().dispatchEvent(event);
 const data=new DataTransfer();data.setData('text/plain','不能插入');body().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));body().dispatchEvent(new ClipboardEvent('cut',{bubbles:true,cancelable:true,clipboardData:new DataTransfer()}));await paint();
 check(value===before&&writes.length===steps,'Readonly events mutated the prompt owner');
 check(await control.flush()===before,'Explicit flush lost the last authored character');
 root.unmount();return {readonlyUndo:true,readonlyDelete:true,readonlyPaste:true,readonlyCut:true,explicitFlush:true};
});`,
  })
  expect(Object.values(audit.result).every(Boolean)).toBe(true)
}, 60_000)

it('orders text undo and image replacement in the same prompt transaction history', async () => {
  const audit = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-continuous-image-history',
    graphics: 'warp',
    module:
      fixture +
      `runRendererAudit(async()=>{
 await mount();const nextFrames=frames.map((entry,i)=>i?entry:{...entry,frame:{...entry.frame,previewUrl:image+'#new'},objects:[{...entry.objects[0],color:'#00ff00'}]});
 control.commitSnapshot(value,{annotationPrompt,frames:nextFrames});await paint();check(currentFrames[0].objects[0].color==='#00ff00','Replacement did not update image metadata');
 await setText('替换图片之后的正文');await key('z',true);check(value===initial&&currentFrames[0].objects[0].color==='#00ff00','Text undo lost the replacement image');
 await key('z',true);check(value===initial&&currentFrames[0].objects[0].color==='#ff0000','Next undo did not restore the previous frame image');
 await key('y',true);check(currentFrames[0].objects[0].color==='#00ff00','Windows redo did not restore the same image identity');
 root.unmount();return {imageTransaction:true,textUndoPreservesLatestImage:true,orderedImageUndo:true,imageRedo:true};
});`,
  })
  expect(Object.values(audit.result).every(Boolean)).toBe(true)
}, 60_000)
