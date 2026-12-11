import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps the title and save state together while autosave, Ctrl+S, recovery and leave barriers retain their ownership', async () => {
  const { result } = await runElectronRendererAudit<{
    passed: boolean
    documentWrites: number
    preferenceWrites: number
    trustedSaveKeys: number
    providerCalls: number
  }>({
    label: 'storyboard-header-save',
    evidenceDirectory: 'library-storyboard-polish-2026-10-19',
    width: 1260,
    height: 820,
    graphics: 'warp',
    timeoutMs: 45000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,assertWithinViewport,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const bookId='header-save-book',draft={prompt:'',parameters:{},contextSelections:[],mediaSelections:[]};
let doc={book:{bookId,title:'标题紧邻返回',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'2026-10-19T00:00:00Z',updatedAt:'2026-10-19T00:00:00Z'},columns:[{bookId,columnId:'visual',kind:'text',title:'画面描述',revision:1,options:[],binding:{kind:'prompt',role:'visual',semanticOrder:1},generationDefaults:draft}],rows:[{bookId,rowId:'row',shotNumber:'1',orderKey:0,title:'',revision:1}],cells:[{bookId,rowId:'row',columnId:'visual',cellId:'cell',value:{kind:'text',text:'原单元格正文'},valueRevision:1,draftRevision:1,revision:1,draft}]};
let holdNext=false,loseNext=false,conflictNext=false,holdPreferences=false,releaseSave,releasePreferences,documentWrites=0,preferenceWrites=0,providerCalls=0,trustedSaveKeys=0;
const calls=[],receipts=new Map();let preferences={columns:[{columnId:'visual',width:300,hidden:false}],rowHeight:'compact',search:'',sort:'manual'};
const api={listStoryboardBookGenerations:async()=>[],getStoryboardBook:async()=>structuredClone(doc),onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>structuredClone(preferences),saveStoryboardViewPreferences:async request=>{preferenceWrites++;if(holdPreferences){holdPreferences=false;await new Promise(resolve=>releasePreferences=resolve)}preferences=structuredClone(request.preferences)},getStoryboardCellPreviews:async()=>[],listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],getStoryboardDraftReferencePreviews:async()=>[],startStoryboardCellGeneration:async()=>{providerCalls++;throw Error('title cannot generate')},applyStoryboardCommand:async command=>{
 calls.push(structuredClone(command));if(receipts.has(command.commandId))return receipts.get(command.commandId);
 check(command.operation.kind==='renameBook','header may only rename its book');
 if(holdNext){holdNext=false;await new Promise(resolve=>releaseSave=resolve)}
 if(conflictNext){conflictNext=false;doc={...doc,book:{...doc.book,title:'远端标题',revision:doc.book.revision+1}};throw Object.assign(Error('conflict'),{code:'storyboard_revision_conflict'})}
 check(command.guard.bookRevision===doc.book.revision,'book revision guard');documentWrites++;doc={...doc,book:{...doc.book,title:command.operation.title,revision:doc.book.revision+1}};
 const receipt={commandId:command.commandId,bookId,sequence:doc.book.revision};receipts.set(command.commandId,receipt);if(loseNext){loseNext=false;throw Error('lost acknowledgment')}return receipt;
}};
const host=document.createElement('main');host.style.cssText='width:100vw;height:100vh';document.body.append(host);const root=createRoot(host);
root.render(h(StoryboardSheet,{api,bookId,language:'zh',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
const title=()=>document.querySelector('.storyboard-title'),status=()=>document.querySelector('.storyboard-save-state');
const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===text||item.getAttribute('aria-label')===text);
document.addEventListener('keydown',event=>{if(event.isTrusted&&event.ctrlKey&&event.key.toLowerCase()==='s')trustedSaveKeys++},true);
async function saveKey(){title().focus();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'S',modifiers:['control']});await paint()}
async function click(element){check(element&&!element.disabled,'enabled control');element.scrollIntoView({block:'nearest'});await paint();const box=element.getBoundingClientRect(),point={x:box.left+box.width/2,y:box.top+box.height/2};check(element.contains(document.elementFromPoint(point.x,point.y)),'uncovered control');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,...point,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
function chrome(){const bar=document.querySelector('.storyboard-header'),back=bar.querySelector('button').getBoundingClientRect(),name=title().getBoundingClientRect(),state=status().getBoundingClientRect();check(getComputedStyle(title()).textAlign==='left','left aligned title');check(name.left>=back.right&&name.left-back.right<=8.1,'title beside back');check(state.left>=name.right&&state.left-name.right<=8.1,'status beside title');check(![...bar.querySelectorAll('button')].some(item=>['保存','Save'].includes(item.textContent.trim())),'visible save action removed');for(const element of [title(),status(),...bar.querySelectorAll('button')])assertWithinViewport(element,'header control')}
runRendererAudit(async()=>{
 await wait(()=>title()&&!document.querySelector('.storyboard-filter').disabled,'header ready');await paint();check(status().dataset.saveState==='saved'&&status().textContent==='已保存','initial truthful saved status');chrome();
 holdNext=true;await setValue(title(),'自动保存验证');check(status().dataset.saveState==='editing','typing shows queued edit');await wait(()=>calls.length===1&&status().dataset.saveState==='saving','automatic save starts');await auditBridge().capture('title-autosave-dark');releaseSave();await wait(()=>status().dataset.saveState==='saved','automatic save acknowledged');check(doc.book.title==='自动保存验证'&&documentWrites===1,'auto save commits original title target');
 holdNext=true;await setValue(title(),'快捷键立即保存');check(calls.length===1,'typing remains debounced before shortcut');await saveKey();check(calls.length===2&&status().dataset.saveState==='saving','native Ctrl+S flushes pending queue');releaseSave();await wait(()=>status().dataset.saveState==='saved','shortcut acknowledged');
 holdPreferences=true;await setValue(document.querySelector('.storyboard-filter'),'镜头筛选');await wait(()=>preferenceWrites===1&&status().dataset.saveState==='saving','preference queue is visible in save status');await saveKey();check(calls.length===2,'shortcut does not manufacture a document command');releasePreferences();await wait(()=>status().dataset.saveState==='saved','preference save acknowledged');await setValue(document.querySelector('.storyboard-filter'),'');await wait(()=>preferenceWrites===2&&status().dataset.saveState==='saved','filter restored');
 flushSync(()=>title().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'})));await setValue(title(),'中文半');await saveKey();await new Promise(resolve=>setTimeout(resolve,340));check(calls.length===2&&title().value==='中文半','composition blocks shortcut and debounce without losing input');await setValue(title(),'中文完整输入');flushSync(()=>title().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文完整输入'})));await saveKey();await wait(()=>status().dataset.saveState==='saved'&&doc.book.title==='中文完整输入','composition end saves final characters');
 loseNext=true;await setValue(title(),'保留重试中文');await saveKey();await wait(()=>status().dataset.saveState==='unconfirmed'&&button('重试保存'),'unknown outcome visible with recovery');const unknown=calls.at(-1);let blocked=false;try{await workspaceLeaveBarrier.prepare('navigation')}catch{blocked=true}check(blocked&&title().value==='保留重试中文','unconfirmed write blocks leaving and retains input');await auditBridge().capture('title-unconfirmed-retry');await click(button('重试保存'));await wait(()=>status().dataset.saveState==='saved','same command recovered');check(calls.at(-1).commandId===unknown.commandId&&documentWrites===4,'idempotent replay does not duplicate accepted rename');
 conflictNext=true;await setValue(title(),'核对后保留本地标题');await saveKey();await wait(()=>button('重试保存')&&status().dataset.saveState==='unconfirmed','revision rejection visible');const rejected=calls.at(-1);await click(document.querySelector('.storyboard-error summary'));await click(button('核对后重新应用本地编辑'));await wait(()=>status().dataset.saveState==='saved'&&doc.book.title==='核对后保留本地标题','reviewed local title reapplied');check(calls.at(-1).commandId!==rejected.commandId&&calls.at(-1).guard.bookRevision===rejected.guard.bookRevision+1,'reviewed conflict uses fresh identity and revision');
 holdNext=true;await setValue(title(),'离页前最后编辑');let left=false;const leaving=workspaceLeaveBarrier.prepare('navigation').then(()=>{left=true});await wait(()=>status().dataset.saveState==='saving','leave barrier starts pending save');check(!left,'leave waits for Main acknowledgement');releaseSave();await leaving;await wait(()=>status().dataset.saveState==='saved','leave barrier acknowledged');check(doc.book.title==='离页前最后编辑','leave flushes final title');
 document.documentElement.dataset.theme='light';await auditBridge().viewport({width:1000,height:760,zoom:1.25});await paint();chrome();await auditBridge().capture('title-left-status-light-narrow-125');
 check(doc.cells[0].value.text==='原单元格正文'&&doc.cells[0].draft.prompt===''&&providerCalls===0,'title and view changes retain body and generation ownership');return{passed:true,documentWrites,preferenceWrites,trustedSaveKeys,providerCalls};
});
`,
  })
  expect(result.passed).toBe(true)
  expect(result.documentWrites).toBe(6)
  expect(result.preferenceWrites).toBe(2)
  expect(result.trustedSaveKeys).toBeGreaterThanOrEqual(6)
  expect(result.providerCalls).toBe(0)
}, 60000)
