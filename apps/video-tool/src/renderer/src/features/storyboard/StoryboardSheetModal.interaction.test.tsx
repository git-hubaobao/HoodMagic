import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps column editing and shot preview in the shared modal focus lifecycle', async () => {
  const { result } = await runElectronRendererAudit<{
    columnFocus: boolean
    busyAndComposition: boolean
    previewFocus: boolean
    renamedOpener: boolean
  }>({
    label: 'storyboard-sheet-modal-focus',
    width: 1180,
    height: 880,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
let doc={book:{bookId:'book',title:'Modal audit',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-17T00:00:00Z',updatedAt:'2026-10-17T00:00:00Z'},columns:[{columnId:'column',bookId:'book',kind:'text',binding:{kind:'prompt',role:'visual',semanticOrder:0},title:'Notes',revision:1,options:[],generationDefaults:draft}],rows:[{rowId:'row',bookId:'book',orderKey:0,shotNumber:'1',title:'',revision:1}],cells:[{bookId:'book',rowId:'row',columnId:'column',cellId:'cell',value:{kind:'text',text:'Saved notes'},valueRevision:1,draftRevision:1,revision:1,draft}]};
let rejectPending,writes=0,hold=true;
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>({columns:[],rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],previewStoryboardShot:async()=>({bookId:'book',rowId:'row',state:'unconfigured',segments:[{columnId:'column',role:'visual',text:'Adopted source'}],prompt:'Exact preview, no execution',configuration:{},references:[],diagnostics:[]}),applyStoryboardCommand:async command=>{writes++;if(hold)return new Promise((resolve,reject)=>{rejectPending=()=>reject({code:'storyboard_input_invalid'})});if(command.operation.kind==='updateColumn'){doc.columns[0].title=command.operation.column.title;doc.book.revision++;doc.book.structureRevision++;}return{commandId:command.commandId,bookId:'book',sequence:doc.book.revision}}};
const host=document.createElement('main');host.style.cssText='height:100vh;width:100vw';document.body.append(host);
createRoot(host).render(h(StoryboardSheet,{api,bookId:'book',language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]},onBack:async()=>{}}));
function button(text){const scope=document.querySelector('.modal-surface')??document;return [...scope.querySelectorAll('button')].find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text)}
async function click(element){check(element&&!element.disabled,'enabled target');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();check(element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'uncovered target');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
async function key(keyCode,modifiers=[]){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,modifiers});await paint()}
const dialog=()=>document.querySelector('.storyboard-dialog[role=dialog]');
runRendererAudit(async()=>{
  await wait(()=>button('Notes'),'sheet');
  const opener=button('Notes');await click(opener);await wait(dialog,'column dialog');
  const title=dialog().querySelector('input');check(document.activeElement===title,'initial focus stays inside column dialog');
  for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await paint();const r=dialog().getBoundingClientRect();check(r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,'column modal within viewport');await auditBridge().capture('column-modal-'+theme)}
  await key('Tab',['shift']);check(document.activeElement===button('Close'),'reverse Tab visits the close control');await key('Tab',['shift']);check(document.activeElement===button('Cancel'),'reverse Tab wraps to last enabled action');
  await key('Tab');check(document.activeElement===button('Close'),'Tab wraps to first control');await key('Tab');check(document.activeElement===title,'Tab reaches first field');
  for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x:8,y:8,button:'left'});
  await paint();check(dialog(),'operation backdrop dismissed unsaved editor');
  title.focus();title.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  await key('Escape');check(dialog(),'composition Escape dismissed editor');
  title.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
  await setValue(title,'Retain failed input');await click(button('Save'));
  await wait(()=>Boolean(rejectPending),'pending command');
  await key('Escape');check(dialog(),'Escape dismissed pending save');check(button('Cancel').disabled,'Cancel available during save');
  rejectPending();await wait(()=>dialog().querySelector('[role=alert]'),'save failure');
  check(dialog().querySelector('input').value==='Retain failed input','failure lost input');
  await key('Escape');await wait(()=>!dialog(),'Escape closes settled editor');await paint();
  check(document.activeElement===opener,'column focus did not return to opener');
  check(writes===1,'unexpected command from dismissal');
  await click(document.querySelector('input[aria-label="Select shot 1"]'));const previewOpener=button('More');await click(previewOpener);await click(button('Input preview'));
  await wait(()=>document.querySelector('.storyboard-shot-preview[role=dialog]'),'shot preview');
  check(document.querySelector('.storyboard-shot-preview').textContent.includes('Adopted source'),'Main source segment displayed');const close=button('Close');check(document.activeElement===close,'preview initial focus');
  await auditBridge().viewport({width:720,height:860,zoom:1.25});await paint();const previewRect=document.querySelector('.storyboard-shot-preview').getBoundingClientRect();check(previewRect.x>=0&&previewRect.y>=0&&previewRect.right<=innerWidth&&previewRect.bottom<=innerHeight,'preview within narrow zoomed viewport');await auditBridge().capture('preview-light-narrow-app-zoom');
  await auditBridge().viewport({width:1180,height:880,zoom:1});await paint();
  await key('Tab');check(document.activeElement===close,'preview Tab escaped');
  await key('Escape');await wait(()=>!document.querySelector('.storyboard-shot-preview'),'preview Escape');await paint();
  check(document.activeElement===previewOpener,'preview opener not restored');
  hold=false;await click(document.querySelector('[data-grid-address="column:column"]'));await wait(dialog,'existing column');
  check(!button('Remove column')&&!button('Category'),'fixed bindings cannot be changed or deleted');
  await setValue(dialog().querySelector('input'),'New title');await click(button('Save'));await wait(()=>!dialog(),'renamed column closed');await paint();
  check(document.activeElement===opener && opener.textContent==='New title','renamed opener keeps focus');check(writes===2,'unexpected generation/write');
  await auditBridge().capture('closed-modal-focus');
  return{columnFocus:true,busyAndComposition:true,previewFocus:true,renamedOpener:true};
});
`,
  })
  expect(result).toEqual({ columnFocus: true, busyAndComposition: true, previewFocus: true, renamedOpener: true })
}, 85000)

it('keeps recycle confirmation, recovery and focus owned by the catalog modal', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'storyboard-catalog-modal-focus',
    width: 1180,
    height: 880,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {StoryboardWorkspace} from '/src/renderer/src/features/storyboard/StoryboardWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const book={bookId:'book',title:'Keep original history',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-17T00:00:00Z',updatedAt:'2026-10-17T00:00:00Z',rowCount:1};
let rejectPending,hold=true;const requests=[];
const api={listStoryboardBookGenerations:async()=>[],onStoryboardGenerationChanged:()=>()=>{},getStoryboardBook:async()=>({book:structuredClone(book)}),onStoryboardChanged:()=>()=>{},listStoryboardBooks:async query=>({items:Boolean(book.deletedAt)===Boolean(query.trash)?[structuredClone(book)]:[],total:Boolean(book.deletedAt)===Boolean(query.trash)?1:0}),trashStoryboardBook:async request=>{requests.push(structuredClone(request));if(hold)return new Promise((resolve,reject)=>{rejectPending=()=>reject(Error('Lost acknowledgement'))});if(request.restore)delete book.deletedAt;else book.deletedAt='2026-10-17T01:00:00Z';book.revision++;return structuredClone(book)}};
const host=document.createElement('main');host.style.cssText='height:100vh;width:100vw';document.body.append(host);createRoot(host).render(h(StoryboardWorkspace,{api,language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
function button(text){const scope=document.querySelector('.modal-surface')??document;return [...scope.querySelectorAll('button')].find(e=>e.textContent.trim()===text||e.getAttribute('aria-label')===text)}
async function click(element){check(element&&!element.disabled,'enabled target');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();check(element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'uncovered target');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
async function key(keyCode,modifiers=[]){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,modifiers});await paint()}
const dialog=()=>document.querySelector('.storyboard-confirm[role=alertdialog]');
runRendererAudit(async()=>{
  await wait(()=>button('Keep original history · More'),'catalog');
  const opener=button('Keep original history · More');await click(opener);await click(button('Move to trash'));await wait(dialog,'confirmation');
  check(document.activeElement===button('Close'),'safe header Close initially focused');
  await key('Tab',['shift']);check(document.activeElement===button('Recycle'),'reverse Tab trapped');
  await key('Tab');check(document.activeElement===button('Close'),'forward Tab trapped at header Close');
  await key('Tab');check(document.activeElement===button('Cancel'),'Cancel reachable after header Close');
  await key('Escape');await wait(()=>!dialog(),'cancel with Escape');await paint();
  check(document.activeElement===opener&&requests.length===0,'Escape must only dismiss and restore opener');
  await click(opener);await click(button('Move to trash'));await wait(dialog,'confirmation reopened');await click(button('Recycle'));await wait(()=>Boolean(rejectPending),'pending recycle');
  await key('Escape');check(dialog(),'pending action dismissed');check(button('Cancel').disabled,'pending cancel');
  rejectPending();await wait(()=>dialog().querySelector('[role=alert]'),'visible modal recovery error');
  await key('Escape');check(dialog(),'unknown operation dismissed');
  check(button('Recover original action')&&!button('Recover original action').disabled,'recovery reachable inside modal');
  await auditBridge().capture('recycle-recovery-modal');
  hold=false;await click(button('Recover original action'));await wait(()=>!dialog(),'recycle recovered');await paint();
  check(requests.length===2&&requests[0].commandId===requests[1].commandId,'recovery changed command identity');
  check(document.activeElement===button('New storyboard'),'removed opener returns to enabled catalog action');
  await click(button('Trash'));await wait(()=>button('Keep original history · More'),'recycled book retained');
  const restoreOpener=button('Keep original history · More');await click(restoreOpener);await click(button('Restore'));await wait(dialog,'restore confirmation');
  await key('Escape');await wait(()=>!dialog(),'restore Escape');await paint();check(document.activeElement===restoreOpener&&requests.length===2,'restore Escape executed action');
  await click(restoreOpener);await click(button('Restore'));await wait(dialog,'restore reopened');await click(button('Restore'));await wait(()=>!dialog(),'restore confirmed');await paint();
  check(requests.length===3&&requests[2].restore===true&&requests[2].commandId!==requests[1].commandId,'explicit restore not a new identity');
  check(!book.deletedAt&&document.activeElement===button('New storyboard'),'restore state or focus lost');
  return{passed:true};
});
`,
  })
  expect(result).toEqual({ passed: true })
}, 85000)
