import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('opens exact tool roots, ignores late cross-chat lookups, and restores the selected draft on a cold mount', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-session-tool-roots', evidenceDirectory: 'creative-assistant-ux-2026-11-09', graphics: 'software', width: 1280, height: 820,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {assertAudit as check,auditBridge,auditButton as button,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const base={revision:1,createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z'};
const project={...base,id:'P',value:{title:'Project One',brief:'Private brief',lifecycle:'active',creationMode:'mixed'}};
const sessions=['A','B'].map(id=>({...base,id,projectId:'P',value:{title:'Chat '+id,role:'primary',draft:'Draft '+id,messages:[],workspaceId:'workspace'}}));
const row=id=>({kind:'canvas',id,title:id==='first'?'First Canvas':'Second Canvas',operationId:'op-'+id,receiptId:'receipt-'+id,target:{kind:'workflow',id}});
let rows=[row('first'),row('second')], release, hold=false;
const opened=[];
const api={onCreativeConversation:()=>()=>{},creative:async request=>{
 if(request.type==='snapshot')return {snapshot:{projects:[project],sessions,documents:[],tasks:[],links:[],work:[],events:[],lastSequence:0}};
 if(request.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
 if(request.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='sessionTools')return {result:request.sessionId==='A' ? structuredClone(rows) : []};
 if(request.type==='sessionToolTarget'){
  if(hold){await new Promise(resolve=>release=resolve);hold=false;}
  return {result:request.sessionId==='A'?(rows.find(row=>row.id===request.id)?.target??null):null};
 }
 return {result:[]};
}};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='width:100vw;height:100vh;display:flex';
const mount=()=>{const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject:(kind,id,projectId,target)=>opened.push([kind,id,projectId,target.id])})));return root};
const scope=()=>host.querySelector('[data-testid=creative-assistant]').dataset.sessionId;
const panel=()=>host.querySelector('[data-context-kind=tools]');
const trigger=()=>button('Task panel',host);
const chat=id=>host.querySelector('[data-testid=creative-session-row][data-session-id='+id+']');
runRendererAudit(async()=>{
 localStorage.clear();sessionStorage.clear();let root=mount();await auditBridge().viewport({width:1280,height:820,zoom:1});await paint();await wait(()=>scope()==='A'&&trigger(),'chat A ready');
 check(!panel()&&![...host.querySelectorAll('.creative-header button')].some(b=>/Materials|View results/.test(b.textContent+' '+b.getAttribute('aria-label'))),'Only Task panel, closed by default');
 await click(trigger());await wait(()=>panel()?.querySelectorAll('li').length===2,'two exact rows');
 check(panel().getAttribute('role')!=='dialog'&&!panel().textContent.includes('Private brief'),'Wide panel is docked and contains no brief');
 await auditBridge().capture('task-panel-wide-two-works');
 await click(panel().querySelector('[data-object-id=second]'));await wait(()=>opened.length===1,'exact native route');
 check(JSON.stringify(opened[0])===JSON.stringify(['workflow','second','P','second']),'Second canvas opens its own native identity');
 hold=true;await click(panel().querySelector('[data-object-id=first]'));await wait(()=>release,'held A click');
 await click(chat('B'));await wait(()=>scope()==='B'&&!panel().querySelector('[data-object-id=first]'),'B clears A rows');
 release();await paint();check(opened.length===1,'A late acknowledgement cannot navigate from B');
 const close=panel().querySelector('button');close.focus();flushSync(()=>close.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));await paint();await wait(()=>!panel(),'Escape closes docked panel');check(document.activeElement===trigger(),'Focus returned to Task panel opener');
 flushSync(()=>root.unmount());sessionStorage.clear();root=mount();await wait(()=>scope()==='B'&&host.querySelector('textarea')?.value==='Draft B','cold mount restores B and its Main draft');
 await click(chat('A'));await wait(()=>scope()==='A'&&host.querySelector('textarea')?.value==='Draft A','other chat keeps its own draft');
 await click(trigger());await wait(()=>panel()?.querySelector('[data-object-id=second]'),'A operations reconstructed');
 rows=[row('first')];await click(panel().querySelector('[data-object-id=second]'));await wait(()=>!panel().querySelector('[data-object-id=second]')&&panel().querySelector('[role=status]'),'stale exact target removed in place');
 check(opened.length===1,'Unavailable target never redirects to the remaining canvas');
 flushSync(()=>root.unmount());return {wideDock:true,exactSecond:true,crossSession:true,coldDraft:true,staleTargetRemoved:true,focusReturned:true};
});`,
  })
  expect(result).toEqual({ wideDock: true, exactSecond: true, crossSession: true, coldDraft: true, staleTargetRemoved: true, focusReturned: true })
}, 60_000)
