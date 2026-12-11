import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps an exact older Chat text in view when its initial native history page arrives later', async () => {
  const audit = await runElectronRendererAudit<{ exactReads: number; writes: number; messageCount: number; visible: boolean; focused: boolean }>({
    label: 'native-chat-text-delayed-page-reveal', evidenceDirectory: 'creative-harness', graphics: 'warp', width: 1100, height: 820, timeoutMs: 30_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {ChatTextWorkspace} from '/src/renderer/src/features/chatText/ChatTextWorkspace.tsx';
import {creativeChatTextReveal} from '/src/renderer/src/features/creative/CreativeNativeTargetReveal.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const owner='delayed-history-chat',now='2026-11-13T00:00:00.000Z';
const message=id=>({id,workspaceItemId:owner,revision:1,role:'assistant',text:'Editable original '+id,createdAt:now,updatedAt:now});
const older=message('older-outside-first-page'),page=Array.from({length:100},(_,index)=>message('first-page-'+index));
let releasePage,exactReads=0,writes=0;
const pendingPage=new Promise(resolve=>{releasePage=()=>resolve({workspaceItemId:owner,items:page,total:207,nextCursor:'native-next-page'})});
const api={getChatTextDraft:async()=>({workspaceItemId:owner,revision:0,text:'',modelConfigId:null,updatedAt:now}),
listChatTextMessages:()=>pendingPage,getChatTextMessage:async request=>{exactReads++;check(request.workspaceItemId===owner&&request.messageId===older.id,'wrong native message read');return older},
listChatTextGenerations:async()=>[],
saveChatTextDraft:async()=>{writes++;throw new Error('unexpected write')},writeChatText:async()=>{writes++;throw new Error('unexpected write')}};
document.documentElement.dataset.theme='dark';document.body.style.margin='0';
const host=document.createElement('div');host.style.height='100vh';host.style.minHeight='0';document.body.append(host);const root=createRoot(host);
creativeChatTextReveal.request(owner,older.id);root.render(h(ChatTextWorkspace,{api,workspaceItemId:owner,language:'en',dialog:{openerRef:{current:null},onClosed:()=>{}},onError:error=>{throw error}}));
runRendererAudit(async()=>{
  await wait(()=>document.querySelector('[role=dialog] .chat-text-workspace'),'native workspace mounted');await paint();
  // The independent exact-message response would win the race without the
  // native initial-page barrier, then a later page pushes it far off screen.
  check(creativeChatTextReveal.snapshot()?.messageId===older.id,'request consumed before history became ready');
  releasePage();
  await wait(()=>document.activeElement?.getAttribute('data-message-id')===older.id&&!creativeChatTextReveal.snapshot(),'exact focus and request consumption');
  await paint();await paint();
  const target=[...document.querySelectorAll('[data-message-id]')].find(row=>row.getAttribute('data-message-id')===older.id);
  const area=document.querySelector('.chat-text-messages'),rect=target.getBoundingClientRect(),bounds=area.getBoundingClientRect();
  const visible=rect.top>=bounds.top-1&&rect.bottom<=bounds.bottom+1&&rect.top>=0&&rect.bottom<=innerHeight;
  check(visible,'focused exact message is outside the actual native scrolling viewport');check(area.scrollTop>0,'history did not scroll');
  check(document.querySelectorAll('.chat-text-message').length===101,'initial history or exact older message lost');
  check(target.querySelector('textarea').value===older.text&&!target.querySelector('textarea').readOnly,'original body is not editable');
  check(exactReads===1&&writes===0,'reveal caused repeated exact reads or a native write');
  const result={exactReads,writes,messageCount:101,visible,focused:document.activeElement===target};root.unmount();return result;
});`,
  })
  expect(audit.result).toEqual({ exactReads: 1, writes: 0, messageCount: 101, visible: true, focused: true })
}, 45_000)
