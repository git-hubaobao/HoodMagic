import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
it('edits book notes with composition barriers while retaining legacy defaults without hidden controls', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'storyboard-book-notes',
    width: 1180,
    height: 900,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardWorkspace} from '/src/renderer/src/features/storyboard/StoryboardWorkspace.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const language='en',zh=language==='zh';let created=false,writes=0,generations=0,lose=false;const receipts=new Map(),events=new Set();
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
let doc={book:{bookId:'book-1',title:'A film',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{modelConfigId:'video-fixture',mode:'text',durationSeconds:-1,resolution:'512p'}},globalContext:'',createdAt:'2026-10-16T10:00:00Z',updatedAt:'2026-10-16T10:00:00Z'},columns:[{columnId:'col-visual',bookId:'book-1',kind:'text',binding:{kind:'prompt',role:'visual',semanticOrder:0},title:'Visual',revision:1,options:[],generationDefaults:draft},{columnId:'col-note',bookId:'book-1',kind:'text',binding:{kind:'record_only'},title:'Notes',revision:1,options:[],generationDefaults:draft}],rows:Array.from({length:1},(_,i)=>({rowId:'row-'+i,bookId:'book-1',orderKey:i,shotNumber:String(i+1),title:'',revision:1})),cells:[]};
doc.cells=doc.rows.flatMap(row=>doc.columns.map(col=>({bookId:'book-1',rowId:row.rowId,columnId:col.columnId,cellId:row.rowId+'-'+col.columnId,value:{kind:'text',text:''},valueRevision:1,draftRevision:1,revision:1,draft:{...draft}})));
const originalDefaults=JSON.stringify(doc.book.defaults);\nconst api={listStoryboardBookGenerations:async()=>[],listStoryboardBooks:async()=>({total:created?1:0,items:created?[{...doc.book,rowCount:doc.rows.length}]:[]}),createStoryboardBook:async()=>{created=true;return structuredClone(doc)},getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:f=>{events.add(f);return()=>events.delete(f)},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>({columns:[],rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],startStoryboardCellGeneration:async()=>{generations++;throw Error('not expected')},applyStoryboardCommand:async command=>{writes++;if(!receipts.has(command.commandId)){const op=command.operation;if(op.kind==='setCellValue')doc.cells=doc.cells.map(c=>c.cellId===op.cellId?{...c,value:op.value,valueRevision:c.valueRevision+1}:c);if(op.kind==='setDefaults'){doc.book.defaults=op.defaults;doc.book.globalContext=op.globalContext;}if(op.kind==='saveCellDraft')doc.cells=doc.cells.map(c=>c.cellId===op.cellId?{...c,draft:op.draft,draftRevision:c.draftRevision+1}:c);doc.book.revision++;receipts.set(command.commandId,{commandId:command.commandId,bookId:doc.book.bookId,sequence:doc.book.revision});}if(lose){lose=false;throw Error('lost response')}return receipts.get(command.commandId)}};
const root=document.createElement('main');root.className='view-stage';root.style.cssText='height:100vh;width:100vw';document.body.append(root);createRoot(root).render(h(StoryboardWorkspace,{api,language,catalog:{schemaVersion:1,models:[{modelConfigId:'video-fixture',mediaKind:'video',readiness:'ready',display:{modelLabel:'Exact video fixture',groupLabel:'Fixture'},capabilities:{allowSmartDuration:true,durationMin:5,durationMax:10,durationStep:5,supportedRatios:['16:9'],supportedResolutions:['512p','768p'],supportsAudio:false,operations:{text:'ready',first_frame:'ready'},parameterPolicies:{text:{durationSource:'user',durationOptions:[-1,5,10],resolutionOptions:['768p']},first_frame:{durationSource:'user',durationOptions:[5,10],resolutionOptions:['512p','768p']}}},surfaces:{chat:'ready',canvas:'ready'}}],defaults:{},retiredModels:[]}}));
async function click(el){check(el&&!el.disabled,'click target');el.scrollIntoView({block:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
function button(text){return [...document.querySelectorAll('button')].find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text)}
function field(text){return [...document.querySelectorAll('.storyboard-defaults label')].find(label=>label.firstChild?.textContent===text)?.querySelector('input,select')}
async function select(element,value){check(element,'select exists');element.value=value;element.dispatchEvent(new Event('change',{bubbles:true}));await paint()}
runRendererAudit(async()=>{await wait(()=>button('New storyboard'),'catalog');await click(button('New storyboard'));await wait(()=>button('More'),'sheet');await click(button('More'));await click(button('Book notes'));await wait(()=>document.querySelector('.storyboard-defaults textarea'),'book notes editor');
// Synthetic composition ordering in Electron; not a native OS IME test.
const context = document.querySelector('.storyboard-defaults textarea');
check(context, 'global context editor exists');
context.focus();
context.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
await setValue(context, '尚未完成');
let compositionBlocked = false;
try { await workspaceLeaveBarrier.prepare('navigation'); }
catch { compositionBlocked = true; }
check(compositionBlocked, 'composition must block navigation');
Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(context, '最后候选字');
context.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true, data:'字'}));
await workspaceLeaveBarrier.prepare('navigation');
check(doc.book.globalContext === '最后候选字', 'compositionend final value must precede save barrier release');
await paint();
check(document.querySelectorAll('.storyboard-defaults input,.storyboard-defaults select').length===0,'notes expose no retired model or video parameter controls');check(JSON.stringify(doc.book.defaults)===originalDefaults,'legacy defaults preserved byte-equivalently');await click(button('Save notes'));await workspaceLeaveBarrier.prepare('navigation');check(doc.book.globalContext==='最后候选字','notes saved');await click(button('Close'));await wait(()=>!document.querySelector('.storyboard-defaults'),'notes closed');check(generations===0,'notes triggered generation');await auditBridge().capture('book-notes-composition-and-preserved-defaults');return {compositionBarrier:true,legacyDefaultsPreserved:true,notesOnly:true,noGeneration:true};});
`,
  })
  expect(result).toEqual({ compositionBarrier: true, legacyDefaultsPreserved: true, notesOnly: true, noGeneration: true })
}, 90000)
