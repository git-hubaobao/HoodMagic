import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('opens exact tool roots, ignores late cross-chat lookups, and restores the selected draft on a cold mount', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-session-tool-roots', evidenceDirectory: 'creative-assistant-ux-2026-11-09', graphics: 'warp-offscreen', width: 1280, height: 820,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {assertAudit as check,auditBridge,auditButton as button,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const base={revision:1,createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z'};
const project={...base,id:'P',value:{title:'Project One',brief:'Private brief',lifecycle:'active',creationMode:'mixed'}};
const sessions=['A','B'].map(id=>({...base,id,projectId:'P',value:{title:'Chat '+id,role:'primary',draft:'Draft '+id,messages:[],workspaceId:'workspace'}}));
sessions[0].value.messages=[{id:'input',turnId:'turn',role:'user',text:'Create an avatar',createdAt:base.createdAt,inputReferences:[{kind:'library_entry',id:'avatar-source',label:'Cat reference'}]}];
const row=id=>({kind:'canvas',id,title:id==='first'?'First Canvas':'Second Canvas',operationId:'op-'+id,receiptId:'receipt-'+id,target:{kind:'workflow',id}});
const photo={...row('cover'),kind:'photocraft',title:'Poster',target:{kind:'photocraft',id:'cover'}};
let rows=[row('first'),row('second'),photo], release, hold=false;
const opened=[];
const tasks=[{...base,id:'T',projectId:'P',value:{taskKind:'canvas',workspaceItemId:'first',sessionId:'A',phase:'committed',sortOrder:0}}];
const work=[{...base,id:'W',projectId:'P',value:{role:'canvas_production',sessionId:'A',objective:'Prepare a portrait',agentReply:'Saved the portrait draft',state:'running'}}];
const scopeA={projectId:'P',sessionId:'A',boardId:'first',workflowId:'flow',selectionRevision:1};
const receipts=['image','video'].map((kind,i)=>({...scopeA,operationId:'gen'+i,nodeId:'n'+i,kind,prompt:i?'Animate the portrait':'Cat avatar',modelLabel:'Local fixture',state:i?'running':'succeeded',progress:42,sourceNodeIds:[],outputRefs:[],diagnostics:[]}));

