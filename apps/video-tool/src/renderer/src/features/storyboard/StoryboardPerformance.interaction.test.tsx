import { expect, it } from 'vitest'
import { cpus, totalmem } from 'node:os'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
it.each([100, 1000])(
  'measures %i by 20 mixed storyboard renderer',
  async (rowCount) => {
    const { result } = await runElectronRendererAudit<{
      virtualized: boolean
      noImplicitGeneration: boolean
      inputP95: number
      scrollP95: number
    }>({
      label: 'storyboard-mixed-' + rowCount,
      evidenceDirectory: 'storyboard-refinement-2026-10-18',
      width: 1180,
      height: 880,
      graphics: 'warp',
      timeoutMs: 90000,
      module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardWorkspace} from '/src/renderer/src/features/storyboard/StoryboardWorkspace.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const rowCount=${rowCount},language='en',zh=language==='zh';let created=true,writes=0,generations=0,lose=false;const receipts=new Map(),events=new Set();
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
let doc={book:{bookId:'book-1',title:'A film',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-16T10:00:00Z',updatedAt:'2026-10-16T10:00:00Z'},columns:Array.from({length:20},(_,i)=>({columnId:'col-'+i,bookId:'book-1',kind:i<10?'text':i<14?'image':i<17?'audio':'video',binding:i<10?{kind:'prompt',role:'visual',semanticOrder:i}:i<14?{kind:'reference',role:'reference_image',semanticOrder:i}:i<17?{kind:'reference',role:'reference_audio',semanticOrder:i}:{kind:'record_only'},title:'Column '+i,revision:1,options:[],generationDefaults:draft})),rows:Array.from({length:rowCount},(_,i)=>({rowId:'row-'+i,bookId:'book-1',orderKey:i,shotNumber:String(i+1),title:'',revision:1})),cells:[]};
doc.cells=doc.rows.flatMap(row=>doc.columns.map(col=>({bookId:'book-1',rowId:row.rowId,columnId:col.columnId,cellId:row.rowId+'-'+col.columnId,value:col.kind==='text'?{kind:'text',text:'Shot '+row.shotNumber}:{kind:'media',slots:[{slotId:row.rowId+'-'+col.columnId+'-slot',selectedVersionId:row.rowId+'-'+col.columnId+'-version',role:col.kind==='audio'?'reference_audio':col.kind==='video'?'reference_video':'reference_image',order:0,includedInVideoInput:true}]},valueRevision:1,draftRevision:1,revision:1,draft:{...draft}})));
const api={listStoryboardBookGenerations:async()=>[],listStoryboardBooks:async()=>({total:created?1:0,items:created?[{...doc.book,rowCount:doc.rows.length}]:[]}),createStoryboardBook:async()=>{created=true;return structuredClone(doc)},getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:f=>{events.add(f);return()=>events.delete(f)},onStoryboardGenerationChanged:()=>()=>{},getStoryboardCellPreviews:async target=>{const cell=doc.cells.find(c=>c.cellId===target.cellId),mediaKind=doc.columns.find(column=>column.columnId===cell.columnId).kind;return [{slotId:target.cellId+'-slot',versionId:target.cellId+'-version',source:{mediaKind,availability:'available',name:'Isolated '+mediaKind,previewUrl:mediaKind==='image'?'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="64" height="40"%3E%3Crect width="64" height="40" fill="%237ca"%2F%3E%3C/svg%3E':undefined}}]},getStoryboardViewPreferences:async()=>({columns:[],rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],startStoryboardCellGeneration:async()=>{generations++;throw Error('not expected')},applyStoryboardCommand:async command=>{writes++;if(!receipts.has(command.commandId)){const op=command.operation;if(op.kind==='setCellValue')doc.cells=doc.cells.map(c=>c.cellId===op.cellId?{...c,value:op.value,valueRevision:c.valueRevision+1}:c);if(op.kind==='saveCellDraft')doc.cells=doc.cells.map(c=>c.cellId===op.cellId?{...c,draft:op.draft,draftRevision:c.draftRevision+1}:c);doc.book.revision++;receipts.set(command.commandId,{commandId:command.commandId,bookId:doc.book.bookId,sequence:doc.book.revision});}if(lose){lose=false;throw Error('lost response')}return receipts.get(command.commandId)}};
const root=document.createElement('main');root.className='view-stage';root.style.cssText='height:100vh;width:100vw';document.body.append(root);createRoot(root).render(h(StoryboardWorkspace,{api,language,catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
async function click(el){check(el&&!el.disabled,'click target');el.scrollIntoView({block:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
async function doubleClick(el){check(el&&!el.disabled,'double-click target');el.scrollIntoView({block:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered body editor');let trusted=false;el.addEventListener('dblclick',event=>{trusted=event.isTrusted},{once:true});const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;await auditBridge().input({type:'mouseMove',x,y});for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left',clickCount});await paint();check(trusted,'body editing requires native trusted double-click');}
function button(text){return [...document.querySelectorAll('button')].find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text)}
runRendererAudit(async()=>{
await wait(()=>document.querySelector('.storyboard-book-open'),'catalog');
await click(document.querySelector('.storyboard-book-open'));
await wait(()=>document.querySelector('[role=grid]'),'sheet');
await wait(()=>document.querySelector('textarea[aria-label="Column 0"]'),'visible text rows');
check(document.querySelector('[role=grid]').getAttribute('aria-rowcount')===String(rowCount+1),'logical rows');
check(document.querySelectorAll('.storyboard-grid-row').length<40,'bounded window');
check(document.querySelectorAll('.storyboard-grid video,.storyboard-grid audio').length===0,'no per-cell media decoders');
const body=document.querySelector('textarea[aria-label="Column 0"]');check(body.readOnly,'body initially read only');await doubleClick(body);await wait(()=>!body.readOnly&&document.activeElement===body,'native body editing');check(!document.querySelector('.storyboard-cell-composer'),'body editor closes generation controls');
const samples=[]; for(let i=0;i<30;i++){const el=document.querySelector('textarea[aria-label="Column 0"]');const started=performance.now();await setValue(el,'Mixed shot '+i);await paint();samples.push(performance.now()-started)}
await wait(()=>writes>0,'debounced save');
await wait(()=>doc.cells.find(cell=>cell.cellId==='row-0-col-0')?.value.text==='Mixed shot 29','final body value durably saved');check(generations===0,'body typing must not generate');
document.querySelector('.storyboard-grid').scrollLeft=2312;await paint();await wait(()=>[...document.querySelectorAll('.storyboard-media-cell img')].some(image=>image.complete&&image.naturalWidth>0&&image.getBoundingClientRect().left<innerWidth&&image.getBoundingClientRect().right>0),'visible decoded shared material thumbnails');
const scrollSamples=[];for(let i=0;i<20;i++){const grid=document.querySelector('.storyboard-grid');const started=performance.now();grid.scrollTop=(i%2?0:rowCount-10)*126;grid.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();scrollSamples.push(performance.now()-started);check(document.querySelectorAll('.storyboard-grid-row').length<40,'bounded after scroll')}
const p95=s=>[...s].sort((a,b)=>a-b)[Math.ceil(s.length*.95)-1];
await auditBridge().capture('mixed-'+rowCount+'-rows');
return {rows:rowCount,columns:20,inputP95:p95(samples),scrollP95:p95(scrollSamples),mountedRows:document.querySelectorAll('.storyboard-grid-row').length,virtualized:true,noImplicitGeneration:generations===0,coverage:'Electron renderer with in-memory mocked API; excludes real IPC/SQLite/provider network'};
});
`,
    })
    console.log(
      JSON.stringify({
        hardware: {
          cpu: cpus()[0]?.model,
          logicalCpus: cpus().length,
          memoryGiB: totalmem() / 1024 ** 3,
          node: process.version,
          graphics: 'warp',
        },
        ...result,
      }),
    )
    expect(result.virtualized).toBe(true)
    expect(result.noImplicitGeneration).toBe(true)
  },
  120000,
)
