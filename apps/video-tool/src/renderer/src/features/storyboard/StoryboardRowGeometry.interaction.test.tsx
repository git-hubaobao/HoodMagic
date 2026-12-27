import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.each(['compact', 'media'] as const)('keeps %s storyboard row hit targets inside their virtual allocation', async (density) => {
  const { result } = await runElectronRendererAudit<{ samples: { zoom: number; rowHeight: number }[]; writes: number; generations: number }>({
    label: 'storyboard-row-geometry-' + density,
    evidenceDirectory: 'storyboard-details-2026-10-19',
    width: 1440,
    height: 1000,
    graphics: 'warp',
    timeoutMs: 45000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const density=${JSON.stringify(density)},height=density==='compact'?66:126;
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
const columns=['text','number','image'].map(kind=>({columnId:kind,bookId:'book',kind,binding:kind==='text'?{kind:'prompt',role:'visual',semanticOrder:0}:kind==='image'?{kind:'reference',role:'reference_image',semanticOrder:1}:{kind:'parameter',parameterKey:'durationSeconds'},title:kind,revision:1,options:[],generationDefaults:draft}));
const rows=Array.from({length:80},(_,index)=>({rowId:'row-'+index,bookId:'book',orderKey:index,shotNumber:String(index+1),title:'',revision:1}));
const doc={book:{bookId:'book',title:'Row geometry',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-17T00:00:00Z',updatedAt:'2026-10-17T00:00:00Z'},columns,rows,cells:rows.flatMap(row=>columns.map(column=>({bookId:'book',rowId:row.rowId,columnId:column.columnId,cellId:row.rowId+'-'+column.columnId,value:{kind:'empty'},valueRevision:1,draftRevision:1,revision:1,draft})))};
let writes=0,generations=0;const opened=[],samples=[];
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>({columns:[],rowHeight:density,search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},getStoryboardCellPreviews:async()=>[],listStoryboardCellVersions:async target=>{opened.push(target.cellId);return []},listStoryboardCellGenerations:async()=>[],startStoryboardCellGeneration:async()=>{generations++;throw Error('geometry cannot generate')},applyStoryboardCommand:async()=>{writes++;throw Error('geometry cannot mutate the document')}};
const root=document.createElement('main');root.style.cssText='height:100vh;width:100vw';document.body.append(root);createRoot(root).render(h(StoryboardSheet,{api,bookId:'book',language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]},onBack:async()=>{}}));
function geometry(element){const r=element.getBoundingClientRect(),s=getComputedStyle(element);return{tag:element.tagName,cls:element.className,rect:r.toJSON(),height:s.height,minHeight:s.minHeight,maxHeight:s.maxHeight,gridTemplateRows:s.gridTemplateRows,padding:s.padding,boxSizing:s.boxSizing,flexShrink:s.flexShrink}}
function assertRows(){
 const visible=[...document.querySelectorAll('.storyboard-grid-row')];check(visible.length<40,'bounded virtual row window');
 for(const row of visible.slice(0,2)){
  const rr=row.getBoundingClientRect(),children=[...row.children];check(Math.abs(rr.height-height)<1,'logical row height');
  for(const cell of children){const r=cell.getBoundingClientRect();check(r.top>=rr.top-1&&r.bottom<=rr.bottom+1,'row child overflow '+JSON.stringify({row:geometry(row),child:geometry(cell),controls:[...cell.querySelectorAll('textarea,input,button')].map(geometry)}))}
 }
 const first=visible[0].getBoundingClientRect(),second=visible[1].getBoundingClientRect();check(first.bottom<=second.top+1,'virtual row allocation overlap');
}
let nativeZoom=1;
async function revealForPointer(element){
 element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();
 // scrollIntoView uses the scrollport, which includes the sticky header's covered area.
 // Pointer automation must reveal its actual hit target below that header before clicking.
 const grid=element.closest('.storyboard-grid'),header=grid?.querySelector('.storyboard-grid-header');
 if(grid&&header&&!header.contains(element)){const rect=element.getBoundingClientRect(),covered=header.getBoundingClientRect().bottom-rect.top;if(covered>0){grid.scrollTop=Math.max(0,grid.scrollTop-covered-1);await paint()}}
}
async function nativeClick(element){
 await revealForPointer(element);const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
 check(element.contains(hit),'center hit target is covered '+JSON.stringify({target:geometry(element),hit:hit?.outerHTML}));
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:(r.x+r.width/2)*nativeZoom,y:(r.y+r.height/2)*nativeZoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();
}
async function nativeDoubleClick(element){
 await revealForPointer(element);const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'double-click body target covered');let trusted=false;element.addEventListener('dblclick',event=>{trusted=event.isTrusted},{once:true});await auditBridge().input({type:'mouseMove',x:x*nativeZoom,y:y*nativeZoom});for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x:x*nativeZoom,y:y*nativeZoom,button:'left',clickCount});await paint();check(trusted,'double-click uses native Electron input');
}
async function nativeKey(keyCode){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint()}
async function escape(){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint()}
runRendererAudit(async()=>{
 await wait(()=>document.querySelectorAll('.storyboard-grid-row').length>1,'rows');await wait(()=>Math.abs(document.querySelector('.storyboard-grid-row').getBoundingClientRect().height-height)<1,'saved density loaded');await paint();
 for(const viewport of [{width:1440,height:1000,zoom:1},{width:900,height:860,zoom:1.25}]){
  await auditBridge().viewport(viewport);nativeZoom=viewport.zoom;await paint();assertRows();
  for(const index of [0,1]){
   const textarea=document.querySelector('[data-grid-address="row-'+index+'-text"] textarea');await nativeClick(textarea);
   check(document.activeElement?.closest('[role=gridcell]')===textarea.closest('[role=gridcell]'),'native textarea click selected another row '+document.activeElement?.outerHTML);
   check(textarea.closest('[role=gridcell]').getAttribute('aria-selected')==='true','selection does not match focused row');
   await wait(()=>document.querySelector('.storyboard-cell-composer')&&opened.at(-1)==='row-'+index+'-text','single click opens exact row external generation host');
   check(textarea.readOnly,'single click leaves body read only');check(!textarea.closest('[role=gridcell]').querySelector('.storyboard-cell-composer'),'generation host is outside body cell');assertRows();
   await nativeDoubleClick(textarea);await wait(()=>!textarea.readOnly&&document.activeElement===textarea&&!document.querySelector('.storyboard-cell-composer'),'double click edits exact body and closes outside host');check(textarea.closest('[role=gridcell]').getAttribute('aria-selected')==='true','editing selected another row');assertRows();
   await escape();await wait(()=>textarea.readOnly&&document.activeElement===textarea.closest('[role=gridcell]'),'Escape returns to same row anchor');
  }
  const scrollBeforeKeyboard=document.querySelector('.storyboard-grid').scrollTop;
  // The fixed duration column precedes visual prompt and visual reference in a new sheet.
  const focusPath=[];
  for(const [key,address] of [['Up','row-0-text'],['Right','row-0-image'],['Left','row-0-text'],['Left','row-0-number']]){
   await nativeKey(key);
   const focused=await wait(()=>document.activeElement?.dataset.gridAddress===address&&document.activeElement,'native '+key+' focuses '+address);
   check(focused.getAttribute('aria-selected')==='true','selection follows keyboard to '+address);
   focusPath.push(focused.dataset.gridAddress);
  }
  const numberCell=document.querySelector('[data-grid-address="row-0-number"]'),numberButton=numberCell.querySelector('button'),sticky=document.querySelector('.storyboard-grid-header');
  const clearance=numberButton.getBoundingClientRect().top-sticky.getBoundingClientRect().bottom;
  check(clearance>=-1,'production keyboard navigation reveals parameter below sticky header');
  const rowHeight=numberCell.closest('.storyboard-grid-row').getBoundingClientRect().height;
  await auditBridge().capture('row-hit-targets-'+density+'-'+Math.round(nativeZoom*100));
  await nativeKey('Enter');await wait(()=>document.querySelector('[role=listbox]'),'native keyboard opens visible parameter');await escape();await wait(()=>!document.querySelector('[role=listbox]'),'keyboard parameter closes');
  const beforePointer=document.querySelector('.storyboard-grid');beforePointer.scrollTop=scrollBeforeKeyboard;beforePointer.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();
  await nativeClick(numberButton);await wait(()=>document.querySelector('[role=listbox]'),'parameter hit opens shared selector');await escape();await wait(()=>!document.querySelector('[role=listbox]'),'parameter selector closes without mutation');
  const grid=document.querySelector('.storyboard-grid');grid.scrollTop=height*60;grid.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();assertRows();
  await wait(()=>document.querySelector('[data-grid-address="row-60-text"]'),'virtual scroll renders row 61');
  const renderedRows=document.querySelectorAll('.storyboard-grid-row').length;
  check(renderedRows<40,'virtual scroll remains bounded');
  samples.push({...viewport,focusPath,clearance,rowHeight,renderedRows});
  grid.scrollTop=0;grid.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();
 }
 check(writes===0,'geometry interactions wrote data');check(generations===0,'geometry interactions generated');return{samples,writes,generations};
});
`,
  })
  expect(result.samples.map(sample => sample.zoom)).toEqual([1, 1.25])
  for (const sample of result.samples) expect(sample.rowHeight).toBeCloseTo(density === 'compact' ? 66 : 126, 0)
  expect(result).toMatchObject({ writes: 0, generations: 0 })
}, 65000)
