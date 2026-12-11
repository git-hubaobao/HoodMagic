import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const setup = `
import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {DesktopWindowFrame} from '/src/renderer/src/app/DesktopWindowFrame.tsx';
import {observeWindowBackdrop} from '/src/renderer/src/app/useWindowBackdrop.ts';
import {windowCssColor} from '/src/renderer/src/app/windowBackdropProjection.ts';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {MediaViewer} from '/src/renderer/src/components/generation/MediaViewer.tsx';
import {parseWindowBackdropLayers} from '/src/shared/windowAppearance.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app/app-layout.css';
import '/src/renderer/src/components/generation/MediaViewer.css';
let fullscreen=false,onFullscreen,mounts=0,renders=0;
const calls=[];
const frame={titleBarOverlay:true,initialTheme:'dark',isFullScreen:()=>fullscreen,
 onFullScreenChanged:listener=>{onFullscreen=listener;return()=>{onFullscreen=undefined}},
 setBackdrop:layers=>{check(!!parseWindowBackdropLayers(layers),'Invalid layers crossed Renderer bridge');calls.push(structuredClone(layers))}};
window.hoodmagic={windowFrame:frame};
const overlay=new EventTarget();overlay.visible=true;Object.defineProperty(navigator,'windowControlsOverlay',{configurable:true,value:overlay});
const fixtureStyle=document.createElement('style');fixtureStyle.textContent=\`
 .modal-surface-backdrop {animation:none!important}
 .projection-red {background:rgb(180 20 40 / .25)!important}
 .projection-blue {background:rgb(20 60 200 / .4)!important}
 .projection-native::backdrop {background:rgb(40 70 120 / .35);opacity:.6}
 .projection-native.second::backdrop {background:rgb(120 30 10 / .5);opacity:1}
 .projection-native.changed::backdrop {background:rgb(10 180 60 / .45);opacity:1}
 @keyframes projection-fade {from{opacity:0}to{opacity:1}}
 .modal-surface-backdrop.projection-fade {animation:projection-fade 180ms linear both!important}
\`;document.head.append(fixtureStyle);
function Editor(){renders++;useEffect(()=>{mounts++},[]);return h('div',{id:'retained-editor',contentEditable:true,suppressContentEditableWarning:true,style:{height:100,overflow:'auto'}},h('div',{style:{height:600}},'Editor draft 中文'))}
const editorChild=h(Editor);
const mount=document.createElement('div');document.body.append(mount);const root=createRoot(mount);
let setParent,setChild,setInline,setMedia;
function Harness(){const[parent,parentSet]=useState(false),[child,childSet]=useState(false),[inline,inlineSet]=useState(false),[media,mediaSet]=useState(false);
 setParent=parentSet;setChild=childSet;setInline=inlineSet;setMedia=mediaSet;
 const childModal=child?h(ModalSurface,{open:true,portal:!inline,labelledBy:'child-title',backdropClassName:'dialog-backdrop',surfaceClassName:'dialog-card',onClose:()=>childSet(false)},h('h2',{id:'child-title'},'Nested'),h('button',null,'Child action')):null;
 return h('div',{className:'app-shell app-layout'},h('aside',{className:'sidebar app-navigation-rail'}),h('section',{className:'workspace'},editorChild),
 parent?h(ModalSurface,{open:true,portal:true,labelledBy:'parent-title',backdropClassName:'settings-modal-backdrop',surfaceClassName:'settings-modal',onClose:()=>parentSet(false)},h('h2',{id:'parent-title'},'Settings'),h('button',null,'Parent action'),childModal):null,
 media?h(MediaViewer,{item:{kind:'image',src:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="40" height="30"%3E%3Crect width="40" height="30" fill="red"/%3E%3C/svg%3E',alt:'Local fixture'},language:'en',onClose:()=>mediaSet(false)}):null);
}
flushSync(()=>root.render(h(DesktopWindowFrame,null,h(Harness))));
const latest=()=>calls.at(-1)||[];
const rgba=(red,green,blue,alpha)=>({red,green,blue,alpha});
const black=alpha=>rgba(0,0,0,alpha);
const same=(actual,expected)=>actual.length===expected.length&&actual.every((layer,index)=>['red','green','blue','alpha'].every(key=>Math.abs(layer[key]-expected[index][key])<.00001));
const rgb=(theme,layers)=>{let channels=theme==='dark'?[13,13,13]:[250,250,250];for(const layer of layers)channels=channels.map((value,index)=>value*(1-layer.alpha)+[layer.red,layer.green,layer.blue][index]*layer.alpha);return 'rgb('+channels.map(Math.round).join(', ')+')'};
const settle=async()=>{await paint();await paint()};
const assertProjection=async(theme,domLayers,nativeLayers=domLayers,label='projection')=>{
 await wait(()=>{const bar=document.querySelector('.desktop-window-titlebar');return bar&&same(latest(),nativeLayers)&&getComputedStyle(bar).backgroundColor===rgb(theme,domLayers)},label).catch(error=>{throw new Error(error.message+' '+JSON.stringify({expected:nativeLayers,actual:latest(),header:document.querySelector('.desktop-window-titlebar')?.getAttribute('style'),color:document.querySelector('.desktop-window-titlebar')&&getComputedStyle(document.querySelector('.desktop-window-titlebar')).backgroundColor,scrims:[...document.querySelectorAll('.modal-surface-backdrop')].map(element=>({className:element.className,rect:element.getBoundingClientRect().toJSON(),transform:getComputedStyle(element).transform,opacity:getComputedStyle(element).opacity,parent:element.parentElement.className,parentTransform:getComputedStyle(element.parentElement).transform}))}))});
 check(mounts===1&&document.getElementById('retained-editor')===editor&&editor.scrollTop===37,'Frame remounted or reset editor');
};
const editor=document.getElementById('retained-editor');editor.scrollTop=37;
const observations=[];
const scrim=(className='modal-surface-backdrop',style={},parent=document.body)=>{const element=document.createElement('div');element.className=className;Object.assign(element.style,{position:'fixed',inset:'0',background:'rgb(0 0 0 / .3)',zIndex:'2600',animation:'none'},style);parent.append(element);return element};
const finish=()=>{flushSync(()=>root.unmount());fixtureStyle.remove();mount.remove();return {observations,mounts,validLayers:true}};
`

