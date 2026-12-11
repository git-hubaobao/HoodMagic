import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps local add, selection and removal separate from generation and restores saved note selection', async () => {
  const { result } = await runElectronRendererAudit<{ localOnly: boolean; calls: number }>({
    label: 'ark-local-draft-actions', width: 1050, height: 1200, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ArkAssetDraftSettings} from '/src/renderer/src/components/settings/ArkAssetDraftSettings.tsx';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const models=[{id:'A',label:'Account A'},{id:'B',label:'Account B'}];
const note={draftId:'note',label:'Existing local note',assetUri:'asset://local-1',mediaKind:'image',status:'unverified',reason:'official_verifier_unavailable',executionEligible:false};
const stale={...note,draftId:'stale',label:'Stale local note',assetUri:'asset://old-1',status:'stale',reason:'account_changed'};
let saved={models,drafts:[note,stale],selectedDraftId:null},calls=[],pending;
const api={arkAssetDraftOperation:async request=>{
 calls.push(request);
 if(request.operation==='availableModels')return {models,drafts:[],selectedDraftId:null};
 if(request.operation==='addLocal'){
   await new Promise(resolve=>{pending=resolve});
   saved={...saved,drafts:[...saved.drafts,{...note,draftId:'added',label:request.label,assetUri:request.assetUri,mediaKind:request.mediaKind}]};
 }
 if(request.operation==='selectLocal')saved={...saved,selectedDraftId:request.draftId};
 if(request.operation==='removeLocal')saved={...saved,drafts:saved.drafts.filter(draft=>draft.draftId!==request.draftId),selectedDraftId:saved.selectedDraftId===request.draftId?null:saved.selectedDraftId};
 return saved;
}};
const host=document.createElement('main');document.body.append(host);let root=createRoot(host);root.render(h(ArkAssetDraftSettings,{api,chinese:false}));
const button=(text,scope=host)=>[...scope.querySelectorAll('button')].find(el=>el.textContent===text);
const field=text=>[...host.querySelectorAll('label')].find(el=>el.textContent.startsWith(text)).querySelector('input,select');
const row=label=>[...host.querySelectorAll('li')].find(el=>el.textContent.includes(label));
const read=async()=>{button('Read configured Ark accounts').click();await paint();await fill(field('Ark account and model'),'A');button('Read local drafts').click();await paint();};
runRendererAudit(async()=>{
 await wait(()=>button('Read configured Ark accounts'),'mount');
 check(calls.length===0,'mount issued an IPC call');
 host.querySelector('details').open=true;await paint();check(calls.length===0,'opening issued an IPC call');
 button('Read configured Ark accounts').click();await paint();await fill(field('Ark account and model'),'A');
 check(calls.length===1&&!host.querySelector('li'),'account selection read implicitly');
 button('Read local drafts').click();await paint();
 const staleSelect=button('Select local draft',row('Stale local note'));check(staleSelect.disabled,'stale record can be selected');const before=calls.length;staleSelect.click();await paint();check(calls.length===before,'stale selection dispatched');
 button('Select local draft',row('Existing local note')).click();await paint();
 check(saved.selectedDraftId==='note'&&button('Selected local draft (not a generation input)',row('Existing local note')).getAttribute('aria-pressed')==='true','local selection not stored or mislabeled');
 button('Clear local selection').click();await paint();check(saved.selectedDraftId===null,'local selection not cleared');
 await fill(field('Local draft name'),'  New local note  ');
 for(const invalid of ['https://example.invalid/media.png','asset://with/path','asset://bad?id','asset://bad.id','asset://bad%20id','asset://_bad']){
   await fill(field('Asset reference'),invalid);check(button('Save local unverified draft').disabled,'invalid URI accepted: '+invalid);
 }
 await fill(field('Asset reference'),'asset://safe_2');await fill(field('Draft media type'),'video');
 const add=button('Save local unverified draft');add.click();add.click();await paint();
 check(calls.filter(call=>call.operation==='addLocal').length===1,'duplicate local add dispatched');
 check(calls.at(-1).label==='New local note'&&calls.at(-1).modelConfigId==='A'&&calls.at(-1).mediaKind==='video','add payload was not exact local note');
 pending();await paint();check(row('New local note')&&field('Local draft name').value===''&&field('Asset reference').value==='','saved note missing or fields not cleared');
 button('Select local draft',row('New local note')).click();await paint();check(saved.selectedDraftId==='added','new note not selected');
 root.unmount();root=createRoot(host);root.render(h(ArkAssetDraftSettings,{api,chinese:false}));await paint();host.querySelector('details').open=true;
 const callsBeforeRead=calls.length;await paint();check(calls.length===callsBeforeRead,'remount read implicitly');await read();
 check(button('Selected local draft (not a generation input)',row('New local note')),'saved selection was not restored');
 button('Remove local record',row('New local note')).click();await paint();
 check(!row('New local note')&&saved.selectedDraftId===null&&calls.at(-1).operation==='removeLocal','removal was not local or did not clear selected note');
 check(!host.querySelector('img,video,audio,iframe,a'),'local note mounted remote media or a link');
 check(calls.every(call=>['availableModels','list','addLocal','selectLocal','removeLocal'].includes(call.operation)),'non-local operation dispatched');
 root.render(h(ArkAssetDraftSettings,{api,chinese:true}));await paint();
 check(host.textContent.includes('未验证')&&host.textContent.includes('不是生成输入')&&host.textContent.includes('移除仅删除本地记录'),'Chinese safety copy missing');
 const count=calls.length;root.unmount();return {localOnly:true,calls:count};
});`,
  })
  expect(result.localOnly).toBe(true)
  expect(result.calls).toBeGreaterThan(8)
}, 90_000)

it('isolates stale account completions, errors, replaced APIs and unmounted callbacks', async () => {
  const { result } = await runElectronRendererAudit<{ isolated: boolean }>({
    label: 'ark-local-draft-scope', width: 1050, height: 1200, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ArkAssetDraftSettings} from '/src/renderer/src/components/settings/ArkAssetDraftSettings.tsx';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const models=[{id:'A',label:'Account A'},{id:'B',label:'Account B'}];
const empty={models,drafts:[],selectedDraftId:null};
const old={...empty,drafts:[{draftId:'old',label:'OLD ACCOUNT NOTE',assetUri:'asset://old',mediaKind:'image',status:'unverified',reason:'official_verifier_unavailable',executionEligible:false}],selectedDraftId:'old'};
let available=empty,pending=[],calls=[];
const api={arkAssetDraftOperation:request=>{calls.push(request);if(request.operation==='availableModels')return Promise.resolve(available);return new Promise((resolve,reject)=>pending.push({request,resolve,reject}));}};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);root.render(h(ArkAssetDraftSettings,{api,chinese:false}));
const button=text=>[...host.querySelectorAll('button')].find(el=>el.textContent===text);
const field=text=>[...host.querySelectorAll('label')].find(el=>el.textContent.startsWith(text)).querySelector('input,select');
const choose=async value=>fill(field('Ark account and model'),value);
runRendererAudit(async()=>{
 await wait(()=>button('Read configured Ark accounts'),'mount');host.querySelector('details').open=true;
 button('Read configured Ark accounts').click();await paint();await choose('A');
 const read=button('Read local drafts');read.click();read.click();await paint();check(pending.length===1,'duplicate read dispatched');
 await choose('B');check(!host.querySelector('li')&&field('Local draft name').value===''&&field('Asset reference').value==='','account switch did not clear local view');
 pending.shift().resolve(old);await paint();check(!host.textContent.includes('OLD ACCOUNT NOTE')&&!host.querySelector('[aria-pressed="true"]'),'late account result displayed');
 button('Read local drafts').click();await paint();check(pending[0].request.modelConfigId==='B','read used wrong account');pending.shift().resolve(empty);await paint();
 await fill(field('Local draft name'),'Account B draft');await fill(field('Asset reference'),'asset://B');await fill(field('Draft media type'),'audio');
 await choose('A');check(field('Local draft name').value===''&&field('Asset reference').value===''&&field('Draft media type').value==='image','transient form leaked across accounts');
 button('Read local drafts').click();await paint();await choose('B');pending.shift().reject(Error('OLD_SECRET_ERROR'));await paint();check(!host.querySelector('[role="alert"]'),'late error displayed');
 button('Read local drafts').click();await paint();pending.shift().reject(Error('CURRENT_SECRET_ERROR Bearer private'));await paint();
 check(host.querySelector('[role="alert"]').textContent==='The local draft operation failed. Check the account configuration and input before trying again.','generic translated error missing');
 check(!host.textContent.includes('SECRET')&&!host.textContent.includes('Bearer'),'backend error leaked');
 root.render(h(ArkAssetDraftSettings,{api,chinese:true}));await paint();check(host.querySelector('[role="alert"]').textContent==='本地草稿操作失败，请检查账号配置和输入后重试。','existing error did not translate');
 root.render(h(ArkAssetDraftSettings,{api,chinese:false}));await paint();
 available={models:[],drafts:[],selectedDraftId:null};button('Read configured Ark accounts').click();await paint();
 check(button('Read local drafts').disabled&&button('Save local unverified draft').disabled&&host.textContent.includes('Selected account configuration unavailable'),'removed account remained usable');
 available=empty;button('Read configured Ark accounts').click();await paint();button('Read local drafts').click();await paint();const late=pending.shift();
 let replacementCalls=0;const replacement={arkAssetDraftOperation:request=>{replacementCalls++;if(request.operation==='availableModels')return Promise.resolve(empty);return new Promise((resolve,reject)=>pending.push({request,resolve,reject}));}};
 root.render(h(ArkAssetDraftSettings,{api:replacement,chinese:false}));await paint();late.resolve(old);await paint();
 check(replacementCalls===0&&field('Ark account and model').value===''&&!host.querySelector('li'),'API replacement retained old account or requested implicitly');
 button('Read configured Ark accounts').click();await paint();await choose('A');button('Read local drafts').click();await paint();root.unmount();pending.shift().resolve(old);await paint();check(!host.textContent,'unmounted callback revived view');
 return {isolated:true};
});`,
  })
  expect(result.isolated).toBe(true)
}, 90_000)
