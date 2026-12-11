import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('keeps save failure concise, protects pending retries and restores native editing without recovery controls', async () => {
  const { result } = await runElectronRendererAudit<{ retryCalls: number; locateCalls: number; edited: string }>({ label: 'canvas-save-failure-interaction', width: 1264, height: 781, module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasToolbar } from '/src/renderer/src/features/canvas/components/CanvasToolbar.tsx';
import { auditBridge, assertAudit as check, waitForAudit as wait, auditButton as button, nextPaint as paint, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
let retryCalls=0,locateCalls=0,rejectRetry,resolveRetry;
const dialog=()=>document.querySelector('.template-editor-dialog');
const click=async(el)=>{check(el,'Missing input');el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(el.contains(document.elementFromPoint(x,y)),'Native click occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const key=async(keyCode)=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint()};
const render=(code,language='zh')=>flushSync(()=>root.render(h('div',null,
 h(CanvasToolbar,{language,labels:{undo:'撤销',redo:'重做'},persistenceStatus:'error',persistenceLabel:language==='zh'?'保存失败':'Save failed',activeRunsLabel:'0个任务',mutationsDisabled:false,pastCount:1,futureCount:0,execute:()=>{},
  saveFailure:{errorCode:code,retry:()=>{retryCalls++;return new Promise((resolve,reject)=>{resolveRetry=resolve;rejectRetry=reject})},locate:()=>{locateCalls++}}}),
 h('textarea',{'aria-label':'画板编辑',defaultValue:''}))));
const checkSimpleDialog=()=>{
 check(!/恢复副本|副本已保留|已确认保存版本|recovery copy|Confirmed saved revision/i.test(dialog().textContent),'Recovery or revision UI returned');
 check(!document.body.textContent.includes('SECRET_ERROR')&&!document.body.textContent.includes('C:/private'),'Sensitive error leaked');
};
runRendererAudit(async()=>{
 render('canvas_frame_dependency_invalid');const opener=button('处理画板保存失败');await click(opener);await wait(dialog,'save failure dialog');
 check(dialog().textContent.includes('固定帧引用已失效'),'Safe actionable reason missing');checkSimpleDialog();
 await click(button('重试本次保存',dialog()));await wait(()=>rejectRetry,'retry submitted');
 const pending=button('正在重试…',dialog());check(pending.disabled&&pending.getAttribute('aria-busy')==='true','Pending retry was not disabled and busy');
 check([...dialog().querySelectorAll('button')].every(control=>control.disabled),'Pending retry left a modal action enabled');
 check(!/已保存|保存成功|Saved|Save complete/.test(dialog().textContent),'Pending retry claimed success');
 await click(pending);await click(button('继续编辑',dialog()));await key('Escape');check(dialog()&&retryCalls===1,'Pending retry duplicated or closed early');checkSimpleDialog();
 await auditBridge().capture('01-save-retry-pending');rejectRetry(Error('C:/private/source/SECRET_ERROR stack'));
 await wait(()=>dialog()?.textContent.includes('保存尚未完成'),'retry failure');check(!button('重试本次保存',dialog()).disabled,'Failed retry remained disabled');checkSimpleDialog();
 await auditBridge().capture('02-save-retry-failed');await click(button('继续编辑',dialog()));await wait(()=>!dialog(),'continue editing');await wait(()=>document.activeElement===opener,'opener focus restoration');
 const editor=document.querySelector('textarea[aria-label="画板编辑"]');await click(editor);await key('Enter');check(editor.value.length===1,'Native editing did not resume');
 render('C:/private/SECRET_ERROR');await click(button('处理画板保存失败'));await wait(dialog,'unknown failure');check(dialog().textContent.includes('尚无法确认'),'Unknown outcome explanation missing');checkSimpleDialog();
 await click(button('定位问题节点',dialog()));await wait(()=>!dialog(),'locate closes modal');check(locateCalls===1,'Locate action missing');await wait(()=>document.activeElement===opener,'locate focus restoration');
 await click(opener);await wait(dialog,'reopened failure');await click(button('重试本次保存',dialog()));await wait(()=>retryCalls===2,'second explicit retry');
 check(button('正在重试…',dialog()).disabled&&dialog(),'Retry closed before acknowledgement');checkSimpleDialog();
 resolveRetry({id:'acknowledged-canvas'});await wait(()=>!dialog(),'acknowledged retry closes modal');await wait(()=>document.activeElement===opener,'successful retry focus restoration');
 render('canvas_command_identity_conflict','en');const englishOpener=button('Resolve Canvas save failure');await click(englishOpener);await wait(dialog,'English conflict');check(dialog().textContent.includes('save content conflicts'),'English concise conflict reason missing');checkSimpleDialog();
 await auditBridge().capture('03-simple-save-failure-en');await key('Escape');await wait(()=>!dialog(),'escape resumes editing');await wait(()=>document.activeElement===englishOpener,'Escape focus restoration');
 const edited=editor.value;flushSync(()=>root.unmount());return {retryCalls,locateCalls,edited};
});` })
  expect(result).toEqual({ retryCalls: 2, locateCalls: 1, edited: '\n' })
}, 60000)
