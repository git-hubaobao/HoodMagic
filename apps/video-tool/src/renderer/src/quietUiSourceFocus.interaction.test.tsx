import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/usage/canonicalUsage.css';
import {createElement as h,createRef,useState} from 'react';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {generationSourceFocus} from '/src/renderer/src/features/usage/GenerationSourceFocus.ts';
import {useChatGenerationSourceFocus} from '/src/renderer/src/features/usage/useChatGenerationSourceFocus.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='padding:40px';document.body.append(host);
const messageAreaRef=createRef(),pinnedToBottomRef={current:true};let updates=0;const errors=[],scrolls=[];
const controller={workspaceItemId:'chat-owned',messageAreaRef,pinnedToBottomRef,updateMessageScrollState:()=>updates++,onError:message=>errors.push(message),language:'en'};
function App(){const [open,setOpen]=useState(false);window.__setSourceModal=setOpen;useChatGenerationSourceFocus(controller);return h('div',{ref:messageAreaRef,style:{height:280,overflowY:'auto',width:600,background:'var(--surface-app)'}},h('button',{id:'start'},'Start'),h('div',{style:{height:700}}),...['message-A','legacy-task-B','message-C'].map(id=>h('div',{key:id,className:'generation-source-anchor','data-generation-source-id':id,tabIndex:-1,style:{minHeight:180}},h('p',null,'Prompt '+id),h('div',{className:'generation-message-result',style:{height:100}},'Media '+id))),h('div',{style:{height:500}}),h(ModalSurface,{open,portal:true,labelledBy:'source-dialog-title',backdropClassName:'',surfaceClassName:'',onClose:()=>setOpen(false)},h('h2',{id:'source-dialog-title'},'Usage source'),h('button',null,'Return to source')));}
flushSync(()=>createRoot(host).render(h(App)));
const nativeScroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){scrolls.push({id:this.getAttribute('data-generation-source-id'),options});return nativeScroll.call(this,options);};
const source=(messageId,extra={})=>({available:true,owner:{kind:'chat',workspaceItemId:'chat-owned',messageId},...extra});
const snapshot=()=>[...host.querySelectorAll('.generation-source-anchor,.generation-message-result')].map(el=>({id:el.getAttribute('data-generation-source-id')??el.parentElement.getAttribute('data-generation-source-id')+'-media',background:getComputedStyle(el).backgroundColor}));
const settled=async()=>{await paint();await new Promise(r=>setTimeout(r,220));};
runRendererAudit(async()=>{await wait(()=>messageAreaRef.current,'hook mount');const records=[];for(const theme of ['dark','light']){
 document.documentElement.dataset.theme=theme;document.querySelector('#start').focus();messageAreaRef.current.scrollTop=0;pinnedToBottomRef.current=true;await settled();const before=snapshot(),initialScrolls=scrolls.length;
 flushSync(()=>window.__setSourceModal(true));await settled();flushSync(()=>generationSourceFocus.requestFocus(source('message-A')));await settled();check(!!generationSourceFocus.snapshot(),'Source request consumed while settings background is inert');check(document.activeElement?.getAttribute('data-generation-source-id')!=='message-A','Source stole modal focus');flushSync(()=>window.__setSourceModal(false));await wait(()=>document.activeElement?.getAttribute('data-generation-source-id')==='message-A','modal close source handoff');await settled();check(document.activeElement.dataset.generationSourceId==='message-A','Modal opener restoration stole source focus');check(JSON.stringify(before)===JSON.stringify(snapshot()),'Modal handoff changed message surface');document.querySelector('#start').focus();messageAreaRef.current.scrollTop=0;scrolls.splice(initialScrolls);
 flushSync(()=>generationSourceFocus.requestFocus(source('message-A')));await wait(()=>document.activeElement?.getAttribute('data-generation-source-id')==='message-A','exact owner message');await settled();check(messageAreaRef.current.scrollTop>0,'Native scrollIntoView did not scroll the list');check(scrolls.length===initialScrolls+1&&scrolls.at(-1).id==='message-A','Source scrolled a different message');check(scrolls.at(-1).options.block==='center'&&scrolls.at(-1).options.behavior==='instant','Source scroll alignment changed');check(document.activeElement.tabIndex===-1,'Source anchor tabIndex removed');check(!pinnedToBottomRef.current,'Source remains pinned to bottom');check(!generationSourceFocus.snapshot(),'Resolved source was not consumed');check(JSON.stringify(before)===JSON.stringify(snapshot()),'Message or media surface changed after source focus');
 const first={id:document.activeElement.dataset.generationSourceId,focusVisible:document.activeElement.matches(':focus-visible'),scrollTop:messageAreaRef.current.scrollTop};
 flushSync(()=>generationSourceFocus.requestFocus(source('canonical-message-B',{legacyTaskId:'legacy-task-B'})));await wait(()=>document.activeElement?.getAttribute('data-generation-source-id')==='legacy-task-B','legacy exact target');await settled();check(JSON.stringify(before)===JSON.stringify(snapshot()),'Legacy source changed surfaces');
 flushSync(()=>generationSourceFocus.requestFocus(source('late-old-message')));await paint();const oldSequence=generationSourceFocus.snapshot().sequence;flushSync(()=>generationSourceFocus.requestFocus(source('message-C')));generationSourceFocus.consume(oldSequence);await wait(()=>document.activeElement?.getAttribute('data-generation-source-id')==='message-C','newer exact source');const old=document.createElement('div');old.className='generation-source-anchor';old.dataset.generationSourceId='late-old-message';old.tabIndex=-1;old.textContent='Late arriving old target';messageAreaRef.current.append(old);await settled();check(document.activeElement.dataset.generationSourceId==='message-C','Old request stole focus after newer request');check(!scrolls.slice(initialScrolls).some(record=>record.id==='late-old-message'),'Old request scrolled late target');old.remove();
 const settledCount=scrolls.length;flushSync(()=>generationSourceFocus.requestFocus(source('message-A'),Date.now()-120001));await settled();check(scrolls.length===settledCount&&document.activeElement.dataset.generationSourceId==='message-C','Expired request navigated');generationSourceFocus.consume(generationSourceFocus.snapshot().sequence);
 flushSync(()=>generationSourceFocus.requestFocus({available:true,owner:{kind:'chat',workspaceItemId:'different-chat',messageId:'message-A'}}));await settled();check(scrolls.length===settledCount&&document.activeElement.dataset.generationSourceId==='message-C','Other workspace request navigated current chat');generationSourceFocus.consume(generationSourceFocus.snapshot().sequence);await settled();check(JSON.stringify(before)===JSON.stringify(snapshot()),'Surface changed during navigation guards');check(errors.length===0,'Unexpected source focus error');await auditBridge().capture('quiet-source-focus-'+theme);records.push({theme,first,finalId:document.activeElement.dataset.generationSourceId,before,after:snapshot(),scrolls:scrolls.slice(initialScrolls),updates});
 }return {records,errors};});
`

it('runs the real source focus hook without recoloring messages or allowing stale requests to retarget', async () => {
  const { result } = await runElectronRendererAudit<{ records: unknown[]; errors: string[] }>({
    label: 'quiet-source-focus-hook',
    module,
    graphics: 'warp',
    width: 1024,
    height: 768,
    evidenceDirectory: 'quiet-ui',
  })
  expect(result.records).toHaveLength(2)
  expect(result.errors).toEqual([])
}, 90_000)
