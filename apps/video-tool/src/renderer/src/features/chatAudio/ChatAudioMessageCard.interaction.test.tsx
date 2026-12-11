import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/chatAudio/chatAudio.css';
import '/src/renderer/src/features/chatAudio/chatAudioCompact.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ChatAudioMessageCard} from '/src/renderer/src/features/chatAudio/ChatAudioMessageCard.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const message={id:'message-a',workspaceItemId:'chat-owner-a',executionScopeId:'scope-a',firstRunId:'run-a',latestRunId:'run-a',revision:2,mode:'music',prompt:'Selected audio output',lyrics:'Message fallback must not replace attempt lyrics',createdAt:'2026-10-01T08:00:00.000Z',attemptCount:1};
const artifacts=['audio-a','audio-b'].map(id=>({id,runId:'run-a',mediaKind:'audio',availability:'available',locator:{kind:'public_url',url:'https://invalid.example/'+id}}));
// Remote-only metadata intentionally has no local playable URL. No network or
// supplier request is necessary to verify exact original-action identity.
const item={message,generation:{runtimeV2Enabled:true,runs:[{id:'run-a',submissionSequence:1,status:'succeeded',acceptedAt:message.createdAt,configurationSnapshot:{upstreamModel:'Fixture audio'},inputSnapshot:{parameterState:{values:{format:'mp3',speed:1.25}},creation:{instrumental:true,lyrics:'Lyrics from exact run-a'}},artifactIds:artifacts.map(a=>a.id)}],artifacts,activeArtifact:artifacts[0],selection:{revision:7,policy:'automatic',runId:'run-a',artifactId:'audio-a'}}};
const calls=[],historyCalls=[],reeditCalls=[],copyCalls=[];
const api={copyChatAudioMessageContent:async target=>copyCalls.push(target)};
// A restrictive production session must not require a browser clipboard grant.
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('Browser clipboard permission denied')}}});
window.addEventListener('hoodmagic:open-task-history',event=>historyCalls.push(event.detail));
const host=document.createElement('main');host.className='chat-audio-workspace';host.style.cssText='padding:16px;height:100dvh';document.body.append(host);
createRoot(host).render(h(ChatAudioMessageCard,{api,item,models:[],language:'en',onAction:seed=>calls.push({kind:seed.kind,messageId:seed.message.id,owner:seed.message.workspaceItemId,runId:seed.runId,artifactId:seed.artifactId,selectionRevision:seed.selectionRevision}),onReedit:async runId=>reeditCalls.push(runId),onRefresh:async()=>{},onLoadOlder:async()=>{},loadingOlder:false,highlight:0}));
const click=async(element)=>{const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Audio action is occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
runRendererAudit(async()=>{
 const card=await wait(()=>host.querySelector('.chat-audio-message'),'message card');
 check(card.querySelectorAll('.chat-audio-result').length===2,'All actual audio outputs must be visible');
 check(!card.querySelector('.chat-audio-input-details,.chat-audio-version-details'),'Duplicate submitted-input or single-version section has returned');
 check(card.querySelector('header').textContent.includes(message.prompt),'Accepted prompt is missing from the header');
 for(const name of ['Copy prompt','Copy lyrics','View lyrics']) {
   await click(card.querySelector('button[aria-label="More message actions"]'));
   await click([...document.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent===name));
 }
 const lyricsPanel=await wait(()=>document.querySelector('.chat-audio-message-panel'),'lyrics panel');
 check(lyricsPanel.querySelector('pre').textContent==='Lyrics from exact run-a','Lyrics panel silently substituted a different version');
 await click([...lyricsPanel.querySelectorAll('button')].find(button=>button.textContent==='Copy lyrics'));
 check(JSON.stringify(copyCalls)===JSON.stringify([
   {workspaceItemId:'chat-owner-a',messageId:'message-a',kind:'prompt'},
   {workspaceItemId:'chat-owner-a',messageId:'message-a',kind:'lyrics',runId:'run-a'},
   {workspaceItemId:'chat-owner-a',messageId:'message-a',kind:'lyrics',runId:'run-a'},
 ]),'Copy did not use the narrow captured message/attempt identity');
 check(!card.querySelector('[role="alert"]'),'Copy wrongly used the denied browser clipboard API');
 await click(lyricsPanel.querySelector('button[aria-label="Close"]'));
 await click(card.querySelector('button[aria-label="More message actions"]'));
 const menu=[...document.querySelectorAll('[role="menuitem"]')];
 check(!menu.some(button=>button.textContent==='Switch version'),'A one-attempt message has a meaningless version action');
 await click(menu.find(button=>button.textContent==='View in task history'));
 check(historyCalls.length===1&&historyCalls[0].workspaceItemId==='chat-owner-a'&&historyCalls[0].runId==='run-a','History action did not preserve exact run/project identity');
 await click([...card.querySelectorAll('button')].find(button=>button.textContent==='Re-edit'));
 check(reeditCalls.join(',')==='run-a'&&calls.length===0,'Re-edit generated instead of restoring input');
 const result=card.querySelector('[data-audio-artifact-id="audio-b"]');
 await click(result.querySelector('button[aria-label="Export original"]'));
 for(const name of ['Add to Canvas','Pin this version']) {
   await click(result.querySelector('button[aria-label="More audio actions"]'));
   await click([...document.querySelectorAll('[role="menuitem"]')].find(button=>button.textContent===name));
 }
 check(calls.length===3&&calls.every(call=>call.artifactId==='audio-b'&&call.runId==='run-a'&&call.owner==='chat-owner-a'&&call.selectionRevision===7),'Original-action identity drift');
 check(item.generation.selection.artifactId==='audio-a','Browsing actions must not silently change selection');
 const box=card.getBoundingClientRect();check(card.querySelector('header').getBoundingClientRect().bottom<=card.querySelector('.chat-audio-results').getBoundingClientRect().top,'Prompt must precede audio results');
 await auditBridge().capture('audio-selected-original-actions');
 return {calls,copyCalls,visibleOutputCount:card.querySelectorAll('.chat-audio-result').length,height:box.height,providerCalls:0};
});
`

describe('compact Chat audio multiple-output original identity', () => {
  it('uses native pointer navigation and exports/pins/adds the selected artifact without generating', async () => {
    const { result } = await runElectronRendererAudit<{
      calls: { artifactId: string; owner: string }[]
      copyCalls: { workspaceItemId: string; messageId: string; kind: string; runId?: string }[]
      visibleOutputCount: number
      providerCalls: number
    }>({
      label: 'chat-audio-output-identity',
      module,
      graphics: 'warp',
      evidenceDirectory: 'ui-optimization',
      width: 1264,
      height: 781,
    })
    expect(result.calls).toHaveLength(3)
    expect(result.calls.every((call) => call.artifactId === 'audio-b' && call.owner === 'chat-owner-a')).toBe(true)
    expect(result.copyCalls).toEqual([
      { workspaceItemId: 'chat-owner-a', messageId: 'message-a', kind: 'prompt' },
      { workspaceItemId: 'chat-owner-a', messageId: 'message-a', kind: 'lyrics', runId: 'run-a' },
      { workspaceItemId: 'chat-owner-a', messageId: 'message-a', kind: 'lyrics', runId: 'run-a' },
    ])
    expect(result).toMatchObject({ visibleOutputCount: 2, providerCalls: 0 })
  }, 60_000)
})
