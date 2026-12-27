import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps compatibility records and their drafts out of the fixed sheet and column controls', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'storyboard-legacy-compatibility-20261018', width: 1160, height: 900, graphics: 'warp', timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardTableHost} from '/src/renderer/src/features/storyboard/StoryboardTableHost.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import {storyboardBaseColumns} from '/src/shared/workbench/storyboardDefaults.ts';
const empty={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
let columns=[{bookId:'legacy-book',columnId:'video',title:'Legacy video',kind:'video',binding:{kind:'record_only'},revision:1,options:[],generationDefaults:empty},{bookId:'legacy-book',columnId:'select',title:'Legacy select',kind:'select',binding:{kind:'record_only'},revision:1,options:['保留选项'],generationDefaults:empty},{bookId:'legacy-book',columnId:'boolean',title:'Legacy boolean',kind:'boolean',binding:{kind:'record_only'},revision:1,options:[],generationDefaults:empty}];
let cells=columns.map(c=>({bookId:'legacy-book',rowId:'row',columnId:c.columnId,cellId:c.columnId+'-cell',value:c.kind==='video'?{kind:'media',slots:[{slotId:'video-slot',selectedVersionId:'video-version',role:'reference_video',order:0,includedInVideoInput:true}]}:{kind:'scalar',value:c.kind==='select'?'保留选项':true},valueRevision:1,draftRevision:1,revision:1,draft:{...empty,prompt:c.kind==='video'?'Existing video draft':''}}));
let book={bookId:'legacy-book',title:'Compatibility fixture',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{modelConfigId:'retained-old-model',mode:'text_only'}},globalContext:'',createdAt:'2026-10-18T00:00:00Z',updatedAt:'2026-10-18T00:00:00Z'};
const fixed=storyboardBaseColumns().map((definition,index)=>({...definition,bookId:book.bookId,columnId:'fixed-'+index,revision:1,generationDefaults:empty}));
columns.push(...fixed);
cells.push(...fixed.map(c=>({bookId:book.bookId,rowId:'row',columnId:c.columnId,cellId:c.columnId+'-cell',value:{kind:'empty'},valueRevision:0,draftRevision:0,revision:0,draft:empty})));
const original=JSON.stringify(cells);let generations=0,writes=0;
const documentValue=()=>({book,columns,rows:[{bookId:book.bookId,rowId:'row',orderKey:0,shotNumber:'1',title:'',revision:1}],cells});
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(documentValue()),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>({columns:columns.map(c=>({columnId:c.columnId,width:280,hidden:false})),rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},getStoryboardCellPreviews:async()=>[{slotId:'video-slot',versionId:'video-version',source:{contentId:'missing-video',mediaKind:'video',name:'Original legacy video',availability:'missing'}}],listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],startStoryboardCellGeneration:async()=>{generations++;throw Error('Legacy generation forbidden')},applyStoryboardCommand:async request=>{writes++;throw Error('unexpected legacy mutation')}};
const host=document.createElement('main');host.style.cssText='height:100vh;width:100vw';document.body.append(host);createRoot(host).render(h(StoryboardTableHost,{api,bookId:book.bookId,hostId:'storyboard-main',variant:'main',language:'en'}));
function button(text){return [...(document.querySelector('.storyboard-dialog')??document).querySelectorAll('button')].find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text)}
async function click(el){check(el&&!el.disabled,'enabled control '+(el?.textContent??'missing'));el.scrollIntoView({block:'nearest',inline:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('[data-grid-address="fixed-0-cell"]'),'fixed row');
 const headers=[...document.querySelectorAll('[data-grid-address^="column:"] strong')].map(el=>el.textContent);
 check(JSON.stringify(headers)===JSON.stringify(fixed.map(c=>c.title)),'only 17 PRD columns in order: '+headers);
 check(!document.querySelector('.storyboard-compatibility-cell,[data-grid-address="video-cell"],[data-grid-address="select-cell"],[data-grid-address="boolean-cell"]'),'no extra legacy fields');
 await auditBridge().capture('legacy-records-preserved-outside-grid');
 await click(button('Arrange'));await wait(()=>document.querySelector('.storyboard-arrangement'),'column arrangement');
 check(document.querySelectorAll('.storyboard-arrangement-column').length===17&&!document.querySelector('.storyboard-arrangement').textContent.includes('Legacy'),'only fixed categories in arrangement');
 await click(button('Close'));await wait(()=>!document.querySelector('.storyboard-arrangement'),'arrangement closed');
 await click(document.querySelector('[data-grid-address="column:fixed-0"] button'));await wait(()=>document.querySelector('.storyboard-column-dialog'),'column editor');
 check(document.querySelectorAll('.storyboard-column-dialog > label').length===1&&!button('Category')&&!button('Remove column'),'column settings allow name only');await click(button('Cancel'));await wait(()=>!document.querySelector('.storyboard-column-dialog'),'closed');
 check(writes===0&&JSON.stringify(cells)===original&&generations===0,'read-only records and drafts retained');return{fixedOnly:true,explicitConversion:false,originalPreserved:true,noGeneration:true};
});
`,
  })
  expect(result).toEqual({ fixedOnly: true, explicitConversion: false, originalPreserved: true, noGeneration: true })
}, 85000)
