import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps same-column row histories independent and ignores older responses after a newer refresh', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean; requests: number; writes: number }>({
    label: 'storyboard-cell-history-response-isolation',
    evidenceDirectory: 'storyboard-cell-isolation-2026-10-19',
    width: 1100,
    height: 900,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {storyboardColumnDefinition} from '/src/shared/workbench/storyboardColumnCategories.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const bookId='history-isolation-book',columnId='same-image-column',changes=new Set(),requests=[];
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
const column={...storyboardColumnDefinition('storyboard_image'),bookId,columnId,revision:1,generationDefaults:draft};
const rows=['a','b'].map((id,index)=>({bookId,rowId:'row-'+id,orderKey:index,shotNumber:String(index+1).padStart(2,'0'),title:'',revision:1}));
const doc={book:{bookId,title:'同列历史隔离',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-19T00:00:00Z',updatedAt:'2026-10-19T00:00:00Z'},columns:[column],rows,cells:rows.map(row=>({bookId,rowId:row.rowId,columnId,cellId:'cell-'+row.rowId,revision:1,valueRevision:1,draftRevision:1,draft:{...draft,prompt:'Draft for '+row.rowId},value:{kind:'empty'}}))};
let preferences={columns:[],rowHeight:'media',search:'',sort:'manual'},writes=0;
const version=(id,suffix,time)=>({versionId:id+'-'+suffix,cellId:'cell-row-'+id,origin:'import',createdAt:time,mediaSource:{contentId:'same-deduplicated-image',mediaKind:'image',name:'Shared image - row '+id+' '+suffix,availability:'available',previewUrl:'hoodmagic-image://artifact/ui-image-0'}});
const oldA=version('a','old','2026-10-19T01:00:00Z'),newA=version('a','new','2026-10-19T02:00:00Z'),versionB=version('b','own','2026-10-19T03:00:00Z');
const differentB={...version('b','different','2026-10-19T04:00:00Z'),mediaSource:{contentId:'different-row-b-image',mediaKind:'image',name:'Different image owned only by row B',availability:'available',previewUrl:'hoodmagic-image://artifact/ui-image-1'}};
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:callback=>{changes.add(callback);return()=>changes.delete(callback)},onStoryboardGenerationChanged:()=>()=>{},
getStoryboardViewPreferences:async()=>structuredClone(preferences),saveStoryboardViewPreferences:async request=>{preferences=request.preferences},listStoryboardCellGenerations:async()=>[],getStoryboardDraftReferencePreviews:async()=>[],getStoryboardCellPreviews:async()=>[],
listStoryboardCellVersions:address=>new Promise(resolve=>requests.push({address:structuredClone(address),resolve:versions=>resolve(structuredClone(versions))})),
applyStoryboardCommand:async()=>{writes++;throw Error('Reading or switching history must not write')},startStoryboardCellGeneration:async()=>{throw Error('History inspection must not generate')}};
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='width:100vw;height:100vh';createRoot(host).render(h(StoryboardSheet,{api,bookId,language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
const cell=id=>document.querySelector('[data-grid-address="cell-row-'+id+'"]'),card=id=>document.querySelector('[data-version-id="'+id+'"]');
const button=label=>[...document.querySelectorAll('button')].find(element=>element.getClientRects().length&&(element.textContent.trim()===label||element.getAttribute('aria-label')===label));
async function click(element,padding=false){check(element&&!element.disabled,'enabled history isolation action');element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();const rect=element.getBoundingClientRect(),x=padding?rect.left+3:rect.left+rect.width/2,y=padding?rect.top+18:rect.top+rect.height/2;check(element.contains(document.elementFromPoint(x,y)),'uncovered history isolation action '+(element.getAttribute('data-grid-address')||element.textContent)+' hit '+document.elementFromPoint(x,y)?.outerHTML.slice(0,180));for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
async function closePanel(){await click(button('Close cell editor'));await wait(()=>!document.querySelector('.storyboard-cell-composer'),'history panel closed')}
const refreshed=()=>{for(const callback of changes)callback({bookId,changedCellIds:['cell-row-a']})};
runRendererAudit(async()=>{
 await wait(()=>cell('a')&&cell('b'),'same-column rows');await click(cell('a'),true);await wait(()=>requests.length===1,'row A history requested');check(requests[0].address.rowId==='row-a'&&requests[0].address.cellId==='cell-row-a'&&requests[0].address.columnId===columnId,'row A full stable address');
 await closePanel();await click(cell('b'),true);await wait(()=>requests.length===2,'switch to row B');await click(button('History'));requests[0].resolve([oldA]);await paint();await paint();check(!card('a-old')&&!card('b-own'),'late row A response stays out of pending row B history');
 requests[1].resolve([versionB,differentB]);await wait(()=>card('b-own')&&card('b-different'),'row B own history');check(!card('a-old')&&requests[1].address.rowId==='row-b'&&requests[1].address.cellId==='cell-row-b'&&requests[1].address.columnId===columnId,'same-column row B retains independent stable identity');check(document.querySelectorAll('.storyboard-version').length===2&&card('b-own').textContent.includes(versionB.mediaSource.name)&&card('b-different').textContent.includes(differentB.mediaSource.name),'same original and different original retain row B version names and identities');await wait(()=>[...document.querySelectorAll('.storyboard-version img')].length===2&&[...document.querySelectorAll('.storyboard-version img')].every(image=>image.complete&&image.naturalWidth>0),'both row B originals decoded');check(card('b-own').querySelector('img').src===versionB.mediaSource.previewUrl&&card('b-different').querySelector('img').src===differentB.mediaSource.previewUrl,'row B same and different original preview sources stay independent');check(card('b-own').querySelector('time').dateTime===versionB.createdAt&&card('b-different').querySelector('time').dateTime===differentB.createdAt,'row B displays each version event timestamp');await auditBridge().capture('same-column-row-b-history');
 await closePanel();await click(cell('a'),true);await wait(()=>requests.length===3,'revisit row A');await click(button('History'));check(!card('b-own'),'switch back clears row B history');refreshed();await wait(()=>requests.length===4,'newer same-cell refresh requested');requests[3].resolve([newA]);await wait(()=>card('a-new'),'newer row A result displayed');
 requests[2].resolve([oldA]);await paint();await paint();check(card('a-new')&&!card('a-old')&&!card('b-own')&&!card('b-different'),'older same-cell list response cannot replace a newer history refresh');check(document.querySelectorAll('.storyboard-version').length===1&&card('a-new').textContent.includes(newA.mediaSource.name)&&card('a-new').querySelector('img').src===newA.mediaSource.previewUrl,'same original in row A keeps its own version name and preview without row B distinct material');check(card('a-new').querySelector('time').dateTime===newA.createdAt,'newer row A retains its own event timestamp');check(doc.cells.every(item=>item.draft.prompt==='Draft for '+item.rowId)&&writes===0,'history switching preserves both drafts without writes');await auditBridge().capture('same-column-row-a-newer-history-preserved');
 return{passed:true,requests:requests.length,writes};
});
`,
  })
  expect(result).toEqual({ passed: true, requests: 4, writes: 0 })
}, 85000)
