import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('persists reference-only edits made through Add while an older Workspace autosave is pending', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-reference-persistence', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 1280, height: 820, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-09T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const first={kind:'extension',id:'extension-one',label:'First helper',revision:3,version:'commit-one',contentHash:'a'.repeat(64)};
const second={kind:'extension',id:'extension-two',label:'Second helper',revision:7,version:'commit-two',contentHash:'b'.repeat(64)};
const background={kind:'extension',id:'extension-background',label:'Background helper',revision:9,version:'commit-background',contentHash:'c'.repeat(64)};
const project={...base,kind:'project',id:'P',value:{title:'Creative project',creationMode:'mixed',brief:'',lifecycle:'active'}};
const makeSession=(id,draft,context)=>({...base,kind:'session',id,projectId:'P',value:{title:'Chat '+id,workspaceId:'workspace-'+id,role:'primary',draft,draftContext:context,messages:[]}});
const state={projects:[project],sessions:[makeSession('A','Keep the human body',[]),makeSession('B','Background human body',[background])],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const calls=[],saveCalls=[],commits=[],errors=[];
let releaseOldSave;const oldSave=new Promise(resolve=>{releaseOldSave=resolve});
const api={creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'fixture-model',label:'Local model fixture',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'fixture-model',label:'Local model fixture',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 if(request.type==='nativeContinuations'){check(request.projectId==='P'&&['A','B'].includes(request.sessionId),'Read-only follow-up projection never changes the reference-edit owner');return{result:[]};}
 if(request.type==='reviewLocations'){check(request.projectId==='P'&&['A','B'].includes(request.sessionId),'Review provenance read remains in the displayed project and conversation');return{result:{items:[]}};}
 if(request.type==='effectGates'||request.type==='toolApprovals')return{result:[]};
 if(request.type==='inputReferences')return{result:[first,second,background]};
 if(request.type==='saveSessionDraft'){
  const captured=structuredClone(request);saveCalls.push(captured);
  if(saveCalls.length===1)await oldSave;
  const session=state.sessions.find(row=>row.id===captured.sessionId);
  check(session.revision===captured.expectedRevision,'Each autosave must use the current session CAS revision');
  session.revision++;session.value.draft=captured.draft;session.value.draftContext=structuredClone(captured.context??[]);
  commits.push({sessionId:session.id,revision:session.revision,draft:session.value.draft,context:structuredClone(session.value.draftContext)});
  return{result:{sessionId:session.id,revision:session.revision}};
 }
 throw Error('Unexpected reference persistence request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','P');sessionStorage.setItem('creative-session','A');
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';document.body.append(host);
let root=createRoot(host);
const render=()=>flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));
const composer=()=>host.querySelector('.creative-composer'),input=()=>host.querySelector('textarea[aria-label="Creative request"]');
const chipLabels=()=>[...composer().querySelectorAll('.creative-input-reference-remove')].map(row=>row.getAttribute('aria-label'));
const same=(actual,expected)=>Object.keys(actual).length===Object.keys(expected).length&&Object.entries(expected).every(([key,value])=>actual[key]===value);
const choose=async id=>{
 await click(button('Add',host));
 const reference=await wait(()=>document.querySelector('.creative-add-menu__list[aria-busy="false"] [data-reference-id="'+id+'"]'),'Add loads actual available reference '+id);
 await click(reference);await wait(()=>!document.querySelector('.creative-add-menu__panel'),'Add closes after selection');
};
const pick=async id=>{
 await click(host.querySelector('[data-testid="creative-session-row"][data-session-id="'+id+'"]'));
 await wait(()=>composer()?.dataset.sessionId===id,'select session '+id);await paint();await paint();
};
runRendererAudit(async()=>{
 render();await wait(()=>composer()?.dataset.sessionId==='A'&&input()?.value==='Keep the human body','A persisted draft hydrated');await paint();await paint();
 await choose(first.id);await wait(()=>saveCalls.length===1,'first debounced save begins with one reference');
 check(commits.length===0&&saveCalls[0].context.length===1&&same(saveCalls[0].context[0],first),'Old IPC must retain its exact original reference before acknowledgement');
 await choose(second.id);await click(button('Remove reference: First helper',composer()));
 check(input().value==='Keep the human body'&&chipLabels().length===1&&chipLabels()[0]==='Remove reference: Second helper','Reference-only changes preserve body and replace the intended chip');
 check(composer().querySelectorAll('.creative-input-reference-open').length===1&&button('Preview reference: Second helper',composer()),'The retained reference has its own preview control, separate from removal');
 releaseOldSave();
 await wait(()=>commits.length===2,'later reference-only edits autosave after the delayed old save',8000);
 check(saveCalls.length===2&&commits[0].context.length===1&&same(commits[0].context[0],first),'Old acknowledgement commits only its captured reference once');
 check(saveCalls[1].expectedRevision===saveCalls[0].expectedRevision+1&&saveCalls[1].operationId!==saveCalls[0].operationId,'New reference payload receives refreshed CAS and its own operation identity');
 check(commits[1].sessionId==='A'&&commits[1].draft==='Keep the human body'&&commits[1].context.length===1&&same(commits[1].context[0],second),'Follow-up autosave must persist the exact final ID, revision, version and hash');
 check(state.sessions[1].revision===1&&state.sessions[1].value.draft==='Background human body'&&same(state.sessions[1].value.draftContext[0],background),'A reference autosave never mutates B');
 await pick('B');check(input().value==='Background human body'&&chipLabels()[0]==='Remove reference: Background helper','B restores its own saved draft/reference');
 await pick('A');check(input().value==='Keep the human body'&&chipLabels().length===1&&chipLabels()[0]==='Remove reference: Second helper','Switching back restores the final reference from session value');
 await auditBridge().capture('latest-reference-restored-after-session-switch');
 flushSync(()=>root.unmount());root=createRoot(host);render();
 await wait(()=>composer()?.dataset.sessionId==='A'&&input()?.value==='Keep the human body'&&chipLabels()[0]==='Remove reference: Second helper','remounted Workspace hydrates exact persisted reference');await paint();await paint();
 check(state.sessions[0].value.draftContext.length===1&&same(state.sessions[0].value.draftContext[0],second),'Restart projection retains the complete reference DTO');
 check(saveCalls.length===2&&!calls.some(request=>!['snapshot','readiness','conversationEvents','nativeContinuations','reviewLocations','effectGates','toolApprovals','inputReferences','saveSessionDraft'].includes(request.type)),'Reference editing performs no send, runtime installation, model change or unrelated mutation');
 check(errors.length===0&&!host.querySelector('.creative-error'),'Reference persistence leaves no hidden or displayed error');
 await auditBridge().capture('persisted-reference-restored-after-remount');flushSync(()=>root.unmount());
 return{delayedOldAutosave:true,referenceOnlyAdditionAndRemoval:true,exactReferenceIdentityPersisted:true,unchangedBody:true,refreshedCas:true,sessionIsolation:true,restoredAfterRemount:true,noSubmission:true,evidence:'Actual production Workspace and Add React UI in isolated Electron, with a delayed public-API storage fixture; remount proves persisted projection, not production Main or OS restart'};
});`,
  })
  expect(result).toMatchObject({ delayedOldAutosave: true, referenceOnlyAdditionAndRemoval: true, exactReferenceIdentityPersisted: true, unchangedBody: true, refreshedCas: true, sessionIsolation: true, restoredAfterRemount: true, noSubmission: true })
}, 75_000)
