import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ChatVideoAnnotationSaveNotice} from '/src/renderer/src/app/ChatVideoAnnotationSaveNotice.tsx';
import {useChatVideoComposerController,rememberChatOperationSource,requestedChatOperationSource,consumeChatVideoOperation,loadChatVideoOperation,queueChatVideoOperation} from '/src/renderer/src/views/generation/ChatVideoComposerController.ts';
import {useChatVideoOperationDraft} from '/src/renderer/src/views/generation/useChatVideoOperationDraft.ts';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {navigateWorkspace,flushWorkspaceNavigation} from '/src/renderer/src/app/workspaceNavigation.ts';
import '/src/renderer/src/styles/renderer.css';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';

const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const source=id=>({kind:'video_task',taskId:id}),s1=source('saved-exact-1'),s2=source('saved-exact-2'),s3=source('saved-exact-3');
const slots=new Map(),listeners=new Set(),calls=[],reads=[],writes=[],checks=[];
const slotKey=(id,s)=>JSON.stringify([id,s]);
const initial=(s,prompt)=>({revision:2,materials:[],draft:{source:s,prompt,modelConfigId:'configured-model',resolution:'720p',duration:5,outputFormat:'mp4',aspectRatio:'adaptive',direction:'forward',referenceImages:[{assetId:'keep-reference'}]}});
slots.set(slotKey('A',s1),initial(s1,'Saved exact source one'));
slots.set(slotKey('A',s2),initial(s2,'Saved exact source two'));
slots.set(slotKey('A',s3),initial(s3,'Saved exact source three'));
const sources={A:s1,B:source('b-source')};slots.set(slotKey('B',sources.B),initial(sources.B,'B untouched edit'));
let items=[{id:'A',kind:'chat',title:'Original conversation'},{id:'B',kind:'chat',title:'Current conversation'},{id:'C',kind:'canvas',title:'New page'}];
let failure=false,writeFailure=false,holdRead,active='B',changePage,changeMode,liveDraft,liveMode;
const session=id=>({folders:[],workspaceItems:items,activeWorkspaceItem:items.find(i=>i.id===id)});
const api={
 onChatVideoOperationDraftChanged:callback=>{listeners.add(callback);return()=>listeners.delete(callback)},
 getSessionState:async()=>{if(holdRead)await holdRead;return session(active)},
 setActiveWorkspaceItem:async id=>{calls.push(id);if(failure)throw Error('Synthetic navigation failure');active=id;return session(id)},
 readChatVideoOperationDraft:async r=>{reads.push(structuredClone(r));return structuredClone(slots.get(slotKey(r.workspaceItemId,r.source??sources[r.workspaceItemId]))??{revision:0,materials:[]})},
 writeChatVideoOperationDraft:async r=>{writes.push(structuredClone(r));if(writeFailure)throw Error('Synthetic draft write failure');const prior=slots.get(slotKey(r.workspaceItemId,r.source));const snapshot={revision:(prior?.revision??0)+1,materials:prior?.materials??[],draft:r.draft};slots.set(slotKey(r.workspaceItemId,r.source),structuredClone(snapshot));return structuredClone(snapshot)},
};
const note=()=>document.querySelector('.chat-video-save-notice');
const mark=(name,value)=>{check(value,name);checks.push(name)};
const emit=(id,s,op,receipt=true)=>{const event={workspaceItemId:id,source:s,revision:3,...(receipt?{receipt:{operationId:op,document:{id:'doc-'+op,version:1,sourceRevision:'v1'},materials:[],targetRevision:3}}:{})};flushSync(()=>{for(const fn of [...listeners])fn(event)});return event};
function Composer({id,operation}){
 const store=useChatVideoOperationDraft(api,id,operation,'configured-model');liveDraft=store;
 return h('div',{className:'dream-composer-dock',style:{padding:16}},h('textarea',{id:'edit-prompt','aria-label':'Video instructions',value:store.draft.prompt,onChange:e=>store.setDraft(d=>({...d,prompt:e.target.value}))}),h('output',{id:'source'},JSON.stringify(store.draft.source)),h('output',{id:'loaded'},String(!store.loading)));
}
function Chat({id}){
 const[kind,setKind]=useState('image'),[mode,setMode]=useState('text_only');
 const controller=useChatVideoComposerController({conversationId:id,modelConfigId:'configured-model',setMode,setMediaKind:setKind});
 liveMode={kind,mode,revision:controller.revision};changeMode=setKind;
 return h('section',null,h('output',{id:'mode'},kind+':'+mode),kind==='video'&&(mode==='edit'||mode==='extend')?h(Composer,{key:id+mode+controller.revision,id,operation:mode}):h('div',{className:'dream-composer-dock'},h('textarea',{id:'other-prompt',defaultValue:id+' other draft'})));
}
function App(){
 const[page,setPage]=useState('B');changePage=id=>{active=id;setPage(id)};
 return h('div',{className:'workspace',style:{width:'100%',height:'100vh'}},
 h(ChatVideoAnnotationSaveNotice,{api,language:'zh',visibleConversationId:page==='A'||page==='B'?page:undefined,navigationKey:page,onSession:s=>setPage(s.activeWorkspaceItem.id),onWorkspace:()=>{}}),
 h('div',{className:'view-stage'},h('output',{id:'page'},page),page==='A'||page==='B'?h(Chat,{key:page,id:page}):h('textarea',{id:'canvas-draft',defaultValue:'Canvas untouched'})));
}
const pointer=async element=>{
 const box=element.getBoundingClientRect(),x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2);
 check(element===document.elementFromPoint(x,y)||element.contains(document.elementFromPoint(x,y)),'Trusted pointer hit is obstructed');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});
 await paint();
};
const returnButton=()=>document.querySelector('.chat-video-save-notice__actions .secondary-button');
const directPage=async id=>{flushSync(()=>changePage(id));await paint();};
runRendererAudit(async()=>{
 rememberChatOperationSource('A','edit',source('stale-active-source'));
 flushSync(()=>root.render(h(App)));await paint();
 const other=document.getElementById('other-prompt');await setAuditValue(other,'B latest image draft');other.focus();
 emit('A',s1,'config',false);await paint();mark('configuration events do not create save feedback',!note());
 const receipt=emit('A',s1,'away-save');await paint();
 mark('background save never navigates or focuses current project',calls.length===0&&document.getElementById('page').textContent==='B'&&document.activeElement===other&&other.value==='B latest image draft');
 mark('background save exposes exact return and replaces stale source hint',returnButton()?.textContent==='返回原对话'&&JSON.stringify(requestedChatOperationSource('A','edit'))===JSON.stringify(s1));
 flushSync(()=>{for(const fn of [...listeners])fn(receipt)});await paint();mark('duplicate receipt feedback deduplicated',document.querySelectorAll('.chat-video-save-notice').length===1);
 mark('feedback uses existing readable design tokens',getComputedStyle(note()).fontSize==='13px'&&getComputedStyle(note()).lineHeight==='20px'&&getComputedStyle(note()).borderTopLeftRadius==='12px');
 await auditBridge().capture('chat-video-return-dark');
 let unblock;const gate=new Promise(resolve=>{unblock=resolve});const release=workspaceLeaveBarrier.register({id:'audit-leave-delay',prepare:()=>gate});
 await pointer(returnButton());mark('return waits for workspace save barrier',calls.length===0&&document.getElementById('page').textContent==='B'&&returnButton().disabled&&document.querySelector('.view-stage').inert);
 unblock();await flushWorkspaceNavigation();release();await wait(()=>document.getElementById('source')?.textContent===JSON.stringify(s1),'exact source after mount');await paint();
 mark('explicit return restores original project exact source video edit',calls.length===1&&calls[0]==='A'&&liveMode.kind==='video'&&liveMode.mode==='edit'&&document.getElementById('edit-prompt').value==='Saved exact source one');
 mark('return restores prompt focus',document.activeElement===document.getElementById('edit-prompt'));
 mark('mount consumes exact intent once',consumeChatVideoOperation('A')===undefined&&!note());
 const sameInput=document.getElementById('edit-prompt');await setAuditValue(sameInput,'Fresh prompt, preserve last character X');
 emit('A',s1,'same-source');await flushWorkspaceNavigation();await paint();
 mark('same-source receipt never remounts or clears latest prompt',document.getElementById('edit-prompt')===sameInput&&sameInput.value==='Fresh prompt, preserve last character X'&&document.activeElement===sameInput);
 mark('barrier persisted current draft and unrelated fields',slots.get(slotKey('A',s1)).draft.prompt===sameInput.value&&slots.get(slotKey('A',s1)).draft.referenceImages[0].assetId==='keep-reference');
 await setAuditValue(sameInput,'Retain this if barrier fails');writeFailure=true;
 emit('A',s2,'blocked-source');await flushWorkspaceNavigation();await wait(()=>document.querySelector('.chat-video-save-notice__error'),'barrier error');
 mark('failed draft barrier keeps page source and typed prompt',document.getElementById('source').textContent===JSON.stringify(s1)&&document.getElementById('edit-prompt')===sameInput&&sameInput.value==='Retain this if barrier fails'&&calls.length===1);
 writeFailure=false;await pointer(returnButton());await flushWorkspaceNavigation();await wait(()=>document.getElementById('source')?.textContent===JSON.stringify(s2),'retry source');await paint();
 mark('explicit barrier retry saves old source before exact new source',slots.get(slotKey('A',s1)).draft.prompt==='Retain this if barrier fails'&&document.getElementById('edit-prompt').value==='Saved exact source two');
 const callsBeforeDirect=calls.length;
 emit('A',s3,'same-chat-new-source');await flushWorkspaceNavigation();await wait(()=>document.getElementById('source')?.textContent===JSON.stringify(s3),'same chat source');await paint();
 mark('same visible chat directly reveals editor without workspace RPC',calls.length===callsBeforeDirect&&document.activeElement===document.getElementById('edit-prompt')&&!note());
 await directPage('B');emit('A',s1,'deleted-target');await paint();items=items.filter(i=>i.id!=='A');await pointer(returnButton());await flushWorkspaceNavigation();await paint();
 mark('deleted original reports error and keeps current page',calls.length===callsBeforeDirect&&document.getElementById('page').textContent==='B'&&document.querySelector('.chat-video-save-notice__error')&&document.getElementById('other-prompt').value==='B other draft');
 items.unshift({id:'A',kind:'chat',title:'Original conversation'});failure=true;await pointer(returnButton());await flushWorkspaceNavigation();await paint();
 mark('navigation failure remains recoverable without changing current input',document.getElementById('page').textContent==='B'&&document.querySelector('.chat-video-save-notice__error'));
 failure=false;await pointer(returnButton());await flushWorkspaceNavigation();await wait(()=>document.getElementById('source')?.textContent===JSON.stringify(s1),'retry navigation');await paint();
 mark('navigation retry returns exact source',document.getElementById('page').textContent==='A'&&!note());
 await directPage('B');emit('A',s2,'manual-revisit');await paint();await directPage('A');await wait(()=>document.getElementById('source')?.textContent===JSON.stringify(s2),'manual revisit intent');
 mark('manual revisit loads saved source instead of previous activeSource',document.getElementById('edit-prompt').value==='Saved exact source two');
 const beforeReopen=liveMode.revision;flushSync(()=>changeMode('image'));await paint();await directPage('B');await directPage('A');
 mark('consumed intent does not force edit again on later remount',liveMode.kind==='image'&&document.getElementById('other-prompt').value==='A other draft');
 // A same-project save queued behind another explicit navigation must not steal the newer page.
 let resolveBarrier;const delay=new Promise(resolve=>{resolveBarrier=resolve});const off=workspaceLeaveBarrier.register({id:'audit-navigation-race',prepare:()=>delay});
 const newer=navigateWorkspace(()=>{flushSync(()=>changePage('C'))});emit('A',s3,'navigation-race');resolveBarrier();await newer;await flushWorkspaceNavigation();off();await paint();
 mark('newer page wins over delayed automatic same-project reveal',document.getElementById('page').textContent==='C'&&document.getElementById('canvas-draft').value==='Canvas untouched'&&note());
 await pointer(document.querySelector('.chat-video-save-notice .icon-button'));await paint();
 mark('dismiss never navigates or modifies saved source',document.getElementById('page').textContent==='C'&&slots.get(slotKey('A',s3)).draft.prompt==='Saved exact source three');
 // A navigation request already in flight cannot claim a subsequently chosen page.
 emit('A',s1,'late-return');await paint();let resolveRead;holdRead=new Promise(resolve=>{resolveRead=resolve});
 await pointer(returnButton());await directPage('B');const callsBeforeLate=calls.length;resolveRead();holdRead=undefined;await flushWorkspaceNavigation();await paint();
 mark('late return read does not override a newer page',calls.length===callsBeforeLate&&document.getElementById('page').textContent==='B'&&document.querySelector('.chat-video-save-notice__error'));
 document.documentElement.dataset.theme='light';await auditBridge().viewport({width:650,height:600,zoom:1.5});await paint();
 const action=returnButton();action.scrollIntoView({block:'nearest'});await paint();
 const box=action.getBoundingClientRect();mark('responsive return target is reachable and at least 32px',box.width>=32&&box.height>=32&&box.left>=0&&box.right<=innerWidth&&box.bottom<=innerHeight&&action.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)));
 mark('feedback reserves a row without collapsing workspace',document.querySelector('.view-stage').getBoundingClientRect().height>100&&document.querySelector('.chat-video-save-notices').getBoundingClientRect().bottom<=document.querySelector('.view-stage').getBoundingClientRect().top);
 for(const button of document.querySelectorAll('.chat-video-save-notice__actions button')){button.scrollIntoView({block:'nearest'});await paint();const r=button.getBoundingClientRect();check(button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'Scrolled feedback action is covered')}
 await auditBridge().capture('chat-video-return-light-narrow');
 await pointer(document.querySelector('.chat-video-save-notice:last-child .icon-button'));
 mark('narrow zoomed feedback supports a real pointer dismissal',document.getElementById('page').textContent==='B');
 queueChatVideoOperation({context:{surface:'chat',conversationId:'B'},operation:'edit',primarySource:sources.B,chinese:true});
 loadChatVideoOperation({context:{surface:'chat',conversationId:'A'},operation:'edit',primarySource:s1,chinese:true});await paint();
 mark('dispatch to another conversation never consumes mounted owner pending intent',liveMode.kind==='image'&&consumeChatVideoOperation('B')?.request.context.conversationId==='B');consumeChatVideoOperation('A');
 mark('other project edit draft remains untouched',slots.get(slotKey('B',sources.B)).draft.prompt==='B untouched edit');
 flushSync(()=>root.unmount());await paint();
 return {checks,reads:reads.length,writes:writes.length,trustedPointer:true};
});
`

it('returns saved native video edits to their exact original Chat without stealing another page or losing drafts', async () => {
  const audit = await runElectronRendererAudit<{ checks: string[]; trustedPointer: boolean }>({
    label: 'chat-video-annotation-return',
    module,
    width: 1180,
    height: 820,
    graphics: 'warp',
    timeoutMs: 90000,
  })
  expect(audit.result.checks.length).toBeGreaterThanOrEqual(20)
  expect(audit.result.trustedPointer).toBe(true)
}, 100000)
