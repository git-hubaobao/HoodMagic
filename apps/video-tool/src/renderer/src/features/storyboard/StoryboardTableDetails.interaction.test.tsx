import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps saved parameter order, commits native resizing once, cancels with Escape and separates wheel axes', async () => {
  const { result } = await runElectronRendererAudit<{
    passed: boolean
    nativePointerEvents: number
    nativeWheelEvents: number
    preferenceWrites: number
    providerCalls: number
  }>({
    label: 'storyboard-table-native-details',
    evidenceDirectory: 'library-storyboard-polish-2026-10-19',
    width: 1440,
    height: 960,
    graphics: 'warp',
    timeoutMs: 65000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {StoryboardSheet,StoryboardTableHost} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {storyboardColumnDefinition} from '/src/shared/workbench/storyboardColumnCategories.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts';
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
const columns=['aspect_ratio','resolution','duration','storyboard_image','visual','camera','subject_image','sound_description','audio_reference'].map(columnId=>({...storyboardColumnDefinition(columnId),columnId,bookId:'book',revision:1,generationDefaults:draft}));
const rows=Array.from({length:45},(_,index)=>({rowId:'row-'+index,bookId:'book',orderKey:index,shotNumber:String(index+1).padStart(2,'0'),title:'',revision:1}));
const doc={book:{bookId:'book',title:'分镜表格交互检查',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-19T00:00:00Z',updatedAt:'2026-10-19T00:00:00Z'},columns,rows,cells:rows.flatMap(row=>columns.map(column=>({bookId:'book',rowId:row.rowId,columnId:column.columnId,cellId:row.rowId+'-'+column.columnId,value:column.columnId==='visual'?{kind:'text',text:'镜头 '+row.shotNumber+'：晨光照亮窗边，人物望向远处。'}:{kind:'empty'},valueRevision:1,draftRevision:1,revision:1,draft})))};
const legacyOrder=[['aspect_ratio',96],['visual',260],['duration',88],['storyboard_image',200],['resolution',112],['camera',220],['subject_image',200],['sound_description',240],['audio_reference',220]];
let preferences={columns:legacyOrder.map(([columnId,width])=>({columnId,width,hidden:false})),rowHeight:'media',search:'',sort:'manual'},writes=[],providerCalls=0,documentWrites=0;
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>structuredClone(preferences),saveStoryboardViewPreferences:async request=>{writes.push(structuredClone(request));preferences=structuredClone(request.preferences)},getStoryboardCellPreviews:async()=>[],listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],getStoryboardDraftReferencePreviews:async()=>[],applyStoryboardCommand:async()=>{documentWrites++;throw Error('table geometry cannot mutate document')},startStoryboardCellGeneration:async()=>{providerCalls++;throw Error('table geometry cannot generate')}};
const rootElement=document.createElement('main');rootElement.style.cssText='height:100vh;width:100vw';document.body.append(rootElement);const root=createRoot(rootElement),catalog={schemaVersion:1,models:[],defaults:{},retiredModels:[]};
flushSync(()=>root.render(h(StoryboardSheet,{api,bookId:'book',language:'zh',catalog})));
let zoom=1,nativePointerEvents=0,nativeWheelEvents=0;const wheelSamples=[];
document.addEventListener('pointerdown',event=>{if(event.isTrusted)nativePointerEvents++},true);
document.addEventListener('wheel',event=>{if(event.isTrusted){nativeWheelEvents++;wheelSamples.push({alt:event.altKey,y:event.deltaY})}},true);
const grid=()=>document.querySelector('.storyboard-grid');
const header=id=>document.querySelector('[data-grid-address="column:'+id+'"]');
const row=id=>document.querySelector('[data-grid-address="row:'+id+'"]').closest('.storyboard-grid-row');
const width=id=>header(id).getBoundingClientRect().width;
const height=id=>row(id).getBoundingClientRect().height;
const close=(a,b)=>Math.abs(a-b)<1.1;
const native=async(input)=>auditBridge().input({...input,...('x'in input?{x:input.x*zoom,y:input.y*zoom}:{})});
async function beginDrag(element){
 const r=element.getBoundingClientRect(),g=grid().getBoundingClientRect();
 const point={x:element.dataset.storyboardResize==='row'?g.left+64:r.left+r.width/2,y:r.top+r.height/2};
 check(element.contains(document.elementFromPoint(point.x,point.y)),'native resize edge is covered '+element.outerHTML);
 let origin;
 element.addEventListener('pointerdown',event=>{origin={x:event.clientX,y:event.clientY}},{once:true});
 await native({type:'mouseMove',...point});await native({type:'mouseDown',...point,button:'left'});await paint();check(origin,'native drag has an origin');return origin;
}
async function moveDrag(point,dx,dy){
 const x=point.x+dx,y=point.y+dy;
 let received=false;
 const moved=event=>{if(event.isTrusted&&close(event.clientX,x)&&close(event.clientY,y))received={x:event.clientX,y:event.clientY}};
 document.addEventListener('pointermove',moved,true);
 try{
  for(let i=0;i<5&&!received;i++){
   await native({type:'mouseMove',x,y,button:'left',modifiers:['leftButtonDown']});await paint()
  }
  check(received,'native drag reaches target coordinates');return received;
 }finally{document.removeEventListener('pointermove',moved,true)}
}
async function finishDrag(point,dx,dy){await native({type:'mouseUp',x:point.x+dx,y:point.y+dy,button:'left'});await paint()}
async function escape(){for(const type of ['keyDown','keyUp'])await native({type,keyCode:'Escape'});await paint()}
function assertChrome(){
 const frame=document.querySelector('.storyboard-editor-layout'),style=getComputedStyle(frame),title=document.querySelector('.storyboard-title'),headerBar=document.querySelector('.storyboard-header'),bounds=title.getBoundingClientRect(),bar=headerBar.getBoundingClientRect(),back=headerBar.querySelector('button').getBoundingClientRect(),status=headerBar.querySelector('.storyboard-save-state').getBoundingClientRect();
 check(style.borderTopLeftRadius==='12px'&&style.borderTopRightRadius==='12px'&&style.overflow==='hidden','rounded table frame clips its content');
 check(getComputedStyle(title).textAlign==='left'&&Math.abs(bounds.top+bounds.height/2-(back.top+back.height/2))<1.1,'book title aligns left and vertically with toolbar controls');
 check(bounds.left-back.right>=0&&bounds.left-back.right<=8.1,'book title stays beside back button');check(status.left>=bounds.right&&status.left-bounds.right<=8.1,'save status stays beside title');check(![...headerBar.querySelectorAll('button')].some(button=>['保存','Save'].includes(button.textContent.trim())),'header has no save button');
 assertWithinViewport(frame,'table frame');assertWithinViewport(title,'book title');
 for(const control of headerBar.querySelectorAll('button'))assertWithinViewport(control,'toolbar button '+control.textContent);
 for(const item of document.querySelectorAll('.storyboard-column-header>button'))check(getComputedStyle(item).justifyContent==='center','column title alignment');
 const firstRow=row('row-0'),firstHeader=firstRow.querySelector('.storyboard-row-heading'),firstCell=firstRow.querySelector('.storyboard-grid-cell');
 for(const element of [firstHeader,firstCell]){const s=getComputedStyle(element);check(parseFloat(s.borderRightWidth)>=.79&&parseFloat(s.borderBottomWidth)>=.79&&s.borderRightStyle==='solid'&&s.borderBottomStyle==='solid','empty and frozen cells have structural grid lines')}
}
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('[data-storyboard-resize=column][aria-disabled=false]'),'preferences ready');await paint();
 const ids=[...document.querySelectorAll('.storyboard-column-header')].map(element=>element.dataset.gridAddress.slice(7));
 check(ids.join(',')===legacyOrder.map(([id])=>id).join(','),'legacy preferences retain the saved display order');
 check(writes.length===0,'loading legacy order does not rewrite saved data');check(close(width('visual'),260),'saved content width retained');assertChrome();
 const originalWidth=width('visual'),columnHandle=header('visual').querySelector('[data-storyboard-resize=column]');
 let point=await beginDrag(columnHandle);await moveDrag(point,36,0);await wait(()=>close(width('visual'),originalWidth+36),'column previews first native movement');await moveDrag(point,72,0);await wait(()=>close(width('visual'),originalWidth+72),'column previews latest native movement');check(writes.length===0,'column drag preview is not saved');await auditBridge().capture('column-drag-preview');await finishDrag(point,72,0);await wait(()=>writes.length===1,'one column preference save');
 check(close(preferences.columns.find(item=>item.columnId==='visual').width,originalWidth+72),'column commit saves final width');check(writes.length===1,'column native drag saves once');
 const committedWidth=width('visual');point=await beginDrag(header('visual').querySelector('[data-storyboard-resize=column]'));await moveDrag(point,42,0);await wait(()=>close(width('visual'),committedWidth+42),'cancel candidate is visibly previewed');await escape();check(close(width('visual'),committedWidth),'Escape restores committed column width');await finishDrag(point,42,0);check(writes.length===1,'Escape canceled column does not save');
 const originalHeight=height('row-0');point=await beginDrag(row('row-0').querySelector('[data-storyboard-resize=row]'));await moveDrag(point,0,28);await wait(()=>close(height('row-0'),originalHeight+28),'row previews native movement');await moveDrag(point,0,48);await wait(()=>close(height('row-0'),originalHeight+48),'row previews final height');check(writes.length===1,'row drag preview is not saved');await finishDrag(point,0,48);await wait(()=>writes.length===2,'one row preference save');check(close(preferences.rowHeights['row-0'],originalHeight+48),'row commit uses original row identity');
 const committedHeight=height('row-0');point=await beginDrag(row('row-0').querySelector('[data-storyboard-resize=row]'));await moveDrag(point,0,30);await wait(()=>close(height('row-0'),committedHeight+30),'row cancel candidate preview');await escape();check(close(height('row-0'),committedHeight),'Escape restores committed row height');await finishDrag(point,0,30);check(writes.length===2,'Escape canceled row does not save');await auditBridge().capture('resized-table-dark');
 const scroller=grid(),g=scroller.getBoundingClientRect(),wheelPoint={x:g.left+g.width-80,y:g.top+260};
 await native({type:'mouseMove',...wheelPoint});await native({type:'mouseWheel',...wheelPoint,deltaY:-300});await wait(()=>close(scroller.scrollTop,300),'ordinary native wheel completes vertical scroll');check(scroller.scrollLeft===0,'ordinary wheel leaves horizontal axis');
 const vertical=scroller.scrollTop;await native({type:'mouseWheel',...wheelPoint,deltaY:-240,modifiers:['alt']});await wait(()=>scroller.scrollLeft>80,'Alt native wheel scrolls horizontally');check(close(scroller.scrollTop,vertical),'Alt wheel leaves vertical axis');
 check(wheelSamples.length>=2&&wheelSamples.some(sample=>sample.alt)&&wheelSamples.some(sample=>!sample.alt),'wheel assertions used trusted plain and Alt events');
 scroller.scrollTop=0;scroller.scrollLeft=0;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();
 document.documentElement.dataset.theme='light';await auditBridge().viewport({width:1000,height:820,zoom:1.25});zoom=1.25;await wait(()=>getComputedStyle(document.documentElement).getPropertyValue('--storyboard-grid-line').trim()==='#d3d3d3','light theme token');await paint();assertChrome();await auditBridge().capture('table-light-narrow-125');
 point=await beginDrag(header('visual').querySelector('[data-storyboard-resize=column]'));const moved=await moveDrag(point,-24,0);await wait(()=>close(width('visual'),committedWidth+moved.x-point.x),'native scaled coordinate previews width');await escape();await finishDrag(point,-24,0);check(close(width('visual'),committedWidth)&&writes.length===2,'scaled Escape leaves saved geometry');
 flushSync(()=>root.render(h(StoryboardTableHost,{api,bookId:'book',language:'zh',catalog,hostId:'canvas:table-details',variant:'canvas',rowIds:['row-0','row-1']})));await wait(()=>document.querySelector('.storyboard-table-canvas .storyboard-grid-row'),'Canvas table fixture');await paint();check(!document.querySelector('[data-storyboard-resize]'),'Canvas host has no resize edges');await auditBridge().capture('canvas-host-without-resize');
 check(documentWrites===0&&providerCalls===0,'table interactions preserve document and generation boundary');check(writes.length===2,'only completed dimension drags persisted');check(nativePointerEvents>=5&&nativeWheelEvents>=2,'native Electron input exercised');return{passed:true,nativePointerEvents,nativeWheelEvents,preferenceWrites:writes.length,providerCalls};
});
`,
  })
  expect(result.passed).toBe(true)
  expect(result.nativePointerEvents).toBeGreaterThanOrEqual(5)
  expect(result.nativeWheelEvents).toBeGreaterThanOrEqual(2)
  expect(result.preferenceWrites).toBe(2)
  expect(result.providerCalls).toBe(0)
}, 85000)
