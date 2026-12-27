import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps the exact reading anchor after the last page and delayed originals, while yielding to scrolling and session changes', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-history-delayed-original-anchor', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    width: 1280, height: 820, timeoutMs: 40_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const at='2026-11-09T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const facts=[],calls=[];
const exact=(host,id)=>{const element=host.querySelector('.creative-messages'),matches=[...element.querySelectorAll('.creative-message')].filter(row=>row.dataset.messageId===id);check(matches.length===1,'same retained message exists once');const box=element.getBoundingClientRect();return{id,offset:matches[0].getBoundingClientRect().top-box.top,scrollTop:element.scrollTop,rows:element.querySelectorAll('.creative-message').length};};
const first=host=>{const element=host.querySelector('.creative-messages'),box=element.getBoundingClientRect(),row=[...element.querySelectorAll('.creative-message')].find(row=>row.getBoundingClientRect().bottom>box.top+1);check(row,'visible message');return exact(host,row.dataset.messageId);};
const unchanged=(before,after,label)=>check(before.id===after.id&&Math.abs(before.offset-after.offset)<1.5,label+' '+JSON.stringify({before,after}));
const click=async element=>{check(element,'actual control exists');flushSync(()=>element.click());await paint();};
async function mount(name,{delayedReads=1}={}){
 const A='A-'+name,B='B-'+name,P='P-'+name,ref='old-original-'+name;
 const message=index=>({id:A+'-'+index,role:index%2?'assistant':'user',text:'History '+index+'\\nCreative direction with a stable paragraph.\\nAnother line of editable project context.',createdAt:at,...(index===1?{refs:[{kind:'document',id:ref,revision:1}]}:{})});
 const state={projects:[{...base,kind:'project',id:P,value:{title:'History '+name,creationMode:'mixed',brief:'',lifecycle:'active'}}],sessions:[{...base,kind:'session',id:A,projectId:P,value:{title:'A '+name,workspaceId:A,role:'primary',draft:'',messages:Array.from({length:100},(_,index)=>message(index+8)),messageCount:108}},{...base,kind:'session',id:B,projectId:P,value:{title:'B '+name,workspaceId:B,role:'primary',draft:'',messages:Array.from({length:100},(_,index)=>({id:B+'-'+index,role:'assistant',text:'Independent conversation B '+index+'\\nStable background reading.\\nAnother independent line.',createdAt:at})),messageCount:100}}],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
 let page,projection,projectionReads=0;
 const api={onCreativeConversation:()=>()=>{},creative:async request=>{calls.push({case:name,...structuredClone(request)});
  if(request.type==='recentProjectFolders'||request.type==='inspectCanvasOriginal')return{result:[]};
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
  if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'fixture'},effectiveModel:{modelConfigId:'fixture',label:'Local fixture',source:'settings'},model:{state:'ready'},models:[],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
  if(request.type==='reviewLocations')return{result:{items:[]}};
  if(request.type==='effectGates'||request.type==='toolApprovals')return{result:[]};
  if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
  if(request.type==='nativeContinuations'){check(request.projectId===P&&[A,B].includes(request.sessionId),'Read-only follow-up projection stays in the current history project and conversation');return{result:[]};}
  if(request.type==='sessionMessages')return await new Promise(resolve=>{check(!page,'one pending page');page={request,resolve};});
  if(request.type==='artifactPresentation'){projectionReads++;if(projectionReads<=delayedReads)return await new Promise(resolve=>{projection={request,resolve};});return{result:[{ref:request.refs[0],title:'Saved original',state:'available',readOnly:false,openable:true,sourceRevision:1,mediaKind:'text',text:'Real projected original content'}]};}
  throw Error('Unexpected read-only fixture request '+request.type);
 }};
 sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project',P);sessionStorage.setItem('creative-session',A);
 const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';const root=createRoot(host);
 flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError(){},onPublished:async()=>{},onOpenObject(){}})));
 await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId===A&&host.querySelectorAll('.creative-message').length===100&&button('Load earlier messages',host),'recent bounded page');await paint();
 const scroller=()=>host.querySelector('.creative-messages');
 await Promise.all(host.getAnimations().map(animation=>animation.finished));
 scroller().scrollTop=0;flushSync(()=>scroller().dispatchEvent(new Event('scroll',{bubbles:true})));await paint();
 return{A,B,P,ref,host,root,state,message,scroller,hasProjection:()=>!!projection,begin:async()=>{const before=first(host);await click(button('Load earlier messages',host));await wait(()=>page,'pending public page');check(page.request.sessionId===A&&page.request.beforeId===A+'-8'&&page.request.limit===100,'exact Main page scope');return before;},resolvePage:async()=>{page.resolve({result:{items:Array.from({length:8},(_,index)=>message(index))}});page=undefined;await wait(()=>host.querySelectorAll('.creative-message').length===108&&projection,'last page and delayed artifact');await paint();check(![...host.querySelectorAll('button')].some(element=>element.textContent.trim()==='Load earlier messages'),'last page removes load control');},resolveStalePage:()=>{page.resolve({result:{items:Array.from({length:8},(_,index)=>message(index))}});page=undefined;},release:()=>{projection.resolve({result:[{ref:projection.request.refs[0],title:'Saved original',state:'available',readOnly:false,openable:true,sourceRevision:1,mediaKind:'text',text:'Real projected original content'}]});projection=undefined;},dispose:()=>{flushSync(()=>root.unmount());host.remove();}};
}
runRendererAudit(async()=>{
 {
  const f=await mount('size');const before=await f.begin();await f.resolvePage();const immediate=exact(f.host,before.id);unchanged(before,immediate,'initial commit preserves exact anchor');
  const card=f.host.querySelector('[data-object-id="'+f.ref+'"]'),initialHeight=card.getBoundingClientRect().height;f.release();
  await wait(()=>card.dataset.artifactState==='available','delayed original available');await paint();await paint();const settled=exact(f.host,before.id),finalHeight=card.getBoundingClientRect().height;
  check(finalHeight<initialHeight,'fixture exercises asynchronous original-card shrink');unchanged(before,settled,'observer preserves exact anchor through asynchronous card shrink');check(Math.abs((settled.scrollTop-immediate.scrollTop)-(finalHeight-initialHeight))<1.5,'scroll compensation follows actual preceding height change');
  const evidence=await auditBridge().capture('creative-history-last-page-delayed-original');facts.push({case:'last-page-delayed-original',before,immediate,settled,initialHeight,finalHeight,evidence});f.dispose();
 }
 {
  const f=await mount('direct-scroll');const before=await f.begin();await f.resolvePage();unchanged(before,exact(f.host,before.id),'direct-scroll initial anchor');
  f.scroller().scrollTop+=220;flushSync(()=>f.scroller().dispatchEvent(new Event('scroll',{bubbles:true})));await paint();const chosen=first(f.host);f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','direct-scroll original settles');await paint();await paint();
  unchanged(chosen,exact(f.host,chosen.id),'direct scrolling replaces the old anchor and retains the chosen message');check(Math.abs(exact(f.host,before.id).offset-before.offset)>100,'old point is not restored');facts.push({case:'direct-scroll-replaces-anchor',chosen,actual:exact(f.host,chosen.id)});f.dispose();
 }
 {
  const f=await mount('wheel');const before=await f.begin();await f.resolvePage();unchanged(before,exact(f.host,before.id),'wheel initial anchor');
  f.scroller().dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:120}));const chosen=f.scroller().scrollTop;f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','wheel original settles');await paint();await paint();
  check(f.scroller().scrollTop===chosen,'wheel intent cancels before its delayed scroll event');facts.push({case:'wheel-intent-cancels-anchor',chosen,actual:f.scroller().scrollTop});f.dispose();
 }
 {
  const f=await mount('session');const before=await f.begin();await f.resolvePage();unchanged(before,exact(f.host,before.id),'session initial anchor');
  await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.B+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B,'switch exact B');await paint();const bBefore=first(f.host);f.release();await paint();await paint();unchanged(bBefore,exact(f.host,bBefore.id),'late A card does not move B');check(!f.host.querySelector('[data-object-id="'+f.ref+'"]'),'A original cannot appear in B');facts.push({case:'session-change-cancels-old-observer',bBefore,bAfter:exact(f.host,bBefore.id)});f.dispose();
 }
 {
  const f=await mount('inflight-scroll');await f.begin();f.scroller().scrollTop=500;flushSync(()=>f.scroller().dispatchEvent(new Event('scroll',{bubbles:true})));await paint();const chosen=first(f.host);await f.resolvePage();unchanged(chosen,exact(f.host,chosen.id),'response captures current position after human scroll');f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','inflight-scroll original settles');await paint();await paint();unchanged(chosen,exact(f.host,chosen.id),'new reading point survives later original');facts.push({case:'scroll-during-request-captures-new-point',chosen,settled:exact(f.host,chosen.id)});f.dispose();
 }
 {
  const f=await mount('inflight-session');await f.begin();await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.B+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B,'switch B during page');await paint();const before=first(f.host);
  // Resolve the stale page without expecting its artifact to mount in B.
  const request=calls.findLast(call=>call.case==='inflight-session'&&call.type==='sessionMessages');check(request.sessionId===f.A,'late page belongs to A');
  f.resolveStalePage();await paint();await paint();check(f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B&&f.host.querySelectorAll('.creative-message').length===100,'late A page is not adopted by B');unchanged(before,exact(f.host,before.id),'late A page does not move B');check(!f.host.querySelector('[data-object-id="'+f.ref+'"]'),'late A page does not mount its original');facts.push({case:'session-change-during-page-rejects-late-result',before,after:exact(f.host,before.id)});f.dispose();
 }
 {
  const f=await mount('restored-size',{delayedReads:2});await f.begin();await f.resolvePage();f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','first original settles');await paint();await paint();const savedA=first(f.host);
  await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.B+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B,'leave A');
  await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.A+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.A&&f.hasProjection(),'return A with a pending second original');await paint();const returned=exact(f.host,savedA.id);unchanged(savedA,returned,'return A restores the exact saved ID and offset');
  const card=f.host.querySelector('[data-object-id="'+f.ref+'"]'),loadingHeight=card.getBoundingClientRect().height;f.release();await wait(()=>card.dataset.artifactState==='available','second original settles');await paint();await paint();const settled=exact(f.host,savedA.id),availableHeight=card.getBoundingClientRect().height;
  check(availableHeight<loadingHeight,'returned original genuinely changes preceding height');unchanged(savedA,settled,'returned A retains its anchor after the original revalidates');check(Math.abs((settled.scrollTop-returned.scrollTop)-(availableHeight-loadingHeight))<1.5,'returned reading compensates the actual late height delta');facts.push({case:'restored-session-delayed-original',savedA,returned,settled,loadingHeight,availableHeight});f.dispose();
 }
 {
  const f=await mount('restored-scroll',{delayedReads:2});await f.begin();await f.resolvePage();f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','scroll first original');await paint();await paint();
  await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.B+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B,'scroll leave A');await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.A+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.A&&f.hasProjection(),'scroll return A');await paint();
  f.scroller().scrollTop+=240;flushSync(()=>f.scroller().dispatchEvent(new Event('scroll',{bubbles:true})));await paint();const chosen=first(f.host);f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','returned scroll original settles');await paint();await paint();unchanged(chosen,exact(f.host,chosen.id),'human scroll replaces restored-session tracking with the new message anchor');facts.push({case:'restored-session-human-scroll-replaces-anchor',chosen,actual:exact(f.host,chosen.id)});f.dispose();
 }
 {
  const f=await mount('restored-leave',{delayedReads:2});await f.begin();await f.resolvePage();f.release();await wait(()=>f.host.querySelector('[data-object-id="'+f.ref+'"]')?.dataset.artifactState==='available','leave first original');await paint();await paint();
  await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.B+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B,'leave first A');await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.A+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.A&&f.hasProjection(),'restore A pending original');await paint();
  await click(f.host.querySelector('[data-testid="creative-session-row"][data-session-id="'+f.B+'"]'));await wait(()=>f.host.querySelector('.creative-composer')?.dataset.sessionId===f.B,'leave restored A before original');await paint();const before=first(f.host);f.release();await paint();await paint();unchanged(before,exact(f.host,before.id),'departed restored A observer cannot move B');check(!f.host.querySelector('[data-object-id="'+f.ref+'"]'),'departed restored A original does not appear in B');facts.push({case:'restored-session-leave-cancels-old-observer',before,after:exact(f.host,before.id)});f.dispose();
 }
 check(calls.every(call=>['recentProjectFolders','inspectCanvasOriginal','snapshot','readiness','effectGates','toolApprovals','conversationEvents','nativeContinuations','reviewLocations','sessionMessages','artifactPresentation'].includes(call.type)),'reading tests perform no mutation, model send or runtime request');
 return{lastPageControlRemoved:true,delayedOriginalAnchorPreserved:true,strictTolerance:1.5,directScrollReplacesAnchor:true,wheelIntentCancels:true,sessionChangeCancels:true,scrollDuringPageUsesCurrentAnchor:true,restoredOriginalAnchorPreserved:true,restoredHumanScrollReplacesAnchor:true,restoredLeaveCancels:true,noMutationOrModelCalls:true,facts};
});`,
  })
  expect(result).toMatchObject({ lastPageControlRemoved: true, delayedOriginalAnchorPreserved: true, strictTolerance: 1.5, directScrollReplacesAnchor: true, wheelIntentCancels: true, sessionChangeCancels: true, scrollDuringPageUsesCurrentAnchor: true, restoredOriginalAnchorPreserved: true, restoredHumanScrollReplacesAnchor: true, restoredLeaveCancels: true, noMutationOrModelCalls: true })
}, 55_000)
