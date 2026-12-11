import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('preserves selected-session drafts and references across repeated clicks, remounts, autosave, send and leave barriers', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-repeat-parent-session-identity', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1280, height: 920, graphics: 'warp', timeoutMs: 30_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-07T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const project=id=>({...base,id:'project-'+id,kind:'project',value:{title:'Project '+id,creationMode:'mixed',brief:'',lifecycle:'active'}});
const session=id=>({...base,id:'session-'+id,kind:'session',projectId:'project-'+id,value:{title:'Primary '+id,workspaceId:'workspace-'+id,role:'primary',draft:'',messages:[]}});
const reference={kind:'object',id:'saved-document-A',objectKind:'project_document',revision:4,label:'Saved project reference',inputSupport:'tool_reference'};
const state={projects:[project('A'),project('B')],sessions:[session('A'),session('B')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
state.sessions[0].value.draft='Persisted draft before mount';state.sessions[0].value.draftContext=[reference];
const saves=[],sends=[],errors=[];
let heldSend,releaseSend;
const api={listProviderRuntimeCatalog:async()=>({models:[]}),creative:async request=>{
 if(request.type==='extensions')return{result:[]};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'fixture-model',label:'Local model fixture',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'fixture-model',label:'Local model fixture',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='effectGates'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};

 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='saveSessionDraft'){
  const target=state.sessions.find(row=>row.id===request.sessionId);check(!!target,'Draft write has a real primary identity');
  check(target.revision===request.expectedRevision,'Draft save retains CAS ownership');
  saves.push({...request});target.revision++;target.value.draft=request.draft;target.value.draftContext=request.context??[];return{result:{sessionId:target.id,revision:target.revision}};
 }
 if(request.type==='send'){
  const target=state.sessions.find(row=>row.id===request.sessionId);check(!!target,'Send has a real primary identity');
  sends.push({...request});if(heldSend)await heldSend;target.revision++;target.value.draft='';target.value.draftContext=[];target.value.messages.push({id:'message-'+request.operationId,role:'user',text:request.text,createdAt:at});return{result:{accepted:true}};
 }
 throw Error('Unexpected request '+request.type);
}};
sessionStorage.setItem('creative-project','project-A');sessionStorage.setItem('creative-session','session-A');localStorage.clear();
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';document.body.append(host);
let root;const mount=()=>{root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:e=>errors.push(e),onPublished:async()=>{},onOpenObject(){}})))};mount();
const input=()=>host.querySelector('textarea[aria-label="Creative request"]');
const selectedProject=()=>host.querySelector('[data-testid="creative-project-row"][aria-expanded=true]')?.getAttribute('aria-label');
const pick=async id=>{await click(button('Project '+id,host));await wait(()=>selectedProject()==='Project '+id&&!host.inert,'select parent '+id);await paint();await paint()};
const pickSession=async id=>{await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="session-'+id+'"]'));await paint();await paint();check(host.querySelector('.creative-composer').dataset.sessionId==='session-'+id,'Repeated click keeps the same actual session')};
const hasReference=()=>host.querySelector('.creative-context-chips')?.textContent.includes(reference.label);
runRendererAudit(async()=>{
 await wait(()=>input()&&selectedProject()==='Project A','initial selected parent');await paint();await paint();
 check(input().value==='Persisted draft before mount'&&hasReference(),'Initial persisted draft/context hydrated');
 await pickSession('A');await pickSession('A');check(input().value==='Persisted draft before mount'&&hasReference(),'Same selected session erased clean persisted draft/context');
 check(saves.length===0,'Same clean identity click must not write a draft');
 await value(input(),'Dirty selected session draft');const dirtySaves=saves.length;await pickSession('A');await pickSession('A');
 check(input().value==='Dirty selected session draft'&&hasReference(),'Same selected session erased dirty draft/context');check(saves.length===dirtySaves,'Same selection must not force a leave-save');
 await wait(()=>state.sessions[0].value.draft==='Dirty selected session draft','same-session draft remains eligible for autosave',5000);check(JSON.stringify(state.sessions[0].value.draftContext)===JSON.stringify([reference]),'Exact reference identity/revision persisted');
 root.unmount();mount();await wait(()=>input()?.value==='Dirty selected session draft'&&hasReference(),'remount restores actual saved draft/context');await paint();await paint();
 await pickSession('A');await pickSession('A');check(input().value==='Dirty selected session draft'&&hasReference(),'Same selected session after remount erased saved draft/context');
 await value(input(),'Remounted dirty draft before leave');await pickSession('A');await pick('B');
 check(state.sessions[0].value.draft==='Remounted dirty draft before leave'&&JSON.stringify(state.sessions[0].value.draftContext)===JSON.stringify([reference]),'After remount leave barrier persists exact same-session dirty draft/context');
 await pick('A');await wait(()=>input().value==='Remounted dirty draft before leave'&&hasReference(),'return to remounted draft/context');
 await auditBridge().capture('same-session-persisted-dirty-remounted-references');
 await pick('A');await pick('A');await value(input(),'Repeated parent autosave');
 await wait(()=>state.sessions[0].value.draft==='Repeated parent autosave','same-parent identity survives debounced autosave',5000);
 check(saves.at(-1).sessionId==='session-A','Autosave belongs to actual primary A');
 await pick('A');await wait(()=>input().value==='Repeated parent autosave','reselect restores persisted draft');
 heldSend=new Promise(resolve=>{releaseSend=resolve});await value(input(),'Repeated parent send');await click(button('Send',host));
 await wait(()=>sends.length===1,'send held before acknowledgement');await pickSession('A');await pickSession('A');
 releaseSend();heldSend=undefined;
 await wait(()=>sends.length===1&&state.sessions[0].value.messages.some(message=>message.text==='Repeated parent send')&&!input().value,'same-parent send saves then sends once',5000);
 check(sends[0].sessionId==='session-A','Send belongs to actual primary A');
 await pick('A');await value(input(),'Same-parent navigation draft');await pick('B');
 check(state.sessions[0].value.draft==='Same-parent navigation draft','Leave barrier persists actual A draft before switching');check(!state.sessions[1].value.draft,'A draft does not leak into B');
 await pick('B');await pick('B');await value(input(),'Repeated second parent autosave');
 await wait(()=>state.sessions[1].value.draft==='Repeated second parent autosave','second same-parent autosave',5000);
 await pick('A');await wait(()=>input().value==='Same-parent navigation draft','return restores original primary draft');
 check(sends.length===1,'Selection and leave never duplicate a send');check(!errors.length,'Regression raised an unexpected UI error: '+errors.join(','));
 await auditBridge().capture('same-parent-primary-autosave-send-and-leave');root.unmount();
 return{sameSessionCleanDraft:true,sameSessionDirtyDraft:true,sameSessionRemountDraft:true,sameSessionReferenceIdentity:true,sameSessionNoForcedSave:true,sameSessionPendingSendAcknowledgement:true,sameParentAutosave:true,sameParentDraftRestore:true,sameParentSendOnce:true,leaveBarrierPersistsPrimary:true,secondParentAutosave:true,crossParentDraftOwnership:true,saveSessionIds:saves.map(row=>row.sessionId),sendSessionIds:sends.map(row=>row.sessionId),evidence:'Production React component and workspace leave barrier in isolated Electron with a CAS-enforcing API fixture; not packaged App, production Main/runtime or provider evidence'};
});`,
  })
  expect(result).toMatchObject({ sameSessionCleanDraft: true, sameSessionDirtyDraft: true, sameSessionRemountDraft: true, sameSessionReferenceIdentity: true, sameSessionNoForcedSave: true, sameSessionPendingSendAcknowledgement: true, sameParentAutosave: true, sameParentDraftRestore: true, sameParentSendOnce: true, leaveBarrierPersistsPrimary: true, secondParentAutosave: true, crossParentDraftOwnership: true })
}, 45_000)
