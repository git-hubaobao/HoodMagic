import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('starts a local chat from home or the sidebar without opening a file and retries the original operation', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-local-start', graphics: 'warp-offscreen', width: 1280, height: 820,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {assertAudit as check,auditBridge,auditButton as button,setAuditValue as value,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='width:100vw;height:100vh;display:flex';
const base={revision:1,createdAt:'2026-12-21T00:00:00Z',updatedAt:'2026-12-21T00:00:00Z'};
const state={projects:[],sessions:[],documents:[],tasks:[],links:[],work:[],events:[],lastSequence:0};
const calls=[];let release;
const api={onCreativeConversation:()=>()=>{},creative:async request=>{
 calls.push(request);
 if(request.type==='saveSessionDraft'){const row=state.sessions.find(s=>s.id===request.sessionId);row.value.draft=request.draft;row.revision++;return {result:{}}}
 if(request.type==='recentProjectFolders')return {result:state.projects.filter(p=>p.id==='F').map(p=>({key:'folder',title:p.value.title,location:'Projects'}))};
 if(request.type==='openProjectFolder')return {result:{cancelled:true}};
 if(request.type==='createProjectFolder'){
  state.projects.push({...base,id:'F',value:{title:request.title,brief:'',lifecycle:'active',creationMode:'canvas'}});
  state.sessions.push({...base,id:'FS',projectId:'F',value:{title:'文件夹会话',role:'primary',draft:'',messages:[],workspaceId:'folder-workspace'}});
  return {result:{projectId:'F',sessionId:'FS'}};
 }
 if(request.type==='reopenProjectFolder'&&request.key==='folder')return {result:{projectId:'F',sessionId:'FS'}};
 if(request.type==='revealProjectFolder')return {result:{unbound:true}};
 if(request.type==='bindProjectFolder')return {result:{projectId:'P',sessionId:'S'}};
 if(request.type==='snapshot')return {snapshot:structuredClone(state)};
 if(request.type==='startLocalAssistant'){
  if(!release){await new Promise(resolve=>release=resolve);throw new Error('lost acknowledgement')}
  state.projects.push({...base,id:'P',value:{title:'本地创作',brief:'',lifecycle:'active',creationMode:'mixed'}});
  state.sessions.push({...base,id:'S',projectId:'P',value:{title:'新会话',role:'primary',draft:'',messages:[],workspaceId:'workspace'}});
  return {result:{projectId:'P',sessionId:'S'}};
 }
 if(request.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
 if(request.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'untested'},models:[],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 return {result:[]};
}};
runRendererAudit(async()=>{
 localStorage.clear();sessionStorage.clear();document.documentElement.dataset.theme='light';
 const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'zh',onLocal(){},onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}})));
 const home=await wait(()=>host.querySelector('.project-home'),'home');
 check(['新建项目','打开项目文件夹','独立创作'].every(label=>button(label,home)),'folder commands visible');
 check(!home.querySelector('details').open&&!calls.some(r=>r.type==='recentProjectFiles'),'legacy files remain tucked away');
 await document.fonts.ready;await paint();await new Promise(resolve=>setTimeout(resolve,600));await auditBridge().capture('home');
 const sidebar=host.querySelector('.creative-tree');
 await click(button('新会话',home));await wait(()=>release,'local request');
 check(button('新会话',sidebar).disabled&&button('新会话',home).disabled,'shared admission lock');
 release();await wait(()=>home.querySelector('[role=alert]'),'failed acknowledgement visible');
 await click(button('新会话',sidebar));
 await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId==='S','returned local session selected');
 const starts=calls.filter(r=>r.type==='startLocalAssistant');
 check(starts.length===2&&starts[0].operationId&&starts[0].operationId===starts[1].operationId,'one durable operation');
 check(!calls.some(r=>['createProjectFile','openProjectFile','reopenProjectFile','createSession','send'].includes(r.type)),'no file launch, extra session or inference');
 const menu=async(label)=>{
  await click(button('项目栏菜单',sidebar));
  const list=await wait(()=>document.querySelector('[role=menu]'),'project menu');
  await click(button(label,list));
 };
 await value(host.querySelector('.creative-composer textarea'),'保留头像草稿');
 await menu('打开项目文件夹…');await wait(()=>calls.some(r=>r.type==='openProjectFolder')&&!host.inert,'cancel folder picker');
 check(host.querySelector('.creative-composer textarea').value==='保留头像草稿'&&state.sessions[0].value.draft==='保留头像草稿','cancel keeps the saved draft');
 await click(button('本地创作 · 项目菜单',sidebar));await click(button('在资源管理器中显示',document.querySelector('[role=menu]')));
 const binding=await wait(()=>document.querySelector('.creative-dialog'),'bind unsaved local project');
 await click(button('选择位置…',binding));
 await wait(()=>calls.some(r=>r.type==='bindProjectFolder'&&r.projectId==='P')&&!host.inert,'bind local project');
 await menu('新建项目…');
 const dialog=await wait(()=>document.querySelector('.text-input-dialog'),'new folder');
 await value(dialog.querySelector('input'),'头像设计');await click(button('选择位置…',dialog));
 await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId==='FS'&&!document.querySelector('.text-input-dialog'),'new folder primary chat');
 await value(host.querySelector('.creative-composer textarea'),'项目草稿');
 await menu('返回首页');
 await click(await wait(()=>host.querySelector('.project-home .recent-project'),'recent project folder'));
 await wait(()=>host.querySelector('.creative-composer textarea')?.value==='项目草稿'&&!host.inert,'recent folder restores its draft');
 check(!calls.some(r=>['createProjectFile','openProjectFile','reopenProjectFile','send'].includes(r.type)),'folder navigation never launches another instance or inference');
 await click(button('本地创作',sidebar));
 await wait(()=>host.querySelector('.creative-composer textarea')?.value==='保留头像草稿','return to original chat');
 flushSync(()=>root.unmount());return {local:true};
});`,
  })
  expect(result).toEqual({ local: true })
}, 60_000)
