import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('continues a completed answer loaded from the durable history page', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-paged-continuation', width: 1100, height: 800, graphics: 'warp', timeoutMs: 25_000,
    module: `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { CreativeAssistantWorkspace } from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import { assertAudit as check, auditButton as button, clickAudit as click, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-22T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at};
const project={...base,id:'p',kind:'project',value:{title:'Project',creationMode:'mixed',brief:'',lifecycle:'active'}};
const recent={id:'recent',role:'user',turnId:'recent-turn',text:'Recent message',createdAt:at};
const old={id:'old-answer',role:'assistant',status:'completed',turnId:'old-turn',text:'Earlier durable answer',createdAt:'2026-11-21T23:59:00Z'};
const session={...base,id:'s',kind:'session',projectId:'p',value:{title:'Chat',role:'primary',workspaceId:'ws',draft:'',draftContext:[],messages:[recent],messageCount:2}};
const snapshot={projects:[project],sessions:[session],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const status={runtime:{state:'ready'},model:{state:'ready'},run:{state:'idle'},canSubmit:true,blockers:[],models:[],queue:[]};
const continuation=[];
const api={creative:async req=>{
  if(req.type==='snapshot')return {snapshot:structuredClone(snapshot)};
  if(req.type==='readiness')return {result:status};
  if(req.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
  if(req.type==='reviewLocations')return {result:{items:[]}};
  if(req.type==='sessionMessages'){
    check(req.sessionId==='s'&&req.beforeId==='recent','Page uses selected conversation and visible message boundary');
    return {result:{items:[old]}};
  }
  if(req.type==='continueAnswer'){continuation.push(req);return {result:{accepted:true,operationId:req.operationId}};}
  return {result:[]};
}};
sessionStorage.setItem('creative-project','p');sessionStorage.setItem('creative-session','s');
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';
host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';const root=createRoot(host);
root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],reanswerEnabled:true,onOpenTask:async()=>{},onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}}));
runRendererAudit(async()=>{
  const older=await wait(()=>Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Load earlier messages'),'earlier page available');
  check(!host.querySelector('[data-message-id="old-answer"]'),'The earlier answer is not in the initial snapshot');
  await click(older);
  const row=await wait(()=>host.querySelector('[data-message-id="old-answer"]'),'older assistant answer appended');
  await click(button('Continue writing',row));
  await wait(()=>continuation.length===1,'one continuation submitted');
  check(continuation[0].sessionId==='s'&&continuation[0].sourceAnswerId==='old-answer','Continue targets the exact old durable answer');
  root.unmount();return {calls:continuation.length,sourceAnswerId:continuation[0].sourceAnswerId};
});`,
  })
  expect(result).toMatchObject({ calls: 1, sourceAnswerId: 'old-answer' })
}, 35_000)
