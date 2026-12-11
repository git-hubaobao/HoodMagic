import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps the working text session when frame cancellation is attempted during composition', async () => {
  const { result } = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-editor-composition-cancel',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import '/src/renderer/src/styles/renderer.css';
import {assertAudit as check,clickAudit as click,auditButton as button,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#ddd"/></svg>');
const draft={prompt:'',modelConfigId:'',source:{kind:'asset',assetId:'source'},duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward'};
let saved=0;
const api={captureVideoAnnotationFrame:async()=>({id:'frame',sourceRevision:'rev',timestamp:0,requestedTimestamp:0,width:360,height:640,durationSeconds:5,previewUrl:image}),loadVideoAnnotationDocument:async()=>{throw Error('Unexpected load')},saveVideoAnnotationDocument:async()=>{saved++;return{id:'doc',version:1,sourceRevision:'rev'}}};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
flushSync(()=>root.render(h(VideoAdvancedEditor,{draft,contextKey:'owner',api,onSave:()=>{saved++},onClose:()=>{},closeOnSave:false})));await paint();
await click(button('文字'));const canvas=await wait(()=>document.querySelector('.video-annotation-canvas'),'canvas'),r=canvas.getBoundingClientRect();
for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:r.left+r.width*.3,clientY:r.top+r.height*.3,pointerId:1,button:0,buttons:type==='pointerdown'?1:0}));
const input=await wait(()=>document.querySelector('[aria-label="标注文字"]'),'text input');
Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'正在输入');
input.dispatchEvent(new InputEvent('input',{bubbles:true,data:'正在输入'}));
input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));await paint();
check(!button('保存').disabled,'An authored working text session has no accessible Save/resolve action');
await click(button('取消'));
check(input.isConnected&&document.querySelector('[aria-label="标注文字"]')===input&&input.value==='正在输入','Frame Cancel unmounted an active composition session');
check(saved===0&&!document.querySelector('[data-annotation-description]'),'Cancel saved or staged an active candidate');
input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'正在输入'}));await paint();
await click(button('取消'));check(!document.querySelector('.video-annotation-canvas')&&saved===0,'Frame Cancel failed after composition ended');
root.unmount();host.remove();return{compositionProtected:true,localOnly:true,cancelAfterComposition:true};
});`,
  })
  expect(Object.values(result).every(Boolean)).toBe(true)
}, 60_000)
