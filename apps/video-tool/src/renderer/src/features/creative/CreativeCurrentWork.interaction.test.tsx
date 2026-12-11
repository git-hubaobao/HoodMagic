import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('resolves exact current work only after native saving, preserving input on failure and isolating late scope responses', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'native-current-work', evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui', graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAddMenu} from '/src/renderer/src/features/creative/CreativeAddMenu.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='height:100vh;display:flex;align-items:end;padding:24px';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 const chosen=[],requests=[],order=[];let projectId='project-one',sessionId='session-one',current={kind:'task',id:'native-task-exact'},language='en',revision=2;
 let saveMode='hold',resolveMode='ready',releaseSave,releaseRead,rejectRead;
 const reference=(id=current.id,r=revision)=>({kind:'object',id,objectKind:'task',label:'Current native task',revision:r,contentHash:(r===2?'a':'b').repeat(64),inputSupport:'text'});
 const fresh=(id=current.id)=>({...reference(id,3),focusId:'native-focus-exact',focusRevision:1});
 const exactFields=value=>JSON.stringify(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)));
 const request=async input=>{
  requests.push(structuredClone(input));
  if(input.type==='inputReferences'){order.push('list-'+revision);return{result:[reference('native-task-exact'),reference('native-task-B')]}}
  check(input.type==='resolveCurrentInput','Only public input-reference reads and exact current-input resolution are allowed');order.push('resolve-'+input.objectId);
  check(JSON.stringify(Object.keys(input).sort())===JSON.stringify(['objectId','objectKind','operationId','projectId','sessionId','type']),'Main receives exact request fields, with no client-asserted saved flag, revision, content or model');
  check(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(input.operationId),'A real fresh operation identity is supplied');
  if(resolveMode==='failed')throw Error('Current native object changed before Main resolution');
  if(resolveMode==='hold')return new Promise((resolve,reject)=>{releaseRead=resolve;rejectRead=reject});
  return{result:fresh(input.objectId)};
 };
 const remove=workspaceLeaveBarrier.register({id:'current-native-editor-fixture',prepare:async reason=>{
  check(reason==='workspace','Current work uses the real workspace save barrier');order.push('save');
  if(saveMode==='failed')throw Error('native save failed');
  if(saveMode==='hold')await new Promise(resolve=>{releaseSave=resolve});
  revision=3;order.push('saved');
 }});
 const render=()=>flushSync(()=>root.render(h('div',{className:'creative-composer',style:{width:'100%'}},h(CreativeAddMenu,{projectId,sessionId,language,currentObject:current,selected:[],request,onChoose:ref=>chosen.push(structuredClone(ref)),onFile(){throw Error('No file action expected')}}))));
 const open=async()=>{render();await click(button(language==='zh'?'添加':'Add',host));await wait(()=>document.querySelector('[data-add-action=current]'),'authorized exact current reference')};
 const action=()=>document.querySelector('[data-add-action=current]');
 const resolveCount=()=>requests.filter(input=>input.type==='resolveCurrentInput').length;
 const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 try{
  await open();await click(action());await wait(()=>releaseSave,'native save pending');
  check(chosen.length===0&&resolveCount()===0&&action().disabled,'Pending native save cannot resolve or attach a stale snapshot');
  action().click();check(resolveCount()===0,'Repeated click while saving cannot create another resolve operation');
  releaseSave();await wait(()=>chosen.length===1,'Main-fixed current reference attached');
  check(exactFields(chosen[0])===exactFields(fresh('native-task-exact')),'Exact post-save ID, revision, hash and Main focus identity are retained: '+JSON.stringify(chosen[0]));
  check(order.join(',')==='list-2,save,saved,resolve-native-task-exact','Save finishes before the exact Main resolution; a broad list is not the focus fact');
  const first=requests.find(input=>input.type==='resolveCurrentInput');check(first.projectId==='project-one'&&first.sessionId==='session-one'&&first.objectKind==='task'&&first.objectId==='native-task-exact','Owning project/session and native object are fixed in the request');

  language='zh';saveMode='failed';await open();const beforeSaveFailure=resolveCount();await click(action());await wait(()=>document.querySelector('.creative-add-menu__error'),'native save refusal shown');
  check(chosen.length===1&&resolveCount()===beforeSaveFailure,'A failed save never resolves or attaches a guessed replacement');await auditBridge().capture('current-work-save-refusal');await click(button('添加',host));

  saveMode='ready';resolveMode='failed';await open();await click(action());await wait(()=>document.querySelector('.creative-add-menu__error'),'authoritative current-object refusal shown');
  check(chosen.length===1&&resolveCount()===beforeSaveFailure+1,'A Main refusal preserves selection and does not fall back to the old list');await click(button('添加',host));

  saveMode='hold';resolveMode='ready';releaseSave=undefined;await open();await click(action());await wait(()=>releaseSave,'late save held');const beforeLateSave=resolveCount();
  projectId='project-two';sessionId='session-two';current={kind:'task',id:'native-task-B'};render();await paint();releaseSave();await paint();
  check(chosen.length===1&&resolveCount()===beforeLateSave&&!document.querySelector('.creative-add-menu__panel'),'A save from the prior scope cannot resolve under the new project/session or attach there');

  saveMode='ready';resolveMode='hold';releaseRead=undefined;await open();await click(action());await wait(()=>releaseRead,'Main current-input read pending');const pending=requests.at(-1);
  check(pending.projectId==='project-two'&&pending.sessionId==='session-two'&&pending.objectId==='native-task-B','Pending read retains its original exact scope');
  projectId='project-three';sessionId='session-three';current={kind:'task',id:'native-task-exact'};render();await paint();releaseRead({result:fresh('native-task-B')});await paint();
  check(chosen.length===1&&!document.querySelector('.creative-add-menu__panel')&&!host.querySelector('[role=alert]'),'Late old-scope success cannot attach, reopen the menu or surface an error in the current scope');

  releaseRead=undefined;rejectRead=undefined;await open();await click(action());await wait(()=>releaseRead&&rejectRead,'second Main current-input read pending');
  projectId='project-four';sessionId='session-four';render();await paint();rejectRead(Error('Late previous-session read failed'));await paint();
  check(chosen.length===1&&!host.querySelector('[role=alert]'),'Late old-scope rejection cannot overwrite current-session error or input');

  resolveMode='ready';current={kind:'task',id:'outside-project'};render();await click(button('添加',host));await wait(()=>document.querySelector('.creative-add-menu__list[aria-busy=false]'),'authorized list complete');
  check(!action(),'A current object absent from the authorized list gains no shortcut');
  check(new Set(requests.filter(input=>input.type==='resolveCurrentInput').map(input=>input.operationId)).size===resolveCount(),'Distinct deliberate focus requests retain distinct real operation identities');
  check(requests.every(input=>['inputReferences','resolveCurrentInput'].includes(input.type)),'Attaching current work never sends, queues, resumes, creates work or invokes generation');
  await auditBridge().capture('current-work-main-focus-scope-isolation');
  return{Passed:true,saveBeforeExactResolve:true,mainFocusIdentityRetained:true,exactRevisionAndHash:true,saveFailurePreservesInput:true,mainRefusalPreservesInput:true,lateSaveScopeIsolated:true,lateReadScopeIsolated:true,lateFailureScopeIsolated:true,scopeBound:true,bothLanguages:true,requests,chosen,boundary:'Production Add component and shared save barrier in isolated Electron with controlled public Main API responses. Does not prove packaged Main focus persistence, a native editor save, paid provider or physical IME.'};
 }finally{remove();root.unmount()}
});`,
  })
  expect(result).toMatchObject({ Passed: true, saveBeforeExactResolve: true, mainFocusIdentityRetained: true, exactRevisionAndHash: true, saveFailurePreservesInput: true, mainRefusalPreservesInput: true, lateSaveScopeIsolated: true, lateReadScopeIsolated: true, lateFailureScopeIsolated: true, scopeBound: true })
}, 90_000)
