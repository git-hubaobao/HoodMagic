import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('uses the Canvas material stack for adopted cells and removes the exact stable slot with focus recovery', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'storyboard-body-stack-stable-removal', evidenceDirectory: 'storyboard-refinement-2026-10-18',
    width: 1000, height: 760, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardMediaCell} from '/src/renderer/src/features/storyboard/StoryboardMediaCell.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
let current,removed=[],opens=0,setReadOnly;
const initial={bookId:'book',rowId:'row',columnId:'image',cellId:'cell',revision:1,valueRevision:1,draftRevision:1,draft:{prompt:'Keep prompt',parameters:{},contextSelections:[],mediaSelections:[],references:[{referenceId:'draft-only',order:0,source:{kind:'managed',contentId:'draft',mediaKind:'image',name:'Draft stays'}}]},value:{kind:'media',slots:[{slotId:'slot-b',selectedVersionId:'v-b',order:20,role:'reference_image',includedInVideoInput:true},{slotId:'slot-a',selectedVersionId:'v-a',order:10,role:'reference_image',includedInVideoInput:true},{slotId:'slot-c',selectedVersionId:'v-c',order:30,role:'reference_image',includedInVideoInput:true}]}};
const originals=['a','b','c'].map(id=>({slotId:'slot-'+id,versionId:'v-'+id,source:{contentId:'content-'+id,mediaKind:'image',name:'Image '+id.toUpperCase(),availability:'available',previewUrl:pixel}}));
const api={getStoryboardCellPreviews:async()=>originals};
function App(){const [cell,setCell]=useState(initial),[readOnly,read]=useState(false);current=cell;setReadOnly=read;return h('div',{role:'gridcell',tabIndex:0,style:{margin:100,width:240,height:150}},h(StoryboardMediaCell,{api,cell,language:'en',readOnly,onOpen:async()=>{opens++},onRemoveSlot:async slotId=>{removed.push(slotId);setCell(value=>({...value,valueRevision:value.valueRevision+1,value:{...value.value,slots:value.value.slots.filter(slot=>slot.slotId!==slotId)}}))}}))}
createRoot(document.body.appendChild(document.createElement('main'))).render(h(App));
const byLabel=label=>document.querySelector('button[aria-label="'+label+'"]');
async function click(element){check(element&&!element.disabled,'enabled body action');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'body action uncovered '+element.getAttribute('aria-label'));for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
runRendererAudit(async()=>{
 await wait(()=>byLabel('Browse 3 inputs'),'shared stack');await wait(()=>byLabel('Browse 3 inputs').title.includes('Image A'),'loaded previews');
 check(!document.querySelector('.storyboard-cell-tools'),'duplicate upload/prompt tools removed');await click(byLabel('Browse 3 inputs'));
 await wait(()=>byLabel('Remove material Image A'),'horizontal materials');check(document.querySelector('.composer-material-popover__list').children.length===3,'three shared thumbnails');
 await click(byLabel('Remove material Image A'));await wait(()=>removed.length===1&&document.activeElement===byLabel('Remove material Image B'),'first stable removal focus');
 check(removed[0]==='slot-a'&&current.value.slots.map(slot=>slot.slotId).join(',')==='slot-b,slot-c','display order never becomes removal identity');
 await click(byLabel('Remove material Image B'));await wait(()=>document.activeElement===byLabel('Remove material Image C'),'single remaining focus');
 setReadOnly(true);await paint();check(!byLabel('Remove material Image C'),'read-only previews have no remove');await click(byLabel('Preview Image C'));await wait(()=>document.querySelector('.storyboard-reference-preview img'),'media preview remains');
 await click([...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Close'));setReadOnly(false);await paint();await click(byLabel('Remove material Image C'));
 await wait(()=>current.value.slots.length===0&&document.activeElement?.getAttribute('role')==='gridcell','last removal returns to cell');
 check(current.draft.prompt==='Keep prompt'&&current.draft.references[0].referenceId==='draft-only'&&originals.length===3,'body removal preserved prompt, references and originals');check(opens===1,'only stack selection opened generation');
 await auditBridge().capture('body-stack-removed-focus-cell');return{passed:true};
});
`,
  })
  expect(result).toEqual({ passed: true })
}, 85000)

it('opens the editable single-material cell host on a native click and previews only on a native double-click', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean; opens: number; trustedDoubleClick: boolean }>({
    label: 'storyboard-single-body-click-edit-double-preview', evidenceDirectory: 'storyboard-refinement-2026-10-18',
    width: 1000, height: 760, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardMediaCell} from '/src/renderer/src/features/storyboard/StoryboardMediaCell.tsx';
import {StoryboardGenerationContent} from '/src/renderer/src/features/storyboard/StoryboardGenerationParameters.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=';
let opens=0,selected=false;const events=[];
document.addEventListener('dblclick',event=>events.push({type:event.type,trusted:event.isTrusted}),true);
const draft={prompt:'Keep this image draft',parameters:{},contextSelections:[],mediaSelections:[]};
const cell={bookId:'book',rowId:'row',columnId:'image',cellId:'single-image',revision:1,valueRevision:1,draftRevision:1,draft,value:{kind:'media',slots:[{slotId:'stable-image',selectedVersionId:'version-image',order:0,role:'reference_image',includedInVideoInput:true}]}};
const api={getStoryboardCellPreviews:async()=>[{slotId:'stable-image',versionId:'version-image',source:{contentId:'original-image',mediaKind:'image',name:'Single image',availability:'available',previewUrl:pixel}}]};
const catalog={schemaVersion:1,models:[],retiredModels:[],defaults:{}};
function App(){const [open,setOpen]=useState(false),[active,setActive]=useState(false);selected=active;return h('main',null,
 h('div',{role:'gridcell',tabIndex:0,'aria-selected':active,style:{position:'fixed',left:100,top:80,width:240,height:150}},h(StoryboardMediaCell,{api,cell,language:'en',onOpen:async()=>{opens++;setActive(true);setOpen(true)}})),
 open?h('section',{'aria-label':'Cell generation controls',className:'storyboard-cell-composer',style:{position:'fixed',left:100,top:250,width:650}},h(StoryboardGenerationContent,{catalog,draft,contextKey:'book:single-image:image',language:'en',disabled:false,prompt:h('textarea',{'aria-label':'Image prompt',defaultValue:draft.prompt}),references:h('button',{'aria-label':'Add reference'},'+'),submit:h('button',{disabled:true},'Generate'),onChange:()=>{}})):null)}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(App));
const byLabel=label=>document.querySelector('button[aria-label="'+label+'"]');
async function pointer(element,double=false){check(element&&!element.disabled,'single body target');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'single thumbnail center uncovered');await auditBridge().input({type:'mouseMove',x,y});for(const clickCount of double?[1,2]:[1])for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left',clickCount});await paint()}
runRendererAudit(async()=>{
 const target=await wait(()=>byLabel('Open generation prompt for Single image'),'editable single material');await wait(()=>target.querySelector('img')?.complete,'single image loaded');
 check(target.title.includes('Click to open upload and generation controls; double-click to preview'),'accurate title for editable single item');
 await pointer(target);await wait(()=>document.querySelector('[aria-label="Cell generation controls"]'),'shared cell generation panel');
 check(opens===1&&selected&&document.querySelector('[role=gridcell]').getAttribute('aria-selected')==='true','single click selects and opens host exactly once');
 check(!document.querySelector('.storyboard-reference-preview'),'single click does not open large preview');check(document.querySelector('textarea[aria-label="Image prompt"]').value===draft.prompt,'shared prompt keeps draft');
 await auditBridge().capture('single-click-opens-cell-generation');
 await pointer(target,true);await wait(()=>document.querySelector('.storyboard-reference-preview img'),'double-click large preview');
 const trustedDoubleClick=events.some(event=>event.type==='dblclick'&&event.trusted);check(trustedDoubleClick,'double-click came from native Electron input');check(opens===2,'second click of double-click does not repeat host action');
 await auditBridge().capture('single-double-click-opens-image-preview');return{passed:true,opens,trustedDoubleClick};
});
`,
  })
  expect(result).toEqual({ passed: true, opens: 2, trustedDoubleClick: true })
}, 85000)

