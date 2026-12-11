import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Render the actual editor, including component-owned CSS and modal ownership.
// Reconstructed dock divs must not rely on superseded polish.css geometry.
const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ImageMaskEditor} from '/src/renderer/src/components/generation/ImageMaskEditor.tsx';
import {WorkflowParameterPanel,WorkflowParameterOptionGroup} from '/src/renderer/src/components/workflow/WorkflowParameterControls.tsx';
import '/src/renderer/src/styles/renderer.css';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const source=document.createElement('canvas');source.width=160;source.height=100;
source.getContext('2d').fillRect(0,0,160,100);const src=source.toDataURL();
const mask=document.createElement('canvas');mask.width=160;mask.height=100;
mask.getContext('2d').fillRect(0,0,160,100);mask.getContext('2d').clearRect(50,25,60,50);
const initialMask={base64:mask.toDataURL().split(',')[1],mimeType:'image/png'};
const copy={toolbarLabel:'Image tools',brush:'Brush',eraser:'Eraser',brushSize:'Brush size',undo:'Undo',redo:'Redo',clear:'Clear',canvasLabel:'Image editor',promptLabel:'Prompt',promptPlaceholder:'Edit the image',cancel:'Cancel',submit:'Generate',submitting:'Generating',maskRequired:'Select a region',promptRequired:'Enter a prompt',imageLoadFailed:'Load failed',maskTooLarge:'Mask too large',submitFailed:'Submit failed',select:'Select',fitCanvas:'Fit'};
const host=document.createElement('div');document.body.append(host);const root=createRoot(host),submissions=[],records=[];
let trustedClicks=0;
const submitSelector='.image-mask-editor__submit-actions .image-mask-editor__generate';
const click=async element=>{
 check(element&&!element.closest('[inert]'),'Editor pointer target is absent or inert');
 element.scrollIntoView({block:'nearest'});await paint();
 const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 check(x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&element.contains(document.elementFromPoint(x,y)),'Actual editor target is occluded: '+element.outerHTML);
 let delivered=false;const receive=event=>{if(element.contains(event.target)){check(event.isTrusted,'Pointer must come from Electron input');delivered=true;trustedClicks++;}};
 document.addEventListener('click',receive,true);
 try{for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();check(delivered,'Trusted editor pointer did not reach target');}
 finally{document.removeEventListener('click',receive,true);}
};
const bounds=selector=>document.querySelector(selector).getBoundingClientRect().toJSON();
runRendererAudit(async()=>{
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;
  const groups=['Quality','Ratio','Resolution'].map(label=>h(WorkflowParameterOptionGroup,{key:label,label,value:'1',onSelect:()=>{},options:Array.from({length:label==='Ratio'?9:3},(_,i)=>({value:String(i),label:label==='Ratio'?['1:1','2:3','16:9'][i%3]:['Auto','2K','4K'][i]}))}));
  const parameters=h(WorkflowParameterPanel,{label:'Parameters',summary:'Auto · 2:3 · 2K',variant:'image'},...groups);
  flushSync(()=>root.render(h(ImageMaskEditor,{key:theme,src,alt:'Local fixture',copy,initialPrompt:'Edit the image',initialMask,parameterControls:parameters,onCancel:()=>{},onSubmit:async value=>submissions.push({prompt:value.prompt,width:value.width,height:value.height,maskBytes:value.maskBytes.byteLength})})));
  await wait(()=>{const image=document.querySelector('.image-mask-editor__source'),submit=document.querySelector(submitSelector);return image?.complete&&image.naturalWidth===160&&image.naturalHeight===100&&submit&&!submit.disabled},'actual editor and restored mask');
  const editor=document.querySelector('.image-mask-editor__window[role="dialog"][aria-modal="true"]'),prompt=document.querySelector('.image-mask-editor__prompt-field textarea'),tools=document.querySelector('.image-mask-editor__tools');
  check(editor&&prompt&&tools&&document.querySelectorAll('[role="dialog"][aria-modal="true"]').length===1,'Actual editor must have exactly one ModalSurface owner');
  check((tools.compareDocumentPosition(prompt)&Node.DOCUMENT_POSITION_FOLLOWING)!==0,'Mask tools must precede the integrated prompt in actual DOM order');
  check(document.querySelector('.workflow-parameter-control__trigger').closest('.media-composer__toolbar')?.closest('.media-composer')===prompt.closest('.media-composer'),'Parameters must stay inside the same public prompt composer');
  check(document.querySelector(submitSelector).textContent.trim()==='Generate','Actual public composer action must remain accessible as Generate');
  for(const [width,height] of [[1920,1080],[1366,768],[1280,720]]){
   await auditBridge().viewport({width,height,zoom:1});await paint();
   await click(document.querySelector('.workflow-parameter-control__trigger'));
   const panel=await wait(()=>document.querySelector('.workflow-parameter-panel')?.style.top&&document.querySelector('.workflow-parameter-panel'),'actual parameter portal placement');
   await paint();assertWithinViewport(panel,'Mask parameter portal');
   const trigger=document.querySelector('.workflow-parameter-control__trigger');
   let ownerLayer=0;for(let owner=editor;owner;owner=owner.parentElement){const layer=parseInt(getComputedStyle(owner).zIndex,10);if(Number.isFinite(layer))ownerLayer=Math.max(ownerLayer,layer);}
   const geometry={panel:bounds('.workflow-parameter-panel'),prompt:bounds('.image-mask-editor__prompt-dock'),submit:bounds(submitSelector),owner:editor.getBoundingClientRect().toJSON(),ownerLayer,panelLayer:parseInt(getComputedStyle(panel).zIndex,10),parametersInComposer:!!trigger.closest('.media-composer__toolbar'),portalOwned:trigger.closest('[aria-modal="true"]')===editor&&panel.parentElement===document.body&&panel.dataset.canvasComposerPortal==='true'};
   check(geometry.panel.bottom<=geometry.prompt.top-5.5,'Actual panel overlaps prompt instead of using its position anchor: '+JSON.stringify({theme,width,height,...geometry}));
   check(geometry.panel.top>=11.5,'Actual parameter panel escaped viewport margins');
   check(!panel.closest('[inert]')&&!editor.closest('[inert]')&&geometry.portalOwned&&geometry.panelLayer>geometry.ownerLayer,'Parameter portal lost actual modal ownership or overlay layer');
   check(geometry.parametersInComposer,'Parameter control escaped the integrated prompt composer');
   await auditBridge().capture('mask-parameters-'+theme+'-'+width);
   const submit=document.querySelector(submitSelector),before=submissions.length;
   // The popup is open at pointer-down. The outside click can close it, but
   // must also reach the actual Generate action, once, with the actual mask.
   await click(submit);await wait(()=>submissions.length===before+1,'actual editor Generate callback');
   const submitted=submissions.at(-1);
   check(submitted.prompt==='Edit the image'&&submitted.width===160&&submitted.height===100&&submitted.maskBytes>0,'Actual editor submitted wrong draft or raster identity');
   check(document.querySelector('.image-mask-editor__prompt-field textarea').value==='Edit the image','Parameter/Generate interaction lost the prompt draft');
   await wait(()=>!document.querySelector('.workflow-parameter-panel'),'outside Generate click closes only its parameter popup');
   check(document.querySelector('.image-mask-editor__window[aria-modal="true"]')===editor&&document.querySelector('.image-mask-editor__prompt-field textarea')===prompt,'Outside Generate click must preserve the actual editor and prompt DOM identity');
   records.push({theme,width,height,...geometry,submitted,submissionCount:submissions.length});
  }
 }
 return{records,trustedClicks,submissions:submissions.length,supplier:'Unrun'};
});
`

it('keeps the actual mask parameter portal above the prompt and routes trusted Generate clicks in both themes', async () => {
  const { result } = await runElectronRendererAudit<{
    records: {
      panel: { bottom: number; top: number }
      prompt: { top: number }
      ownerLayer: number
      panelLayer: number
      parametersInComposer: boolean
      portalOwned: boolean
      submissionCount: number
    }[]
    trustedClicks: number
    submissions: number
  }>({
    label: 'mask-parameter-actual-editor',
    module,
    width: 1920,
    height: 1080,
    graphics: 'warp',
    evidenceDirectory: 'ui-interaction-2026-10-06/appearance',
    timeoutMs: 90_000,
  })
  expect(result.records).toHaveLength(6)
  expect(result.trustedClicks).toBe(12)
  expect(result.submissions).toBe(6)
  result.records.forEach((record, index) => {
    expect(record.panel.bottom).toBeLessThanOrEqual(record.prompt.top - 5.5)
    expect(record.panel.top).toBeGreaterThanOrEqual(11.5)
    expect(record.panelLayer).toBeGreaterThan(record.ownerLayer)
    expect(record.parametersInComposer).toBe(true)
    expect(record.portalOwned).toBe(true)
    expect(record.submissionCount).toBe(index + 1)
  })
}, 120_000)