const api={onCreativeConversation:()=>()=>{},creative:async request=>{
 if(request.type==='snapshot')return {snapshot:{projects:[project],sessions,documents:[],tasks,links:[],work,events:[],lastSequence:0}};
 if(request.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
 if(request.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:request.sessionId==='A'?{state:'waiting_media',turnId:'turn'}:{state:'idle'},queue:[]}};
 if(request.type==='canvasIntent'){
  if(request.sessionId==='B')return {result:{projectId:'P',sessionId:'B',selectionRevision:0}};
  return {result:request.action==='selection'?{...scopeA,target:{boardId:'first',taskId:'T',taskRevision:1}}:{...scopeA,workflowRevision:1,receipts}};
 }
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
 await click(trigger());await wait(()=>panel()?.querySelectorAll('li').length===3,'three exact rows');
 check(panel().getAttribute('role')!=='dialog'&&!panel().textContent.includes('Private brief'),'Wide panel is docked and contains no brief');
 await wait(()=>['Canvas coordinator','Prepare a portrait','Running','Image · Cat avatar','Completed','Video ·','Generating 42%'].every(text=>panel().textContent.includes(text)),'main, worker and media receipts');
 check(panel().getBoundingClientRect().left>=host.querySelector('.creative-conversation').getBoundingClientRect().right-1,'right dock');
 check(JSON.stringify([...panel().querySelectorAll('h3')].map(h=>h.textContent))===JSON.stringify(['Tools used','Subagents','Sources (project assets)','Chat results']),'four task groups');
 check(panel().textContent.includes('Cat reference')&&!host.querySelector('.creative-messages [data-work-id]'),'reference and no duplicate work cards');
 const worker=panel().querySelector('[data-worker-id=W]');
 check(worker&&!worker.open,'worker collapsed');
 await document.fonts.ready;await paint();await paint();await new Promise(resolve=>setTimeout(resolve,250));
 await auditBridge().capture('task-panel-summary');
 await click(worker.querySelector('summary'));
 check(worker.open&&worker.innerText.includes('Prepare a portrait')&&worker.innerText.includes('Saved the portrait draft')&&button('Pause task',worker),'actual instruction, reply, controls');
 await document.fonts.ready;await paint();await paint();
 const activity=panel().querySelector('.creative-task-activity');
 check(activity.getBoundingClientRect().height>=60&&activity.scrollWidth<=activity.clientWidth,'visible activity without horizontal overflow');
 await auditBridge().capture('task-panel-wide-three-works');
 await auditBridge().viewport({width:780,height:740,zoom:1});await paint();await paint();
 await wait(()=>panel()?.getAttribute('role')==='dialog','narrow dialog');
 check(Math.abs(panel().getBoundingClientRect().right-host.getBoundingClientRect().right)<2,'right overlay');
 await auditBridge().capture('task-panel-narrow');
 await auditBridge().viewport({width:1280,height:820,zoom:1});await paint();await paint();
 await click(panel().querySelector('[data-object-id=second]'));await wait(()=>opened.length===1,'exact native route');
 check(JSON.stringify(opened[0])===JSON.stringify(['workflow','second','P','second']),'Second canvas opens its own native identity');
 await click(button('Image editor · Poster',panel()));await wait(()=>opened.length===2,'exact PhotoEditor route');
 check(JSON.stringify(opened.pop())===JSON.stringify(['photocraft','cover','P','cover']),'PhotoEditor opens its own native identity');
 hold=true;await click(panel().querySelector('[data-object-id=first]'));await wait(()=>release,'held A click');
 await click(chat('B'));await wait(()=>scope()==='B'&&!panel().querySelector('[data-object-id=first]'),'B clears A rows');
 await wait(()=>panel().textContent.includes('No tasks yet.'),'visible empty state');
 check(!panel().textContent.includes('Prepare a portrait')&&!panel().textContent.includes('Cat avatar'),'B does not show A work or receipts');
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

it('keeps the Chinese task summary on the right without exposing the full delegation', async () => {
  const { result } = await runElectronRendererAudit({
    label:'creative-summary-zh',graphics:'warp-offscreen',width:1440,height:820,
    module:`
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {assertAudit as check,auditBridge,auditButton as button,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const base={revision:1,createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z'};
const project={...base,id:'P',value:{title:'头像设计',brief:'Private brief',lifecycle:'active',creationMode:'mixed'}};
const sessions=['A','B'].map(id=>({...base,id,projectId:'P',value:{title:'会话 '+id,role:'primary',draft:'草稿 '+id,messages:[],workspaceId:'workspace'}}));
sessions[0].value.messages=[{id:'input',turnId:'turn',role:'user',text:'帮我画一张猫猫头像',createdAt:base.createdAt,inputReferences:[{kind:'library_entry',id:'avatar-source',label:'猫咪参考图'}]}];
const row=id=>({kind:'canvas',id,title:id==='first'?'主画板':'动作设计',operationId:'op-'+id,receiptId:'receipt-'+id,target:{kind:'workflow',id}});
const photo={...row('cover'),kind:'photocraft',title:'海报',target:{kind:'photocraft',id:'cover'}};
let rows=[row('first'),row('second'),photo], release, hold=false;
const opened=[];
const tasks=[{...base,id:'T',projectId:'P',value:{taskKind:'canvas',workspaceItemId:'first',sessionId:'A',phase:'committed',sortOrder:0}}];
const work=[{...base,id:'W',projectId:'P',value:{role:'canvas_production',sessionId:'A',objective:'Prepare a portrait',agentReply:'Saved the portrait draft',state:'running'}}];
const scopeA={projectId:'P',sessionId:'A',boardId:'first',workflowId:'flow',selectionRevision:1};
const receipts=['image','video'].map((kind,i)=>({...scopeA,operationId:'gen'+i,nodeId:'n'+i,kind,prompt:i?'让猫咪眨眨眼':'猫猫头像',modelLabel:'本地模拟模型',state:i?'running':'succeeded',progress:42,sourceNodeIds:[],outputRefs:[],diagnostics:[]}));

const api={onCreativeConversation:()=>()=>{},creative:async request=>{
 if(request.type==='snapshot')return {snapshot:{projects:[project],sessions,documents:[],tasks,links:[],work,events:[],lastSequence:0}};
 if(request.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
 if(request.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:request.sessionId==='A'?{state:'waiting_media',turnId:'turn'}:{state:'idle'},queue:[]}};
 if(request.type==='canvasIntent'){
  if(request.sessionId==='B')return {result:{projectId:'P',sessionId:'B',selectionRevision:0}};
  return {result:request.action==='selection'?{...scopeA,target:{boardId:'first',taskId:'T',taskRevision:1}}:{...scopeA,workflowRevision:1,receipts}};
 }
 if(request.type==='sessionTools')return {result:request.sessionId==='A' ? structuredClone(rows) : []};
 if(request.type==='sessionToolTarget'){
  if(hold){await new Promise(resolve=>release=resolve);hold=false;}
  return {result:request.sessionId==='A'?(rows.find(row=>row.id===request.id)?.target??null):null};
 }
 return {result:[]};
}};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='width:100vw;height:100vh;display:flex';
const mount=()=>{const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'zh',onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject:(kind,id,projectId,target)=>opened.push([kind,id,projectId,target.id])})));return root};
const scope=()=>host.querySelector('[data-testid=creative-assistant]').dataset.sessionId;
const panel=()=>host.querySelector('[data-context-kind=tools]');
const trigger=()=>button('任务面板',host);
const chat=id=>host.querySelector('[data-testid=creative-session-row][data-session-id='+id+']');
runRendererAudit(async()=>{
 localStorage.clear();sessionStorage.clear();let root=mount();await auditBridge().viewport({width:1440,height:820,zoom:1});await paint();await wait(()=>scope()==='A'&&trigger(),'chat A ready');

 await click(trigger())
 await wait(()=>panel()?.querySelectorAll('li').length===3,'three works')
 await document.fonts.ready;await paint();await paint();await new Promise(resolve=>setTimeout(resolve,350))
 check(!panel().innerText.includes('Prepare a portrait'),'hidden instructions')
 check(panel().getBoundingClientRect().left>=host.querySelector('.creative-conversation').getBoundingClientRect().right-1,'right dock')
 await auditBridge().capture('summary')
 const labels=[...panel().querySelectorAll('h3')].map(h=>h.textContent)
 flushSync(()=>root.unmount())
 return labels
})`
  })
  expect(result).toEqual(['使用工具','子 Agent','来源（项目素材）','会话结果'])
},50000)