it('projects settings scrims in both themes through nested open/close, live styles and fullscreen without remounting editors', async () => {
  const { result } = await runElectronRendererAudit<{ observations: string[]; mounts: number; validLayers: boolean }>({
    label: 'window-backdrop-settings',
    graphics: 'warp',
    width: 1280,
    height: 820,
    module: `${setup}
runRendererAudit(async()=>{
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;await assertProjection(theme,[]);
  const alpha=theme==='dark'?.56:.32;
  flushSync(()=>setParent(true));await assertProjection(theme,[black(alpha)],undefined,'settings '+theme);
  check(document.querySelector('.desktop-window-titlebar').getBoundingClientRect().height===28,'Drag height changed');
  check(getComputedStyle(document.querySelector('.desktop-window-titlebar')).getPropertyValue('-webkit-app-region')==='drag','Drag region lost');
  for(const inline of [false,true]){
   flushSync(()=>{setInline(inline);setChild(true)});
   if(inline){
    // The production settings entrance animation leaves a transform containing
    // block. Its inline child dims only the panel until that containment is removed.
    await assertProjection(theme,[black(alpha)],undefined,'confined inline child does not cover rail');
    const parentSurface=document.querySelector('.settings-modal');
    parentSurface.style.animation='none';parentSurface.style.transform='none';
    await assertProjection(theme,[black(alpha),black(alpha)],undefined,'unconfined inline child covers rail');
    parentSurface.style.transform='translateZ(0)';await assertProjection(theme,[black(alpha)],undefined,'live containing block clips child');
    parentSurface.style.transform='none';
   }
   await assertProjection(theme,[black(alpha),black(alpha)],undefined,'nested '+inline);
   flushSync(()=>setChild(false));await assertProjection(theme,[black(alpha)],undefined,'parent retained');
  }
  const backdrop=document.querySelector('.settings-modal-backdrop');
  backdrop.classList.add('projection-red');await assertProjection(theme,[rgba(180,20,40,.25)]);
  backdrop.style.opacity='.4';await assertProjection(theme,[rgba(180,20,40,.1)]);
  backdrop.hidden=true;await assertProjection(theme,[]);
  backdrop.hidden=false;await assertProjection(theme,[rgba(180,20,40,.1)]);
  backdrop.style.display='none';await assertProjection(theme,[]);
  backdrop.style.display='';backdrop.style.opacity='1';backdrop.classList.replace('projection-red','projection-blue');
  await assertProjection(theme,[rgba(20,60,200,.4)]);
  backdrop.style.visibility='hidden';await assertProjection(theme,[]);
  backdrop.style.visibility='';await assertProjection(theme,[rgba(20,60,200,.4)]);
  fullscreen=true;flushSync(()=>onFullscreen(true));await settle();
  check(!document.querySelector('.desktop-window-titlebar')&&editor===document.getElementById('retained-editor'),'Fullscreen frame/editor regression');
  fullscreen=false;flushSync(()=>onFullscreen(false));await assertProjection(theme,[rgba(20,60,200,.4)]);
  overlay.visible=false;overlay.dispatchEvent(new Event('geometrychange'));await settle();check(!document.querySelector('.desktop-window-titlebar'),'Hidden overlay kept header');
  overlay.visible=true;overlay.dispatchEvent(new Event('geometrychange'));await assertProjection(theme,[rgba(20,60,200,.4)]);
  await auditBridge().capture('settings-dim-'+theme);
  flushSync(()=>setParent(false));await assertProjection(theme,[]);
  check(!document.querySelector('.desktop-window').style.getPropertyValue('--desktop-window-backdrop-color'),'Idle inline override remained');
  const before=calls.length;await settle();await settle();check(calls.length===before,'Observer/style feedback loop');
  const originalGetStyle=window.getComputedStyle;let idleReads=0;
  window.getComputedStyle=(...args)=>{idleReads++;return originalGetStyle.apply(window,args)};
  await settle();await settle();window.getComputedStyle=originalGetStyle;
  check(idleReads===0,'No-modal observer kept recomputing styles');
  observations.push(theme+' nested/style/fullscreen/restore');
 }
 flushSync(()=>setParent(true));await assertProjection('light',[black(.32)]);
 document.documentElement.dataset.theme='dark';await assertProjection('dark',[black(.56)],undefined,'live theme while dim');
 flushSync(()=>setParent(false));await assertProjection('dark',[]);
 return finish();
});`,
  })
  expect(result).toMatchObject({ mounts: 1, validLayers: true })
  expect(result.observations).toHaveLength(2)
}, 60_000)

