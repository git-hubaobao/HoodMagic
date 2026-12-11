import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('adds locally, focuses the unified prompt reference, and saves only confirmed frames', async () => {
  const { result } = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-editor-two-confirmations',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import '/src/renderer/src/styles/renderer.css';
import {assertAudit as check,clickAudit as click,auditButton as button,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#646464"/></svg>');
const requests=[],hostSaves=[];let captures=0;
const draft={prompt:'总体要求保持',modelConfigId:'',source:{kind:'asset',assetId:'source'},duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',referenceAssetIds:['ordinary']};
const api={captureVideoAnnotationFrame:async({timestamp})=>({id:'frame-'+(++captures),sourceRevision:'rev',timestamp,requestedTimestamp:timestamp,width:360,height:640,durationSeconds:4,previewUrl:image}),loadVideoAnnotationDocument:async()=>{throw Error('Unexpected load')},saveVideoAnnotationDocument:async request=>{requests.push(structuredClone(request));return {id:'document',version:requests.length,sourceRevision:'rev'}}};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
flushSync(()=>root.render(h(VideoAdvancedEditor,{draft,contextKey:'target',api,onSave:value=>hostSaves.push(value),onClose:()=>{},closeOnSave:false})));await paint();
check(!button('保存').disabled&&captures===0,'Initial authored prompt was lost or an empty editor captured a frame');
check(!document.body.textContent.includes('修改描述'),'Editor retained a permanent form heading');
await click(button('矩形'));await wait(()=>document.querySelector('.video-annotation-canvas'),'working canvas');
const canvas=document.querySelector('.video-annotation-canvas'),r=canvas.getBoundingClientRect();
for(const [type,x,y,buttons] of [['pointerdown',.2,.2,1],['pointermove',.6,.6,1],['pointerup',.6,.6,0]])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:r.left+r.width*x,clientY:r.top+r.height*y,pointerId:1,buttons,button:0}));
await paint();check(!button('保存').disabled,'Authored current-frame changes left Save permanently disabled');
await click(button('保存'));check(requests.length===0&&hostSaves.length===0&&!!document.querySelector('.video-annotation-working-notice'),'Unconfirmed first-frame Save did not offer an explicit resolution');
await click(button('继续编辑'));check(!!document.querySelector('.video-annotation-canvas'),'Keep editing discarded the first working frame');
await click(button('添加至输入框'));
check(requests.length===0&&hostSaves.length===0,'Add reached host persistence');
check(!document.querySelector('.video-annotation-canvas'),'Add did not return to a clean preview');
const input=await wait(()=>document.querySelector('.unified-video-prompt-editor__body'),'unified prompt');
check(document.activeElement===input&&input.querySelector('[data-binding-id]')&&!document.querySelector('[data-annotation-description]'),'Add did not insert the confirmed frame reference into the unified prompt');
check(input.dataset.placeholder==='描述修改内容','Missing unified prompt placeholder');
await click(button('保存'));check(requests.length===1&&!('description' in requests[0].keyframes[0])&&hostSaves.length===1,'Save did not persist the unified added frame exactly once');
check(hostSaves[0].prompt.includes(draft.prompt)&&hostSaves[0].annotationPrompt.bindings.length===1&&hostSaves[0].referenceAssetIds[0]==='ordinary','Save changed host prompt, frame binding or ordinary materials');
await click(button('矩形'));await wait(()=>document.querySelector('.video-annotation-canvas'),'re-edit working copy');
const edited=document.querySelector('.video-annotation-canvas'),er=edited.getBoundingClientRect();
for(const [type,x,y,buttons] of [['pointerdown',.1,.1,1],['pointermove',.4,.4,1],['pointerup',.4,.4,0]])edited.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:er.left+er.width*x,clientY:er.top+er.height*y,pointerId:1,buttons,button:0}));
await paint();await click(button('保存'));check(requests.length===1&&hostSaves.length===1&&!!document.querySelector('.video-annotation-working-notice')&&!!document.querySelector('.video-annotation-canvas'),'Save mixed unconfirmed changes into an existing added session');
const locator=document.querySelector('[aria-label="视频时间定位"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(locator,'2');locator.dispatchEvent(new Event('input',{bubbles:true}));await paint();
check(!!document.querySelector('.video-annotation-canvas')&&Number(locator.value)===0,'Seeking discarded the current unconfirmed frame');
await click(button('取消'));check(!document.querySelector('.video-annotation-canvas')&&document.querySelectorAll('[data-entry-id]').length===1,'Current-frame cancel removed an added entry');
check(Number(locator.value)===2,'Cancel did not resume the pending seek intent');
root.unmount();host.remove();return {addLocal:true,cleanPreview:true,focus:true,unifiedReference:true,saveConfirmed:true,hostFields:true,unconfirmedSaveBlocked:true,cancelLocal:true,navigationGuard:true};
});`,
  })
  expect(Object.values(result).every(Boolean)).toBe(true)
}, 60000)
