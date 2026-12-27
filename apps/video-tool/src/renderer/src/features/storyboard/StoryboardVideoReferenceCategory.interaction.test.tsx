import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('opens the built-in video reference generator in the full seventeen-column grid', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'storyboard-video-reference-category', width: 1440, height: 900, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardTableHost} from '/src/renderer/src/features/storyboard/StoryboardTableHost.tsx';
import {storyboardBaseColumns,emptyStoryboardDraft} from '/src/shared/workbench/storyboardDefaults.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const draft=emptyStoryboardDraft();
let columns=storyboardBaseColumns().map((c,index)=>({...c,bookId:'book',columnId:'column-'+index,revision:1,generationDefaults:draft}));
let cells=columns.map(c=>({bookId:'book',rowId:'row',columnId:c.columnId,cellId:c.columnId+'-cell',value:{kind:'empty'},valueRevision:0,draftRevision:0,revision:1,draft}));
let book={bookId:'book',title:'Formal video reference',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-28T00:00:00Z',updatedAt:'2026-10-28T00:00:00Z'};
const bodies={1:'雪后的小巷',6:'穿红色风衣的女孩',8:'老街，清晨的薄雾',10:'脚步踩在雪地上',12:'这是对白',16:'跟随人物穿过小巷'};
for(const [i,text] of Object.entries(bodies))cells[i].value={kind:'text',text};
const initial=JSON.stringify(columns),commands=[];
const videoModel={modelConfigId:'official-video',mediaKind:'video',readiness:'ready',display:{modelLabel:'Official Seedance',groupLabel:'Official'},surfaces:{chat:'ready',canvas:'ready'},capabilities:{supportedRatios:['16:9','9:16'],supportedResolutions:['720p','1080p'],durationMin:4,durationMax:15,allowSmartDuration:false,supportsAudio:true,supportsSeed:true,operations:{text_only:'ready',reference:'ready'}}};
const catalog={schemaVersion:1,models:[videoModel,{...videoModel,modelConfigId:'decoy-text',mediaKind:'text',display:{modelLabel:'Text-only decoy',groupLabel:'Text'}}],defaults:{},retiredModels:[]};
const current=()=>({book,columns,cells,rows:[{bookId:'book',rowId:'row',orderKey:0,shotNumber:'1',title:'',revision:1}]});
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(current()),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>({columns:[],rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},getStoryboardCellPreviews:async()=>[],listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],applyStoryboardCommand:async request=>{commands.push(structuredClone(request));const op=request.operation;check(op.kind==='saveCellDraft','only explicit draft save');cells=cells.map(c=>c.cellId===op.cellId?{...c,draft:structuredClone(op.draft),draftRevision:c.draftRevision+1,revision:c.revision+1}:c);book={...book,revision:book.revision+1};return{commandId:request.commandId,bookId:'book',sequence:book.revision}}};
const host=document.createElement('main');host.style.cssText='height:100vh;width:100vw';document.body.append(host);createRoot(host).render(h(StoryboardTableHost,{api,bookId:'book',hostId:'storyboard-main',variant:'main',language:'en',catalog}));
const button=text=>[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text);
async function click(el){check(el&&!el.disabled,'enabled control');el.scrollIntoView({block:'nearest',inline:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
async function key(keyCode,modifiers=[]){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,modifiers});await paint()}
async function select(label,keys){const control=document.querySelector('select[aria-label="'+label+'"]');check(control&&!control.disabled,'enabled select '+label);control.focus();for(const name of keys)await key(name);}
runRendererAudit(async()=>{
 await wait(()=>document.querySelectorAll('[role=gridcell]').length===17,'default sheet');check(columns.length===17&&!button('Add column'),'fixed columns');check(commands.length===0&&JSON.stringify(columns)===initial,'no implicit mutation');check(columns[13].kind==='video'&&columns[13].binding.role==='reference_video','canonical video reference binding');
 const prompt=()=>document.querySelector('textarea[aria-label="Cell generation prompt"]');
 const gridCell=index=>document.querySelector('[data-grid-address="column-'+index+'-cell"]');
 const closePanel=async()=>{await click(button('Close cell editor'));await wait(()=>!prompt(),'close panel')};
 for(const [index,source] of [[2,1],[7,6],[9,8],[11,10]]){
   const target=gridCell(index);
   check(!target.querySelector('svg,button'),'empty media has no center action');
   await click(target);await wait(()=>prompt()?.value===bodies[source],'paired prompt '+source);
   check(button('Upload to cell')&&!button('Local files'),'separate collapsed upload menu');
   if(index===7)await auditBridge().capture('subject-reference-prompt');
   await closePanel();
 }
 await click(gridCell(6));await wait(()=>prompt()&&!button('Upload to cell'),'text never has a body upload');
 await closePanel();check(commands.length===0,'viewing paired defaults does not write a draft');
 await click(gridCell(7));await wait(()=>prompt()?.value===bodies[6],'subject reopens');
 await setValue(prompt(),'');await closePanel();await click(gridCell(7));
 await wait(()=>prompt()?.value==='','intentional clear survives reopening');
 await setValue(prompt(),'Custom subject');await closePanel();await click(gridCell(7));
 await wait(()=>prompt()?.value==='Custom subject','manual prompt survives reopening');
 check(cells[6].value.text===bodies[6],'source body untouched');await closePanel();
 const cell=gridCell(13);check(!cell.querySelector('.storyboard-compatibility-cell'),'formal category editable');await click(cell.querySelector('.storyboard-media-cell'));
 check(button('Upload to cell')&&!button('Local files'),'body upload menu starts closed');await wait(()=>document.querySelector('textarea[aria-label="Cell generation prompt"]'),'shared video generator');check(prompt().value===bodies[16],'video uses the video prompt and never adjacent dialogue');check(document.querySelector('.storyboard-cell-composer button[aria-label="Generate"]'),'generation submit reachable');check(button('History'),'history reachable');
 check(button('Choose video model')&&!button('Text settings'),'empty video cell has video controls');await click(button('Choose video model'));await wait(()=>button('Official Seedance'),'video model option');check(!button('Text-only decoy'),'text model excluded');await click(button('Official Seedance'));await click(button('Video settings'));
 await wait(()=>document.querySelector('select[aria-label="Generation mode"]'),'video settings fields');await select('Generation mode',['End']);check(document.querySelector('select[aria-label="Generation mode"]').value==='reference','native reference mode selected');await select('Ratio',['Home','Down']);await select('Resolution',['Home','Down']);
 const duration=document.querySelector('input[aria-label="Duration (seconds)"]');await setValue(duration,'5');check(duration.value==='5','duration control edited');await auditBridge().capture('video-reference-configured-settings');await key('Escape');await paint();await setValue(document.querySelector('textarea[aria-label="Cell generation prompt"]'),'Saved native video prompt');
 await click(button('Close cell editor'));await wait(()=>!document.querySelector('.storyboard-cell-composer'),'closed and saved');const saved=cells.find(c=>c.cellId==='column-13-cell').draft;check(saved.modelConfigId==='official-video'&&saved.mode==='reference'&&saved.parameters.aspectRatio==='16:9'&&saved.parameters.resolution==='720p'&&saved.parameters.durationSeconds===5&&saved.prompt==='Saved native video prompt','native configuration persisted through controller');
 await click(document.querySelector('[data-grid-address="column-13-cell"] .storyboard-media-cell'));await wait(()=>button('Video settings'),'reopened generator');check(button('Choose video model').textContent.includes('Seedance'),'saved video model restored');await click(button('Video settings'));await wait(()=>document.querySelector('select[aria-label="Generation mode"]'),'reopened settings');check(document.querySelector('select[aria-label="Generation mode"]').value==='reference'&&document.querySelector('input[aria-label="Duration (seconds)"]').value==='5','saved video settings restored');await auditBridge().capture('video-reference-settings-reopened');await key('Escape');await click(button('Close cell editor'));check(commands.every(c=>c.operation.kind==='saveCellDraft'),'no generation or hidden mutation');return{defaultSeventeen:true,formalCategory:true,generator:true,history:true,bodyUpload:true,nativeVideoConfiguration:true,persistedAndReopened:true};
});
`,
  })
  expect(result).toEqual({ defaultSeventeen: true, formalCategory: true, generator: true, history: true, bodyUpload: true, nativeVideoConfiguration: true, persistedAndReopened: true })
}, 85000)
