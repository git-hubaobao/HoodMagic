import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('refreshes same-mounted result cards with serialized visible reads and isolates late owners and cleanup', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'assistant-artifact-refresh', evidenceDirectory: 'creative-assistant-ux-2026-11-09',
    width: 880, height: 700, timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeArtifactCard} from '/src/renderer/src/features/creative/CreativeArtifactCard.tsx';
import {CREATIVE_ARTIFACT_REFRESH_MS as interval} from '/src/renderer/src/features/creative/useCreativeArtifactPresentation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='padding:24px;max-width:600px';const root=createRoot(host);
const states=new Map(),requests=[],delays=new Map();let active=0,maxActive=0,visibility='visible',observed=0,disconnected=0;
Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>visibility});
const NativeObserver=window.IntersectionObserver;window.IntersectionObserver=class extends NativeObserver{constructor(...args){super(...args);observed++}disconnect(){disconnected++;super.disconnect()}};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));const count=id=>requests.filter(request=>request.refs[0].id===id).length;
const api={creative:async request=>{check(request.type==='artifactPresentation','Refresh invoked a write/model/runtime action');requests.push(request);active++;maxActive=Math.max(maxActive,active);const id=request.refs[0].id;try{const delayed=delays.get(id);if(delayed){delays.delete(id);return await delayed.promise}return{result:[{ref:request.refs[0],title:'Saved '+id,state:states.get(id),readOnly:false,openable:true,...(states.get(id)==='available'?{mediaKind:'text',text:'Verified original '+id}:states.get(id)==='unavailable'?{reasonCode:'original_missing'}:{})}]}}finally{active--}}};
const article=()=>host.querySelector('article');const state=()=>article()?.dataset.artifactState;
const render=(id,projectId='P')=>flushSync(()=>root.render(h(CreativeArtifactCard,{api,language:'en',projectId,target:{kind:'generation_run',id},onOpen:()=>{}})));
const focus=()=>window.dispatchEvent(new Event('focus'));
const delayed=id=>{let release;const promise=new Promise(resolve=>{release=resolve});delays.set(id,{promise});return{release:row=>release({result:[{ref:{kind:'generation_run',id},title:'Old '+id,readOnly:false,openable:true,...row}]})}};
runRendererAudit(async()=>{
 const checks=[];
 states.set('P','processing');render('P');await wait(()=>state()==='processing','initial actual processing card');const mounted=article();states.set('P','available');await wait(()=>state()==='available','same-mounted native completion',6000);check(article()===mounted,'Completion remounted the result card');check(article().textContent.includes('Verified original P'),'Main result content missing');
 const settled=count('P');await pause(interval+350);check(count('P')===settled,'Available card continues background polling');checks.push('same-mounted-processing-to-available','terminal-stops-polling');
 states.set('F','processing');render('F');await wait(()=>state()==='processing','failure initial processing');const failedMounted=article();states.set('F','unavailable');await wait(()=>state()==='unavailable','same-mounted native failure',6000);check(article()===failedMounted&&article().textContent.includes('unavailable'),'Failure presented as success');
 states.set('U','processing');render('U');await wait(()=>state()==='processing','unknown initial processing');states.set('U','outcome_unknown');await wait(()=>state()==='outcome_unknown','same-mounted outcome unknown',6000);const unknownCount=count('U');await pause(interval+350);check(count('U')===unknownCount,'Unknown result automatically retried');checks.push('same-mounted-processing-to-failure','same-mounted-processing-to-unknown','unknown-stops-read-polling');
 states.set('M','available');render('M');await wait(()=>state()==='available','initial available original');states.set('M','unavailable');focus();await wait(()=>state()==='unavailable','missing original revalidated on focus');check(article().textContent.includes('original is missing'),'Missing-original reason absent');await auditBridge().capture('assistant-card-original-missing-on-focus');
 states.set('M','available');focus();await wait(()=>state()==='available','restored original revalidated on focus');check(article().textContent.includes('Verified original M'),'Restored original not shown');checks.push('focus-detects-missing-original','focus-detects-restored-original');
 states.set('S','processing');const slow=delayed('S');render('S');await wait(()=>active===1&&count('S')===1,'one in-flight projection');for(let i=0;i<20;i++)focus();await pause(100);check(count('S')===1&&active===1,'Overlapping focus projection');states.set('S','available');slow.release({state:'processing'});await wait(()=>state()==='available','one coalesced read after pending focus',6000);check(maxActive===1,'Reads overlap across refresh events');checks.push('serialized-reads','focus-storm-coalesced');
 const old=delayed('OLD');states.set('NEW','unavailable');render('OLD');await wait(()=>count('OLD')===1&&active===1,'old owner awaiting IPC');render('NEW','OTHER_PROJECT');await paint();check(article().dataset.objectId==='NEW'&&!article().textContent.includes('Old OLD'),'Old projection displayed for new target');check(count('NEW')===0&&active===1,'New target bypassed pending old IPC');old.release({state:'available',mediaKind:'text',text:'SECRET OLD OWNER'});await wait(()=>state()==='unavailable'&&count('NEW')===1,'new owner after old IPC');check(!host.textContent.includes('SECRET OLD OWNER')&&!host.textContent.includes('Old OLD'),'Late old target overwrote current card');check(requests.find(request=>request.refs[0].id==='NEW').projectId==='OTHER_PROJECT','Project scope crossed');checks.push('late-owner-ignored','cross-owner-reads-serialized','project-scope-retained');
 host.style.display='none';states.set('OFFSCREEN','processing');render('OFFSCREEN');await wait(()=>count('OFFSCREEN')===1,'offscreen initial projection');for(let i=0;i<5;i++)focus();await pause(interval+350);check(count('OFFSCREEN')===1,'Offscreen history card refreshed in background');states.set('OFFSCREEN','available');host.style.display='block';await wait(()=>state()==='available','viewport reentry revalidates original',6000);checks.push('offscreen-processing-does-not-poll','viewport-entry-revalidates');
 states.set('HIDDEN','processing');render('HIDDEN');await wait(()=>state()==='processing','visible processing before tab hide');visibility='hidden';document.dispatchEvent(new Event('visibilitychange'));const hiddenCount=count('HIDDEN');states.set('HIDDEN','available');focus();await pause(interval+350);check(count('HIDDEN')===hiddenCount,'Hidden page polls result history');visibility='visible';document.dispatchEvent(new Event('visibilitychange'));await wait(()=>state()==='available','visible page revalidates result',6000);checks.push('hidden-page-stops-reads','page-visibility-revalidates');
 const leaving=delayed('LEAVING');render('LEAVING');await wait(()=>count('LEAVING')===1&&active===1,'pending read before unmount');root.unmount();const beforeCleanup=requests.length;focus();document.dispatchEvent(new Event('visibilitychange'));leaving.release({state:'processing'});await pause(interval+350);check(requests.length===beforeCleanup&&active===0,'Unmount left pending refresh/listeners');check(disconnected===observed,'Intersection observer leaked');check(maxActive===1,'Any projection reads overlapped');checks.push('unmount-cleans-timers-listeners-observers','late-unmount-result-ignored');
 return{checks,maxActive,requests:requests.map(request=>({type:request.type,projectId:request.projectId,ref:request.refs[0]})),observed,disconnected,onlyReadOnlyMainProjection:requests.every(request=>request.type==='artifactPresentation'),sameMounted:true};
});`,
  })
  expect(result).toMatchObject({ maxActive: 1, onlyReadOnlyMainProjection: true, sameMounted: true })
  expect((result as { checks: readonly string[] }).checks).toEqual(expect.arrayContaining([
    'same-mounted-processing-to-available', 'same-mounted-processing-to-failure', 'same-mounted-processing-to-unknown',
    'focus-detects-missing-original', 'focus-detects-restored-original', 'late-owner-ignored',
    'offscreen-processing-does-not-poll', 'unmount-cleans-timers-listeners-observers',
  ]))
}, 75_000)
