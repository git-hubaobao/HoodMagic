import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { describe, expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type AudioLifecycleAudit = Record<string, boolean>
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const browserAuditModule = `
import { createElement, useState } from 'react';
import { ReactFlow, applyNodeChanges } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '/src/renderer/src/styles/renderer.css';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CompactAudioPlayer } from '/src/renderer/src/components/workflow/CompactAudioPlayer.tsx';
import { WorkflowCompactOptionMenu } from '/src/renderer/src/components/workflow/WorkflowNodeControls.tsx';
import '/src/renderer/src/canvas.css';
import { CanvasGenerationVersionsDialog } from '/src/renderer/src/components/workflow/CanvasGenerationVersionsDialog.tsx';
import { sourceProbe } from 'virtual:hoodmagic-compact-audio-source-probe';
window.__compactAudioAuditDocumentToken=sourceProbe+':'+Math.random();
const observers=new Map();
class TestIntersectionObserver { constructor(callback){this.callback=callback;} observe(element){observers.set(element,this);} disconnect(){for(const [element,observer] of observers)if(observer===this)observers.delete(element);} }
window.IntersectionObserver=TestIntersectionObserver;
// Deterministic media and intersection boundaries; production React/WaveSurfer components run in Electron.
const sources=new WeakMap();const nativeGet=HTMLMediaElement.prototype.getAttribute;const nativeHas=HTMLMediaElement.prototype.hasAttribute;const nativeRemove=HTMLMediaElement.prototype.removeAttribute;
Object.defineProperty(HTMLMediaElement.prototype,'src',{get(){return sources.get(this)||'';},set(value){sources.set(this,value);},configurable:true});
HTMLMediaElement.prototype.getAttribute=function(name){return name==='src'?(sources.get(this)||null):nativeGet.call(this,name);};
HTMLMediaElement.prototype.hasAttribute=function(name){return name==='src'?sources.has(this):nativeHas.call(this,name);};
HTMLMediaElement.prototype.removeAttribute=function(name){if(name==='src')sources.delete(this);else nativeRemove.call(this,name);};
const paused=new WeakMap(); const currents=new WeakMap(); let pauseCalls=0,loadCalls=0,playCalls=0,rejectNext=false;
Object.defineProperty(HTMLMediaElement.prototype,'paused',{get(){return paused.get(this)!==false;},configurable:true});
Object.defineProperty(HTMLMediaElement.prototype,'duration',{get(){return 10;},configurable:true});
Object.defineProperty(HTMLMediaElement.prototype,'currentTime',{get(){return currents.get(this)||0;},set(value){currents.set(this,value);},configurable:true});
HTMLMediaElement.prototype.pause=function(){pauseCalls++;paused.set(this,true);this.dispatchEvent(new Event('pause'));};
HTMLMediaElement.prototype.load=function(){loadCalls++;};
HTMLMediaElement.prototype.play=async function(){playCalls++;if(rejectNext){rejectNext=false;throw new Error('Synthetic play rejection');}paused.set(this,false);this.dispatchEvent(new Event('play'));};
const settle=async()=>{await new Promise(resolve=>setTimeout(resolve,0));await new Promise(resolve=>setTimeout(resolve,0));};
const visible=async(element,value)=>{const observer=observers.get(element);if(!observer)throw new Error('Missing observer');flushSync(()=>observer.callback([{isIntersecting:value,target:element}]));await settle();};
const click=async button=>{if(!button)throw new Error('Missing control: '+document.body.innerHTML);flushSync(()=>button.click());await settle();};
const metadata=async media=>{flushSync(()=>media.dispatchEvent(new Event('loadedmetadata')));await settle();};
window.__runCompactAudioLifecycleAudit=async()=>{
 const audit={bodyRetainsDesktopScrollLock:getComputedStyle(document.body).overflowY==='hidden'};const requests=[];const pending=[];
 window.videoTool={getAudioWaveform:async id=>{requests.push(id);if(id==='deferred')return new Promise(resolve=>pending.push(resolve));throw new Error('Synthetic waveform service unavailable');}};
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const render=src=>flushSync(()=>root.render(createElement(CompactAudioPlayer,{src,label:'Audio preview',language:'en'})));
 render('hoodmagic-media://artifact/first');await settle();let player=host.querySelector('.compact-audio-player');let media=host.querySelector('audio');
 audit.hiddenHasNoSource=!media.hasAttribute('src');audit.hiddenDoesNotRequestWaveform=requests.length===0;
 await visible(player,true);await metadata(media);
 audit.visibleLoadsCurrentSource=media.getAttribute('src')==='hoodmagic-media://artifact/first';audit.visibleRequestsOneArtifact=requests.join(',')==='first';
 audit.waveFailureKeepsProgress=!host.querySelector('input[aria-label="Playback position"]').disabled&&host.querySelector('[data-ready]').dataset.ready==='false';
 await click(host.querySelector('button[aria-label=Play]'));audit.waveFailureAllowsPlayback=!media.paused&&!host.querySelector('output');
 const seek=host.querySelector('input[aria-label="Playback position"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(seek,'4');flushSync(()=>seek.dispatchEvent(new Event('input',{bubbles:true})));await settle();audit.waveFailureAllowsSeek=media.currentTime===4&&host.textContent.includes('00:04 / 00:10');
 const bubbled=[]; for(const name of ['pointerdown','mousedown','click','keydown'])document.body.addEventListener(name,event=>{if(host.contains(event.target))bubbled.push([name,event.shiftKey]);});
 const dispatch=element=>{for(const name of ['pointerdown','mousedown','click'])element.dispatchEvent(new MouseEvent(name,{bubbles:true,shiftKey:true}));element.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));};
 const timeLabel=host.querySelector('.compact-audio-player__time');dispatch(timeLabel);audit.timeAndSelectionEventsReachCanvas=bubbled.length===4&&bubbled[0][1]===true;bubbled.length=0;
 dispatch(host.querySelector('.compact-audio-player__wave'));audit.waveEventsReachCanvasWithoutSeek=bubbled.length===4&&media.currentTime===4;bubbled.length=0;
 dispatch(seek);audit.seekControlsIsolated=bubbled.length===0;
 audit.onlyControlsDisableNodeDragging=!player.classList.contains('nodrag')&&seek.classList.contains('nodrag')&&host.querySelector('button').classList.contains('nodrag');
 const beforeOffscreen={pause:pauseCalls,load:loadCalls,requests:requests.length};await visible(player,false);
 audit.offscreenPausesAndClearsSource=media.paused&&!media.hasAttribute('src')&&pauseCalls>beforeOffscreen.pause&&loadCalls>beforeOffscreen.load;
 audit.offscreenDoesNotRequest=requests.length===beforeOffscreen.requests;await visible(player,true);await metadata(media);
 audit.visibleAgainRestoresSource=media.getAttribute('src')==='hoodmagic-media://artifact/first'&&requests.length===2;
 rejectNext=true;await click(host.querySelector('button[aria-label=Play]'));audit.playRejectionOffersRetry=!!host.querySelector('button[aria-label="Retry playback"]');await click(host.querySelector('button[aria-label="Retry playback"]'));audit.playRejectionRetrySucceeds=!media.paused&&!host.querySelector('output');
 paused.set(media,true);flushSync(()=>media.dispatchEvent(new Event('error')));await settle();await click(host.querySelector('button[aria-label="Retry playback"]'));audit.mediaErrorCanRetry=!host.querySelector('output')&&!media.paused;
 const beforeSwitch=pauseCalls;render('hoodmagic-media://artifact/second');await settle();audit.sourceChangeCleansAndLoadsCurrent=media.getAttribute('src')==='hoodmagic-media://artifact/second'&&pauseCalls>beforeSwitch&&requests.at(-1)==='second';
 render('hoodmagic-media://artifact/deferred');await settle();await visible(player,false);pending[0]({status:'ready',peaks:[0,0.25,-0.25,0],duration:10});await settle();audit.staleWaveformIgnored=host.querySelector('[data-ready]').dataset.ready==='false';
 await visible(player,true);const beforeUnmount={pause:pauseCalls,load:loadCalls};flushSync(()=>root.unmount());await settle();audit.unmountReleasesMedia=!media.hasAttribute('src')&&pauseCalls>beforeUnmount.pause&&loadCalls>beforeUnmount.load&&observers.size===0;pending[1]({status:'ready',peaks:[0,0.5,0],duration:10});await settle();audit.unmountedDeferredResultIgnored=host.childElementCount===0;
 const dialogHost=document.createElement('div');document.body.append(dialogHost);const dialogRoot=createRoot(dialogHost);const pins=[];
 const artifacts=['a','b'].map(id=>({id,runId:'run-'+id,workflowId:'workflow',nodeId:'node',mediaKind:'audio',origin:'provider_generation',role:'primary',outputIndex:0,availability:'available',createdAt:'2026-09-22T00:00:00.000Z',contentIdentity:'sha256:'+id.repeat(64),metadata:{},locator:{kind:'controlled_local',url:'hoodmagic-media://artifact/'+id}}));
 flushSync(()=>dialogRoot.render(createElement(CanvasGenerationVersionsDialog,{activeArtifactId:'a',artifacts,disabled:false,language:'en',mediaKind:'audio',nodeLabel:'Audio',runs:artifacts.map(a=>({id:a.runId,status:'succeeded'})),onClose:()=>{},onPin:(runId,artifactId)=>pins.push([runId,artifactId])})));await settle();
 const players=[...dialogHost.querySelectorAll('.compact-audio-player')];for(const current of players)await visible(current,true);for(const audio of dialogHost.querySelectorAll('audio'))await metadata(audio);
 await click(players[1].querySelector('button[aria-label=Play]'));audit.versionAuditionDoesNotPin=pins.length===0;
 await click(players[0].querySelector('button[aria-label=Play]'));audit.multiplePlayersCoordinate=players[1].querySelector('audio').paused&&!players[0].querySelector('audio').paused;
 const select=dialogHost.querySelector('[data-artifact-id="b"] .generation-version-adoption');await click(select);audit.onlyExplicitActionPins=pins.length===1&&pins[0][1]==='b';
 const dialogAudio=[...dialogHost.querySelectorAll('audio')];flushSync(()=>dialogRoot.unmount());await settle();audit.dialogUnmountPausesAll=dialogAudio.every(audio=>audio.paused&&!audio.hasAttribute('src'))&&observers.size===0;
 const menuHost=document.createElement('div');document.body.append(menuHost);const menuRoot=createRoot(menuHost);
 flushSync(()=>menuRoot.render(createElement(WorkflowCompactOptionMenu,{label:'Voice',emptyLabel:'Choose',value:'v0',options:Array.from({length:40},(_,i)=>({value:'v'+i,label:'Voice '+i})),searchLabel:'Search voices',compact:true,onSelect:()=>{}})));await click(menuHost.querySelector('button'));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const menu=document.querySelector('.select-menu-popover');const search=menu.querySelector('input');const list=menu.querySelector('.select-menu-options');
 const menuRect=menu.getBoundingClientRect(),searchRect=search.getBoundingClientRect();
 audit.lifecycleMenuReachableWithBodyLocked=menuRect.left>=0&&menuRect.top>=0&&menuRect.right<=innerWidth&&menuRect.bottom<=innerHeight&&document.elementFromPoint(searchRect.left+searchRect.width/2,searchRect.top+searchRect.height/2)===search;
 audit.lifecycleMenuNotInert=!search.closest('[inert]')&&getComputedStyle(document.body).overflowY==='hidden';
 const ime=new KeyboardEvent('keydown',{key:'ArrowDown',isComposing:true,bubbles:true,cancelable:true});search.dispatchEvent(ime);audit.imeDoesNotNavigate=!ime.defaultPrevented&&document.activeElement===search;
 const legacyIme=new KeyboardEvent('keydown',{key:'Escape',keyCode:229,bubbles:true,cancelable:true});search.dispatchEvent(legacyIme);audit.imeEscapeDoesNotClose=!legacyIme.defaultPrevented&&!!document.querySelector('.select-menu-popover');
 const home=new KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true});search.dispatchEvent(home);audit.searchHomeKeepsCaret=!home.defaultPrevented&&document.activeElement===search;
 const up=new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true});search.dispatchEvent(up);audit.searchUpFocusesLast=document.activeElement.textContent==='Voice 39';
 await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const scrolledSearch=search.getBoundingClientRect(),scrolledList=list.getBoundingClientRect(),lastOption=document.activeElement.getBoundingClientRect();
 audit.menuSeparatesSearchFromScroll=!list.contains(search)&&list.scrollTop>0&&Math.abs(scrolledSearch.top-searchRect.top)<0.6&&Math.abs(scrolledSearch.bottom-searchRect.bottom)<0.6&&scrolledList.top>=scrolledSearch.bottom-0.6&&lastOption.top>=scrolledList.top-0.6&&lastOption.bottom<=Math.min(scrolledList.bottom,menu.getBoundingClientRect().bottom)+0.6;
 document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));audit.optionHomeFocusesFirst=document.activeElement.textContent==='Voice 0';
 search.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'not-found');flushSync(()=>search.dispatchEvent(new Event('input',{bubbles:true})));await settle();audit.emptySearchHasStatus=!!menu.querySelector('output')&&menu.querySelectorAll('[role=option]').length===0;
 search.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await new Promise(r=>requestAnimationFrame(r));audit.escapeClosesAndRestoresFocus=!document.querySelector('.select-menu-popover')&&document.activeElement===menuHost.querySelector('button');
 flushSync(()=>menuRoot.unmount());menuHost.remove();host.remove();dialogHost.remove();return audit;
};
window.__mountAudioDragAudit=async(language)=>{
 window.videoTool={getAudioWaveform:async()=>({status:'ready',peaks:Array.from({length:64},(_,i)=>Math.sin(i)*0.7),duration:10})};
 const host=document.createElement('div');host.style.cssText='position:fixed;inset:0';document.body.append(host);const root=createRoot(host);
 const nodeTypes={audio:()=>createElement('div',{style:{width:320,height:130,background:'var(--surface-raised)',border:'1px solid gray'}},createElement(CompactAudioPlayer,{src:'hoodmagic-media://artifact/drag',label:'Drag audio',language}))};
 function Scene(){const [nodes,setNodes]=useState([{id:'audio',type:'audio',position:{x:80,y:70},data:{}}]);return createElement(ReactFlow,{nodes,nodeTypes,onNodesChange:changes=>setNodes(previous=>applyNodeChanges(changes,previous)),minZoom:1,maxZoom:1});}
 flushSync(()=>root.render(createElement(Scene)));await settle();await visible(host.querySelector('.compact-audio-player'),true);await metadata(host.querySelector('audio'));await new Promise(r=>setTimeout(r,100));
 window.__audioDragState=()=>{const node=host.querySelector('.react-flow__node');const rect=node.getBoundingClientRect();return {x:rect.x,y:rect.y,selected:node.classList.contains('selected'),time:host.querySelector('audio').currentTime};};
 window.__audioDragTarget=selector=>{const rect=host.querySelector(selector).getBoundingClientRect();return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)};};
 window.__unmountAudioDrag=()=>{flushSync(()=>root.unmount());host.remove();};
};

window.__mountVoiceMenuAudit=async(language)=>{
 const host=document.createElement('div');host.style.cssText='position:fixed;right:12px;bottom:20px;width:160px';document.body.append(host);const root=createRoot(host);
 flushSync(()=>root.render(createElement(WorkflowCompactOptionMenu,{label:language==='zh'?'音色':'Voice',emptyLabel:'Choose',value:'v20',options:Array.from({length:60},(_,i)=>({value:'v'+i,label:(language==='zh'?'长音色名称':'Long official voice name')+' '+i})),searchLabel:language==='zh'?'搜索音色':'Search voices',compact:true,onSelect:()=>{}})));
 host.querySelector('button').click();await new Promise(r=>setTimeout(r,250));
 const search=document.querySelector('.select-menu-popover input');search.blur();await new Promise(r=>setTimeout(r,250));const baseFill=getComputedStyle(search).backgroundColor;search.focus();await new Promise(r=>setTimeout(r,250));
 window.__voiceMenuGeometry=scroll=>{
  const menu=document.querySelector('.select-menu-popover'),list=menu.querySelector('.select-menu-options'),header=menu.querySelector('.select-menu-search-header');
  list.scrollTop=scroll;
  const h=header.getBoundingClientRect(),l=list.getBoundingClientRect(),m=menu.getBoundingClientRect();
  const input=menu.querySelector('input'),cs=getComputedStyle(input),r=input.getBoundingClientRect();
  const ring=parseFloat(cs.outlineWidth),offset=parseFloat(cs.outlineOffset);
  const fields={
   viewport:m.left>=11.5&&m.right<=innerWidth-11.5&&m.top>=11.5&&m.bottom<=innerHeight-11.5,
   // The header includes the search field's bottom margin. Keep the entire focus ring clear of scrolling rows.
   headerSeparated:l.top>=r.bottom+offset+ring-0.6,
   headerOpaque:getComputedStyle(header).backgroundColor!=='rgba(0, 0, 0, 0)',
   noShadow:cs.boxShadow==='none',
   focusStyle:cs.outlineStyle==='solid'&&Math.round(ring*devicePixelRatio)===Math.floor(2*devicePixelRatio)&&offset===2,
   focusWidth:parseFloat(cs.borderTopWidth)===0,
   focusFill:cs.backgroundColor===baseFill,
   nativeSearchFocus:document.activeElement===input&&input.matches(':focus-visible'),
   businessSelection:menu.querySelector('[aria-selected=true]')?.dataset.value==='v20'
  };
  return {fields,details:{hasFocus:document.hasFocus(),active:document.activeElement?.className,focusVisible:input.matches(':focus-visible'),baseFill,focusedFill:cs.backgroundColor,outline:cs.outline,offset:cs.outlineOffset,devicePixelRatio,menu:m.toJSON(),header:h.toJSON(),search:r.toJSON(),list:l.toJSON()},passed:Object.values(fields).every(Boolean)};
 };
 window.__unmountVoiceMenu=()=>{flushSync(()=>root.unmount());host.remove();};
};

`

const menuScrollModule = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {WorkflowCompactOptionMenu} from '/src/renderer/src/components/workflow/WorkflowNodeControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const NativeResizeObserver=window.ResizeObserver;
let canvasWheels=0,resizeObserverLoops=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
function App({narrow,language}){
 const stage=useRef(null),[value,setValue]=useState('v0');
 return h(PopoverBoundaryProvider,{boundaryRef:narrow?stage:null},
 h('section',{ref:stage,id:'voice-stage',onWheel:()=>canvasWheels++,style:{position:'fixed',left:220,top:140,width:narrow?180:640,height:narrow?260:540}},
 h('div',{style:{position:'absolute',left:16,top:16,width:narrow?148:240}},
 h(WorkflowCompactOptionMenu,{label:language==='zh'?'音色':'Voice',emptyLabel:'Choose',value,
 options:Array.from({length:60},(_,i)=>({value:'v'+i,label:(language==='zh'?'长音色候选名称':'Long official voice candidate')+' '+i})),
 searchLabel:language==='zh'?'搜索音色':'Search voices',compact:true,onSelect:setValue}))));
}
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint();};
const click=async element=>{const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Voice control is occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});await paint();};
const state=()=>{
 const menu=document.querySelector('.select-menu-popover'),list=menu.querySelector('.select-menu-options'),search=menu.querySelector('input'),header=menu.querySelector('.select-menu-search-header');
 const mr=menu.getBoundingClientRect(),lr=list.getBoundingClientRect(),hr=header.getBoundingClientRect(),sr=search.getBoundingClientRect(),first=list.querySelector('[role=option]').getBoundingClientRect(),last=list.querySelector('[data-value=v59]').getBoundingClientRect();
 return {menu:mr.toJSON(),list:lr.toJSON(),header:hr.toJSON(),search:sr.toJSON(),first:first.toJSON(),last:last.toJSON(),listScrollTop:list.scrollTop,listScrollHeight:list.scrollHeight,listClientHeight:list.clientHeight,rootScrollTop:menu.scrollTop,rootOverflow:getComputedStyle(menu).overflowY,bodyScrollTop:document.body.scrollTop,documentScrollTop:document.documentElement.scrollTop,canvasWheels};
};
const stableHeader=(before,after)=>{
 check(Math.abs(before.header.top-after.header.top)<0.6&&Math.abs(before.header.bottom-after.header.bottom)<0.6,'Search header moved with voice list');
 check(Math.abs(before.search.top-after.search.top)<0.6,'Search input moved with voice list');
 const input=document.querySelector('.select-menu-popover input'),r=input.getBoundingClientRect();
 check(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===input,'Search input no longer hit reachable');
 // The list's negative margin uses part of the header's empty 8px gap.
 check(after.list.top>=after.search.bottom+4-0.6,'Voice list overlaps search focus ring');
 check(before.bodyScrollTop===after.bodyScrollTop&&before.documentScrollTop===after.documentScrollTop,'Voice wheel scrolled the desktop document');
 check(after.canvasWheels===0,'Voice wheel leaked to canvas');
};
const lastVisible=s=>{
 check(s.last.top>=s.list.top-0.6&&s.last.bottom<=Math.min(s.list.bottom,s.menu.bottom)+0.6,'Final voice is clipped by a scroll ancestor');
 const last=document.querySelector('[data-value=v59]'),r=last.getBoundingClientRect();
 check(last.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'Final voice cannot receive a real pointer hit');
};
runRendererAudit(async()=>{
 const cases=[];
 for(const [narrow,language,theme] of [[false,'en','dark'],[true,'zh','light']]){
  document.documentElement.dataset.theme=theme;
  flushSync(()=>root.render(h(App,{key:theme,narrow,language})));await paint();
  await click(host.querySelector('button'));
  await wait(()=>document.querySelector('.select-menu-popover input')===document.activeElement,'search focus');
  const before=state();check(before.listScrollHeight>before.listClientHeight,'Voice list did not have overflow to exercise');
  if(narrow){const s=document.querySelector('#voice-stage').getBoundingClientRect(),m=before.menu;check(m.left>=s.left+11.5&&m.right<=s.right-11.5&&m.top>=s.top+11.5&&m.bottom<=s.bottom-11.5,'Narrow voice menu escaped stage');}
  const r=before.list,x=r.x+r.width/2,y=r.y+r.height/2;
  await auditBridge().input({type:'mouseWheel',x,y,deltaY:-420});await paint();await paint();
  const wheeled=state();check(wheeled.listScrollTop>before.listScrollTop&&wheeled.first.top<before.first.top-1,'Native wheel did not scroll voice rows: '+JSON.stringify({before,wheeled}));
  stableHeader(before,wheeled);
  // Search ArrowUp enters the final candidate; verify geometry, not only focus identity.
  document.querySelector('.select-menu-popover input').focus({preventScroll:true});await key('Up');
  await wait(()=>document.activeElement?.dataset.value==='v59','keyboard final candidate');await paint();
  const keyboardEnd=state();stableHeader(before,keyboardEnd);lastVisible(keyboardEnd);
  await key('Home');await wait(()=>document.activeElement?.dataset.value==='v0','keyboard first candidate');await paint();
  const keyboardHome=state();stableHeader(before,keyboardHome);check(keyboardHome.listScrollTop<keyboardEnd.listScrollTop,'Home did not restore the first row');
  // Reach the final candidate via actual wheel events as well, without setting scrollTop.
  for(let attempt=0;attempt<10;attempt++){
   const s=state();if(s.listScrollTop+s.listClientHeight>=s.listScrollHeight-1)break;
   await auditBridge().input({type:'mouseWheel',x,y,deltaY:-1800});await paint();await paint();
  }
  const wheelEnd=state();stableHeader(before,wheelEnd);lastVisible(wheelEnd);
  check(wheelEnd.listScrollTop+wheelEnd.listClientHeight>=wheelEnd.listScrollHeight-1,'Native wheel could not reach list end');
  await auditBridge().capture(narrow?'voice-narrow-native-scroll':'voice-desktop-native-scroll');
  await click(document.querySelector('[data-value=v59]'));
  const trigger=host.querySelector('button');
  check(!document.querySelector('.select-menu-popover')&&trigger.dataset.value==='v59'&&document.activeElement===trigger,'Voice selection must close and refocus the trigger');
  await click(trigger);
  await wait(()=>document.querySelector('.select-menu-popover input')===document.activeElement,'reopened search focus');
  check(document.querySelector('[role=option][aria-selected=true]')?.dataset.value==='v59','Voice selection was lost on reopen');
  cases.push({narrow,language,theme,before,wheeled,keyboardEnd,keyboardHome,wheelEnd,persistentSelection:true});
  await key('Escape');check(!document.querySelector('.select-menu-popover')&&document.activeElement===host.querySelector('button'),'Escape failed voice focus restoration');
 }
 flushSync(()=>root.unmount());host.remove();for(let i=0;i<3;i++)await paint();
 check(window.ResizeObserver===NativeResizeObserver,'Native ResizeObserver was replaced');
 check(resizeObserverLoops===0,'Native ResizeObserver loop in voice menu: '+resizeObserverLoops);
 return {cases,canvasWheels,resizeObserverLoops,nativeObserverUnchanged:true};
});
`

const runBrowserAudit = async (): Promise<AudioLifecycleAudit> => {
  const moduleId = 'virtual:hoodmagic-compact-audio-player-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'compact-audio-player-audit-'))
  const sourceProbePath = join(temporaryDirectory, 'source-probe.js')
  const sourceProbeAcknowledgement = join(temporaryDirectory, 'source-probe-updated')
  await writeFile(sourceProbePath, 'export const sourceProbe = "initial";\n')
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-compact-audio-player-audit',
        enforce: 'pre',
        // Keep the audit document stable during concurrent workspace edits, but
        // allow Vite's initial dependency-optimization reload to initialize it.
        handleHotUpdate() {
          return []
        },
        resolveId(id) {
          if (id === 'virtual:hoodmagic-compact-audio-source-probe') return sourceProbePath
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__compact-audio-player-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__compact-audio-player-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
const diagnostics = [];
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_COMPACT_AUDIO_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: true, width:1264,height:781,webPreferences:{backgroundThrottling:false} });
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  window.webContents.on("did-start-navigation", (_event,url) => diagnostics.push("Navigation: "+url));
  const evaluate = async source => {
    try {
      return await window.webContents.executeJavaScript(
        "(async()=>{try{return await ("+source+")}catch(error){console.error(String(error?.stack??error));throw error}})()",
        true,
      );
    } catch (error) {
      throw new Error(String(error?.stack??error)+"\\nExpression: "+source+"\\nRenderer: "+diagnostics.join("\\n"));
    }
  };
  await window.loadURL(process.env.HOODMAGIC_COMPACT_AUDIO_AUDIT_URL);
  // Parallel Electron tests can own the OS foreground window. Keep this page's
  // focus state isolated without changing its CSS, DOM or keyboard handlers.
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', {enabled:true});
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript(
      "typeof window.__runCompactAudioLifecycleAudit",
      true,
    );
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    throw new Error("Compact audio lifecycle audit did not initialize: " + diagnostics.join(" | "));
  }
  const documentToken = await evaluate("window.__compactAudioAuditDocumentToken");
  process.stdout.write("HOODMAGIC_COMPACT_AUDIO_SOURCE_PROBE\\n");
  let sourceUpdated = false;
  for (let attempt=0;attempt<100;attempt++) {
    try { await fs.access(process.env.HOODMAGIC_COMPACT_AUDIO_SOURCE_ACK);sourceUpdated=true;break; }
    catch { await new Promise(resolve=>setTimeout(resolve,25)); }
  }
  if (!sourceUpdated) throw new Error("Test-owned source update did not complete");
  if (documentToken !== await evaluate("window.__compactAudioAuditDocumentToken")) {
    throw new Error("Audit document reloaded after test-owned source update");
  }
  const result = await evaluate("window.__runCompactAudioLifecycleAudit()");
  result.fixedSnapshotSurvivesSourceChange = true;
  const wait=()=>new Promise(resolve=>setTimeout(resolve,80));
  for(const [width,height,zoom] of [[1264,781,1],[1264,781,1.25],[1024,720,1],[1024,720,1.25]]) for(const language of ['zh','en']) {
    window.setSize(width,height);window.webContents.setZoomFactor(zoom);window.focus();await wait();
    await evaluate('window.__mountAudioDragAudit('+JSON.stringify(language)+')');await wait();
    const prefix=width+'x'+height+'@'+zoom+language;
    const state=()=>evaluate('window.__audioDragState()');
    const drag=async(selector)=>{const point=await evaluate('window.__audioDragTarget('+JSON.stringify(selector)+')');const x=Math.round(point.x*zoom),y=Math.round(point.y*zoom);await wait();window.webContents.sendInputEvent({type:'mouseMove',x,y});window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});for(let i=1;i<=5;i++){window.webContents.sendInputEvent({type:'mouseMove',x:x+i*8,y:y+i*4,button:'left'});await wait();}window.webContents.sendInputEvent({type:'mouseUp',x:x+40,y:y+20,button:'left',clickCount:1});await wait();};
    const initial=await state();await drag('.compact-audio-player__wave');const wave=await state();result[prefix+':waveDragsNodeWithoutSeek']=wave.x>initial.x+10&&wave.selected&&wave.time===initial.time;
    await drag('.compact-audio-player__time');const time=await state();result[prefix+':timeDragsNode']=time.x>wave.x+10;
    await drag('.compact-audio-player__timeline input');const seek=await state();result[prefix+':sliderSeeksWithoutMovingNode']=Math.abs(seek.x-time.x)<1&&seek.time>0;
    const screenshot=await window.webContents.capturePage();await fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,'player-'+prefix+'.png'),screenshot.toPNG());
    await evaluate('window.__unmountAudioDrag()');
    await evaluate('window.__mountVoiceMenuAudit('+JSON.stringify(language)+')');
    if (prefix === '1264x781@1zh') {
      const focusThief = new BrowserWindow({show:true,width:200,height:150});focusThief.focus();await wait();
      const unfocused = await evaluate('window.__voiceMenuGeometry(0)');
      await fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,'menu-focus-concurrency-isolated.json'),JSON.stringify(unfocused,null,2));
      result['concurrentWindowDoesNotInvalidateFocusAudit']=unfocused.passed&&unfocused.details.hasFocus&&unfocused.details.focusVisible;
      focusThief.close();window.focus();await wait();
    }
    for(const scroll of [0,600,2000]) {const geometry=await evaluate('window.__voiceMenuGeometry('+scroll+')');result[prefix+':menuGeometry'+scroll]=geometry.passed;await fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,'menu-geometry-'+prefix+'-'+scroll+'.json'),JSON.stringify(geometry,null,2));await wait();const shot=await window.webContents.capturePage();await fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,'voice-'+prefix+'-'+scroll+'.png'),shot.toPNG());}
    await evaluate('window.__unmountVoiceMenu()');
  }
  await fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,'player-menu-audit.json'),JSON.stringify(result,null,2));
  const documentState = await evaluate("({bodyOverflow:getComputedStyle(document.body).overflowY,bodyScrollTop:document.body.scrollTop,documentScrollTop:document.documentElement.scrollTop,modalBackdrops:document.querySelectorAll('.modal-surface-backdrop').length,inertElements:document.querySelectorAll('[inert]').length})");
  await fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,'document-ownership.json'),JSON.stringify(documentState,null,2));
  process.stdout.write("HOODMAGIC_COMPACT_AUDIO_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  fs.writeFile(path.join(process.env.HOODMAGIC_COMPACT_AUDIO_EVIDENCE,"harness-failure.json"),JSON.stringify({error:String(error?.stack??error),diagnostics},null,2)).finally(() => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
  });
});
`
  try {
    const evidenceParent = join(appRoot, '..', '..', 'output', 'ui-optimization')
    await mkdir(evidenceParent, { recursive: true })
    const evidenceDirectory = await mkdtemp(join(evidenceParent, 'compact-audio-player-'))
    console.info(`[compact audio audit] ${evidenceDirectory}`)
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Compact audio lifecycle audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_COMPACT_AUDIO_AUDIT_URL: `http://127.0.0.1:${address.port}/__compact-audio-player-audit`,
          HOODMAGIC_COMPACT_AUDIO_AUDIT_USER_DATA: userDataPath,
          HOODMAGIC_COMPACT_AUDIO_EVIDENCE: evidenceDirectory,
          HOODMAGIC_COMPACT_AUDIO_SOURCE_ACK: sourceProbeAcknowledgement,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      let sourceProbeStarted = false
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Compact audio lifecycle audit timed out: ${stderr}`))
      }, 50_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
        if (!sourceProbeStarted && stdout.includes('HOODMAGIC_COMPACT_AUDIO_SOURCE_PROBE\n')) {
          sourceProbeStarted = true
          // Only this test-owned file changes; do not mutate shared application sources.
          void writeFile(sourceProbePath, 'export const sourceProbe = "updated";\n')
            .then(() => new Promise((resolve) => setTimeout(resolve, 1000)))
            .then(() => writeFile(sourceProbeAcknowledgement, 'updated\n'))
            .catch(reject)
        }
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Compact audio lifecycle audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_COMPACT_AUDIO_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Compact audio lifecycle audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as AudioLifecycleAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('CompactAudioPlayer Electron lifecycle', () => {
  it('keeps voice search fixed while native wheel and keyboard navigation reach the final candidate', async () => {
    const { result } = await runElectronRendererAudit<{
      cases: unknown[]
      canvasWheels: number
      resizeObserverLoops: number
      nativeObserverUnchanged: boolean
    }>({
      label: 'compact-audio-menu-native-scroll',
      module: menuScrollModule,
      width: 1180,
      height: 820,
      graphics: 'warp',
      evidenceDirectory: 'ui-optimization',
    })
    expect(result.cases).toHaveLength(2)
    expect(result).toMatchObject({ canvasWheels: 0, resizeObserverLoops: 0, nativeObserverUnchanged: true })
  }, 90000)

  it('loads only visible media, releases resources, degrades waveform failures and separates version audition from selection', async () => {
    const audit = await runBrowserAudit()
    for (const [scenario, passed] of Object.entries(audit)) expect(passed, scenario).toBe(true)
    expect(Object.keys(audit).length).toBeGreaterThanOrEqual(20)
  }, 60_000)
})