it('switches all four audio modes through the shared Canvas controls and keeps music references below the writing area', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'storyboard-shared-audio-modes-layout', evidenceDirectory: 'storyboard-details-2026-10-19',
    width: 1100, height: 800, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardGenerationContent} from '/src/renderer/src/features/storyboard/StoryboardGenerationParameters.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const intents=['speech','music','text_to_sound','video_to_sound'];
const models=intents.map(intent=>({modelConfigId:'model-'+intent,mediaKind:'audio',readiness:'ready',display:{groupLabel:'Fixture',modelLabel:'Fixture '+intent},surfaces:{chat:'ready',canvas:'ready'},capabilities:{audioIntent:intent,maxInputChars:4096,referencePolicy:{acceptedMedia:intent==='video_to_sound'?['video']:['audio'],maxTotal:1},supportsInstrumental:intent==='music',musicInputModes:['description','lyrics'],lyricsUsesDescription:true,parameterSchema:{modelConfigId:'model-'+intent,schemaId:'schema-'+intent,controls:[{key:'format',kind:'select',label:'audio.parameter.format',defaultValue:'mp3',options:[{value:'mp3',label:'mp3'},{value:'wav',label:'wav'}]}],legacyDisplayBindings:[]}}}));
const catalog={schemaVersion:1,models,retiredModels:[],defaults:Object.fromEntries(intents.map(intent=>[intent,'model-'+intent]))};let current;
function App(){const [draft,setDraft]=useState({prompt:'Speech remains',mode:'speech',modelConfigId:'model-speech',parameters:{},contextSelections:[],mediaSelections:[]});current=draft;const model=models.find(model=>model.modelConfigId===(draft.modelConfigId??catalog.defaults[draft.mode]));return h('div',{className:'storyboard-cell-composer',style:{position:'fixed',left:100,top:80,width:700}},h(StoryboardGenerationContent,{catalog,model,draft,contextKey:'book:cell:audio',language:'en',disabled:false,prompt:h('textarea',{'aria-label':'Prompt',value:draft.prompt,onChange:event=>setDraft({...draft,prompt:event.target.value})}),references:h('button',{'aria-label':'Add reference'},'+'),submit:h('button',null,'Generate'),onChange:setDraft}))}
createRoot(document.body.appendChild(document.createElement('main'))).render(h(App));
const byLabel=label=>document.querySelector('button[aria-label="'+label+'"]');
async function click(element){check(element&&!element.disabled,'audio action exists');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'audio action uncovered '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.workflow-node-parameter-row--audio'),'shared audio toolbar');
 const selectMode=async label=>{const trigger=document.querySelector('.audio-mode-control .select-menu-button');await click(trigger);await wait(()=>document.querySelector('[role=option][aria-label="'+label+'"]'),'mode option '+label);await click(document.querySelector('[role=option][aria-label="'+label+'"]'));for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint()};
 for(const [intent,label] of [['music','Music generation'],['text_to_sound','Text to sound'],['video_to_sound','Video to sound'],['speech','Speech generation']]){
   await selectMode(label);await wait(()=>current.mode===intent,'saved mode '+intent);check(document.body.textContent.includes('Fixture '+intent),'matching model '+intent);check(intent==='speech'?current.modelConfigId==='model-speech':!current.modelConfigId,'fresh mode uses matching default and saved mode restores model');
   const parameter=document.querySelector('.workflow-parameter-control .select-menu-button');await click(parameter);await wait(()=>document.querySelector('[role=option][aria-label="WAV"]'),'format choice');await click(document.querySelector('[role=option][aria-label="WAV"]'));for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint();check(current.audioParameterState.schemaId==='schema-'+intent&&current.audioParameterState.values.format==='wav','visible '+intent+' parameter saved under matching schema');
   if(intent==='music'){const content=document.querySelector('.audio-generation-composer .media-composer__content');check(content.contains(byLabel('Add reference'))&&content.contains(document.querySelector('textarea[aria-label=Prompt]')),'plus shares actual prompt content row');const writing=content.querySelector('.canvas-music-description').getBoundingClientRect(),plus=byLabel('Add reference').getBoundingClientRect();check(plus.top>=writing.bottom-1&&byLabel('Add reference').closest('.audio-generation-composer__references-actions'),'plus below music writing');check(document.querySelectorAll('.media-composer__content').length===1,'no references-only spacer row');await auditBridge().capture('shared-music-plus-below-writing');}
 }
 check(current.prompt==='Speech remains'&&current.audioModeDrafts.music,'original speech prompt and mode drafts restored');
 check(!document.querySelector('.audio-music-actions__hint'),'no redundant help paragraphs');return{passed:true};
});
`,
  })
  expect(result).toEqual({ passed: true })
}, 85000)
