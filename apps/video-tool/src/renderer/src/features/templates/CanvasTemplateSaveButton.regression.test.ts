import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('saves a Canvas from one metadata action and closes directly while preserving failed and unknown inputs', async () => {
  const { result } = await runElectronRendererAudit<{
    singleSave: boolean; cancelDirectly: boolean; closeDirectly: boolean; escapeDirectly: boolean
    existingVersion: boolean; recoveredWithoutDuplicate: boolean; defaultEditorGuarded: boolean; persistenceGuarded: boolean
  }>({ label: 'canvas-template-one-save', width: 1264, height: 781, graphics: 'warp',
    evidenceDirectory: 'ui-refinement-2026-10-23/agent-c', module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasTemplateSaveButton } from '/src/renderer/src/features/templates/CanvasTemplateSaveButton.tsx';
import { TemplateEditorDialog } from '/src/renderer/src/features/templates/TemplateEditorDialog.tsx';
import { workspaceLeaveBarrier } from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import { auditBridge, assertAudit as check, waitForAudit as wait, auditButton as button, setAuditValue as setValue, nextPaint as paint, escapeAudit, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
let flushCalls=0,queryCalls=0,prepareCalls=0,commitCalls=0,mode='flush',linked,retained,resolved=0,unreadable=false;
const requests=[],operations=new Map();
const metadata=title=>({title,description:'',tags:[],favorite:false,folderId:null});
const summary={id:'saved-template',kind:'canvas',...metadata('模板版本'),revision:3,version:2,createdAt:'2026-10-23T00:00:00Z',updatedAt:'2026-10-23T00:00:00Z',legacyCompatibility:false};
const inspection=request=>({operationId:request.operationId,metadata:request.metadata,graphRevision:7,sourceKind:'canvas',state:'captured',nodeCount:2,edgeCount:0,outputCount:1,originalBytes:0,includesExamples:true,requiredSlots:[],externalDependencies:[],runtimeBindingHints:[]});
const api={onWorkbenchTemplateProgress:()=>()=>{},getCanvasTemplateEditContext:async()=>linked,queryWorkbenchTemplates:async()=>({revision:1,items:[],folders:[],total:0}),listWorkbenchTemplateOperations:async()=>[],onWorkbenchTemplatesChanged:()=>()=>{},
 getWorkbenchTemplate:async()=>({template:summary,versions:[]}),
 getCanvasTemplateSaveStatus:async id=>{queryCalls++;if(unreadable)throw Error('Synthetic unavailable reply');const record=operations.get(id);return record?{operationId:id,state:record.state,running:false,canResume:record.state!=='completed',canCancel:record.state!=='completed',...(record.state==='captured'?{inspection:inspection(record.request)}:{}),...(record.state==='completed'?{savedTemplate:summary}:{})}:{operationId:id,state:'not_found',running:false,canResume:false,canCancel:false}},
 prepareCanvasTemplate:async request=>{prepareCalls++;requests.push(structuredClone(request));operations.set(request.operationId,{request:structuredClone(request),state:mode==='reject'?'accepted':'captured'});if(mode==='reject')throw Object.assign(Error('Definite revision conflict'),{code:'template_revision_conflict'});if(mode==='capture-ack')throw Error('Lost capture reply');return inspection(request)},
 commitCanvasTemplateSave:async id=>{commitCalls++;const record=operations.get(id);check(record?.state==='captured','Commit before capture');if(mode==='unknown'){unreadable=true;throw Error('Unknown commit reply')}record.state='completed';linked={workspaceItemId:'one-save-canvas',title:record.request.metadata.title,folderId:null,templateId:summary.id,baseTemplateVersion:2,templateRevision:3,savedGraphRevision:7};if(mode==='commit-ack')throw Error('Lost commit reply');return summary},
 cancelTemplateOperation:async id=>{const record=operations.get(id);if(record)record.state='cancelled';return{operationId:id,state:'cancelled'}}};
const dialog=()=>document.querySelector('.template-editor-dialog');
const click=async el=>{check(el,'Missing click target');el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(el.contains(document.elementFromPoint(x,y)),'Click occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const noTechnicalUi=()=>check(!/冻结当前画板|查回并重试|确认保存模板|保留未保存的修改|上次保存的结果尚未确认/u.test(dialog()?.textContent??''),'Technical or extra confirmation UI leaked');
const render=restored=>flushSync(()=>root.render(h(CanvasTemplateSaveButton,{api,language:'zh',workspaceItemId:'one-save-canvas',title:'完整画板',graphRevision:7,retainCanvasDraft:async value=>{if(mode==='retain-failed')throw Error('Synthetic draft persistence failure');retained=structuredClone(value)},onTemplateResolved:async()=>{resolved++},...(restored?{restoredTemplateDraft:restored}:{}),flushWorkflow:async()=>{flushCalls++;if(mode==='flush')throw Error('Definite Canvas save failure');return{projectId:'one-save-canvas',revision:7}}})));
runRendererAudit(async()=>{
 render();await click(button('保存模板'));await wait(dialog,'metadata');noTechnicalUi();
 await setValue(dialog().querySelector('input[required]'),'失败输入保留');await click(button('保存',dialog()));await wait(()=>dialog()?.querySelector('[role=alert]'),'save failure');
 check(!dialog().querySelector('input[required]').readOnly,'Definite failure locked input');check(dialog().querySelector('input[required]').value==='失败输入保留','Failure lost metadata');check(queryCalls===0&&prepareCalls===0&&commitCalls===0,'Template submitted before save barrier');noTechnicalUi();
 await auditBridge().capture('01-failure-preserves-input');await click(button('取消',dialog()));await wait(()=>!dialog(),'cancel returns to Canvas');check(!document.querySelector('.template-confirm'),'Cancel opened confirmation');
 await click(button('保存模板'));await wait(dialog,'retained metadata');check(dialog().querySelector('input[required]').value==='失败输入保留','Cancel lost retained metadata');await click(button('关闭',dialog()));await wait(()=>!dialog(),'close returns to Canvas');
 await click(button('保存模板'));await wait(dialog,'escape metadata');await escapeAudit();await wait(()=>!dialog(),'Escape returns to Canvas');
 mode='capture-ack';await click(button('保存模板'));await wait(dialog,'single save metadata');await setValue(dialog().querySelector('input[required]'),'一次保存');
 const save=button('保存',dialog());flushSync(()=>{save.click();save.click()});await wait(()=>!dialog(),'one action saved');check(prepareCalls===1&&commitCalls===1,'Duplicate save or extra confirmation');check(!document.querySelector('.template-transfer-dialog'),'Second save layer appeared');check(resolved===1,'Save not resolved');
 await auditBridge().capture('02-one-save-returned-to-canvas');
 mode='commit-ack';await click(button('保存模板'));await wait(dialog,'existing template metadata');await setValue(dialog().querySelector('input[required]'),'已有模板新版本');await click(button('保存',dialog()));await wait(()=>!dialog(),'existing version saved');
 check(requests[1].templateId==='saved-template'&&requests[1].expectedTemplateRevision===3,'Existing template update lost identity/revision');check(prepareCalls===2&&commitCalls===2,'Lost commit reply duplicated a version');
 mode='unknown';await click(button('保存模板'));await wait(dialog,'unknown editor');await setValue(dialog().querySelector('input[required]'),'未知结果输入');await click(button('保存',dialog()));await wait(()=>dialog()?.querySelector('[role=alert]'),'unknown result');
 check(dialog().querySelector('input[required]').readOnly,'Unresolved request became editable');noTechnicalUi();const exact=JSON.stringify(requests[2]),identity=requests[2].operationId,counts={flushCalls,prepareCalls,commitCalls};
 await auditBridge().capture('03-unknown-same-save-action');await click(button('取消',dialog()));await wait(()=>!dialog(),'unknown cancel directly');check(retained.request.operationId===identity,'Close did not retain exact accepted request');
 flushSync(()=>root.render(null));await paint();unreadable=false;operations.get(identity).state='completed';render(retained);await click(button('保存模板'));await wait(dialog,'restored accepted request');check(dialog().querySelector('input[required]').value==='未知结果输入'&&dialog().querySelector('input[required]').readOnly,'Restore lost frozen input');await click(button('保存',dialog()));await wait(()=>!dialog(),'receipt resolved in background');check(flushCalls===counts.flushCalls&&prepareCalls===counts.prepareCalls&&commitCalls===counts.commitCalls&&JSON.stringify(requests[2])===exact,'Recovery recaptured or duplicated save');
 mode='reject';await click(button('保存模板'));await wait(dialog,'definite rejection');await click(button('保存',dialog()));await wait(()=>dialog()?.querySelector('[role=alert]'),'definite conflict');check(!dialog().querySelector('input[required]').readOnly,'Confirmed non-commit remained locked');await setValue(dialog().querySelector('input[required]'),'修正后');await click(button('取消',dialog()));await wait(()=>!dialog(),'definite rejection direct cancel');
 await click(button('保存模板'));await wait(dialog,'leave barrier editor');await setValue(dialog().querySelector('input[required]'),'离开前保留');mode='retain-failed';let leaveBlocked=false;try{await workspaceLeaveBarrier.prepare('workspace')}catch{leaveBlocked=true}check(leaveBlocked&&dialog()?.querySelector('input[required]').value==='离开前保留','Persistence failure escaped workspace barrier or lost input');mode='reject';await workspaceLeaveBarrier.prepare('workspace');await wait(()=>!dialog(),'workspace departure direct close');check(retained.metadata.title==='离开前保留','Departure lost template draft');
 flushSync(()=>root.render(h(TemplateEditorDialog,{seed:{key:'ordinary-editor',title:'提示词模板',metadata:metadata('原有表单'),copied:true,prompt:'保留普通表单保护'},folders:[],language:'zh',onSave:async()=>{},onClose:()=>root.render(null)})));await paint();await click(button('取消',dialog()));await wait(()=>document.querySelector('.template-confirm'),'ordinary form guard');check(dialog().textContent.includes('保留未保存的修改'),'Ordinary template guard removed');
 await auditBridge().capture('04-ordinary-form-protection-retained');flushSync(()=>root.unmount());return{singleSave:true,cancelDirectly:true,closeDirectly:true,escapeDirectly:true,existingVersion:true,recoveredWithoutDuplicate:true,defaultEditorGuarded:true,persistenceGuarded:true};
});` })
  expect(result).toEqual({ singleSave: true, cancelDirectly: true, closeDirectly: true, escapeDirectly: true,
    existingVersion: true, recoveredWithoutDuplicate: true, defaultEditorGuarded: true, persistenceGuarded: true })
}, 60000)
