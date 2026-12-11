import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.each(['en', 'zh'] as const)('preserves the project brief through delayed saves, external updates, reload and navigation in %s', async language => {
  const { result } = await runElectronRendererAudit({
    label: `creative-project-brief-concurrency-${language}`,
    evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1440, height: 920, graphics: 'warp', timeoutMs: 65_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {flushWorkspaceNavigation} from '/src/renderer/src/app/workspaceNavigation.ts';
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const language=${JSON.stringify(language)},c=(zh,en)=>language==='zh'?zh:en,at='2026-11-11T00:00:00Z',base={revision:7,createdAt:at,updatedAt:at};
const project=(id,brief)=>({...base,id,kind:'project',value:{title:'Project '+id,brief,lifecycle:'active',creationMode:'mixed'}});
const session=(id,projectId)=>({...base,id,projectId,kind:'session',value:{title:'Chat '+id,workspaceId:'workspace-'+id,role:'primary',draft:'',draftContext:[],messages:[]}});
const state={projects:[project('P','Original saved brief'),project('Q','Other project brief')],sessions:[session('A','P'),session('B','Q')],documents:[],tasks:[],links:[],work:[],events:[],lastSequence:0};
const calls=[],events=[];let listener,nextGate,sequence=1;
const gate=(failure='')=>{let release;const promise=new Promise(resolve=>{release=resolve});return nextGate={promise,release,failure}};
const detail=(code,zh,en)=>({code,messageZh:zh,messageEn:en,retryable:false,scope:'input'});
const storageError=detail('brief_storage_failed','本地简报保存失败，草稿已保留。','The local brief save failed. Your draft is preserved.');
const revisionError=detail('revision_conflict','简报已在别处更新，草稿已保留。','The brief changed elsewhere. Your draft is preserved.');
const api={onCreativeConversation:fn=>{listener=fn;return()=>{listener=undefined}},animation:{listCatalog:async()=>({items:[],total:0})},listStoryboardBooks:async()=>({items:[],total:0}),listDirectorScenes:async()=>({items:[]}),creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='readiness')return{result:{runtime:{state:'ready'},effectiveModel:{modelConfigId:'fixture-model',label:'Local model',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'fixture-model',label:'Local model',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='conversationEvents')return{result:{events:structuredClone(events.filter(row=>row.sessionId===request.sessionId&&row.sequence>(request.afterSequence??0))),lastSequence:sequence-1}};
 if(request.type==='effectGates'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='updateProject'){
  check(typeof request.brief==='string'&&Object.keys(request).sort().join(',')==='brief,expectedRevision,operationId,projectId,type','Brief save carries only its real project, CAS, operation and captured text');
  const held=nextGate;nextGate=undefined;if(held)await held.promise;
  if(held?.failure==='storage')throw creativeBridgeError(storageError);
  const target=state.projects.find(row=>row.id===request.projectId);check(target,'Brief save targets an existing project');
  if(target.revision!==request.expectedRevision)throw creativeBridgeError(revisionError);
  target.revision++;target.value.brief=request.brief;return{result:{projectId:target.id,revision:target.revision}};
 }
 throw Error('Unexpected brief fixture request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P');sessionStorage.setItem('creative-session','A');
document.documentElement.dataset.theme=language==='zh'?'light':'dark';
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='width:100vw;height:100vh;display:flex;min-width:0';const root=createRoot(host);
flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language,items:[],onOpenTask:async()=>{},onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}})));
const panel=()=>host.querySelector('[data-context-kind=materials]'),editor=()=>panel()?.querySelector('#creative-project-brief'),selected=()=>host.querySelector('.creative-composer')?.dataset.sessionId;
const openProjectDetails=async id=>{if(innerWidth<=860&&host.querySelector('.creative-tree-container').dataset.open!=='true')await click(host.querySelector('.creative-tree-toggle'));await click(host.querySelector('[data-project-drag-id='+id+'] .action-menu-trigger'));await wait(()=>document.querySelector('[role=menu]'),'project menu');await click(button(c('项目资料','Project materials'),document.querySelector('[role=menu]')));await flushWorkspaceNavigation()};
const writes=()=>calls.filter(row=>row.type==='updateProject'),saveButton=()=>button(c('保存简报','Save brief'),panel()),conflict=()=>panel()?.querySelector('.creative-project-panel-actions [role=alert]');
const nativeKey=async key=>{await auditBridge().input({type:'keyDown',keyCode:key});await auditBridge().input({type:'keyUp',keyCode:key});await paint()};
const refreshFromRuntime=()=>{events.push({projectId:'P',sessionId:'A',turnId:'refresh-'+sequence,sequence:sequence++,type:'status',state:'completed',final:true});listener?.({sessionId:'A'})};
const blockedLeave=async()=>{try{await workspaceLeaveBarrier.prepare('window-close');return undefined}catch(error){return error}};
runRendererAudit(async()=>{
 await wait(()=>selected()==='A','actual initial conversation');await openProjectDetails('P');await wait(()=>editor()?.value==='Original saved brief'&&saveButton().disabled,'actual project brief loaded');
 check(writes().length===0&&!host.querySelector('.creative-error'),'Opening initial materials before any human edit neither writes a brief nor invents a conflict');
 await value(editor(),'Human brief waiting for receipt');const refused=gate('storage');await click(saveButton());await wait(()=>editor().readOnly&&writes().length===1,'delayed brief save');
 check(editor().getAttribute('aria-busy')==='true'&&button(c('正在保存…','Saving…'),panel()).disabled,'Save exposes a locked actual brief editor');
 editor().focus();await nativeKey('End');await nativeKey('Backspace');check(editor().value==='Human brief waiting for receipt','Native keyboard cannot modify the captured brief during its save receipt');
 let leaveSettled=false,leaveError;const leaving=workspaceLeaveBarrier.prepare('window-close').then(()=>{leaveSettled=true},error=>{leaveSettled=true;leaveError=error});await paint();
 check(!leaveSettled&&writes().length===1,'Leaving joins the existing brief promise without a second write or early save_in_progress refusal');await auditBridge().capture('brief-save-pending-'+language);
 refused.release();await leaving;await wait(()=>!editor().readOnly&&host.querySelector('.creative-error[role=alert]'),'failed save unlocks its original draft');
 check(leaveError&&editor().value==='Human brief waiting for receipt'&&state.projects[0].value.brief==='Original saved brief'&&state.projects[0].revision===7,'Save failure blocks leave and preserves local text plus authoritative source');
 check(host.querySelector('.creative-error').textContent.includes(language==='zh'?storageError.messageZh:storageError.messageEn),'Storage failure remains localized in the full workspace');
 editor().focus();await nativeKey('End');await nativeKey('Backspace');check(editor().value==='Human brief waiting for receip','The same native keyboard is editable after save failure');
 await click(saveButton());await wait(()=>state.projects[0].revision===8&&!editor().readOnly&&saveButton().disabled,'explicit corrected save');
 check(state.projects[0].value.brief==='Human brief waiting for receip'&&writes()[1].expectedRevision===7&&writes()[1].operationId!==writes()[0].operationId&&!host.querySelector('.creative-error'),'Explicit retry saves the retained correction once using the unchanged authoritative revision and retires the old failure');

 await value(editor(),'Dirty local brief must survive');state.projects[0].revision=9;state.projects[0].value.brief='Remote brief at revision nine';refreshFromRuntime();await wait(()=>conflict(),'dirty brief detects external update');
 check(editor().value==='Dirty local brief must survive'&&saveButton().disabled&&writes().length===2,'A new server revision never replaces a dirty brief or silently permits overwrite');
 const conflictError=await blockedLeave();check(conflictError&&writes().length===2&&editor().value==='Dirty local brief must survive','Conflicting brief blocks leave without retrying against the new revision');
 await click(button('Project Q',host));await flushWorkspaceNavigation();await paint();check(selected()==='A'&&!host.inert&&editor().value==='Dirty local brief must survive'&&writes().length===2,'Actual project navigation preserves the conflicting draft and its original project');
 check(host.querySelector('.creative-error').textContent.includes(c('请重新载入后再保存','Reload before saving')),'The full workspace explains how to resolve the localized conflict');
 flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'})));await click(button(c('重新载入','Reload'),panel()));
 check(editor().value==='Dirty local brief must survive'&&conflict()&&writes().length===2,'Reload cannot discard active composition');check(await blockedLeave(),'Active brief composition also retains the leave barrier');
 flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'})));await click(button(c('重新载入','Reload'),panel()));await wait(()=>editor().value==='Remote brief at revision nine'&&!conflict()&&saveButton().disabled,'explicit reload adopts authoritative text');
 check(writes().length===2&&!host.querySelector('.creative-error'),'Reload is a local read adoption, performs no save and retires the resolved conflict error');
 await value(editor(),'New manual brief after explicit reload');await click(saveButton());await wait(()=>state.projects[0].revision===10&&!editor().readOnly&&saveButton().disabled,'save based on explicit reload');
 check(writes()[2].expectedRevision===9&&state.projects[0].value.brief==='New manual brief after explicit reload','Only explicit reload and a new edit can save using the new server revision');

 await value(editor(),'Local brief racing a remote commit');const racing=gate();await click(saveButton());await wait(()=>writes().length===4&&editor().readOnly,'CAS save pending');
 state.projects[0].revision=11;state.projects[0].value.brief='Remote winner during pending save';refreshFromRuntime();await wait(()=>conflict(),'external update during pending CAS');
 check(button(c('重新载入','Reload'),panel()).disabled&&editor().readOnly&&editor().value==='Local brief racing a remote commit','Reload and the source remain locked while the old save is pending');
 racing.release();await wait(()=>!editor().readOnly&&conflict()&&saveButton().disabled,'Main-style CAS refusal unlocks preserved conflict');
 check(writes().length===4&&writes()[3].expectedRevision===10&&state.projects[0].revision===11&&state.projects[0].value.brief==='Remote winner during pending save'&&editor().value==='Local brief racing a remote commit','CAS refusal never silently retries the dirty draft with revision eleven');
 await click(button(c('重新载入','Reload'),panel()));await wait(()=>editor().value==='Remote winner during pending save'&&!conflict(),'explicit reload after concurrent refusal');

 await value(editor(),'Saved before actual project navigation');const accepted=gate();await click(saveButton());await wait(()=>writes().length===5&&editor().readOnly,'manual save before navigation');
 await click(button('Project Q',host));await paint();check(selected()==='A'&&host.inert&&writes().length===5,'Actual navigation waits for the same pending save before changing project');
 accepted.release();await flushWorkspaceNavigation();await wait(()=>selected()==='B'&&!host.inert&&!panel(),'navigation after the original save receipt');await openProjectDetails('Q');await wait(()=>editor()?.value==='Other project brief','other project details reopened explicitly');
 check(writes().length===5&&state.projects[0].revision===12&&state.projects[0].value.brief==='Saved before actual project navigation'&&state.projects[1].value.brief==='Other project brief','Navigation joins one accepted save and preserves both project identities');

 await value(editor(),'输入法编辑中的另一项目简报');flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'})));const beforeIme=writes().length;
 await click(button('Project P',host));await flushWorkspaceNavigation();await paint();check(selected()==='B'&&!host.inert&&writes().length===beforeIme&&editor().value==='输入法编辑中的另一项目简报','IME blocks actual leave without saving or switching its project');
 flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'})));await click(button('Project P',host));await flushWorkspaceNavigation();await wait(()=>selected()==='A'&&!panel(),'explicit leave after composition');await openProjectDetails('P');await wait(()=>editor()?.value==='Saved before actual project navigation','original details reopened explicitly');
 check(writes().length===beforeIme+1&&writes().at(-1).projectId==='Q'&&writes().at(-1).expectedRevision===7&&state.projects[1].value.brief==='输入法编辑中的另一项目简报','Successful leave persists the correct project brief with its actual CAS');
 check(!calls.some(row=>['send','createProject','createSession'].includes(row.type)),'Brief editing, reload and navigation never create chats or invoke a model');
 await auditBridge().capture('brief-conflict-and-navigation-restored-'+language);root.unmount();
 return{nativeReadOnlyDuringSave:true,nativeEditingRestoredAfterFailure:true,failedDraftPreserved:true,leaveJoinsPendingFailure:true,dirtyExternalUpdateProtected:true,noSilentRevisionRebase:true,explicitReload:true,reloadImeProtected:true,pendingConflictReloadLocked:true,mainStyleCasRefusalPreserved:true,actualNavigationJoinsPendingSave:true,actualImeLeaveProtected:true,projectIdentityPreserved:true,localizedErrors:true,modelNeverSubmitted:true,writes:writes().map(row=>({projectId:row.projectId,expectedRevision:row.expectedRevision,operationId:row.operationId})),boundary:'Actual complete CreativeAssistantWorkspace in isolated Electron with native key input, delayed public API/CAS fixtures and synthetic IME. No production Main/runtime, physical Windows IME, provider or packaged App claim.'};
});`,
  })
  expect(result).toMatchObject({ nativeReadOnlyDuringSave: true, nativeEditingRestoredAfterFailure: true, failedDraftPreserved: true, leaveJoinsPendingFailure: true, dirtyExternalUpdateProtected: true, noSilentRevisionRebase: true, explicitReload: true, pendingConflictReloadLocked: true, mainStyleCasRefusalPreserved: true, actualNavigationJoinsPendingSave: true, actualImeLeaveProtected: true, projectIdentityPreserved: true, localizedErrors: true })
}, 80_000)
