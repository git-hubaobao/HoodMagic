import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps dimension and display settings in Arrange alongside native grid edges while preserving row and column identities', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'storyboard-arrangement-single-entry', width: 1280, height: 900, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
const columns=[{columnId:'image',bookId:'book',kind:'image',binding:{kind:'reference',role:'reference_image',semanticOrder:100},title:'Image',revision:1,options:[],generationDefaults:draft},{columnId:'visual',bookId:'book',kind:'text',binding:{kind:'prompt',role:'visual',semanticOrder:100},title:'Description',revision:1,options:[],generationDefaults:draft}];
const rows=['a','b'].map((rowId,index)=>({bookId:'book',rowId,orderKey:index,shotNumber:index?'01':'02',title:'',revision:1}));
const doc={book:{bookId:'book',title:'Arrange fixture',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-18T00:00:00Z',updatedAt:'2026-10-18T00:00:00Z'},rows,columns,cells:rows.flatMap(row=>columns.map(column=>({bookId:'book',rowId:row.rowId,columnId:column.columnId,cellId:row.rowId+'-'+column.columnId,value:column.kind==='text'?{kind:'text',text:'Text stays assigned to '+row.rowId}:{kind:'empty'},draft,valueRevision:1,draftRevision:1,revision:1})))};
let writes=0,saves=0,preferences={columns:columns.map(column=>({columnId:column.columnId,width:220,hidden:false})),rowHeight:'compact',rowHeights:{},search:'',sort:'manual'};
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardCellPreviews:async()=>[],getStoryboardViewPreferences:async()=>structuredClone(preferences),saveStoryboardViewPreferences:async request=>{saves++;preferences=structuredClone(request.preferences)},listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],applyStoryboardCommand:async()=>{writes++;throw Error('Layout cannot mutate content')}};
const mount=document.createElement('main');mount.style.cssText='height:100vh;width:100vw';document.body.append(mount);const root=createRoot(mount);let epoch=0;
const render=()=>root.render(h(StoryboardSheet,{key:++epoch,api,bookId:'book',language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));render();
function button(text){return [...document.querySelectorAll('button')].find(element=>element.textContent.trim()===text||element.getAttribute('aria-label')===text)}
async function click(element){check(element&&!element.disabled,'enabled target '+element?.outerHTML);element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();await wait(()=>{const hit=element.getBoundingClientRect();return element.contains(document.elementFromPoint(hit.x+hit.width/2,hit.y+hit.height/2))},'uncovered target '+element.outerHTML);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
async function escape(){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint()}
function assertResizeOwnership(){const edges=[...document.querySelectorAll('[role=separator]')];check(edges.length===columns.length*(rows.length+1)+rows.length,'only expected grid resize edges');check(edges.every(edge=>edge.matches('[data-storyboard-resize=column]')?edge.parentElement.matches('.storyboard-column-header,.storyboard-grid-cell'):edge.matches('[data-storyboard-resize=row]')&&edge.parentElement.matches('.storyboard-grid-row')),'resize edges belong to their original grid row or column');check(!document.querySelector('.storyboard-row-action-trigger'),'no legacy row sizing menu')}
runRendererAudit(async()=>{
 await wait(()=>button('Arrange'),'sheet');assertResizeOwnership();
 await click(document.querySelector('input[aria-label="Select shot 02"]'));
 check(document.querySelector('[aria-label="Select all shots"]').indeterminate,'partial row selection must be visible');
 await click(button('Arrange'));await wait(()=>document.querySelector('.storyboard-arrangement'),'arrange modal');
 const choice=document.querySelector('.storyboard-arrangement-column input[type=checkbox]');
 const css=getComputedStyle(choice);
 check(choice.checked && css.padding==='0px' && css.borderRadius==='4px' && css.width==='16px' && getComputedStyle(choice,'::after').clipPath!=='none','column checkbox lost the shared checkmark');
 await click(choice.closest('label'));await wait(()=>preferences.columns[0].hidden,'hide column from label');
 choice.focus();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Space'});
 await wait(()=>!preferences.columns[0].hidden && choice.checked,'restore column from keyboard');
 await setValue(document.querySelector('input[aria-label="Image width"]'),'314');await wait(()=>preferences.columns[0].width===314,'width persisted');
 await click(button('Row height scope'));await click(button('Selected shots'));await setValue(document.querySelector('input[aria-label="Row height"]'),'248');await click(button('Apply'));await wait(()=>preferences.rowHeights.a===248,'selected row persisted');check(preferences.rowHeights.b===undefined,'unselected row changed');
 await click(button('Image move right'));await wait(()=>preferences.columns[0].columnId==='visual','display order saved');check(doc.columns[0].columnId==='image','display changed document identity');
 await click(button('Shot sorting'));await click(button('Shot ascending'));await wait(()=>preferences.sort==='shot_ascending','sort saved');
 await click(button('Close'));await wait(()=>!document.querySelector('.storyboard-arrangement'),'arrange closed');check(document.querySelector('.storyboard-grid-row [data-grid-address]').dataset.gridAddress==='row:b','sort follows shot labels without identity change');
 const head=document.querySelector('.storyboard-column-header');check(head.dataset.gridAddress==='column:visual','column display order');const b=document.querySelector('[data-grid-address="b-visual"] textarea');check(b.value==='Text stays assigned to b','content still belongs to original row');
 render();await wait(()=>!head.isConnected,'old view unmounted');await wait(()=>document.querySelector('.storyboard-column-header')?.dataset.gridAddress==='column:visual','remount keeps acknowledged layout');assertResizeOwnership();
 await click(document.querySelector('.storyboard-column-header button'));await wait(()=>document.querySelector('.storyboard-column-dialog'),'column editor');check(document.querySelectorAll('.storyboard-column-dialog>label').length===1,'column editor only name');check(!button('Reset column width')&&!button('Hide column'),'no dimensions/display in column editor');await click(button('Close'));
 check(writes===0&&saves>=4,'layout is host preference only');await auditBridge().capture('arrange-single-entry-final');return{passed:true};
});
`,
  })
  expect(result).toEqual({ passed: true })
}, 85000)
