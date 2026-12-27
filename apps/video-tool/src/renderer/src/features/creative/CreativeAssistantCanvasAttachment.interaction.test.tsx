import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('does not acknowledge a Canvas range until the actual conversation draft accepts it', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-canvas-attachment-admission', width: 1100, height: 800, graphics: 'warp', timeoutMs: 25000,
    module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CreativeAssistantWorkspace } from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import { CanvasAssistantMediaRange } from '/src/renderer/src/features/canvas/components/CanvasAssistantMediaRange.tsx';
import { assertAudit as check, auditButton as button, clickAudit as click, setAuditValue as value, nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-22T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at};
const project={...base,id:'p',kind:'project',value:{title:'Project',creationMode:'mixed',brief:'',lifecycle:'active'}};
const scope={projectId:'p',sessionId:'s'};
const existing=Array.from({length:49},(_,i)=>({kind:'object',id:'existing-'+i,objectKind:'project_document',revision:1,label:'Existing '+i,inputSupport:'tool_reference'}));
const session={...base,id:'s',kind:'session',projectId:'p',value:{title:'Chat',role:'primary',workspaceId:'ws',draft:'Keep this',draftContext:existing,messages:[]}};
const snapshot={projects:[project],sessions:[session],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const status={runtime:{state:'ready'},model:{state:'ready'},run:{state:'idle'},canSubmit:true,blockers:[],models:[],queue:[]};
const api={creative:async req=>{
  if(req.type==='snapshot')return {snapshot:structuredClone(snapshot)};
  if(req.type==='readiness')return {result:status};
  if(req.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
  if(req.type==='reviewLocations')return {result:{items:[]}};
  if(req.type==='inputReferences')return {result:[{kind:'extension',id:'unique-extra',label:'Extra extension',version:'v1',contentHash:'b'.repeat(64)}]};
  if(req.type==='saveSessionDraft'){check(req.context.length<=50,'Draft does not exceed cap');return {result:{sessionId:'s',revision:1}};}
  return {result:[]};
}};
const host=document.body.appendChild(document.createElement('main')),root=createRoot(host),hash='a'.repeat(64);
let adopt, visible=true;
const register=fn=>{adopt=fn};
const ref=(target,id)=>({kind:'canvas_selection',schemaVersion:1,id,...scope,workItemId:'wi',workflowId:'wf',sourceGraphRevision:2,nodeId:'node',target,label:id,inputSupport:'tool_reference'});
const render=()=>flushSync(()=>root.render(h('section',null,
  h(CreativeAssistantWorkspace,{api,language:'en',items:[],visible,presentation:'dock',onCanvasAttachmentHandlerChange:register,onOpenTask:async()=>{},onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}}),
  h(CanvasAssistantMediaRange,{language:'en',durationMs:10000,sourceHash:hash,mediaKind:'video',disabled:false,attach:async target=>adopt?.({scope,reference:ref(target,'range-'+target.endMs)})??false})
)));
runRendererAudit(async()=>{
  render();await wait(()=>host.querySelectorAll('.creative-context-chips [data-reference-id]').length===49||host.querySelector('.creative-context-chips')?.textContent.includes('Existing 48'),'hydrated original draft');await paint();
  const dialog=()=>document.querySelector('[role=dialog]');
  await click(button('Attach media range'));await click(button('Attach',dialog()));await paint();
  check(!dialog(),'The accepted 50th reference closes the range editor');
  check(host.querySelector('.creative-context-chips')?.textContent.includes('range-5000'),'The exact range is in the conversation draft');
  await click(button('Add',host));
  const extra=await wait(()=>document.querySelector('.creative-add-menu__panel [data-reference-id="unique-extra"]'),'Select a distinct menu reference');
  await click(extra);await paint();
  check(!host.querySelector('.creative-context-chips')?.textContent.includes('Extra extension'),'Direct menu cannot wedge the draft by attaching a 51st reference');
  check(host.textContent.includes('Remove an existing reference first.'),'Direct menu explains how to recover capacity');
  await click(button('Attach media range'));
  const [start,end]=dialog().querySelectorAll('input');
  await value(start,'1.25');await value(end,'2.75');
  await click(button('Attach',dialog()));await paint();
  check(dialog()?.querySelector('[role=alert]')&&start.value==='1.25'&&end.value==='2.75','Rejection at the draft owner keeps the typed range');
  check(!host.querySelector('.creative-context-chips')?.textContent.includes('range-2750'),'The denied range is not attached');
  check(adopt({scope:{projectId:'p',sessionId:'other'},reference:ref({type:'node'},'wrong')})===false,'Wrong conversation rejected');
  visible=false;render();check(adopt===undefined,'Hidden dock no longer exposes an attachment receiver');
  root.unmount();return {accepted:true,retained:true,directLimit:true,wrongScopeRejected:true,hiddenUnregistered:true};
});`,
  })
  expect(result).toMatchObject({ accepted: true, retained: true, directLimit: true, wrongScopeRejected: true, hiddenUnregistered: true })
}, 35_000)

it('opens the creator page once, merges the latest saved draft and never sends or queues a handoff', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'canvas-owner-draft', width: 1100, height: 800, timeoutMs: 25000,
    module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CreativeAssistantWorkspace } from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import { prepareCanvasAssistantHandoff } from '/src/renderer/src/features/canvasAgent/canvasAssistantHandoff.ts';
import { assertAudit as check, nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const base={revision:1,createdAt:'now',updatedAt:'now'}, projectId='P';
const project={...base,id:projectId,kind:'project',value:{title:'Project',creationMode:'mixed',brief:'',lifecycle:'active'}};
const session=id=>({...base,id,projectId,kind:'session',value:{title:id,role:'primary',workspaceId:'ws',draft:id,draftContext:[],messages:[]}});
const sibling=session('sibling'), owner=session('owner');
const task={...base,id:'task',projectId,kind:'task',value:{workspaceItemId:'board',sessionId:'owner',taskKind:'canvas',phase:'committed'}};
const state={projects:[project],sessions:[sibling,owner],tasks:[task],documents:[],links:[],work:[],events:[],lastSequence:0};
const calls=[],saves=[];
const api={creative:async req=>{
  calls.push(req.type);
  if(req.type==='snapshot')return {snapshot:structuredClone(state)};
  if(req.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'ready'},run:{state:'idle'},canSubmit:true,blockers:[],models:[],queue:[]}};
  if(req.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
  if(req.type==='reviewLocations')return {result:{items:[]}};
  if(req.type==='inputReferencePreview'){
    check(req.sessionId==='owner' && req.reference.id==='','Main signs for creator only');
    return {result:{state:'available',reference:{...req.reference,id:'issued-'+req.reference.nodeId,label:'Exact '+req.reference.nodeId}}};
  }
  if(req.type==='saveSessionDraft'){
    saves.push(req);
    check(req.sessionId==='owner'&&req.expectedRevision===owner.revision,'Only the latest creator draft can change');
    owner.revision++;owner.value.draft=req.draft;owner.value.draftContext=structuredClone(req.context);
    return {result:{sessionId:'owner',revision:owner.revision}};
  }
  return {result:[]};
}};
const source={api,projectId,sessionId:'private',task:{...task,value:{...task.value,sessionId:'private'}},
  references:['a','b'].map(nodeId=>({kind:'canvas_selection',schemaVersion:1,id:'old-'+nodeId,projectId,sessionId:'private',
    workItemId:'board',workflowId:'wf',sourceGraphRevision:3,nodeId,target:{type:'node'}}))};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';
let root=createRoot(host),consumed=0;
const render=(visible,initialLocation)=>flushSync(()=>root.render(h(CreativeAssistantWorkspace,{
  api,language:'en',presentation:'page',visible,initialLocation,onLocationConsumed:()=>{consumed++},
  onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}
})));
const input=()=>host.querySelector('textarea[aria-label="Creative request"]');
runRendererAudit(async()=>{
  localStorage.setItem('creative-project',projectId);localStorage.setItem('creative-session','sibling');
  render(true);await wait(()=>input()?.value==='sibling','sibling open');
  render(false);
  owner.revision++;owner.value.draft='Keep my latest text';
  const old={kind:'object',objectKind:'project_document',id:'old',label:'Keep this too',revision:1,inputSupport:'tool_reference'};
  owner.value.draftContext=[old];
  const location=await prepareCanvasAssistantHandoff(source,'owner',()=>true);
  render(false,location);await paint();
  check(!consumed&&!saves.length,'Hidden page cannot consume or send');
  render(true,location);
  await wait(()=>saves.length===1,'owner draft saved');
  check(input().value==='Keep my latest text'&&owner.value.draft===input().value,'Saved text retained');
  check(owner.value.draftContext.map(r=>r.id).join(',')==='old,issued-a,issued-b','Existing context plus the entire reissued batch');
  check(sibling.value.draft==='sibling'&&!sibling.value.draftContext.length,'Sibling unchanged');
  render(true,location);await paint();check(consumed===1,'Consumed once');
  render(true);await paint();
  flushSync(()=>root.unmount());root=createRoot(host);
  render(true,{...location});await wait(()=>consumed===2,'cold page with existing references');
  check(input().value===owner.value.draft&&host.querySelectorAll('.creative-input-reference-remove').length===3,'Cold mount deduplicates');
  render(false);task.value.sessionId='sibling';
  render(true,{...location});await wait(()=>consumed===3,'reassigned board rejected');
  check(host.textContent.includes('board conversation changed'),'No fallback to a sibling');
  await new Promise(resolve=>setTimeout(resolve,750));
  check(saves.length===1&&!calls.some(type=>['send','canvasWorker','queueInput'].includes(type)),'No automatic execution');
  root.unmount();return {consumed,saves:saves.length};
});`,
  })
  expect(result).toEqual({ consumed: 3, saves: 1 })
}, 35_000)
