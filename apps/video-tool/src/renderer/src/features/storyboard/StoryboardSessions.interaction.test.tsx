import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps independent reference uploads on the original draft and replays the same command after remount', async () => {
  const { result } = await runElectronRendererAudit<{ commits: number; requests: number; originalSlot: boolean }>({
    label: 'storyboard-draft-reference-session-remount-20261018', width: 1120, height: 900, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h,useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardCellComposer} from '/src/renderer/src/features/storyboard/StoryboardCellComposer.tsx';
import {StoryboardEditorController} from '/src/renderer/src/features/storyboard/StoryboardEditorController.ts';
import {flushStoryboardBookHosts} from '/src/renderer/src/features/storyboard/storyboardHostSessions.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const draft={prompt:'Draft survives without a model',parameters:{},contextSelections:[],mediaSelections:[]};
const column={bookId:'session-book',columnId:'image',title:'Image',kind:'image',revision:1,options:[],binding:{kind:'reference',role:'reference_image',semanticOrder:1},generationDefaults:draft};
let doc={book:{bookId:'session-book',title:'Session fixture',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-17T00:00:00Z',updatedAt:'2026-10-17T00:00:00Z'},rows:[{bookId:'session-book',rowId:'row',orderKey:0,shotNumber:'1',title:'',revision:1}],columns:[column],cells:[{bookId:'session-book',rowId:'row',columnId:'image',cellId:'cell',revision:1,valueRevision:1,draftRevision:1,draft,value:{kind:'media',slots:[{slotId:'first',selectedVersionId:'old-a',role:'reference_image',order:0,includedInVideoInput:true},{slotId:'second',selectedVersionId:'old-b',role:'reference_image',order:1,includedInVideoInput:true}]}}]};
let resolveFirst,mode='delayed',commits=0;const requests=[],receipts=new Map();
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},applyStoryboardCommand:async()=>{throw Error('No unrelated document writes')},importStoryboardDraftReference:async request=>{requests.push(structuredClone(request));if(receipts.has(request.commandId))return receipts.get(request.commandId);const commit=()=>{commits++;check(request.target.cellId==='cell'&&request.mediaKind==='image','reference import changed its target or kind');doc={...doc,book:{...doc.book,revision:doc.book.revision+1},cells:doc.cells.map(cell=>({...cell,draftRevision:cell.draftRevision+1,draft:{...cell.draft,references:[...(cell.draft.references??[]),{referenceId:'ref-'+commits,order:commits-1,source:{kind:'managed',contentId:'original-'+commits,mediaKind:'image',name:'Reference '+commits}}]}}))};const receipt={commandId:request.commandId};receipts.set(request.commandId,receipt);return receipt};if(mode==='delayed')return new Promise(resolve=>{resolveFirst=()=>resolve(commit())});const receipt=commit();if(mode==='lost'){mode='recover';throw Error('Lost import acknowledgement')}return receipt}};
const controller=new StoryboardEditorController(api,'session-book','canvas:session:node:client');let openPanel;
function App(){const [open,setOpen]=useState(true),[state,setState]=useState(controller.state);openPanel=()=>setOpen(true);useEffect(()=>{const stop=controller.subscribe(()=>setState(controller.state));void controller.load();return stop},[]);return h('main',{style:{padding:24}},!open?h('button',{onClick:()=>setOpen(true)},'Open panel'):null,open&&state.document?h('div',{className:'storyboard-cell-popover',style:{width:620,maxWidth:'100%'}},h(StoryboardCellComposer,{api,controller,hostId:'canvas:session:node',cell:controller.getCell('cell'),column,document:state.document,catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]},language:'en',onClose:async()=>setOpen(false)})):null)}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(App));
function button(text){return [...document.querySelectorAll('button')].find(element=>element.textContent.trim()===text||element.getAttribute('aria-label')===text)}
async function click(element){check(element&&!element.disabled,'enabled click');element.scrollIntoView({block:'nearest'});await paint();const rect=element.getBoundingClientRect();check(element.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),'uncovered click '+(element.getAttribute('aria-label')||element.textContent.trim())+' '+JSON.stringify(rect.toJSON())+' hit '+document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)?.outerHTML.slice(0,160));for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:rect.x+rect.width/2,y:rect.y+rect.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
async function addReference(){await click(button('Add reference'));await click(button('Local image'))}
runRendererAudit(async()=>{
 await wait(()=>button('Add reference'),'panel');check(button('Generate').disabled,'no-model generation unavailable');await addReference();await wait(()=>resolveFirst,'original import waits');
 await click(button('Close cell editor'));await wait(()=>button('Open panel'),'pending panel view can close');await click(button('Open panel'));await wait(()=>button('Add reference')?.disabled,'pending session restored');check(requests.length===1,'remount created another request');
 resolveFirst();await wait(()=>button('Add reference')&&!button('Add reference').disabled,'reply unlocks current view');check(commits===1&&doc.cells[0].value.slots[1].selectedVersionId==='old-b','other slot changed');
 mode='lost';await addReference();await wait(()=>button('Add reference')&&!button('Add reference').disabled&&document.querySelector('[role="alert"]'),'lost reply retained');
 const notice=document.querySelector('.notification-host .notification-card.error-toast'),close=button('Close cell editor');
 check(notice&&notice.getClientRects().length&&getComputedStyle(notice).visibility==='visible','Unconfirmed reference import must retain a visible public error notification');
 const noticeBox=notice.getBoundingClientRect(),closeBox=close.getBoundingClientRect();
 check(noticeBox.width>0&&noticeBox.top>=12&&noticeBox.top<innerHeight/2&&Math.abs(noticeBox.right-(innerWidth-16))<1&&noticeBox.bottom<=innerHeight-16,'Reference failure notification must stay in the upper-right window column');
 check(!(noticeBox.left<closeBox.right&&noticeBox.right>closeBox.left&&noticeBox.top<closeBox.bottom&&noticeBox.bottom>closeBox.top)&&close.contains(document.elementFromPoint(closeBox.left+closeBox.width/2,closeBox.top+closeBox.height/2)),'Visible reference failure notification must not obscure Close cell editor');
 await click(close);
 let blocked=false;try{await flushStoryboardBookHosts('session-book')}catch{blocked=true}check(blocked,'hidden unconfirmed import lost barrier');await click(button('Open panel'));await wait(()=>button('Add reference')&&!button('Add reference').disabled,'original request restored');await click(button('Add reference'));await click(button('Recover original reference import'));await wait(()=>button('Add reference')&&!button('Add reference').disabled,'replay completed');
 check(requests.length===3&&commits===2,'replay created duplicate import');check(JSON.stringify(requests[1])===JSON.stringify(requests[2]),'replay changed original command or target');check(doc.cells[0].value.slots.map(slot=>slot.selectedVersionId).join(',')==='old-a,old-b','draft reference changed adopted cell content');check(doc.cells[0].draft.references.length===2,'independent references not retained');await flushStoryboardBookHosts('session-book');await auditBridge().capture('same-host-remount-independent-reference');return{commits,requests:requests.length,originalSlot:true};
});
`,
  })
  expect(result).toEqual({ commits: 2, requests: 3, originalSlot: true })
}, 85000)

it('blocks catalog navigation during source-save preflight and recovers an accepted copy after remount', async () => {
  const { result } = await runElectronRendererAudit<{ copies: number; requests: number; preflightBlocked: boolean }>({
    label: 'storyboard-catalog-preflight-recovery-20261017', width: 1120, height: 850, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardWorkspace} from '/src/renderer/src/features/storyboard/StoryboardWorkspace.tsx';
import {registerStoryboardHost} from '/src/renderer/src/features/storyboard/storyboardHostSessions.ts';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const source={bookId:'catalog-source',title:'Source storyboard',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-17T00:00:00Z',updatedAt:'2026-10-17T00:00:00Z',rowCount:0};
const documents=new Map([[source.bookId,{book:source,rows:[],columns:[],cells:[]}]]),receipts=new Map(),requests=[];let copies=0,releasePreflight;
const pendingPreflight=new Promise(resolve=>{releasePreflight=resolve});
const stopHost=registerStoryboardHost(source.bookId,'canvas:catalog:source',async()=>pendingPreflight);
const api={listStoryboardBookGenerations:async()=>[],onStoryboardGenerationChanged:()=>()=>{},onStoryboardChanged:()=>()=>{},listStoryboardBooks:async()=>({total:documents.size,items:[...documents.values()].map(doc=>({...doc.book,rowCount:doc.rows.length}))}),getStoryboardBook:async id=>structuredClone(documents.get(id)),getStoryboardViewPreferences:async()=>({columns:[],rowHeight:'compact',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},duplicateStoryboardBook:async request=>{requests.push(structuredClone(request));if(receipts.has(request.commandId))return structuredClone(receipts.get(request.commandId));copies++;const copy={book:{...source,bookId:'catalog-copy',title:request.title},rows:[],columns:[],cells:[]};documents.set(copy.book.bookId,copy);receipts.set(request.commandId,copy);throw Error('Copy committed but acknowledgement was lost')}};
const root=createRoot(document.body.appendChild(document.createElement('div')));let mount=0;
const render=()=>root.render(h(StoryboardWorkspace,{key:++mount,api,catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]},language:'en'}));render();
function button(text){return [...document.querySelectorAll('button')].find(element=>element.textContent.trim()===text||element.getAttribute('aria-label')===text)}
async function click(element){check(element&&!element.disabled,'enabled catalog click');element.scrollIntoView({block:'nearest'});await paint();const rect=element.getBoundingClientRect();check(element.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),'uncovered catalog click');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:rect.x+rect.width/2,y:rect.y+rect.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
runRendererAudit(async()=>{
 await wait(()=>button('Source storyboard · More'),'catalog');await click(button('Source storyboard · More'));await click(button('Duplicate'));check(requests.length===0,'duplicate skipped source-save preflight');
 let preflightBlocked=false;try{await workspaceLeaveBarrier.prepare('navigation')}catch{preflightBlocked=true}check(preflightBlocked,'catalog left while source-save preflight was still running');
 releasePreflight();await wait(()=>button('Recover original action')&&!button('Recover original action').disabled,'lost copy receipt');check(copies===1&&requests.length===1,'copy acceptance fixture');stopHost();root.render(null);await paint();
 let hiddenBlocked=false;try{await workspaceLeaveBarrier.prepare('navigation')}catch{hiddenBlocked=true}check(hiddenBlocked,'unmounted catalog dropped an unconfirmed copy');render();await wait(()=>button('Recover original action'),'original copy restored');await click(button('Recover original action'));
 await wait(()=>document.querySelector('input[aria-label="Storyboard title"]')?.value==='Source storyboard copy','accepted copy opens in the current workspace');check(copies===1&&requests.length===2,'copy recovery created a second book');check(JSON.stringify(requests[0])===JSON.stringify(requests[1]),'copy recovery changed the original request');await workspaceLeaveBarrier.prepare('navigation');await auditBridge().capture('catalog-original-copy-recovery');return {copies,requests:requests.length,preflightBlocked};
});
`,
  })
  expect(result).toEqual({ copies: 1, requests: 2, preflightBlocked: true })
}, 85000)
