import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('locks the first video prompt, selects adopted context, edits a generated body and marks old results', async () => {
  const {result} = await runElectronRendererAudit({
    label:'storyboard-generated-prompt', width:1280, height:820, graphics:'warp', timeoutMs:50000,
    module:`
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {StoryboardSheet} from '/src/renderer/src/features/storyboard/StoryboardSheet.tsx';
import {storyboardColumnDefinition} from '/src/shared/workbench/storyboardColumnCategories.ts';
import {emptyStoryboardDraft} from '/src/shared/workbench/storyboardDefaults.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue as setValue} from '/src/test-support/rendererAuditClient.ts';
const bookId='book',rowId='row',listeners=new Set(),draft=emptyStoryboardDraft();
const columns=['storyboard_video_prompt','subject_prompt','shot_size'].map((category,index)=>({
 ...storyboardColumnDefinition(category),columnId:'c'+index,bookId,revision:1,generationDefaults:draft,title:'Column '+index
}));
const doc={book:{bookId,title:'Generated prompt',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:''},
 rows:[{bookId,rowId,shotNumber:'01',orderKey:1,title:'',revision:1}],columns,cells:columns.map(column=>({
 bookId,rowId,columnId:column.columnId,cellId:column.columnId,value:column.columnId==='c1'?{kind:'text',text:'Adopted character'}:{kind:'empty'},draft,valueRevision:0,draftRevision:0,revision:1
 }))};
let writes=0;const versions=[];
function replaceBody(origin,text){
 const value={kind:'text',text},versionId='v'+versions.length;
 versions.push({origin,cellId:'c0',versionId,createdAt:origin==='manual'?'2026-12-17T02:00:00Z':'2026-12-17T01:00:00Z',value});
 Object.assign(doc.cells[0],{value,currentValueVersionId:versionId,valueRevision:doc.cells[0].valueRevision+1});
 doc.book.revision++;
 for(const cb of listeners)cb({bookId,sequence:doc.book.revision,changedCellIds:['c0']});
}
const api={getStoryboardBook:async()=>structuredClone(doc),listStoryboardBookGenerations:async()=>[],onStoryboardChanged:cb=>{listeners.add(cb);return()=>listeners.delete(cb)},
 onStoryboardGenerationChanged:()=>()=>{},getStoryboardViewPreferences:async()=>({columns:[],rowHeight:'media',search:'',sort:'manual'}),saveStoryboardViewPreferences:async()=>{},
 listStoryboardCellGenerations:async()=>[],listStoryboardCellVersions:async()=>structuredClone(versions),
 applyStoryboardCommand:async({operation,commandId})=>{
  writes++;check(operation.cellId==='c0','correct target');
  if(operation.kind==='saveCellDraft'){doc.cells[0].draft=structuredClone(operation.draft);doc.cells[0].draftRevision++;doc.book.revision++}
  else if(operation.kind==='setCellValue')replaceBody('manual',operation.value.text);
  else throw Error('Unexpected operation');
  return{commandId,bookId,sequence:doc.book.revision}
 }};
const host=document.createElement('main');host.style.cssText='width:100vw;height:100vh';document.body.append(host);
createRoot(host).render(h(StoryboardSheet,{api,bookId,language:'en',catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]}}));
const cell=()=>document.querySelector('[data-grid-address=c0]');
const button=label=>[...document.querySelectorAll('button')].find(btn=>btn.getAttribute('aria-label')===label||btn.textContent.trim()===label);
const body=()=>cell().querySelector('textarea');
runRendererAudit(async()=>{
 await wait(()=>cell(),'grid');
 check(!body()&&cell().querySelectorAll('button').length===1,'empty value only offers generation');
 cell().focus();cell().dispatchEvent(new KeyboardEvent('keydown',{key:'a',bubbles:true}));
 const clipboardData=new DataTransfer();clipboardData.setData('text/plain','Blocked');
 cell().dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));await paint();
 check(writes===0&&!body(),'typing and paste cannot seed a generated column');
 button('Generate Column 0').click();await wait(()=>button('Reference storyboard cells'),'composer');
 check(!button('Upload to cell'),'no media body upload');
 const prompt=document.querySelector('textarea[aria-label="Cell generation prompt"]');
 prompt.dispatchEvent(new KeyboardEvent('keydown',{key:'@',bubbles:true,cancelable:true}));
 await wait(()=>document.querySelector('.storyboard-context-dialog input'),'at picker');
 document.querySelector('.storyboard-context-dialog input').click();await paint();button('Done').click();await paint();
 button('Close cell editor').click();await wait(()=>doc.cells[0].draft.contextSelections[0]==='c1'&&!button('History'),'saved reference');
 check(doc.cells[0].value.kind==='empty','draft stays separate');
 replaceBody('generation','Generated body');await wait(()=>body()?.value==='Generated body','generated body projected');
 cell().focus();cell().dispatchEvent(new KeyboardEvent('keydown',{key:'F2',bubbles:true}));await wait(()=>!body().readOnly,'body editable');
 await setValue(body(),'Manual edit');await wait(()=>doc.cells[0].value.text==='Manual edit','manual edit saved');
 body().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true}));await wait(()=>body().readOnly,'edit finished');
 body().click();await wait(()=>button('History'),'history control');button('History').click();
 await wait(()=>document.querySelector('[data-version-id=v0]')?.textContent.includes('Outdated'),'past result marked');
 check(document.body.textContent.includes('Manually edited'),'current body marked');await auditBridge().capture('manual-edit-history');
 return{passed:true};
});
`,
  })
  expect(result).toEqual({passed:true})
},80000)
