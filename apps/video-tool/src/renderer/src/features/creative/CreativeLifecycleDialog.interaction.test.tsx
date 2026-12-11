import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps lifecycle management separate, gates read-only history, and reconciles only the original deletion', async () => {
  const { result } = await runElectronRendererAudit<{ checks: string[] }>({
    label: 'creative-lifecycle-overlays', width: 1140, height: 800,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as fill,escapeAudit as escape,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
const at='2026-12-10T03:00:00Z',base={revision:1,createdAt:at,updatedAt:at};
const project=(id,title,lifecycle)=>({...base,id,kind:'project',value:{title,lifecycle,creationMode:'mixed',brief:''}});
const session=(id,projectId,lifecycle='active')=>({...base,id,kind:'session',projectId,value:{title:'Chat '+id,role:'primary',lifecycle,workspaceId:'ws-'+id,draft:'',messages:[{id:'msg-'+id,role:'user',text:'History '+id,createdAt:at}]}});
const state={projects:[project('A','Twins','active'),project('B','Twins','archived'),project('T','Recycled project','trashed'),project('D','Delete fixture','trashed'),...Array.from({length:30},(_,i)=>project('E'+i,'Extra '+i,'active'))],sessions:[session('a','A'),session('a2','A'),session('ar','A','archived'),session('br','B','archived'),session('bp','B'),session('tr','T','archived')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
let snapshotError=false,saveFailure=false,dropReceipt=true,refreshAfterDeleteFails=false,blockProject=true,staleProject=false,conflictProject=true,releaseProject;
const requests=[],checks=[];
const api={creative:async req=>{
 requests.push(structuredClone(req));
 const s=state.sessions.find(item=>item.id===req.sessionId),p=state.projects.find(item=>item.id===req.projectId);
 if(req.type==='snapshot'){if(snapshotError||refreshAfterDeleteFails)throw 'Fixture failed to refresh';return {snapshot:structuredClone(state)}}
 if(req.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
 if(req.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'ready'},models:[],run:{state:'idle'},queue:[],canSubmit:true,blockers:[]}};
 if(req.type==='saveSessionDraft'){if(saveFailure)throw 'Fixture save refused';check(s.revision===req.expectedRevision,'save revision matches');s.value.draft=req.draft;s.revision++;return {result:{}}}
 if(req.type==='updateSession'||req.type==='updateProject'){const row=s??p;check(row.revision===req.expectedRevision,'restore/archive pins exact revision');row.value.lifecycle=req.lifecycle;row.revision++;return {result:{}}}
 if(req.type==='sessionDeletionImpact')return{result:{projectId:req.projectId,sessionId:req.sessionId,sessionTitle:s.value.title,sessionRevision:s.revision,impactFingerprint:'reviewed',canDelete:true,counts:{messages:1,drafts:0},blockers:[],retainedObjects:[]}};
 if(req.type==='projectDeletionImpact')return {result:{projectId:req.projectId,projectRevision:p.revision+Number(staleProject),impactFingerprint:'project-impact',canDelete:!blockProject,blockers:[]}};
 if(req.type==='deleteProject'){
   check(req.projectId==='D'&&req.expectedProjectRevision===p.revision&&req.impactFingerprint==='project-impact'&&req.confirmation==='PERMANENTLY_DELETE_PROJECT','exact recycled project command');
   if(conflictProject){conflictProject=false;throw creativeBridgeError({code:'project_deletion_impact_conflict',messageEn:'Impact changed in Main',messageZh:'Main 检测到影响变化',scope:'input',retryable:false})}
   await new Promise(resolve=>{releaseProject=resolve});state.projects=state.projects.filter(item=>item.id!=='D');
   return {result:{projectId:req.projectId,operationId:req.operationId,deleted:true}};
 }
 if(req.type==='deleteSession'){
   check(req.projectId==='A'&&req.sessionId==='ar'&&req.confirmation==='PERMANENTLY_DELETE_SESSION'&&req.impactFingerprint==='reviewed','exact reviewed session deletion scope');
   if(dropReceipt){dropReceipt=false;state.sessions=state.sessions.filter(item=>item.id!==req.sessionId);throw 'Receipt lost'}
   const first=requests.find(item=>item.type==='deleteSession');check(JSON.stringify(first)===JSON.stringify(req),'reconciliation uses the original operation and impact');
   refreshAfterDeleteFails=true;return{result:{projectId:req.projectId,sessionId:req.sessionId,operationId:req.operationId,deleted:true}};
 }
 return{result:[]};
}};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex';
let root;const mount=()=>{root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onPublished:async()=>{},onOpenObject(){}})))};
const selected=()=>host.querySelector('[data-testid=creative-assistant]')?.dataset.sessionId, tree=()=>host.querySelector('.creative-tree-list'), query=()=>host.querySelector('input[aria-label="Search projects and chats"]'), input=()=>host.querySelector('.creative-composer textarea');
const list=()=>document.querySelector('.creative-lifecycle-dialog'), confirm=()=>document.querySelector('[role=alertdialog]'),archive=()=>button('Archived',host),trash=()=>button('Trash',host);
const row=id=>list()?.querySelector('[data-session-id="'+id+'"]'), clickNamed=(label,scope)=>click(button(label,scope));
localStorage.setItem('creative-project','A');localStorage.setItem('creative-session','ar');
runRendererAudit(async()=>{
 mount();await wait(()=>selected()==='a'&&input(),'cold selection skips archived session');checks.push('cold fallback');
 await fill(query(),'t');const initialSearch=query().value;tree().scrollTop=24;const initialScroll=tree().scrollTop;check(initialScroll>0,'fixture active tree actually scrolls');
 await click(archive());await wait(()=>row('ar')&&row('br')&&row('bp'),'archive grouped by actual ID');
 check([...list().querySelectorAll('section[data-project-id]')].map(item=>item.dataset.projectId).join(',')==='A,B','same-name projects are not merged');
 check(!row('tr')&&!row('a')&&tree().dataset.projectView==='active'&&selected()==='a'&&query().value===initialSearch&&tree().scrollTop===initialScroll,'archive does not change active tree');
 check(button('Restore chat',row('br')).disabled&&!row('bp').querySelector('.danger-button'),'archived project can show its primary history, but active children cannot be deleted');
 const archiveRect=list().getBoundingClientRect();check(archiveRect.width===580&&archiveRect.height===460,'fixed archive dimensions');
 const group=list().querySelector('[data-project-id=A]'), disclosure=group.querySelector('[aria-expanded]');
 check(group.querySelector('ul li')===row('ar')&&row('ar').getBoundingClientRect().left>disclosure.getBoundingClientRect().left,'chat is an indented child of project');
 await click(disclosure);await wait(()=>group.querySelector('ul').hidden,'project collapses');check(disclosure.getAttribute('aria-expanded')==='false','disclosure semantics match');
 await click(disclosure);await wait(()=>!group.querySelector('ul').hidden,'project expands');
 await escape();await wait(()=>!list()&&document.activeElement===archive(),'one Escape returns to sidebar opener');checks.push('fixed archive, hierarchy and focus');
 await click(trash());await wait(()=>list()?.querySelector('[data-project-id=T]'),'trash scope');check(list().querySelectorAll('[data-project-id]').length===2&&!list().textContent.includes('Twins'),'trash only lists recycled projects');
 check(list().getBoundingClientRect().height===archiveRect.height,'trash shares the fixed dimensions');
 const doomed=()=>list()?.querySelector('[data-project-id=D]');
 await clickNamed('Delete permanently',doomed());await wait(()=>list()?.querySelector('[role=alert]')?.textContent.includes('cannot be deleted'),'blocked preflight visible in list');
 check(doomed()&&!confirm()&&!requests.some(req=>req.type==='deleteProject'),'blocked preflight never writes');
 blockProject=false;staleProject=true;await clickNamed('Delete permanently',doomed());await wait(()=>list()?.querySelector('[role=alert]')?.textContent.includes('has changed'),'stale visible revision requires refresh');
 check(doomed()&&!requests.some(req=>req.type==='deleteProject'),'different revision never writes');
 staleProject=false;await clickNamed('Delete permanently',doomed());await wait(()=>list()?.querySelector('[role=alert]')?.textContent.includes('Impact changed in Main'),'definite Main refusal is shown');
 check(doomed().textContent.includes('Delete permanently')&&!doomed().textContent.includes('Check deletion'),'known refusal is not pinned as an unknown result');
 await clickNamed('Refresh list',list());await wait(()=>!list()?.querySelector('[role=alert]'),'refresh after refusal');
 await clickNamed('Delete permanently',doomed());await wait(()=>releaseProject,'one click directly submits to Main');
 check(new Set(requests.filter(req=>req.type==='deleteProject').map(req=>req.operationId)).size===2,'a new explicit click after definite refusal uses a new identity');
 check(doomed()&&!confirm()&&document.querySelectorAll('.modal-surface[role=dialog]').length===1,'no second confirmation and row waits for receipt');
 check(doomed().querySelector('.danger-button').disabled,'no duplicate request while waiting');releaseProject();
 await wait(()=>!doomed(),'recycled project removed after receipt');
 await clickNamed('Restore project',list());await wait(()=>list()?.textContent.includes('Trash is empty'),'restored project leaves trash');
 check(list().getBoundingClientRect().height===archiveRect.height,'empty list does not resize');await escape();checks.push('direct project deletion, stale/blocked checks and restore');
 snapshotError=true;await click(archive());await wait(()=>list()?.querySelector('[role=alert]'),'refresh failure');check(row('ar')&&row('br'),'refresh failure preserves last loaded rows');snapshotError=false;await clickNamed('Refresh list',list());await wait(()=>!list()?.querySelector('[role=alert]'),'refresh retry succeeds');
 await clickNamed('Restore project',list().querySelector('[data-project-id=B]'));await wait(()=>row('br')&&!row('bp')&&!button('Restore chat',row('br')).disabled,'parent recovery does not recover archived child');
 await clickNamed('Restore chat',row('br'));await wait(()=>!row('br'),'session restored');await escape();checks.push('refresh failure and separate restore');
 await fill(input(),'Keep this draft');saveFailure=true;await click(archive());await clickNamed('View chat',row('ar'));
 await wait(()=>list()?.querySelector('[role=alert]')?.textContent.includes('Fixture save refused'),'save barrier refusal stays in dialog');check(selected()==='a'&&input().value==='Keep this draft','failed history navigation preserves selection and draft');
 saveFailure=false;await clickNamed('View chat',row('ar'));await wait(()=>!list()&&selected()==='ar'&&!input(),'history opened via save barrier');
 check(host.textContent.includes('History ar')&&host.textContent.includes('Archived history')&&!host.inert&&state.sessions.find(item=>item.id==='a').value.draft==='Keep this draft','history is read-only, draft was saved, and workspace is not inert');checks.push('read only history with save barrier');
 await click(archive());await clickNamed('Delete permanently',row('ar'));
 await wait(()=>list()?.querySelector('[role=alert]')?.textContent.includes('No deletion receipt'),'unknown receipt shows failure in the list');check(!confirm()&&row('ar')&&selected()==='ar','single click writes; unknown result does not optimistically remove row');
 await escape();await wait(()=>!list(),'closed list while receipt is unknown');
 // Simulate a cold Renderer so reconciliation depends on the persisted original operation.
 root.unmount();mount();await wait(()=>selected()==='a','cold selection recovers');await click(archive());await wait(()=>list()?.textContent.includes('Deletion receipt pending'),'refresh retains missing row for reconciliation');
 await clickNamed('Check deletion',list());
 await wait(()=>!confirm()&&!row('ar')&&!list()?.textContent.includes('Deletion receipt pending')&&selected()==='a','receipt clears only deleted row and falls back');
 await wait(()=>document.activeElement?.matches('.creative-lifecycle-header h3'),'deleted row returns focus to list heading');
 await wait(()=>list().querySelector('[role=alert]'),'refresh fails after receipt');check(state.sessions.some(item=>item.id==='a2'),'confirmed receipt applies despite failed refresh and preserves sibling');await escape();checks.push('unknown receipt, exact retry, and confirmed cleanup');
 refreshAfterDeleteFails=false;
 const current=tree().querySelector('[data-testid=creative-session-branch][data-session-id=a] .action-menu-trigger');await click(current);await clickNamed('Archive chat',document.querySelector('[role=menu]'));
 await wait(()=>selected()==='a2'&&input(),'active archive falls back to next active primary');check(!tree().querySelector('[data-session-id=a]'),'archived current chat leaves active tree');checks.push('current archive fallback');
 await auditBridge().capture('creative-lifecycle-active-fallback');root.unmount();return{checks};
});`,
  })
  expect(result.checks).toHaveLength(7)
}, 90_000)