it('uses actual media scrims and CSS paint order/opacity, rejects local or hidden overlays, and bounds every layer without dropping contributions', async () => {
  const { result } = await runElectronRendererAudit<{ observations: string[]; mounts: number }>({
    label: 'window-backdrop-media-stacking',
    graphics: 'warp',
    width: 1280,
    height: 820,
    module: `${setup}
runRendererAudit(async()=>{
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;await assertProjection(theme,[]);
  flushSync(()=>setMedia(true));await assertProjection(theme,[black(.9)],undefined,'real media viewer');
  check(latest().length===1,'Shared/media selector double-counted one physical backdrop');
  await auditBridge().capture('media-dim-'+theme);
  flushSync(()=>setMedia(false));await assertProjection(theme,[]);
  observations.push(theme+' real media');
 }
 document.documentElement.dataset.theme='dark';
 const local=scrim('canvas-generation-versions-backdrop',{left:'70px'});
 const hidden=scrim();hidden.hidden=true;const invisible=scrim('',{opacity:'0'});
 const detached=scrim();detached.remove();const display=scrim();display.style.display='none';
 const clipping=document.createElement('div');Object.assign(clipping.style,{position:'fixed',left:'80px',top:'0',width:'200px',height:'200px',overflow:'hidden',transform:'translateZ(0)'});document.body.append(clipping);
 scrim('modal-surface-backdrop',{left:'-80px',width:'1280px',height:'820px'},clipping);
 await assertProjection('dark',[],undefined,'local/hidden/disconnected/clipped');
 const front=scrim('modal-surface-backdrop',{zIndex:'4000',background:'rgb(180 20 40 / .25)',pointerEvents:'none'});front.inert=true;
 const back=scrim('modal-surface-backdrop',{zIndex:'3000',background:'rgb(20 60 200 / .4)'});
 await assertProjection('dark',[rgba(20,60,200,.4),rgba(180,20,40,.25)],undefined,'z index not DOM insertion');
 back.remove();front.remove();local.remove();hidden.remove();invisible.remove();display.remove();clipping.remove();
 const lowContext=document.createElement('div');Object.assign(lowContext.style,{position:'fixed',inset:'0',zIndex:'100',opacity:'.5'});document.body.append(lowContext);
 const low=scrim('modal-surface-backdrop',{zIndex:'99999',background:'rgb(0 0 0 / .4)'},lowContext);
 const high=scrim('modal-surface-backdrop',{zIndex:'200',background:'rgb(0 0 0 / .25)'});
 await assertProjection('dark',[black(.2),black(.25)],undefined,'ancestor stacking context');
 const inner=scrim('modal-surface-backdrop',{background:'rgb(0 0 0 / .5)'},low);
 await assertProjection('dark',[black(.35),black(.25)],undefined,'nested opacity group applied once');
 inner.remove();lowContext.remove();high.remove();await assertProjection('dark',[]);
 const convertible=scrim('modal-surface-backdrop',{background:'color(srgb 0.2 0.4 0.6 / 0.5)'});
 await wait(()=>latest().length===1&&latest()[0].red===51&&latest()[0].green===102&&latest()[0].blue===153,'CSS color canvas conversion');
 check(Math.abs(latest()[0].alpha-.5)<.003,'Converted CSS color alpha lost');convertible.remove();await assertProjection('dark',[]);
 const many=Array.from({length:20},()=>scrim('modal-surface-backdrop',{background:'rgb(0 0 0 / .1)'}));
 await wait(()=>latest().length===1&&Math.abs(latest()[0].alpha-(1-Math.pow(.9,20)))<.00001,'Lossless bounded many layers');
 for(const element of many)element.remove();await assertProjection('dark',[]);
 const animated=scrim('modal-surface-backdrop projection-fade',{background:'rgb(0 0 0 / .4)'});
 await assertProjection('dark',[black(.4)],undefined,'animated opacity reaches final color');
 check(calls.some(layers=>layers.length===1&&layers[0].alpha>0&&layers[0].alpha<.39),'Animation opacity was never synchronized');
 animated.remove();await assertProjection('dark',[]);
 observations.push('paint order/opacity/visibility/color/animation/layer limit');return finish();
});`,
  })
  expect(result.mounts).toBe(1)
  expect(result.observations).toHaveLength(3)
}, 60_000)

