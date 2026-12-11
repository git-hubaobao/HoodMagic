import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('recovers a lost storyboard body-save acknowledgement through the visible book page after remount', async () => {
  const { result } = await runElectronRendererAudit<{ requests: number; commits: number; restored: boolean }>({
    label: 'storyboard-canvas-save-recovery', width: 1080, height: 780, graphics: 'warp', timeoutMs: 45000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardTableHost,getStoryboardHostController} from '/src/renderer/src/features/storyboard/StoryboardTableHost.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const bookId='canvas-recovery-book',hostId='storyboard-main';
const draft={prompt:'Independent prompt',parameters:{},contextSelections:[],mediaSelections:[]};
let doc={book:{bookId,title:'Recovery',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-18T00:00:00Z',updatedAt:'2026-10-18T00:00:00Z'},
 rows:[{bookId,rowId:'row',orderKey:0,shotNumber:'1',title:'',revision:1}],
 columns:[{bookId,columnId:'visual',kind:'text',binding:{kind:'prompt',role:'visual',semanticOrder:1},title:'Visual',revision:1,options:[],generationDefaults:draft}],
 cells:[{bookId,rowId:'row',columnId:'visual',cellId:'cell',value:{kind:'text',text:'Original body'},draft,valueRevision:1,draftRevision:1,revision:1}]};
const requests=[],receipts=new Map();let commits=0;
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},
 getStoryboardViewPreferences:async()=>({columns:[{columnId:'visual',width:280,hidden:false}],rowHeight:'compact',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},
 getStoryboardCellPreviews:async()=>[],listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],
 applyStoryboardCommand:async command=>{requests.push(structuredClone(command));if(receipts.has(command.commandId))return structuredClone(receipts.get(command.commandId));
 check(command.operation.kind==='setCellValue','Only the requested body edit may be submitted');commits++;doc={...doc,book:{...doc.book,revision:doc.book.revision+1},cells:doc.cells.map(cell=>({...cell,value:command.operation.value,valueRevision:cell.valueRevision+1}))};
 const receipt={commandId:command.commandId,bookId,sequence:doc.book.revision};receipts.set(command.commandId,receipt);if(commits===1)throw Error('Accepted body save lost its reply');return receipt;}};
const mount=document.createElement('main');mount.style.cssText='height:100vh;width:100vw';document.body.append(mount);const root=createRoot(mount);
const render=()=>root.render(h(StoryboardTableHost,{api,bookId,hostId,variant:'main',language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));render();
const recovery=()=>[...document.querySelectorAll('[role="alert"] button')].find(el=>el.textContent.trim()==='Retry save');
async function click(element){check(element&&!element.disabled,'Recovery must be enabled');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Recovery must have an unobstructed hit target');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
async function editBody(value){const body=document.querySelector('textarea[aria-label="Visual"]');check(body&&body.readOnly,'Body starts in read-only viewing mode');body.scrollIntoView({block:'nearest'});await paint();const r=body.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(body.contains(document.elementFromPoint(x,y)),'Body double-click must hit its original cell');let trusted=false;body.addEventListener('dblclick',event=>{trusted=event.isTrusted},{once:true});await auditBridge().input({type:'mouseMove',x,y});for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left',clickCount});await wait(()=>!body.readOnly&&document.activeElement===body,'native body editing');check(trusted&&!document.querySelector('.storyboard-cell-composer'),'Trusted double-click edits the original body without a second editor');await setValue(body,value);}
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('textarea[aria-label="Visual"]'),'book text cell');await editBody('Retained Canvas body');
 await wait(()=>getStoryboardHostController(api,bookId,hostId).state.uncertainCommandId,'lost acknowledgement retained');
 let blocked=false;try{await workspaceLeaveBarrier.prepare('navigation')}catch{blocked=true}check(blocked,'Unknown body save must still block leaving');
 root.render(null);await paint();render();await wait(()=>recovery(),'Canvas recovery action must survive host remount');
 check(document.querySelector('.storyboard-header'),'Editing is owned by the standalone book page');
 check(document.querySelector('textarea[aria-label="Visual"]').value==='Retained Canvas body','Local body was discarded');
 const controller=getStoryboardHostController(api,bookId,hostId);controller.setComposing('cell',true);await paint();check(recovery().disabled,'Recovery must respect active composition');controller.setComposing('cell',false);await paint();
 await auditBridge().capture('canvas-save-unknown-action');await click(recovery());await wait(()=>!document.querySelector('[role="alert"]'),'Recovered save clears error');await workspaceLeaveBarrier.prepare('navigation');
 check(requests.length===2&&commits===1,'Recovery must replay once without a duplicate edit');check(JSON.stringify(requests[0])===JSON.stringify(requests[1]),'Original command identity and payload must be retained');
 await editBody('Next Canvas edit');await workspaceLeaveBarrier.prepare('navigation');
 check(commits===2&&doc.cells[0].value.text==='Next Canvas edit'&&doc.cells[0].draft.prompt==='Independent prompt','Subsequent body editing must remain usable and preserve the prompt');
 await auditBridge().capture('canvas-save-recovered');return{requests:requests.length,commits,restored:true};
});`,
  })
  expect(result).toEqual({ requests: 3, commits: 2, restored: true })
}, 65000)
