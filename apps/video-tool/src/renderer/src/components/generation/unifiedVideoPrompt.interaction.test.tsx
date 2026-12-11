import { cp, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
const evidence = resolve(projectRoot, 'output/video-edit-unified-prompt-repair-2026-10-12/editor')

it('edits one stable native host with atomic references, clipboard, IME flush and joint owner history', async () => {
  const audit = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'unified-video-prompt-editor-behavior',
    width: 900,
    height: 680,
    module: `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {encodeWorkflowMaterialMention as marker} from '@hoodmagic/video-core';
import {UnifiedVideoPromptEditor} from '/src/renderer/src/components/generation/UnifiedVideoPromptEditor.tsx';
import {UNIFIED_VIDEO_PROMPT_CLIPBOARD_TYPE as mime} from '/src/renderer/src/components/generation/unifiedVideoPromptModel.ts';
import {assertAudit as check,nextPaint as paint,runRendererAudit,auditBridge as bridge} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const late={bindingId:'annotation-late',entryId:'entry-late',frameId:'f-late',sourceRevision:'r1',timestamp:5.8};
const early={bindingId:'annotation-early',entryId:'entry-early',frameId:'f-early',sourceRevision:'r1',timestamp:2.4};
const materials=[late,early].map(b=>({entryId:b.entryId,frameId:b.frameId,timestamp:b.timestamp,imageAssetId:'image-'+b.bindingId,previewUrl:'data:image/png;base64,AA',description:''}));
const m0={frames:['original-image']},m1={frames:['updated-image']};
let api,state,setOwner,changes=0,restores=[],selected=[],queries=[],outerKeys=0;
const host=document.createElement('main');host.style.cssText='width:580px;margin:80px auto;background:var(--surface-1);border-radius:12px';document.body.append(host);const root=createRoot(host);
document.addEventListener('keydown',()=>outerKeys++);
function Fixture(){const [owner,setState]=useState({value:'',metadata:m0,scope:'chat/owner/r1',disabled:false});state=owner;setOwner=setState;return h(UnifiedVideoPromptEditor,{value:owner.value,bindings:[late,early],materials,scopeKey:owner.scope,historyMetadata:owner.metadata,externalChangeAsTransaction:true,disabled:owner.disabled,chinese:true,ref:r=>api=r,onChange:value=>{changes++;setState(s=>({...s,value}))},onRestoreMetadata:metadata=>{restores.push(metadata);setState(s=>({...s,metadata}))},onSelectEntry:id=>selected.push(id),onMentionQuery:(q)=>queries.push(q?.text)})}
const body=()=>host.querySelector('[role=textbox]');
const select=(start,end=start)=>{body().focus();api.restoreSelection({start,end});body().dispatchEvent(new Event('pointerup',{bubbles:true}))};
const type=async text=>{flushSync(()=>document.execCommand('insertText',false,text));await paint()};
const key=async(key,ctrlKey=false,shiftKey=false)=>{flushSync(()=>body().dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey,shiftKey,bubbles:true,cancelable:true})));await paint()};
const native=async keyCode=>{await bridge().input({type:'keyDown',keyCode});await bridge().input({type:'keyUp',keyCode});await paint()};
runRendererAudit(async()=>{
flushSync(()=>root.render(h(Fixture)));await paint();
const stable=body();check(host.querySelectorAll('[contenteditable=true]').length===1,'Multiple input owners rendered');
check(state.value===''&&getComputedStyle(body(),'::before').content.includes('描述修改内容'),'Empty placeholder entered the value or is missing');
await bridge().capture('01-empty-unfocused');
api.focus();check(['none','normal'].includes(getComputedStyle(body(),'::before').content),'Focus did not hide the placeholder');
await type('开头末尾');
select(2);host.tabIndex=0;host.focus();
flushSync(()=>api.insertReference('annotation-late'));await paint();
check(state.value==='开头'+marker('annotation-late')+'末尾','Reference did not use the most recent valid body selection');
check(api.getSelection().start===2+marker('annotation-late').length,'Caret was not placed immediately after inserted tag');
await type('标签后');check(state.value==='开头'+marker('annotation-late')+'标签后末尾','Continuous post-tag text was lost');
select(0);flushSync(()=>api.insertReference('annotation-early'));await paint();await type('标签之间');
check(state.value===marker('annotation-early')+'标签之间开头'+marker('annotation-late')+'标签后末尾','Body order was regrouped or sorted');
const nativeText=[...body().childNodes].find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.includes('标签之间'));
select(marker('annotation-early').length+1);await type('字');
check(body()===stable&&nativeText.isConnected,'Native typing rebuilt the editing host or its active text node');
check(body().querySelector('[data-binding-id=annotation-late]').textContent==='00:05','Frame chip contains an image label or duplicate description');
const caret=api.getSelection();body().querySelector('[data-binding-id=annotation-late]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));body().querySelector('[data-binding-id=annotation-late]').click();
check(selected.at(-1)==='entry-late'&&JSON.stringify(api.getSelection())===JSON.stringify(caret),'Tag navigation discarded the body selection');
await bridge().capture('02-continuous-references');
const beforeDelete=state.value,start=beforeDelete.indexOf(marker('annotation-late'));select(start,start+marker('annotation-late').length);await native('Delete');
check(state.value===beforeDelete.replace(marker('annotation-late'),'')&&state.value.includes('标签后末尾'),'Deleting a time tag also deleted following ordinary text');
await key('z',true);check(state.value===beforeDelete,'Undo did not restore the deleted reference and text');
await key('y',true);check(!state.value.includes(marker('annotation-late')),'Ctrl+Y redo failed');
await key('z',true);await key('z',true,true);check(!state.value.includes(marker('annotation-late')),'Ctrl+Shift+Z redo failed');await key('z',true);
const crossBefore=state.value;select(marker('annotation-early').length+2,start+marker('annotation-late').length+2);const chosen=api.getSelection();await key('Backspace');
check(state.value===crossBefore.slice(0,chosen.start)+crossBefore.slice(chosen.end),'Cross-tag deletion changed unselected free text');
await key('z',true);check(state.value===crossBefore,'Cross-tag deletion was not one undo transaction');
select(0,state.value.length);const transfer=new DataTransfer();body().dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:transfer}));
check(transfer.getData('text/plain').includes('00:05')&&!transfer.getData('text/plain').includes('hoodmagic'),'Copy leaked the internal frame marker');
check(transfer.getData(mime).includes('chat/owner/r1'),'Copy omitted owner/source verification');
body().dispatchEvent(new ClipboardEvent('cut',{bubbles:true,cancelable:true,clipboardData:transfer}));await paint();check(state.value===''&&body()===stable,'Cut did not leave a usable empty host');
await key('z',true);check(state.value===crossBefore,'Cut undo did not restore all references');
select(state.value.length);body().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));await paint();
check(state.value===crossBefore+crossBefore,'Same-source clipboard lost validated frame references');await key('z',true);
const external=new DataTransfer();external.setData('text/plain','00:05 @图片1 '+marker('annotation-late'));external.setData('text/html','<span data-marker="'+marker('annotation-late')+'">伪造</span>');
select(state.value.length);body().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:external}));await paint();
check(body().querySelectorAll('[data-marker]').length===2&&state.value.includes('00:05 @图片1'),'External text or HTML became an authenticated reference');await key('z',true);
const ownerBefore=state.value;flushSync(()=>api.commitSnapshot(ownerBefore,m1));await paint();check(state.metadata===m1,'Frame replacement metadata was not applied');
select(state.value.length);await type('新文字');await key('z',true);check(state.metadata===m1&&state.value===ownerBefore,'Text undo reverted the current image transaction');
await key('z',true);check(state.metadata===m0&&state.value===ownerBefore,'Same-value image replacement cannot be undone');
await key('y',true);check(state.metadata===m1,'Redo did not restore the exact owner image snapshot');
flushSync(()=>setOwner(s=>({...s,metadata:structuredClone(m1)})));await paint();
const m2={frames:['external-new-image'],annotationDocument:{id:'document',version:3}};
flushSync(()=>setOwner(s=>({...s,metadata:m2})));await paint();await key('z',true);
check(JSON.stringify(state.metadata)===JSON.stringify(m1)&&state.value===ownerBefore,'Same-value external document/asset update did not enter joint history');
await key('z',true);check(state.metadata===m0,'Same-content metadata clone created a duplicate history step');
await key('y',true);await key('y',true);check(state.metadata===m2,'Joint external metadata redo did not restore the exact new document');
select(0,state.value.length);await native('Delete');check(state.value===''&&body()===stable,'Delete-all replaced the editor');
await type('删空后仍可输入');await key('z',true);check(state.value==='','Undo-after-empty restored incorrect text');
await key('z',true);check(state.value===ownerBefore,'Undo-after-empty did not restore the final frame references');
flushSync(()=>api.commitSnapshot(''));await paint();select(0);
const writes=changes;body().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
body().textContent='候选';const composingNode=body().firstChild;body().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:'候选',isComposing:true}));
flushSync(()=>setOwner(s=>({...s,disabled:false})));await paint();
check(body().firstChild===composingNode&&state.value===''&&changes===writes,'Composition area was patched or prematurely emitted');
let flushed=false;const pending=api.flush().then(value=>{flushed=true;return value});await Promise.resolve();check(!flushed,'Flush did not wait for compositionend');
body().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'最后字符'}));body().textContent='最后字符';body().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'最后字符'}));
const final=await pending;await paint();check(final==='最后字符'&&state.value===final&&changes===writes+1,'Final input was lost or duplicated across flush');
const afterFlush=changes;check(await api.flush()===final&&changes===afterFlush,'Repeated flush duplicated the same text transaction');
select(state.value.length);await native('End');await native('Enter');check(state.value==='最后字符\\n','Native Enter lost newline');
await type('末字');check(state.value==='最后字符\\n末字','Native End/Enter placed the next character before the newline');
await native('Backspace');
await key(' ',false);await key('Delete');await key('z',true);
check(outerKeys===0,'Prompt keys reached Canvas/player shortcuts');
await bridge().capture('03-composition-flush');
body().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const cancelled=api.flush().then(()=>false,error=>error.name==='AbortError');
flushSync(()=>setOwner(s=>({...s,scope:'canvas/other/r2',value:'新来源'})));await paint();
check(await cancelled,'Old source flush was not cancelled');await key('z',true);check(state.value==='新来源','Old owner history crossed scope boundary');
body().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer}));await paint();
check(body().querySelectorAll('[data-marker]').length===0,'Cross-owner clipboard restored old frame binding');
select(state.value.length);await type('@');check(queries.includes(''),'Ordinary material mention query was not exposed');
const menuBefore=state.value;flushSync(()=>setOwner(s=>({...s,value:s.value+marker('annotation-late')})));await paint();await key('z',true);
check(state.value===menuBefore,'Existing material-menu external setter cleared the unified edit history');
flushSync(()=>api.commitSnapshot('👩‍💻e\\u0301'));await paint();select(state.value.length);await native('Backspace');check(state.value==='👩‍💻','Backspace split a combining character');
await native('Backspace');check(state.value==='','Backspace split a joined emoji');
root.unmount();host.remove();
return {stableHost:true,stableNativeTextNode:true,zeroFrameInput:true,recordedInsertion:true,postTagCaret:true,continuousText:true,userOrder:true,compactTimes:true,tagNavigationSelection:true,tagDeleteKeepsText:true,crossTagDelete:true,undoRedo:true,cutUndo:true,validatedPaste:true,externalPasteGuard:true,sameValueImageUndo:true,metadataOperationOrder:true,externalMetadataHistory:true,metadataCloneNotTransaction:true,emptyEditorUndo:true,syntheticComposition:true,finalCharacterFlush:true,flushOnce:true,nativeEnterNextCharacter:true,shortcutIsolation:true,scopeCancellation:true,crossOwnerClipboardGuard:true,mentionQuery:true,externalMenuHistory:true,graphemeDeletion:true};
});`,
  })
  await mkdir(evidence, { recursive: true })
  await cp(resolve(projectRoot, audit.directory), evidence, { recursive: true })
  await writeFile(resolve(evidence, 'behavior-assertions.json'), JSON.stringify(audit.result, null, 2))
  expect(Object.values(audit.result).every(Boolean)).toBe(true)
}, 60_000)