it('includes native dialog backdrops only in Main hints, follows top-layer open order, ignores popovers, and releases stale observers', async () => {
  const { result } = await runElectronRendererAudit<{ observations: string[]; mounts: number }>({
    label: 'window-backdrop-native-cleanup',
    graphics: 'warp',
    width: 1280,
    height: 820,
    module: `${setup}
runRendererAudit(async()=>{
 const first=document.createElement('dialog'),second=document.createElement('dialog');
 first.className='projection-native';first.textContent='Native first';first.style.opacity='.2';
 second.className='projection-native second';second.textContent='Native second';
 document.body.append(second,first);
 const popover=document.createElement('div');popover.popover='manual';popover.className='popover-surface';popover.textContent='Ordinary menu';document.body.append(popover);
 const notification=document.createElement('div');notification.setAttribute('role','status');notification.style.cssText='position:fixed;right:16px;top:60px;width:200px;height:30px;pointer-events:none;background:rgba(0,0,0,.1)';document.body.append(notification);
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;const alpha=theme==='dark'?.56:.32;
  popover.showPopover();await assertProjection(theme,[],undefined,'popover must not dim');popover.hidePopover();
  first.show();await assertProjection(theme,[],undefined,'nonmodal dialog must not dim');first.close();
  first.showModal();await assertProjection(theme,[],[rgba(40,70,120,.21)],'native only, no header double dim');
  first.hidden=true;await assertProjection(theme,[],[],'hidden native dialog does not dim');
  first.hidden=false;await assertProjection(theme,[],[rgba(40,70,120,.21)],'native visible again');
  const nativeScrim=scrim('modal-surface-backdrop',{background:'rgb(0 0 0 / .3)'},first);
  await assertProjection(theme,[],[rgba(40,70,120,.21),black(.06)],'DOM inside native already paints above header');
  nativeScrim.remove();await assertProjection(theme,[],[rgba(40,70,120,.21)]);
  second.showModal();await assertProjection(theme,[],[rgba(40,70,120,.21),rgba(120,30,10,.5)],'native activation order differs from DOM');
  second.close();await assertProjection(theme,[],[rgba(40,70,120,.21)],'native child close retains parent');
  first.classList.add('changed');await assertProjection(theme,[],[rgba(10,180,60,.45)],'native pseudo style change');
  first.close();await assertProjection(theme,[]);first.classList.remove('changed');
  flushSync(()=>setParent(true));await assertProjection(theme,[black(alpha)]);
  first.showModal();await assertProjection(theme,[black(alpha)],[black(alpha),rgba(40,70,120,.21)],'DOM under native');
  fullscreen=true;flushSync(()=>onFullscreen(true));await settle();check(!document.querySelector('.desktop-window-titlebar'),'Native/fullscreen header remained');
  fullscreen=false;flushSync(()=>onFullscreen(false));await assertProjection(theme,[black(alpha)],[black(alpha),rgba(40,70,120,.21)]);
  await auditBridge().capture('native-over-dom-'+theme);
  first.close();await assertProjection(theme,[black(alpha)]);
  flushSync(()=>setParent(false));await assertProjection(theme,[]);
  observations.push(theme+' native/popover');
 }
 // Same native hosts can close/reopen in the reverse top-layer order.
 second.showModal();first.showModal();await assertProjection('light',[],[rgba(120,30,10,.5),rgba(40,70,120,.21)]);
 first.close();second.close();await assertProjection('light',[]);
 first.remove();second.remove();popover.remove();notification.remove();
 const host=document.querySelector('.desktop-window');
 const opaque=scrim();await assertProjection('light',[black(.3)]);
 flushSync(()=>root.unmount());await settle();check(same(latest(),[])&&!host.style.getPropertyValue('--desktop-window-backdrop-color'),'Unmount did not clear native or DOM hint');
 const count=calls.length;opaque.style.opacity='.4';document.documentElement.dataset.theme='dark';await settle();
 check(calls.length===count,'Unmount left a live observer');opaque.remove();
 // Host invalidation without a React unmount is also a terminal subscription.
 const standalone=document.createElement('div');standalone.className='desktop-window';document.body.append(standalone);
 const directCalls=[];const dispose=observeWindowBackdrop(standalone,{...frame,setBackdrop:layers=>directCalls.push(layers)});
 const stale=scrim();await wait(()=>directCalls.at(-1)?.length===1,'standalone backdrop');standalone.remove();
 await wait(()=>directCalls.at(-1)?.length===0,'disconnected frame clears hints');
 const disconnectedCount=directCalls.length;stale.style.opacity='.2';await settle();
 check(directCalls.length===disconnectedCount,'Disconnected host retained observer');dispose();dispose();stale.remove();
 fixtureStyle.remove();mount.remove();observations.push('unmount/disconnected/idempotent cleanup');
 return {observations,mounts};
});`,
  })
  expect(result.mounts).toBe(1)
  expect(result.observations).toHaveLength(3)
}, 60_000)

