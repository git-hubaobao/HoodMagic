import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('offers explicit blocker destinations and cancellation while keeping deletion blocked until Main reports a settled render', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'animation-deletion-blocker-actions', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 800, height: 768, graphics: 'warp', timeoutMs: 40_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {AnimationCatalog} from '/src/renderer/src/features/animation/AnimationCatalog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/animation/animation.css';
const item={id:'source-animation',title:'Protected source',revision:7,width:640,height:360,fps:30,frameCount:90,updatedAt:'2026-11-09T00:00:00Z',projectIds:['project-a']},destinations=[],opened=[],cancellations=[],mutations=[];
let language='en',renderActive=true,otherBlockers=true,revision=7,reads=0,failCancel=false;
const blockers=()=>[...(renderActive?[{code:'animation_render_unreviewed',kind:'render',id:'render-exact',detail:'Rendering',target:{kind:'animation',id:item.id}}]:[]),...(otherBlockers?[
{code:'animation_operation_unreviewed',kind:'operation',id:'unknown-exact',detail:'Unknown write',target:{kind:'assistant',projectId:'project-a',sessionId:'session-a'}},
{code:'animation_source_referenced',kind:'creative_document',id:'document-exact',detail:'Editable reference',target:{kind:'assistant',projectId:'project-a',sessionId:'session-a',documentId:'document-exact'}},
{code:'animation_source_referenced',kind:'storyboard_cells',id:'cell-exact',detail:'Editable reference',target:{kind:'storyboard',id:'book-exact',rowId:'row-exact'}},
{code:'animation_source_referenced',kind:'director_scenes',id:'scene-exact',detail:'Editable reference',target:{kind:'director',id:'scene-exact'}},
{code:'animation_manual_lease_active',kind:'editor',id:'human-editor',detail:'Manual edit',target:{kind:'animation',id:item.id}},
{code:'animation_project_reference',kind:'project',id:'project-a',detail:'Explicit association'}]:[])];
const api={listCatalog:async()=>({items:[{...item,revision}],total:1}),deletionImpact:async()=>{reads++;return{animationId:item.id,title:item.title,revision,canTrash:!renderActive&&!otherBlockers,canPurge:false,blockers:blockers(),projectLinks:[],retainedRenders:[],retainedContentIds:[],versionCount:revision,impactFingerprint:'a'.repeat(64)}},cancel:async id=>{cancellations.push(id);if(failCancel)throw Error('animation_cancel_unconfirmed');return{id,animationId:item.id,state:'rendering'}},trash:async request=>{mutations.push(request);return{...item,deletedAt:'now'}},setProjects:async()=>{throw Error('Navigation must not change associations')},render:async()=>{throw Error('No automatic render')},save:async()=>{throw Error('No automatic save')}};
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='height:100vh;width:100vw;min-width:0';const root=createRoot(host);
const render=()=>flushSync(()=>root.render(h(AnimationCatalog,{api,language,projects:[{id:'project-a',title:'Original project',lifecycle:'active'}],onOpen:async id=>opened.push(id),onResolveBlocker:async target=>destinations.push(target)})));
const modal=()=>document.querySelector('.animation-catalog-dialog');
async function open(){await wait(()=>host.querySelector('[data-animation-id="source-animation"]'),'source card');await click(host.querySelector('.animation-project-menu button'));await click([...document.querySelectorAll('[role=menuitem]')].find(node=>node.textContent===(language==='zh'?'移入回收站':'Move to trash')));await wait(()=>modal()?.querySelector('.animation-deletion-blockers'),'blocked dialog')}
async function close(){await click(button(language==='zh'?'取消':'Cancel',modal()));await wait(()=>!modal(),'dialog closed')}
runRendererAudit(async()=>{
 render();await open();check(button('Move to trash',modal()).disabled,'Unknown writes and renders block deletion');check(cancellations.length===0&&destinations.length===0&&mutations.length===0,'Opening impact has no write or navigation side effect');
 await click(button('Cancel or review render',modal()));await wait(()=>button('Waiting for render to settle',modal()).disabled,'cancel pending state');check(cancellations.join()==='render-exact'&&button('Move to trash',modal()).disabled,'Cancellation requests the exact render and does not optimistically permit deletion');check(modal().textContent.includes('Deletion stays blocked'),'Pending cancellation explains real terminal requirement');
 renderActive=false;revision=8;await click(button('Recheck deletion impact',modal()));await wait(()=>!modal().textContent.includes('render-exact'),'Main terminal read removes render blocker');check(button('Move to trash',modal()).disabled,'Other native references still block deletion');
 const expected=[['Open related conversation',{kind:'assistant',projectId:'project-a',sessionId:'session-a'}],['Locate project document',{kind:'assistant',projectId:'project-a',sessionId:'session-a',documentId:'document-exact'}],['Locate storyboard cell',{kind:'storyboard',id:'book-exact',rowId:'row-exact'}],['Open director scene',{kind:'director',id:'scene-exact'}]];
 for(const [label,target]of expected){await click(button(label,modal()));await wait(()=>!modal(),'destination accepted');check(JSON.stringify(destinations.at(-1))===JSON.stringify(target),'Exact Main destination '+label);await open()}
 await click(button('Open animation',modal()));await wait(()=>!modal(),'editor destination accepted');check(opened.join()==='source-animation','Manual editor route keeps exact source');await open();await click(button('Manage project associations',modal()));await wait(()=>modal()?.querySelector('fieldset'),'association editor opened');check(mutations.length===0,'Managing associations is a separate explicit form');await close();
 for(const lang of ['zh','en'])for(const theme of ['dark','light']){language=lang;document.documentElement.dataset.theme=theme;render();await open();await paint();check(modal().scrollWidth<=modal().clientWidth+1,'Blocker controls wrap within narrow dialog');check([...modal().querySelectorAll('.animation-deletion-blockers button')].every(node=>node.textContent.trim()),'All blocker actions have accessible text');await auditBridge().capture('blockers-'+lang+'-'+theme);await close()}
 language='en';render();renderActive=true;failCancel=true;await open();await click(button('Cancel or review render',modal()));await wait(()=>modal().querySelector('[role=alert]'),'cancel failure shown');check(button('Move to trash',modal()).disabled,'Failed cancellation retains Main blocker');check(mutations.length===0,'Unknown work was never retried, resumed, saved or deleted');
 failCancel=false;renderActive=false;otherBlockers=false;revision=9;await click(button('Recheck deletion impact',modal()));await wait(()=>!button('Move to trash',modal()).disabled,'only fresh clear impact permits trash');await click(button('Move to trash',modal()));await wait(()=>mutations.length===1,'explicit trash accepted');check(mutations[0].expectedRevision===9,'Deletion uses rechecked Main revision');
 root.unmount();return{explicitDestinations:destinations,cancellations,readCount:reads,trash:mutations[0],layouts:4,noUnknownReplay:true,classification:'Production Renderer controls, real Electron DOM and screenshot rendering; public animation API fixture, no production Main/runtime or paid provider'};
});`,
  })
  expect(result).toMatchObject({ layouts: 4, noUnknownReplay: true, trash: { animationId: 'source-animation', expectedRevision: 9 } })
}, 60_000)

it('opens the original assistant conversation and exact referenced document without consuming or replaying its unknown write', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'animation-blocker-assistant-location', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 1280, height: 820, graphics: 'warp', timeoutMs: 30_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-09T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at},reads=[],writes=[],calls=[];let consumed=0;
const project={...base,id:'project-a',kind:'project',value:{title:'Original project',brief:'',creationMode:'mixed',lifecycle:'active'}},session=id=>({...base,id,kind:'session',projectId:'project-a',value:{title:id,workspaceId:'workspace-a',role:'primary',draft:'Original unsent draft '+id,messages:[]}}),sessions=[session('session-other'),session('session-a')];
const documents=Array.from({length:105},(_,index)=>({...base,kind:'document',projectId:'project-a',id:index===104?'document-exact':'document-'+index,value:{title:index===104?'Exact source reference':'Earlier document '+index,text:'Preserved source reference '+index,animationId:'protected-animation'}}));
const snapshot={projects:[project],sessions,tasks:[],documents,work:[],links:[],events:[],lastSequence:0};
const gate={...base,id:'unknown-gate',kind:'operation',projectId:'project-a',value:{kind:'effect_reconciliation_gate',level:'session',targetId:'session-a',active:true,unknownEffects:[{operationId:'original-unknown',tool:'animation_save'}]}};
const untouched=JSON.stringify({snapshot,gate});
const readTypes=new Set(['recentProjectFolders','snapshot','effectGates','toolApprovals','conversationEvents','readiness','nativeContinuations','reviewLocations','inspectCanvasOriginal']);
const api={
 animation:{listCatalog:async request=>{calls.push({type:'animation.listCatalog',query:structuredClone(request)});reads.push('animation.listCatalog');return{items:[],total:0}}},
 listStoryboardBooks:async request=>{calls.push({type:'listStoryboardBooks',query:structuredClone(request)});reads.push('listStoryboardBooks');return{items:[],total:0}},
 listDirectorScenes:async request=>{calls.push({type:'listDirectorScenes',query:structuredClone(request)});reads.push('listDirectorScenes');return{items:[],total:0}},
 creative:async request=>{
  calls.push(structuredClone(request));
  if(!readTypes.has(request.type)){writes.push(structuredClone(request));throw Error('Navigation cannot write '+request.type+'; '+JSON.stringify({reads,writes,calls}))}
  reads.push(request.type);
  if(request.type==='recentProjectFolders')return{result:[]};
  if(request.type==='inspectCanvasOriginal'){check(request.projectId==='project-a'&&request.sessionId==='session-a','Original inspection stays in the located session');return{result:[]}}
  if(request.type==='snapshot')return{snapshot:structuredClone(snapshot)};
  if(request.type==='reviewLocations'){check(request.projectId==='project-a'&&request.sessionId==='session-a','Original unknown gate provenance remains scoped');return{result:{items:[{id:gate.id,kind:'gate',turnId:'unlocated:'+gate.id,pending:true}]}};}
  if(request.type==='effectGates')return{result:[gate]};
  if(request.type==='toolApprovals'){check(request.projectId==='project-a'&&request.sessionId==='session-a'&&request.includeResolved===true,'Review status read keeps the exact original conversation');return{result:[]}};
  if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
  if(request.type==='nativeContinuations'){check(request.projectId==='project-a'&&request.sessionId==='session-a','Follow-up status read keeps the exact located original conversation');return{result:[]}};
  if(request.type==='readiness')return{result:{runtime:{state:'ready'},models:[],model:{state:'ready'},canSubmit:false,blockers:[],run:{state:'reconciliation_required'},queue:[]}};
 }
};
sessionStorage.setItem('creative-project','unrelated-project');sessionStorage.setItem('creative-session','unrelated-session');localStorage.clear();const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';const root=createRoot(host);
runRendererAudit(async()=>{flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],initialLocation:{projectId:'project-a',sessionId:'session-a',documentId:'document-exact'},onLocationConsumed:()=>consumed++,onOpenTask:async()=>{},onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}})));
 await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId==='session-a','original session selected');await wait(()=>host.querySelector('[data-document-id="document-exact"]'),'document beyond default page revealed');await wait(()=>document.activeElement?.dataset.documentId==='document-exact','exact document focused');await wait(()=>host.querySelector('.creative-reconciliation'),'original unknown gate displayed');
 check(host.querySelector('textarea[aria-label="Creative request"]').value==='Original unsent draft session-a','Original draft survives precise navigation');check(document.activeElement?.closest('[data-context-kind="materials"][role="dialog"]'),'Referenced document opens materials');check(writes.length===0,'Opening original conversation never resolves, resumes, sends or retries; '+JSON.stringify({reads,writes,calls}));check(JSON.stringify({snapshot,gate})===untouched,'Navigation preserves the exact original snapshot and unknown gate');check(host.querySelector('.creative-reconciliation-item[data-gate-id="unknown-gate"][data-gate-revision="1"]'),'The exact unreleased original gate remains visible');check(consumed===1,'Navigation request consumed exactly once');await auditBridge().capture('exact-document-and-unknown-conversation');root.unmount();return{sessionId:'session-a',documentId:'document-exact',originalDraftPreserved:true,noUnknownReplay:true,consumed,reads,writes,calls,unknownGatePreserved:true,classification:'Production assistant Renderer with public snapshot/readiness/gate fixtures, not Main/runtime or paid provider'};
});`,
  })
  expect(result).toMatchObject({ originalDraftPreserved: true, noUnknownReplay: true, unknownGatePreserved: true, writes: [], consumed: 1 })
}, 45_000)
