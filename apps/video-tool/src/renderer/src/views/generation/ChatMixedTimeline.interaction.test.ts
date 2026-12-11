import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {generationSourceFocus} from '/src/renderer/src/features/usage/GenerationSourceFocus.ts';
import {GenerateView} from '/src/renderer/src/views/GenerateView.tsx';
import {createChatAudioDraft} from '/src/shared/workbench/chatAudioValidation.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,auditButton as button,setAuditValue as setValue,nextPaint as paint,assertWithinViewport,runRendererAudit,escapeAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='height:100dvh;width:100%;min-width:0';document.body.style.margin='0';document.body.append(host);const root=createRoot(host),listeners=new Set(),noop=()=>{},asyncNoop=async()=>{};
const at=i=>new Date(Date.UTC(2026,9,2,12,0,i)).toISOString(),owner='chat-A';
const image={id:'image-A',type:'image_generation',status:'failed',createdAt:at(1),updatedAt:at(1),request:{providerProfileId:'none',modelConfigId:'none',upstreamModelSnapshot:'Image',configurationFingerprint:'snapshot',prompt:'Mixed image A',size:'1024x1024',quality:'medium',outputFormat:'png',count:1,origin:{kind:'chat',workspaceItemId:owner}}};
const olderImages=Array.from({length:510},(_,i)=>({...image,id:'older-'+i,createdAt:new Date(Date.UTC(2026,9,1,0,0,i)).toISOString()}));let longHistory=false;
const video={id:'video-A',provider:'volcengine',model:'video',status:'failed',createdAt:at(3),updatedAt:at(3),conversationId:owner,prompt:'Mixed video C'};
const audio=(id,mode,i)=>({message:{id,workspaceItemId:owner,executionScopeId:'scope-A',firstRunId:id+'-run',latestRunId:id+'-run',revision:1,mode,prompt:mode==='speech'?'Mixed speech B':'Mixed music D',lyrics:'',createdAt:at(i),updatedAt:at(i),attemptCount:1},generation:{runtimeV2Enabled:true,runs:[{id:id+'-run',workflowId:'scope-A',nodeId:id,owner:{kind:'chat',workspaceItemId:owner,messageId:id},mediaKind:'audio',status:'running',revision:1,submissionSequence:1,artifactIds:[],configurationSnapshot:{},inputSnapshot:{},acceptedAt:at(i)}],artifacts:[]}});
const speech=audio('speech-A','speech',2),music=audio('music-A','music',4),audioRows=[speech,music];let draft={workspaceItemId:owner,revision:0,updatedAt:at(0),draft:createChatAudioDraft()},langControl,ownerControl;
const entries=[{kind:'image',id:image.id,createdAt:image.createdAt},{kind:'audio',id:speech.message.id,createdAt:speech.message.createdAt},{kind:'video',id:video.id,createdAt:video.createdAt},{kind:'audio',id:music.message.id,createdAt:music.message.createdAt}];
const api={listChatTimeline:async q=>{const all=q.workspaceItemId===owner?[...entries,...(longHistory?olderImages.map(row=>({kind:'image',id:row.id,createdAt:row.createdAt})):[])].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)):[],offset=Number(q.cursor||0),items=all.slice(offset,offset+40),hasMore=offset+40<all.length;return{workspaceItemId:q.workspaceItemId,items,total:all.length,hasMore,...(hasMore?{nextCursor:String(offset+40)}:{})}},getChatAudioMessage:async q=>{const value=structuredClone(audioRows.find(v=>v.message.id===q.messageId));if(q.runId==='speech-old-run'){value.generation.runs.push({...value.generation.runs[0],id:q.runId,submissionSequence:0,status:'failed'});value.message.attemptCount=2;}return value},onChatAudioChanged:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},getChatAudioConfiguration:async()=>({enabled:true,models:[]}),getChatAudioDraft:async id=>({...structuredClone(draft),workspaceItemId:id}),saveChatAudioDraft:async q=>(draft={workspaceItemId:q.workspaceItemId,revision:draft.revision+1,updatedAt:at(8),draft:q.draft}),releaseImageReferences:asyncNoop};
function App(){const[language,setLanguage]=useState('zh'),[id,setId]=useState(owner);langControl=setLanguage;ownerControl=setId;return h(GenerateView,{key:id,api,workspaceItemId:id,initialGenerationMode:'image',language,tasks:id===owner?[video]:[],imageTasks:id===owner?[image,...olderImages]:[],imageArtifacts:[],providerRuntimeCatalog:{schemaVersion:1,models:[],retiredModels:[],defaults:{}},assets:[],groups:[],onRefreshTasks:asyncNoop,onRefreshAssets:asyncNoop,onToast:noop,onError:e=>{throw Error(e)},onCopy:asyncNoop,onDownloadTask:asyncNoop,onCancelTask:asyncNoop,onDeleteTask:()=>{throw Error('Chat delete exposed')},onImageTaskCreated:noop,onCancelImageTask:asyncNoop,onDeleteImageTask:()=>{throw Error('Chat image delete exposed')},onDownloadImageArtifact:async()=>({cancelled:true})});}
const mediaWindowIntents=[];api.openChatMediaWindow=async intent=>{mediaWindowIntents.push(structuredClone(intent));return{sessionId:'mixed-window'}};Object.assign(window,{videoTool:api});
const cards=()=>[...document.querySelectorAll('.generation-date-group__entries > *')];
async function verifyImageVideoHistory(){
 const actual=[],receive=event=>actual.push(event.detail);window.addEventListener('hoodmagic:open-task-history',receive);
 try{
  for(const task of [image,video]){
   const card=document.querySelector('[data-generation-source-id="'+task.id+'"]');check(card,'Source message disappeared');
   check(!card.querySelector('details'),'Message details were not removed');const trigger=button('消息更多操作',card);trigger.click();await paint();
   const menu=await wait(()=>document.getElementById(trigger.getAttribute('aria-controls')),'owned source action menu');button('在任务历史中查看',menu).click();await paint();
  }
  check(JSON.stringify(actual)===JSON.stringify([{workspaceItemId:owner,taskId:image.id},{workspaceItemId:owner,taskId:video.id}]),'History navigation lost task/project identity');
  check(mediaWindowIntents.length===0,'Failed messages unexpectedly opened media windows');
 }finally{window.removeEventListener('hoodmagic:open-task-history',receive)}
}
async function mode(label){const trigger=[...document.querySelectorAll('button[aria-haspopup="listbox"]')].find(el=>/图片生成|视频生成|音频生成|Image generation|Video generation|Audio generation/.test(el.textContent));check(trigger,'Mode picker missing');trigger.click();await paint();const listId=trigger.getAttribute('aria-controls'),menu=await wait(()=>document.getElementById(listId),'owned mode listbox');button(label,menu).click();await paint();if(document.getElementById(listId)){await escapeAudit();await wait(()=>!document.getElementById(listId),'mode listbox closes')}if(label==='视频生成')await verifyImageVideoHistory();}
async function verifyFocusedAudioAttempt(card,runId){
 check(!card.querySelector('.chat-audio-version-bar'),'Version picker is still permanently occupying the message');
 card.scrollIntoView({block:'center'});await paint();
 const trigger=button('消息更多操作',card);trigger.click();await paint();
 const menu=await wait(()=>document.getElementById(trigger.getAttribute('aria-controls')),'owned audio actions');
 button('切换版本',menu).click();await paint();
 const panel=await wait(()=>document.querySelector('.chat-audio-message-panel[aria-label="切换版本"]'),'audio version panel');
 const versions=button('历史版本',panel);
 check(versions.dataset.value===runId,'Source locate substituted a newer audio attempt');
 versions.click();await paint();
 const listId=versions.getAttribute('aria-controls'),list=await wait(()=>document.getElementById(listId),'owned audio versions');
 const selected=list.querySelector('[role="option"][data-value="'+runId+'"]'),latest=list.querySelector('[role="option"][data-value="'+speech.message.latestRunId+'"]');
 check(selected?.getAttribute('aria-selected')==='true'&&selected.textContent.includes('失败'),'Exact failed attempt was not selected');
 check(latest?.getAttribute('aria-selected')==='false'&&latest.textContent.includes('已完成'),'Latest successful attempt disappeared or replaced the old attempt');
 await auditBridge().capture('chat-mixed-audio-exact-old-attempt');
 await escapeAudit();await wait(()=>!document.getElementById(listId),'version list closes');
 check(panel.isConnected,'Closing the version list also dismissed the version panel');
 await escapeAudit();await wait(()=>!panel.isConnected,'version panel closes');
 const actual=[],receive=event=>actual.push(event.detail);window.addEventListener('hoodmagic:open-task-history',receive);
 try{
  trigger.click();await paint();const historyMenu=await wait(()=>document.getElementById(trigger.getAttribute('aria-controls')),'owned audio history menu');
  button('在任务历史中查看',historyMenu).click();await paint();
  check(JSON.stringify(actual)===JSON.stringify([{workspaceItemId:owner,runId}]),'Old audio task-history action lost exact project/run identity');
 }finally{window.removeEventListener('hoodmagic:open-task-history',receive)}
}
runRendererAudit(async()=>{flushSync(()=>root.render(h(App)));await wait(()=>cards().length===4,'mixed initial history in image mode');const ids=()=>cards().map(el=>el.dataset.generationSourceId);check(JSON.stringify(ids())===JSON.stringify(['image-A','speech-A','video-A','music-A']),'Mixed order invalid');const original=cards()[1];await mode('音频生成');await wait(()=>document.querySelector('.chat-audio-composer-dock'),'audio composer');await mode('视频生成');await wait(()=>!document.querySelector('.chat-audio-composer-dock'),'video composer');check(cards()[1]===original,'Mode switch remounted audio card');
check(original.querySelector('.chat-audio-pending-output').textContent.includes('生成中'),'Initial audio run is not shown as active');
check([...original.querySelectorAll('button')].some(el=>el.textContent.trim()==='取消任务')&&!original.querySelector('.status-succeeded'),'Initial audio actions do not match the running attempt');
check(![...original.querySelectorAll('button')].some(el=>el.textContent.trim()==='再次生成'),'Running audio already exposes regeneration');
speech.generation.runs[0].status='succeeded';speech.generation.runs[0].revision=2;for(const fn of listeners)fn(owner);
await wait(()=>[...original.querySelectorAll('button')].some(el=>el.textContent.trim()==='再次生成')&&!original.querySelector('.generation-message-state-actions'),'terminal audio actions update while video mode');
check(original.querySelector('.chat-audio-pending-output').textContent.includes('这一版本暂无可播放的本地原件。'),'Completed fixture without artifacts did not disclose its missing original');
check(!original.querySelector('.status-succeeded'),'Completed audio repeats an unnecessary success badge');
check(cards()[1]===original,'Audio live update replaced the original card');
await auditBridge().capture('chat-mixed-audio-offmode-completed');
await mode('图片生成');check(cards().length===4,'Switch hid history');check(![...document.querySelectorAll('.dream-message-area button')].some(el=>/删除|回收站|恢复消息|Delete|Trash/.test(el.textContent)),'Single-message delete exposed');
generationSourceFocus.requestFocus({available:true,owner:{kind:'chat',workspaceItemId:owner,messageId:speech.message.id},runId:'speech-old-run'});await wait(()=>original.querySelector('.status-failed'),'exact old failed source attempt');await wait(()=>!generationSourceFocus.snapshot(),'source focus consumed');check(cards()[1]===original,'Source locate replaced original card');await verifyFocusedAudioAttempt(original,'speech-old-run');
for(const language of ['zh','en']){flushSync(()=>langControl(language));for(const [width,height,zoom] of [[1266,813,1],[980,640,1],[1266,813,1.25],[1266,813,1.5]]){await auditBridge().viewport({width,height,zoom});await paint();assertWithinViewport(document.querySelector('.dream-message-area'),'common history');assertWithinViewport(document.querySelector('.dream-composer-dock'),'composer');check(cards().length===4,'Viewport lost records');await auditBridge().capture('chat-mixed-'+language+'-'+width+'-'+Math.round(zoom*100));}}
flushSync(()=>ownerControl('chat-B'));await wait(()=>cards().length===0,'Chat B owner isolation');longHistory=true;flushSync(()=>ownerControl(owner));await wait(()=>cards().length>=40,'return to A');
while(cards().length<514){const before=cards().length,load=[...document.querySelectorAll('.dream-message-area button')].find(el=>/Load earlier|加载更早/.test(el.textContent));await wait(()=>load&&!load.disabled,'history page ready');load.click();await wait(()=>cards().length>before,'history page appended');}
check(new Set(ids()).size===514,'Long history duplicated or lost entries');const area=document.querySelector('.dream-message-area');area.scrollTop=area.scrollHeight/3;area.dispatchEvent(new Event('scroll',{bubbles:true}));await paint();const savedTop=area.scrollTop;flushSync(()=>ownerControl('chat-B'));await wait(()=>cards().length===0,'B after long history');flushSync(()=>ownerControl(owner));await wait(()=>cards().length===514,'restored loaded history window');await paint();check(Math.abs(document.querySelector('.dream-message-area').scrollTop-savedTop)<2,'Reading position lost on task return');await auditBridge().capture('chat-long-history-restored');flushSync(()=>root.render(null));await paint();check(listeners.size===0,'Event subscription leaked');return{messages:4,longHistory:514,stableCard:true,offModeUpdate:true,ownerIsolation:true,exactOldAttempt:true,localFixture:true};});
`
describe('shared media chat in isolated Electron', () => {
  it('keeps image, speech, video and music visible across composer modes and live updates', async () => {
    const { result } = await runElectronRendererAudit({
      label: 'chat-mixed-timeline',
      graphics: 'warp',
      evidenceDirectory: 'ui-optimization',
      module,
      width: 1266,
      height: 813,
      timeoutMs: 90000,
    })
    expect(result).toMatchObject({
      messages: 4,
      longHistory: 514,
      stableCard: true,
      offModeUpdate: true,
      ownerIsolation: true,
      exactOldAttempt: true,
    })
  }, 120000)
})