it('reuses only the absent scrim check for an idle React Flow viewport and rediscovers live scrims', async () => {
  const { result } = await runElectronRendererAudit<{ observations: string[]; mounts: number }>({
    label: 'window-backdrop-viewport-discovery',
    graphics: 'warp',
    width: 1280,
    height: 820,
    module: `${setup}
 runRendererAudit(async()=>{
  document.documentElement.dataset.theme='dark';await assertProjection('dark',[]);
  const viewport=document.createElement('div');viewport.className='react-flow__viewport';
  Object.assign(viewport.style,{position:'fixed',inset:'0'});
  const incoming=scrim('viewport-unrelated',{background:'rgb(0 0 0 / .3)'},viewport);
  document.querySelector('.workspace').append(viewport);await settle();
  let traversals=0;const query=viewport.querySelector.bind(viewport);
  viewport.querySelector=(selector)=>{if(selector.includes('.modal-surface-backdrop'))traversals++;return query(selector)};
  for(let index=0;index<4;index++){viewport.style.transform='translateX('+(-2000-index)+'px)';await settle()}
  check(traversals===1,'Expected one proven-negative discovery traversal, got '+traversals);
  await assertProjection('dark',[]);
  incoming.className='modal-surface-backdrop';viewport.style.transform='none';
  await assertProjection('dark',[black(.3)],undefined,'class mutation invalidates negative cache in same batch');
  viewport.style.transform='translateX(-2000px)';
  await assertProjection('dark',[],undefined,'existing inline scrim leaves sampled rail');
  viewport.style.transform='none';
  await assertProjection('dark',[black(.3)],undefined,'known inline scrim still follows viewport geometry');
  incoming.remove();await assertProjection('dark',[]);
  viewport.style.transform='translateX(-2000px)';await settle();
  const move=document.createElement('section');move.append(incoming);
  viewport.append(move);viewport.style.transform='none';
  await assertProjection('dark',[black(.3)],undefined,'new nested child after cache reparent');
  move.remove();await assertProjection('dark',[]);
  flushSync(()=>setParent(true));await assertProjection('dark',[black(.56)],undefined,'true settings portal still discovered');
  document.documentElement.dataset.theme='light';await assertProjection('light',[black(.32)],undefined,'active theme still observed');
  flushSync(()=>setParent(false));await assertProjection('light',[]);
  observations.push('idle viewport / class / subtree / settings portal / theme');
  return finish();
 });`,
  })
  expect(result.mounts).toBe(1)
  expect(result.observations).toHaveLength(1)
}, 60_000)
