import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { classifyAssistantError } from '../../../../main/creative/CreativeAssistantErrors'

it('retains the human selection/draft across late acknowledgements and rebases only message-only draft CAS conflicts', async () => {
  const draftConflict = classifyAssistantError(new Error('The session changed. Read the latest version before merging.'))
  const { result } = await runElectronRendererAudit({
    label: 'creative-delayed-ack-draft-ownership', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1280, height: 920, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
const draftConflict=${JSON.stringify(draftConflict)};
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-07T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const project=id=>({...base,id:'project-'+id,kind:'project',value:{title:'Project '+id,creationMode:'mixed',brief:'',lifecycle:'active'}});
const session=id=>({...base,id:'session-'+id,kind:'session',projectId:'project-'+id,value:{title:'Conversation '+id,workspaceId:'workspace-'+id,role:'primary',draft:'',messages:[]}});
const state={projects:[project('A'),project('B')],sessions:[session('A'),session('B')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
let sequence=0,delayed,saveFault='',saveCalls=[],sendCalls=[],createCalls=[],errors=[];
const gate=type=>{let release;const promise=new Promise(resolve=>{release=resolve});delayed={type,promise,release};return delayed};
const api={listProviderRuntimeCatalog:async()=>({models:[]}),creative:async request=>{
 if(request.type==='extensions')return{result:[]};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'fixture-model',label:'Local model fixture',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'fixture-model',label:'Local model fixture',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='effectGates'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};

 if(request.type==='recentProjectFolders'||request.type==='inspectCanvasOriginal')return{result:[]};
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='saveSessionDraft'){
   saveCalls.push({...request});const target=state.sessions.find(row=>row.id===request.sessionId);
   if(saveFault){const fault=saveFault;saveFault='';target.revision++;if(fault==='remote')target.value.draft='Remote human draft';else target.value.messages.push({id:'append-'+sequence++,role:'assistant',text:'Concurrent completed answer',createdAt:at});throw creativeBridgeError(draftConflict);}
   check(target.revision===request.expectedRevision,'Fixture CAS expected '+target.revision+' got '+request.expectedRevision);target.revision++;target.value.draft=request.draft;return{result:{sessionId:target.id,revision:target.revision}};
 }
 if(request.type==='send'){
   sendCalls.push({...request});const pending=delayed?.type==='send'?delayed:undefined;if(pending)await pending.promise;
   const target=state.sessions.find(row=>row.id===request.sessionId);target.revision++;target.value.draft='';target.value.messages.push({id:'user-'+request.operationId,role:'user',text:request.text,createdAt:at});return{result:{accepted:true}};
 }
 if(request.type==='createSession'){
   const pending=delayed?.type==='createSession'?delayed:undefined;if(pending)await pending.promise;
   const id='session-new-'+sequence++;state.sessions.push({...session('A'),id,projectId:request.projectId,value:{...session('A').value,title:request.title}});return{result:{sessionId:id}};
 }
 if(request.type==='createProjectFolder'){
   createCalls.push(structuredClone(request));
   const pending=delayed?.type==='createProjectFolder'?delayed:undefined;if(pending)await pending.promise;
   state.projects.push(project('C'));state.sessions.push(session('C'));
   return {result:{projectId:'project-C',sessionId:'session-C'}};
 }
 throw Error('Unexpected business request '+request.type);
}};
sessionStorage.setItem('creative-project','project-A');sessionStorage.setItem('creative-session','session-A');localStorage.clear();
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';document.body.append(host);
const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:e=>errors.push(e),onPublished:async()=>{},onOpenObject(){}})));
const input=()=>host.querySelector('textarea[aria-label="Creative request"]'),selected=()=>host.querySelector('[data-testid="creative-project-row"][aria-expanded=true]')?.getAttribute('aria-label');
const pick=async id=>{await click(button('Project '+id,host));await wait(()=>selected()==='Project '+id&&!host.inert,'select '+id);await paint()};
const editable=async()=>wait(()=>input()&&host.querySelector('.creative-composer button[type=submit]')?.getAttribute('aria-label')==='Send'&&!host.querySelector('.creative-composer button[type=submit]').disabled,'send control ready');
runRendererAudit(async()=>{
 await wait(()=>selected()==='Project A'&&input(),'initial project');
 // Let the initial snapshot's passive draft synchronization finish before the
 // simulated human begins composition; element presence alone is not readiness.
 await paint();await paint();
 const imeSaves=saveCalls.length;input().focus();flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''})));await value(input(),'输入法草稿');await new Promise(resolve=>setTimeout(resolve,800));check(saveCalls.length===imeSaves,'Draft saved before composition ended');flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'输入法草稿'})));await paint();await wait(()=>state.sessions[0].value.draft==='输入法草稿','composition end explicitly schedules deferred save',5000);
 const first=gate('send');await value(input(),'First admitted demand');await click(button('Send',host));await wait(()=>sendCalls.length===1,'first admission pending');
 await value(input(),'Newer local draft while acknowledgement waits');first.release();delayed=undefined;
 await wait(()=>host.querySelector('.creative-composer button[type=submit]')?.getAttribute('aria-label')==='Send'&&!host.querySelector('.creative-composer button[type=submit]').disabled,'late send acknowledgement');check(input().value==='Newer local draft while acknowledgement waits','Old send cleared newer same-session draft');
 await wait(()=>state.sessions[0].value.draft===input().value,'newer draft persisted',5000);
 const second=gate('send');await click(button('Send',host));await wait(()=>sendCalls.length===2,'second admission pending');await pick('B');await value(input(),'Project B human draft');
 second.release();delayed=undefined;await wait(()=>host.querySelector('.creative-composer button[type=submit]')?.getAttribute('aria-label')==='Send'&&!host.querySelector('.creative-composer button[type=submit]').disabled,'A reply settled while B selected');check(selected()==='Project B'&&input().value==='Project B human draft','Late A send changed B selection or draft');
 await wait(()=>state.sessions[1].value.draft==='Project B human draft','B draft saved',5000);
 await pick('A');const chat=gate('createSession');await click(button('New chat',host));await wait(()=>button('New chat',host).disabled,'new chat pending');await pick('B');chat.release();delayed=undefined;
 await wait(()=>state.sessions.length===3&&!button('New chat',host).disabled,'new conversation acknowledgement');check(selected()==='Project B'&&input().value==='Project B human draft','Late new chat stole current view');
 await pick('A');await click(button('Chat project',host));await click(button('New project…',document.querySelector('[role=listbox]')));const projectDialog=()=>document.querySelector('.text-input-dialog'),projectName=()=>projectDialog()?.querySelector('input');await wait(()=>projectName(),'project naming dialog');await value(projectName(),'Original pending project');const creation=gate('createProjectFolder');await click(button('Choose location…',projectDialog()));await wait(()=>button('Choose location…',projectDialog()).disabled,'create pending');check(projectName().readOnly&&projectName().value==='Original pending project','Pending creation preserves the exact name in its read-only shared dialog');check(button('Project B',host).closest('[inert]')&&button('Cancel',projectDialog()).disabled,'Pending creation prevents background navigation and form replacement');const projectsBefore=state.projects.length;flushSync(()=>projectDialog().querySelector('form').requestSubmit());await paint();check(createCalls.length===1&&state.projects.length===projectsBefore&&selected()==='Project A','Pending creation cannot duplicate the operation or change the current project');creation.release();delayed=undefined;
 await wait(()=>!projectDialog()&&!button('New chat',host).disabled,'create acknowledgement');check(createCalls.length===1&&createCalls[0].title==='Original pending project'&&state.projects.length===projectsBefore+1&&selected()==='Project C'&&host.querySelector('.creative-composer').dataset.sessionId==='session-C','The new folder and its primary session open in the current window');
 await pick('A');const savesBefore=saveCalls.length,sendsBefore=sendCalls.length;saveFault='append';await value(input(),'Draft rebased after runtime answer');await click(button('Send',host));
 await wait(()=>sendCalls.length===sendsBefore+1&&!input().value,'message-only CAS recovery',5000);const rebased=saveCalls.slice(savesBefore);
 check(rebased.length===2,'Message-only CAS should require exactly one draft retry');check(rebased[1].expectedRevision===rebased[0].expectedRevision+1,'Retry did not use refreshed session revision');check(rebased[0].operationId!==rebased[1].operationId,'Changed CAS payload must have a new draft operation identity');
 const beforeRemoteSends=sendCalls.length,beforeRemoteSaves=saveCalls.length;saveFault='remote';await value(input(),'Local draft must survive remote conflict');await click(button('Send',host));
 const remoteError=await wait(()=>{const element=host.querySelector('.creative-error');return element?.textContent===draftConflict.messageEn?element:false},'explicit safe draft conflict error');check(!remoteError.textContent.includes('session changed'),'Raw draft CAS exception leaked into product error');check(input().value==='Local draft must survive remote conflict','Conflict discarded local draft');check(saveCalls.length===beforeRemoteSaves+1,'Remote human draft must not be retried');check(sendCalls.length===beforeRemoteSends,'Draft conflict admitted a model send');check(state.sessions[0].value.draft==='Remote human draft','Remote human draft overwritten');
 await auditBridge().capture('late-ack-selection-and-draft-preserved');root.unmount();
 return{compositionEndSchedulesSave:true,lateSameSessionDraft:true,lateOtherProjectDraft:true,lateNewConversation:true,pendingProjectDialogDraftProtected:true,fileCreationKeepsCurrentSession:true,messageOnlyDraftRetry:true,remoteHumanDraftRejected:true,noDuplicateSend:true,evidence:'Actual production React component in isolated Electron with delayed public-API fixture acknowledgements and synthetic composition event coverage; not OS IME, production Main/runtime or packaged App'};
});`,
  })
  expect(result).toMatchObject({ lateSameSessionDraft: true, lateOtherProjectDraft: true, lateNewConversation: true, pendingProjectDialogDraftProtected: true, fileCreationKeepsCurrentSession: true, messageOnlyDraftRetry: true, remoteHumanDraftRejected: true, noDuplicateSend: true })
}, 75_000)
