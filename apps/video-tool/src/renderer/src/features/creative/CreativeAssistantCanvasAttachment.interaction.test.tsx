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
