import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../../../main/features/generation/sqlite/SqliteGenerationRepository'
import { ChatTextService } from '../../../../main/workbench/chatText/ChatTextService'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('preserves native Chat text through composition, leave barriers, human conflict, version restoration and bilingual themes in an isolated Electron window', async () => {
  const parent = resolve('../../tmp/creative-harness'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'text-ui-')), db = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const text = new ChatTextService({ store: db, chatExists: async id => ['chat-a', 'chat-b'].includes(id) })
  let saves = 0
  try {
    const audit = await runElectronRendererAudit<{ compositionGuard: boolean; versionRestore: boolean; isolatedChats: boolean; narrowFit: boolean }>({
      label: 'native-chat-text-ui', evidenceDirectory: 'creative-harness', graphics: 'warp', width: 1100, height: 850, timeoutMs: 90000,
      mainBridge: async (raw: unknown) => {
        const request = raw as { method: string; input: never }
        if (request.method === 'configuration') return { models: [{ id: 'fixture-text', name: 'Local model fixture' }] }
        if (request.method === 'generations') return []
        if (request.method === 'saveDraft') saves++
        if (request.method === 'saveCount') return saves
        const methods = { draft: text.draft, saveDraft: text.saveDraft, messages: text.messages, get: text.get, write: text.write, versions: text.versions, restore: text.restore }
        const method = methods[request.method as keyof typeof methods]; if (!method) throw new Error('Unsupported text audit method')
        return method(request.input)
      },
      module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {ChatTextWorkspace} from '/src/renderer/src/features/chatText/ChatTextWorkspace.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const call=async(method,input)=>{const response=await fetch('/__owned-main',{method:'POST',headers:{'content-type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify({method,input})});const value=await response.json();if(!value.ok)throw new Error(value.error);return value.result};
const api={getChatTextDraft:id=>call('draft',id),saveChatTextDraft:input=>call('saveDraft',input),listChatTextMessages:input=>call('messages',input),getChatTextMessage:input=>call('get',input),writeChatText:input=>call('write',input),listChatTextVersions:input=>call('versions',input),restoreChatTextVersion:input=>call('restore',input),listChatTextGenerations:input=>call('generations',input)};
document.documentElement.dataset.theme='dark';document.body.style.margin='0';const host=document.createElement('div');host.style.height='100vh';document.body.append(host);const root=createRoot(host);let errors=0;
const show=(id,language='zh')=>root.render(h(ChatTextWorkspace,{key:id+language,api,workspaceItemId:id,language,onError:()=>{errors++}}));
const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===text||item.getAttribute('aria-label')===text);
async function click(element){await wait(()=>element&&!element.disabled,'button enabled');element.scrollIntoView({block:'nearest'});await paint();const box=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:box.x+box.width/2,y:box.y+box.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
const draft=()=>document.querySelector('.chat-text-composer textarea');show('chat-a');
runRendererAudit(async()=>{
 await wait(()=>draft()&&!draft().readOnly,'native draft ready');await fill(draft(),'正在组合的中文');
 draft().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中文'}));await paint();
 let blocked=false;try{await workspaceLeaveBarrier.prepare('workspace')}catch{blocked=true}check(blocked,'composition must block leaving');check(await call('saveCount')===0,'composition was saved prematurely');
 draft().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中文'}));await paint();await workspaceLeaveBarrier.prepare('workspace');check((await call('draft','chat-a')).text==='正在组合的中文','leave barrier lost text');
 await click(button('保存为消息'));await wait(()=>document.querySelectorAll('.chat-text-message').length===1,'published message');
 const messageId=document.querySelector('.chat-text-message').dataset.messageId;await fill(document.querySelector('.chat-text-message textarea'),'用户本地尚未保存的改写');
 await call('write',{operationId:'ui-human-external',workspaceItemId:'chat-a',messageId,expectedRevision:1,role:'user',text:'另一个窗口已保存的人工文字'});
 let conflict=false;try{await workspaceLeaveBarrier.prepare('navigation')}catch{conflict=true}check(conflict,'stale write must block leave');check(document.querySelector('.chat-text-message textarea').value==='用户本地尚未保存的改写','conflicting input was discarded');
 await click(button('放弃本地编辑'));await wait(()=>document.querySelector('.chat-text-message textarea').value==='另一个窗口已保存的人工文字','reload current human text');
 await click(button('历史版本'));await wait(()=>document.querySelector('.chat-text-history'),'versions open');const restores=[...document.querySelectorAll('.chat-text-history button')].filter(item=>item.textContent.includes('恢复此版本'));await click(restores.at(-1));await wait(()=>!document.querySelector('.chat-text-history'),'version restored');
 check(document.querySelector('.chat-text-message textarea').value==='正在组合的中文','immutable history restore failed');
 await auditBridge().capture('chat-text-dark-zh');await workspaceLeaveBarrier.prepare('workspace');show('chat-b','en');await wait(()=>draft()&&!draft().readOnly&&document.querySelector('h2')?.textContent==='Text records','isolated English chat');check(draft().value==='','Chat draft leaked');check(!document.querySelector('.chat-text-message'),'Chat messages leaked');
 document.documentElement.dataset.theme='light';await auditBridge().viewport({width:620,height:760,zoom:1});await paint();await fill(draft(),'English draft remains independent.');await workspaceLeaveBarrier.prepare('window-close');
 assertWithinViewport(document.querySelector('.chat-text-composer'),'composer');check(document.documentElement.scrollWidth<=window.innerWidth+1,'narrow horizontal overflow');check(getComputedStyle(document.querySelector('.chat-text-composer')).borderTopWidth==='0px','decorative outline');await auditBridge().capture('chat-text-light-en-narrow');
 show('chat-a');await wait(()=>draft()&&!draft().readOnly&&document.querySelector('h2')?.textContent==='文字记录','return chat');check(document.querySelector('.chat-text-message textarea').value==='正在组合的中文','Chat history did not survive remount');
 root.unmount();return {compositionGuard:blocked,versionRestore:true,isolatedChats:true,narrowFit:true};
});`,
    })
    expect(audit.result).toEqual({ compositionGuard: true, versionRestore: true, isolatedChats: true, narrowFit: true })
  } finally { await db.close(); await rm(directory, { recursive: true, force: true }) }
}, 120000)
