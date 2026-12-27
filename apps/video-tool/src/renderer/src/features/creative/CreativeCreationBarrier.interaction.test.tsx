import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type CreationEntry = 'sidebar' | 'project-menu' | 'new-project'

const auditModule = (entry: CreationEntry | 'save-failure') => `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {flushWorkspaceNavigation} from '/src/renderer/src/app/workspaceNavigation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const entry=${JSON.stringify(entry)},at='2026-11-10T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const makeProject=(id,title)=>({...base,kind:'project',id,value:{title,creationMode:'mixed',brief:'',lifecycle:'active'}});
const makeSession=(id,projectId='P')=>({...base,kind:'session',id,projectId,value:{title:'Chat '+id,workspaceId:'workspace-'+id,role:'primary',draft:'',draftContext:[],messages:[]}});
const reference={kind:'object',objectKind:'project_document',id:'document-original',revision:3,label:'Original attachment',inputSupport:'tool_reference'};
const state={projects:[makeProject('P','Original project')],sessions:[makeSession('A'),makeSession('B')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
state.sessions[0].value.draft='Original saved draft';state.sessions[0].value.draftContext=[reference];
const calls=[],errors=[];let failSaving=false,created=0;
const api={onCreativeConversation:()=>()=>{},creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 if(request.type==='effectGates'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'local-fixture',label:'Local model',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'local-fixture',label:'Local model',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='saveSessionDraft'){
  if(failSaving)throw Error('Fixture draft persistence failed');
  const target=state.sessions.find(row=>row.id===request.sessionId);check(target&&target.revision===request.expectedRevision,'Draft save uses the exact session CAS');
  target.revision++;target.value.draft=request.draft;target.value.draftContext=structuredClone(request.context??[]);return{result:{sessionId:target.id,revision:target.revision}};
 }
 if(request.type==='createSession'){const id='created-session-'+(++created);state.sessions.push(makeSession(id,request.projectId));return{result:{sessionId:id}};}
 if(request.type==='createProjectFolder'){const projectId='created-project-'+(++created),sessionId='created-primary-'+created;state.projects.push(makeProject(projectId,request.title));state.sessions.push(makeSession(sessionId,projectId));return{result:{projectId,sessionId}};}
 throw Error('Unexpected request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P');sessionStorage.setItem('creative-session','A');
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';document.body.append(host);
const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));
const input=()=>host.querySelector('.creative-composer textarea'),selected=()=>host.querySelector('.creative-composer')?.dataset.sessionId,hasReference=()=>host.querySelector('.creative-context-chips')?.textContent.includes(reference.label);
const writes=()=>calls.filter(row=>['createProjectFolder','createProject','createSession','saveSessionDraft','send'].includes(row.type));
const creates=()=>calls.filter(row=>row.type==='createProjectFolder'||row.type==='createProject'||row.type==='createSession');
const dismiss=async()=>{const alert=host.querySelector('.creative-error[role=alert]');if(alert)await click(button('Dismiss error',alert));};
const projectDialog=()=>document.querySelector('.text-input-dialog');
const activate=async kind=>{
 if(kind==='sidebar'){await click(button('New chat',host.querySelector('.creative-tree')));return;}
 if(kind==='project-menu'){await click(button('Original project · Project menu',host));await click(button('New chat',document.querySelector('[role=menu]')));return;}
 if(!projectDialog()){await click(button('Chat project',host));await click(button('New project…',document.querySelector('[role=listbox]')));}
 await wait(()=>projectDialog()?.querySelector('input'),'shared project naming dialog');
 await value(projectDialog().querySelector('input'),'New project from preserved draft');await click(button('Choose location…',projectDialog()));
 await wait(()=>!projectDialog()||!button('Choose location…',projectDialog()).disabled,'project creation attempt settles');
};
const cancelForm=async()=>{const form=projectDialog();if(form)await click(button('Cancel',form));};
const settled=async()=>{await flushWorkspaceNavigation();await paint();};
runRendererAudit(async()=>{
 await wait(()=>selected()==='A'&&input()?.value==='Original saved draft'&&hasReference(),'initial saved draft and exact attachment');
 if(entry!=='save-failure'){
  flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中文'})));
  await value(input(),'中文候选编辑中的草稿');const before=writes().length;
  await activate(entry);await settled();
  check(writes().length===before,'Composition must block every creation/save/send side effect through '+entry);
  check(selected()==='A'&&input().value==='中文候选编辑中的草稿'&&hasReference(),'Composition keeps the exact session, draft and attachment through '+entry);
  check(host.querySelector('.creative-error[role=alert]')?.textContent.includes('Finish composing before leaving.'),'Creation reports the same explicit composition barrier through '+entry);
  check(state.projects.length===1&&state.sessions.length===2,'Composition creates no hidden project or session through '+entry);
  if(entry==='new-project')check(projectDialog()?.querySelector('input').value==='New project from preserved draft'&&projectDialog().querySelector('[role=alert]')?.textContent.includes('name is preserved'),'Rejected new project preserves its name in the shared dialog');
  await auditBridge().capture('composition-blocked-'+entry);
  await cancelForm();
  flushSync(()=>input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文候选编辑中的草稿'})));
  await wait(()=>state.sessions[0].value.draft==='中文候选编辑中的草稿','composition completion persists final text');await dismiss();
  check(creates().length===0,'Completing composition never retries the earlier creation automatically');
  await activate(entry);await wait(()=>creates().length===1&&(entry==='new-project'?selected()==='created-primary-1'&&!projectDialog():selected()!=='A')&&!host.inert,'explicit creation after composition');
  if(entry==='new-project')check(creates()[0].type==='createProjectFolder'&&creates()[0].title==='New project from preserved draft','Project creation opens its primary chat here');
  check(state.sessions[0].value.draft==='中文候选编辑中的草稿'&&JSON.stringify(state.sessions[0].value.draftContext)===JSON.stringify([reference]),'Allowed creation saves the exact original text and attachment before switching');
  check(!calls.some(row=>row.type==='send'),'Creation never submits the draft to a model');
  await auditBridge().capture('composition-completed-explicit-'+entry);root.unmount();
  return{entry,compositionBlocksCreate:true,compositionBlocksSaveAndSend:true,sessionDraftAndReferencePreserved:true,noAutomaticCreationAfterComposition:true,explicitCreationAfterComposition:true,originalDraftSavedBeforeSelection:true,evidence:'Production React and shared leave barrier in isolated Electron with a CAS API fixture; synthetic composition events, not physical IME or packaged production Main'};
 }
 failSaving=true;
 for(const kind of ['sidebar','project-menu','new-project']){
  await value(input(),'Unsaved draft for '+kind);const before=creates().length;
  await activate(kind);await settled();
  await wait(()=>host.querySelector('.creative-error[role=alert]'),'save failure visible through '+kind);
  check(creates().length===before&&selected()==='A'&&input().value==='Unsaved draft for '+kind&&hasReference(),'Failed save blocks creation and preserves draft/reference through '+kind);
  await cancelForm();await dismiss();
 }
 await value(input(),'Unsaved draft before normal navigation');
 await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="B"]'));await settled();
 check(selected()==='A'&&input().value==='Unsaved draft before normal navigation'&&hasReference(),'Ordinary navigation still blocks on failed persistence');
 check(!creates().length&&!calls.some(row=>row.type==='send'),'Rejected creation/navigation never creates or sends');
 failSaving=false;await dismiss();await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="B"]'));
 await wait(()=>selected()==='B'&&!host.inert,'ordinary navigation after persistence recovery');
 check(state.sessions[0].value.draft==='Unsaved draft before normal navigation'&&JSON.stringify(state.sessions[0].value.draftContext)===JSON.stringify([reference]),'Recovered normal navigation saves the exact original draft/reference');
 check(!input().value&&!state.sessions[1].value.draft,'Normal navigation keeps draft ownership in A');
 await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="A"]'));await wait(()=>selected()==='A'&&input().value==='Unsaved draft before normal navigation'&&hasReference(),'ordinary return restores saved draft and attachment');
 await auditBridge().capture('creation-save-failure-and-navigation-recovery');root.unmount();
 return{entry,allCreationEntriesRespectSaveFailure:true,saveFailurePreservesSessionDraftAndReference:true,ordinaryNavigationFailureProtected:true,ordinaryNavigationRecovery:true,crossSessionDraftOwnership:true,evidence:'Production React and shared leave barrier in isolated Electron with a failing/recovering CAS API fixture; not packaged App or production Main'};
});
`

it.each<CreationEntry>(['sidebar', 'project-menu', 'new-project'])('blocks %s creation during composition and requires an explicit action after commit', async (entry) => {
  const { result } = await runElectronRendererAudit({
    label: `creative-creation-composition-${entry}`,
    evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1280, height: 920, graphics: 'warp', timeoutMs: 30_000,
    module: auditModule(entry),
  })
  expect(result).toMatchObject({ entry, compositionBlocksCreate: true, compositionBlocksSaveAndSend: true, sessionDraftAndReferencePreserved: true, noAutomaticCreationAfterComposition: true, explicitCreationAfterComposition: true, originalDraftSavedBeforeSelection: true })
}, 45_000)

it('retains the save barrier for all creation entries and ordinary session navigation', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-creation-save-failure-navigation',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1280, height: 920, graphics: 'warp', timeoutMs: 30_000,
    module: auditModule('save-failure'),
  })
  expect(result).toMatchObject({ allCreationEntriesRespectSaveFailure: true, saveFailurePreservesSessionDraftAndReference: true, ordinaryNavigationFailureProtected: true, ordinaryNavigationRecovery: true, crossSessionDraftOwnership: true })
}, 45_000)
