import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('previews all three recipe categories and only commits the confirmed capture; binds exactly one source video', async () => {
  const { result } = await runElectronRendererAudit<{ prepared: number; committed: number; cancelled: number; bindings: unknown }>({
    label: 'canvas-av-template-preview', width: 840, height: 560, graphics: 'warp', module: String.raw`
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasTemplateSaveButton } from '/src/renderer/src/features/templates/CanvasTemplateSaveButton.tsx';
import { SequenceTemplateSlots } from '/src/renderer/src/features/templates/SequenceTemplateSlots.tsx';
import { auditBridge, assertAudit as check, waitForAudit as wait, auditButton as button, nextPaint as paint, runRendererAudit, escapeAudit, setAuditValue as setValue } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const recipe={fixedOriginals:[{label:'Opening',sha256:'f'.repeat(64)}], subtitles:[{text:'Opening subtitle',startMs:250,endMs:1750}],
  input:{label:'Main video', minDurationMs:5000,audioTrack:1},clips:[{port:'silentVideo', trackIndex:0,startMs:2000,inMs:2000,outMs:5000},{port:'separatedAudio',trackIndex:1,startMs:2000,inMs:2000,outMs:5000}]};
const slot={id:'main-video',nodeId:'main-video',field:'sequenceMedia',label:'Main video',mediaKind:'video',required:true,reason:'bind_sequence_video'};
const records=new Map(), prepared=[], committed=[], cancelled=[];
const inspect=request=>({operationId:request.operationId,metadata:request.metadata,graphRevision:7,sourceKind:'canvas',state:'captured',nodeCount:5,edgeCount:5,outputCount:0,originalBytes:10,includesExamples:false,requiredSlots:[slot],externalDependencies:[],runtimeBindingHints:[],avRecipe:recipe});
const api={getCanvasTemplateEditContext:async()=>undefined,queryWorkbenchTemplates:async()=>({revision:1,items:[],folders:[],total:0}),onWorkbenchTemplatesChanged:()=>()=>{},listWorkbenchTemplateOperations:async()=>[],
 getCanvasTemplateSaveStatus:async id=>{const inspection=records.get(id);return inspection?{operationId:id,state:inspection.state,inspection,running:false,canResume:true,canCancel:true}:{operationId:id,state:'not_found',running:false,canResume:false,canCancel:false}},
 prepareCanvasTemplate:async request=>{prepared.push(request);records.set(request.operationId,inspect(request));if(prepared.length===1)throw Error('Lost capture reply');return records.get(request.operationId)},
 commitCanvasTemplateSave:async id=>{check(records.get(id)?.state==='captured','Commit before capture');committed.push(id);records.get(id).state='completed';return {id:'template',version:1}},
 cancelTemplateOperation:async id=>{cancelled.push(id);records.get(id).state='cancelled';return {operationId:id,state:'cancelled'}}};
const dialog=()=>document.querySelector('.template-editor-dialog');
const click=async el=>{el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(el.contains(document.elementFromPoint(x,y)),'Click occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const selection={outputNodeId:'cut',nodeIds:['split','film','cut']};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(CanvasTemplateSaveButton,{api,language:'en',workspaceItemId:'clip-workspace',title:'Five seconds',graphRevision:7,captureSequenceSelection:()=>selection,flushWorkflow:async()=>({projectId:'clip-workspace',revision:7})})));await paint();
 const showPreview=async()=>{await click(button('Save template'));await wait(dialog,'metadata');await click(button('Save',dialog()));return await wait(()=>dialog()?.querySelector('.template-av-recipe-preview'),'frozen recipe preview')};
 const preview=await showPreview();check(!committed.length,'Capture committed before confirmation');
 check(JSON.stringify(prepared[0].sequenceSelection)===JSON.stringify(selection),'Selected renderer was dropped');
 const [fixed,input,steps]=[...preview.querySelectorAll('section')].map(section=>section.textContent);
 check(fixed.includes('Fixed media and subtitles')&&fixed.includes('Opening · SHA-256 '+recipe.fixedOriginals[0].sha256)&&fixed.includes('0.25 s – 1.75 s')&&fixed.includes('Duration 1.5 s')&&fixed.includes('Opening subtitle'),'Fixed originals or subtitle timing missing');
 check(input.includes('Replaceable input')&&input.includes('Main video')&&input.includes('At least 5 s')&&input.includes('Audio track 1'),'Required slot missing');
 check(steps.includes('Recomputed steps')&&steps.includes('Named film')&&steps.includes('silentVideo')&&steps.includes('separatedAudio')&&steps.split('[2 s, 5 s)').length===3,'Output ports or cuts missing');
 await auditBridge().capture('01-captured-not-committed');
 await click(button('Save this template',dialog()));await wait(()=>!dialog(),'confirmed');check(committed.length===1&&committed[0]===prepared[0].operationId,'Confirm did not reuse capture');
 await showPreview();await click(button('Cancel',dialog()));await wait(()=>!dialog(),'cancelled');check(cancelled[0]===prepared[1].operationId&&committed.length===1,'Cancel published or abandoned the preview');
 let bindings, prepareCount=0;
 const library={listWorkbenchLibrary:async query=>{check(query.category==='video','Non-video lookup for video slot');return{items:[{entry:{id:'video',revision:3,title:'New local video',contentKind:'video',availability:'available'},placement:{id:'placement',revision:4,scope:{kind:'local'}}}]};},prepareWorkbenchLibraryAsset:async request=>{prepareCount++;check(request.entryId==='video'&&request.placementId==='placement'&&request.expectedEntryRevision===3&&request.expectedPlacementRevision===4,'Binding did not use selected local original revisions');return{id:'local-video'}}};
 flushSync(()=>root.render(h(SequenceTemplateSlots,{library,slots:[slot],language:'en',onReady:value=>{bindings=value}})));await paint();
 const select=await wait(()=>{const el=document.querySelector('button[aria-label="Main video"]');return el&&!el.disabled&&el},'ready video input');
 const bind=button('Bind and create Canvas');check(bind.disabled&&!prepareCount&&!bindings,'Unbound preview prepared media');
 await setValue(select,'placement');check(!prepareCount&&!bindings,'Selecting a slot dispatched preparation');await escapeAudit();
 await click(bind);await wait(()=>bindings,'video slot binding');check(prepareCount===1,'Prepared multiple originals for one slot');
 return{prepared:prepared.length,committed:committed.length,cancelled:cancelled.length,bindings};
});
` })
  expect(result).toEqual({ prepared: 2, committed: 1, cancelled: 1, bindings: [{ slotId: 'main-video', assetId: 'local-video' }] })
}, 75_000)
