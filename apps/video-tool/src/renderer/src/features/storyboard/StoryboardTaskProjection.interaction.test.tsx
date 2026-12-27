import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('projects all generated cell types into table and Canvas hosts with one subscription and rejects stale command events', async () => {
  const { result } = await runElectronRendererAudit<{ shared: boolean; scalarExcluded: boolean; staleSafe: boolean }>({
    label: 'storyboard-task-projection', width: 1500, height: 1000, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {StoryboardTableHost} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import {storyboardColumnDefinition} from '/src/shared/workbench/storyboardColumnCategories.ts';
const roles=['subject_prompt','camera_motion','subject_reference','audio_reference','video_reference','duration'];
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]}, kinds=['text','motion','image','audio','video','number'];
const doc={book:{bookId:'book',title:'Task icons',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-28T00:00:00Z',updatedAt:'2026-10-28T00:00:00Z'},columns:kinds.map((kind,i)=>({columnId:kind,bookId:'book',...storyboardColumnDefinition(roles[i]),title:kind,revision:1,options:[],generationDefaults:draft})),rows:[{rowId:'row',bookId:'book',orderKey:0,shotNumber:'1',title:'',revision:1}],cells:kinds.map(kind=>({bookId:'book',rowId:'row',columnId:kind,cellId:kind,value:{kind:'empty'},valueRevision:1,draftRevision:1,revision:1,draft}))};
let listener,resolveSnapshot,subscriptions=0,snapshots=0;
const api={getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:fn=>{subscriptions++;listener=fn;return()=>{}},listStoryboardBookGenerations:()=>{snapshots++;return new Promise(resolve=>{resolveSnapshot=resolve})},getStoryboardViewPreferences:async()=>({columns:kinds.map(columnId=>({columnId,width:180,hidden:false})),rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[]};
const root=createRoot(document.getElementById('root')??document.body.appendChild(document.createElement('main')));
root.render(h('div',{},...['main','canvas'].map(variant=>h('section',{key:variant,'data-host':variant,style:{height:'440px'}},h(StoryboardTableHost,{api,bookId:'book',language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]},onBack:async()=>{},hostId:variant,variant})))))
const target=cellId=>({bookId:'book',rowId:'row',columnId:cellId,cellId});
const event=(cellId,commandId,revision,activeCommandId,state='running')=>({target:target(cellId),commandId,projectionRevision:revision,activeCommandId,activeRunId:activeCommandId?'run-'+activeCommandId:null,runId:'run-'+commandId,state,versionIds:[],execution:{localActive:state==='running',canCancel:state==='running',canQueryProvider:false,canRecoverLocal:false}});
runRendererAudit(async()=>{
 await wait(()=>listener&&resolveSnapshot&&document.querySelectorAll('[data-grid-address="text"]').length===2,'both hosts mounted');
 check(subscriptions===1&&snapshots===1,'multi-host projection duplicated subscriptions or initial snapshots');
 for(const kind of kinds)listener(event(kind,'new-'+kind,5,'new-'+kind));
 await wait(()=>document.querySelectorAll('.storyboard-cell-generation').length===10,'five active kinds in both hosts');
 check(document.querySelectorAll('[data-grid-address="number"] .storyboard-cell-generation').length===0,'scalar cell spun');
 resolveSnapshot(kinds.map(kind=>event(kind,'old-'+kind,1,null,'succeeded')));await paint();
 check(document.querySelectorAll('.storyboard-cell-generation').length===10,'late snapshot hid current tasks');
 listener(event('text','old-text',6,'new-text','succeeded'));await paint();
 check(document.querySelectorAll('[data-grid-address="text"] .storyboard-cell-generation').length===2,'late old completion hid new task');
 for(const kind of kinds)listener(event(kind,'new-'+kind,7,null,'succeeded'));
 await wait(()=>document.querySelectorAll('.storyboard-cell-generation').length===0,'terminal projection clears icons');
 listener(event('text','old-text',4,'old-text'));await paint();
 check(document.querySelectorAll('.storyboard-cell-generation').length===0,'old event restarted spinner');
 await auditBridge().capture('table-and-canvas-task-projection');
 return{shared:true,scalarExcluded:true,staleSafe:true};
});`
  })
  expect(result).toEqual({ shared: true, scalarExcluded: true, staleSafe: true })
}, 90000)
