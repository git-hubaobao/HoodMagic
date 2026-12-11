import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('attaches an exact media time range while retaining the draft after rejection',async()=>{
  const {result}=await runElectronRendererAudit({
    label:'canvas-assistant-media-range',
    evidenceDirectory:'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    graphics:'warp',width:800,height:640,timeoutMs:25000,
    module:`
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanvasAssistantMediaRange} from '/src/renderer/src/features/canvas/components/CanvasAssistantMediaRange.tsx';
import {assertAudit as check,auditButton as button,clickAudit as click,setAuditValue as value,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.body.appendChild(document.createElement('main'));const root=createRoot(host);
const hash='a'.repeat(64), requests=[];let resolveAttach;
flushSync(()=>root.render(h(CanvasAssistantMediaRange,{language:'en',durationMs:2500,sourceHash:hash,mediaKind:'audio',disabled:false,attach(target){requests.push(target);return new Promise(resolve=>{resolveAttach=resolve;});}})));
runRendererAudit(async()=>{
 await paint();await click(button('Attach media range'));await paint();
 const dialog=document.querySelector('[role=dialog]');
 const [start,end]=dialog.querySelectorAll('input');const submit=()=>dialog.querySelector('button[type=submit]');
 check(dialog.textContent.includes('does not mean the model has viewed or heard'),'Reference does not imply observation');
 await value(start,'1.234');await value(end,'1.100');check(submit().disabled,'Reversed range is not admitted');
 await value(end,'2.501');check(submit().disabled,'Out of bounds is not admitted');
 await value(end,'2.345');await click(submit());
 check(requests.length===1&&requests[0].startMs===1234&&requests[0].endMs===2345&&requests[0].sourceHash===hash&&requests[0].mediaKind==='audio','Exact integer time and bound source cross the Renderer seam');
 check(submit().disabled&&button('Cancel',dialog).disabled,'In-flight attachment cannot be replayed');
 resolveAttach(false);await paint();
 check(dialog.querySelector('[role=alert]')&&start.value==='1.234'&&end.value==='2.345','Failed attachment retains the same editable range');
 await click(submit());check(requests.length===2,'Only explicit retry starts another read verification');
 resolveAttach(true);await paint();check(!document.querySelector('[role=dialog]'),'Successful Main acknowledgement closes the form');
 root.unmount();return{exact:true,invalidBound:true,noObservation:true,rejectedDraftRetained:true,explicitRetry:true};
});`,
  })
  expect(result).toMatchObject({exact:true,invalidBound:true,noObservation:true,rejectedDraftRetained:true,explicitRetry:true})
},35000)
