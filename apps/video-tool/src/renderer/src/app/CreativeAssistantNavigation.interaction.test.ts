import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import App from '/src/renderer/src/App.tsx';
import { createDefaultVideoToolSettings } from '@hoodmagic/storage';
import { assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, auditButton as button, clickAudit as click, setAuditValue as value, nextPaint as paint, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
const settings=createDefaultVideoToolSettings();
const native={projects:[],conversations:[],folders:[],workspaceItems:[]};
const at='2026-11-21T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at};
const reference={kind:'object',id:'doc-1',objectKind:'project_document',revision:2,label:'验收作品',inputSupport:'tool_reference'};
const project={...base,kind:'project',id:'p',value:{title:'验收项目',creationMode:'mixed',brief:'',lifecycle:'active'}};
const history=Array.from({length:24},(_,i)=>({id:'answer-'+i,role:'assistant',status:'completed',turnId:'turn-'+i,text:'Saved answer '+i+' '+('Readable conversation content. '.repeat(16)),createdAt:at}));
const session={...base,kind:'session',id:'s',projectId:'p',value:{title:'原会话',workspaceId:'w',role:'primary',messages:history,messageCount:history.length+2,draft:'原来草稿',draftContext:[reference]}};
const snapshot={projects:[project],sessions:[session],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const status={runtime:{state:'ready',version:'1.19.5'},model:{state:'ready'},run:{state:'idle'},models:[],canSubmit:true,blockers:[],queue:[]};
const saves=[],events=[]; let writes=0,notifyConversation,resolveEarlier,earlierReads=0;
const earlier=Array.from({length:2},(_,i)=>({id:'paged-answer-'+i,role:'assistant',status:'completed',turnId:'paged-turn-'+i,text:'Earlier saved answer '+('Previous context. '.repeat(30)),createdAt:'2026-11-20T23:00:00Z'}));
window.videoTool=new Proxy({
 onCreativeConversation:listener=>{notifyConversation=listener;return()=>{notifyConversation=undefined}},
 getSettings:async()=>structuredClone(settings),getSessionState:async()=>structuredClone(native),
 listProviderRuntimeCatalog:async()=>({schemaVersion:1,models:[],retiredModels:[],defaults:{}}),
 listAssets:async()=>({items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}),listAssetGroups:async()=>({groups:[]}),
 creative:async request=>{
  if(request.type==='snapshot')return{snapshot:structuredClone(snapshot)};
  if(request.type==='readiness')return{result:status};
  if(request.type==='conversationEvents')return{result:{events:events.filter(event=>event.sequence>(request.afterSequence??0)),lastSequence:events.length}};
  if(request.type==='reviewLocations')return{result:{items:[]}};
  if(request.type==='sessionMessages'){earlierReads++;check(request.sessionId==='s'&&request.beforeId==='answer-0','History request retains the selected conversation and original boundary');return new Promise(resolve=>{resolveEarlier=resolve});}
  if(request.type==='saveSessionDraft'){
   check(request.sessionId===session.id&&request.expectedRevision===session.revision,'Draft write retains original session and revision');
   saves.push(structuredClone(request));session.revision++;session.value.draft=request.draft;session.value.draftContext=structuredClone(request.context??[]);
   return{result:{sessionId:session.id,revision:session.revision}};
  }
  if('operationId' in request){writes++;throw Error('Unexpected mutation '+request.type)}
  return{result:[]};
 }
},{get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw Error('Unimplemented fixture '+String(key))}}});
const host=document.createElement('div');host.id='root';document.body.append(host);createRoot(host).render(h(App));
runRendererAudit(async()=>{
 const input=await wait(()=>{const editor=visible('.creative-composer textarea');return editor?.value==='原来草稿'?editor:null;},'Original conversation draft hydrated');
 await value(input,'离开应用页面之前的草稿');
 await click(button('画板'));await wait(()=>visible('.workbench-task-panel .new-task-button'),'Canvas open');
 check(!visible('.creative-workspace')&&input.isConnected,'Assistant is hidden without remounting');
 events.push({projectId:'p',sessionId:'s',turnId:'background-turn',sequence:1,type:'assistant_text',messageId:'background-answer',text:'Background response '.repeat(30),final:true});notifyConversation?.({sessionId:'s'});
 await wait(()=>document.querySelector('[data-message-id="background-answer"]'),'The hidden conversation receives its own background response');
 session.value.messages.push({id:'background-answer',role:'assistant',status:'completed',turnId:'background-turn',text:events[0].text,createdAt:at});session.value.messageCount++;
 await click(button('创作助手'));await wait(()=>visible('.creative-composer textarea')===input,'Original editor instance restored');
 check(input.value==='离开应用页面之前的草稿','Human draft is still present');
 const scroller=visible('.creative-messages');await wait(()=>scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<2,'Bottom following resumes after hidden streaming');
 scroller.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-500}));scroller.scrollTop=600;scroller.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();
 const box=scroller.getBoundingClientRect(),anchor=Array.from(scroller.querySelectorAll('.creative-message')).find(row=>row.getBoundingClientRect().bottom>box.top+1),offset=anchor.getBoundingClientRect().top-box.top;
 await click(button('画板'));await wait(()=>visible('.workbench-task-panel .new-task-button'),'Canvas hides the retained reading position');
 document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));session.value.messages[0].text+=' Older saved details.'.repeat(90);
 await click(button('创作助手'));await wait(()=>visible('.creative-composer textarea')===input&&scroller.querySelector('[data-message-id="answer-0"]').textContent.includes('Older saved details'),'Updated saved history is visible');await paint();await paint();
 check(Math.abs(anchor.getBoundingClientRect().top-scroller.getBoundingClientRect().top-offset)<1.5,'Navigation preserves the original message and pixel offset after hidden history growth');
 await click(button('加载更早消息'));await wait(()=>resolveEarlier,'Earlier message request is in flight');
 const pageBounds=scroller.getBoundingClientRect(),pageAnchor=Array.from(scroller.querySelectorAll('.creative-message')).find(row=>row.getBoundingClientRect().bottom>pageBounds.top+1),pageOffset=pageAnchor.getBoundingClientRect().top-pageBounds.top;
 await click(button('画板'));await wait(()=>visible('.workbench-task-panel .new-task-button'),'Canvas opens before the page responds');
 resolveEarlier({result:{items:earlier}});await paint();await paint();
 await click(button('创作助手'));await wait(()=>visible('.creative-composer textarea')===input,'Conversation is visible after the background page response');await paint();await paint();
 check(scroller.querySelector('[data-message-id="paged-answer-0"]')&&earlierReads===1,'A history page received while hidden is retained without refetching');
 check(Math.abs(pageAnchor.getBoundingClientRect().top-scroller.getBoundingClientRect().top-pageOffset)<1.5,'Background history pagination preserves the original message and pixel offset: '+JSON.stringify({id:pageAnchor.dataset.messageId,before:pageOffset,after:pageAnchor.getBoundingClientRect().top-scroller.getBoundingClientRect().top}));
 check(document.querySelectorAll('[data-testid="creative-assistant"]').length===1,'There is only one assistant workspace');
 check(document.querySelector('.creative-context-chips')?.textContent.includes(reference.label),'Exact draft reference still visible');
 check(saves.length===1&&saves[0].draft==='离开应用页面之前的草稿'&&JSON.stringify(saves[0].context)===JSON.stringify([reference]),'Leave saves the current draft and reference once');
 check(writes===0,'The audit submits no model or external effects');
 return {sameEditor:true,sameDraft:true,exactReference:true,hiddenStreamFollows:true,hiddenReadingRetained:true,hiddenPageRetained:true,draftSaves:saves.length,writes};
});`

it('keeps the same assistant draft, reference and editor after navigating to Workbench and back', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-assistant-navigation-draft', module, width: 1280, height: 800, timeoutMs: 45_000,
  })
  expect(result).toMatchObject({ sameEditor: true, sameDraft: true, exactReference: true, hiddenStreamFollows: true, hiddenReadingRetained: true, hiddenPageRetained: true, draftSaves: 1, writes: 0 })
}, 60_000)
