import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {WINDOW_TITLEBAR_HEIGHT} from '/src/shared/windowAppearance.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const mount=document.createElement('main');document.body.append(mount);
const root=createRoot(mount);let control;
function App(){
 const [messages,setMessages]=useState(['First failure','Saved','Third failure']),[event,setEvent]=useState(0),[modal,setModal]=useState(false);
 const source=modal?{kind:'modal',instanceId:'owned-settings'}:{kind:'app'};
 control={showMessages:next=>{setMessages(next);setEvent(current=>current+1)},setModal};
 return h('div',null,
  h('header',{className:'desktop-window-titlebar',style:{height:WINDOW_TITLEBAR_HEIGHT},'aria-hidden':true}),
  h('button',{id:'background',style:{marginTop:100}},'Business control'),
  modal?h(ModalSurface,{open:true,portal:true,notificationOwnerId:'owned-settings',labelledBy:'settings-title',onClose:()=>setModal(false),backdropClassName:'settings-modal-backdrop',surfaceClassName:'settings-modal'},
   h('header',{className:'settings-modal-header'},h('h2',{id:'settings-title'},'Settings'),
    h('button',{className:'icon-button modal-close-button',id:'modal-close',type:'button',onClick:()=>setModal(false)},'Close settings')),
   h('input',{id:'modal-draft',defaultValue:'preserve draft'})):null,
  h(NotificationHost,{source},messages[0]?h(NotificationCard,{message:messages[0],error:true,announcementId:'layout-event-'+event+'-0',closeLabel:'Close first',onDismiss:()=>setMessages(current=>current.map((message,index)=>index===0?'':message))}):null),
  h(NotificationHost,{source},messages[1]?h(NotificationCard,{message:messages[1],announcementId:'layout-event-'+event+'-1',closeLabel:'Close second',onDismiss:()=>setMessages(current=>current.map((message,index)=>index===1?'':message))}):null),
  h(NotificationHost,{source},messages[2]?h(NotificationCard,{message:messages[2],error:true,announcementId:'layout-event-'+event+'-2',closeLabel:'Close third',onDismiss:()=>setMessages(current=>current.map((message,index)=>index===2?'':message))}):null));
}
const settle=async()=>{await paint();await paint();await paint()};
const rects=()=>[...document.querySelectorAll('.notification-host')].filter(host=>host.querySelector('.notification-card')).map(host=>host.getBoundingClientRect());
const safeTop=()=>Math.max(...[...document.querySelectorAll('.desktop-window-titlebar,.topbar')].map(bar=>bar.getBoundingClientRect().bottom))+12;
const verify=label=>{
 const boxes=rects();check(boxes.length===3,label+' lost visible Hosts');
 check(Math.abs(boxes[0].top-safeTop())<1,label+' must start 12px below the visible titlebar without a page banner');
 boxes.forEach((box,index)=>{
  check(Math.abs(box.right-(innerWidth-16))<1&&box.left>=0&&box.bottom<=innerHeight-15,label+' escaped window coordinates');
  if(index)check(box.top>=boxes[index-1].bottom+7.5,label+' Hosts overlap or lost their 8px gap');
 });
 return boxes.map(box=>({top:box.top,right:box.right,height:box.height}));
};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(App)));await settle();
 const observations=[];
 for(const [width,height] of [[1280,820],[1440,900]])for(const theme of ['dark','light'])for(const zoom of [1,1.25,1.5]){
  await auditBridge().viewport({width,height,zoom});document.documentElement.dataset.theme=theme;
  const background=document.getElementById('background');background.focus();
  flushSync(()=>control.showMessages(['第一条错误：'+ '长中文和English content '.repeat(50),'Saved successfully','Third error detail']));
  await settle();
  check(document.activeElement===background,'Showing or repositioning notifications must not take focus');
  observations.push({width,height,theme,zoom,boxes:verify(theme+' '+width+' '+zoom)});
  const card=document.querySelector('.notification-card'),content=card.querySelector('.notification-card__content');
  check(content.scrollHeight>content.clientHeight,'Long content must remain scrollable within its shared column budget');
  const close=card.querySelector('.notification-dismiss'),box=close.getBoundingClientRect();
  check(box.width>=32&&box.height>=32&&close.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),'Long text obstructs the close target');
  await auditBridge().capture('notification-column-'+width+'-'+theme+'-'+Math.round(zoom*100));
 }
 await auditBridge().viewport({width:1280,height:820,zoom:1});
 flushSync(()=>control.showMessages(['Toolbar failure','Toolbar saved','Toolbar third failure']));await settle();
 const toolbar=document.createElement('header');toolbar.className='canvas-toolbar';Object.assign(toolbar.style,{position:'fixed',top:WINDOW_TITLEBAR_HEIGHT+'px',left:'56px',right:'0',height:'48px'});document.body.append(toolbar);await settle();
 check(Math.abs(rects()[0].top-(WINDOW_TITLEBAR_HEIGHT+48+12))<1,'Functional toolbar must protect its controls after shell banner removal');
 toolbar.hidden=true;await settle();check(Math.abs(rects()[0].top-safeTop())<1,'Hidden toolbar still reserves notification space');
 toolbar.remove();await settle();
 flushSync(()=>control.showMessages(['First failure','Saved','Third failure']));await settle();
 document.getElementById('background').focus();
 const close=document.querySelector('[aria-label="Close first"]');close.focus();
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Enter'});
 await settle();
 check(!document.querySelector('[aria-label="Close first"]'),'Keyboard dismissal did not remove the selected notification');
 check(document.activeElement===document.getElementById('background'),'Keyboard dismissal must restore the previous valid focus');
 const after=rects();check(after.length===2&&Math.abs(after[0].top-safeTop())<1&&after[1].top>=after[0].bottom+7.5,'Removing an empty Host must repack the column');
 flushSync(()=>{control.showMessages(['Modal first','Modal success','Modal third']);control.setModal(true)});await settle();
 const owner=document.querySelector('[data-notification-owner-id="owned-settings"]'),draft=document.getElementById('modal-draft');draft.focus();
 const modalBoxes=rects();
 check(modalBoxes.length===3&&modalBoxes.every((box,index)=>index===0||box.top>=modalBoxes[index-1].bottom+7.5),'Modal Hosts overlap');
 const modalClose=document.getElementById('modal-close'),closeBox=modalClose.getBoundingClientRect();
 check(modalClose.contains(document.elementFromPoint(closeBox.x+closeBox.width/2,closeBox.y+closeBox.height/2)),'Notifications cover the modal close action');
 check([...document.querySelectorAll('.notification-host')].every(host=>owner.contains(host)&&host.matches(':popover-open')&&!host.closest('[inert]')),'Modal notifications must stay in the legal interaction root');
 check(document.getElementById('background').closest('[inert]'),'Top-layer notifications unlocked the business background');
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});
 check(document.activeElement===document.querySelector('[aria-label="Close first"]'),'Native Tab must reach the owned notification action');
 await auditBridge().capture('notification-column-owned-modal');
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Enter'});
 await settle();
 check(document.activeElement===draft&&draft.value==='preserve draft','Modal dismissal must restore draft focus without changing content');
 check(document.getElementById('background').closest('[inert]'),'Dismissal unlocked the background');
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});
 await settle();check(!document.querySelector('[data-notification-owner-id]'),'Escape must close only the current modal');
 // Layout cases are independent newly displayed events, never immortal notices.
 // Preserve the actual product lifetime after the lengthy viewport matrix.
 flushSync(()=>control.showMessages(['Timed failure','Timed saved','Timed third failure']));await settle();
 await new Promise(resolve=>setTimeout(resolve,2800));check(rects().length===3,'New layout events expire before their actual 3000ms lifetime');
 await wait(()=>rects().length===0,'all three actual layout events expire after3000ms',1000);
 return {observations,keyboardDismissal:true,modalOwnership:true,focusPreserved:true,repacking:true,lifetime3000Ms:true};
});`

it('coordinates multiple visible Hosts below the window bars without focus or modal boundary changes', async () => {
  const audit = await runElectronRendererAudit<{
    observations: unknown[]
    keyboardDismissal: boolean
    modalOwnership: boolean
    focusPreserved: boolean
    repacking: boolean
    lifetime3000Ms: boolean
  }>({ label: 'notification-shared-column', module, width: 1280, height: 820, graphics: 'warp' })
  expect(audit.result.observations).toHaveLength(12)
  expect(audit.result).toMatchObject({
    keyboardDismissal: true,
    modalOwnership: true,
    focusPreserved: true,
    repacking: true,
    lifetime3000Ms: true,
  })
}, 60_000)

const reconnectModule = `
import {registerNotificationHost} from '/src/renderer/src/app/NotificationLayout.ts';
import {WINDOW_TITLEBAR_HEIGHT} from '/src/shared/windowAppearance.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app/notifications.css';
runRendererAudit(async()=>{
 const focus=document.createElement('button');focus.textContent='Keep business focus';document.body.append(focus);focus.focus();
 const branch=document.createElement('section'),host=document.createElement('aside');
 host.className='notification-host';host.dataset.notificationHost='true';host.setAttribute('popover','manual');
 const card=document.createElement('div');card.className='toast notification-card';
 const message=document.createElement('span');message.className='notification-card__content';message.textContent='Retained lifecycle failure';
 const close=document.createElement('button');close.className='notification-dismiss';close.textContent='Dismiss';close.setAttribute('aria-label','Dismiss retained error');
 close.addEventListener('click',()=>card.remove());card.append(message,close);host.append(card);branch.append(host);
 const settle=async()=>{await paint();await paint()};
 // Real Chromium must not be asked to open a disconnected native popover.
 const release=registerNotificationHost(host);
 await settle();check(!host.isConnected&&!host.matches(':popover-open'),'Detached registration must stay pending');
 document.body.append(branch);await settle();
 check(host.matches(':popover-open')&&document.activeElement===focus,'Attachment must open without stealing focus');
 const before=host.getBoundingClientRect();
 check(Math.abs(before.right-(innerWidth-16))<1&&Math.abs(before.top-(WINDOW_TITLEBAR_HEIGHT+12))<1,'Connected Host lost window coordinates');
 branch.remove();await settle();
 check(!host.isConnected&&!host.matches(':popover-open'),'Detachment must close the native top-layer presentation');
 document.body.append(branch);await settle();
 check(host.matches(':popover-open')&&host.querySelector('.notification-card')===card&&document.activeElement===focus,'Reattachment must restore the registered Host and original content');
 const after=host.getBoundingClientRect();check(Math.abs(after.top-before.top)<1&&Math.abs(after.right-before.right)<1,'Reconnection did not restore shared placement');
 const box=close.getBoundingClientRect();check(close.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),'Reconnected close action is occluded');
 await auditBridge().capture('notification-reconnected-owned-host');
 // Cleanup before the queued observer frame prevents any old-session resurrection.
 branch.remove();document.body.append(branch);release();await settle();
 check(!host.matches(':popover-open'),'A released registration reopened from a queued mutation');
 branch.remove();document.body.append(branch);await settle();
 check(!host.matches(':popover-open'),'An obsolete registration revived after another attachment');
 const nextRelease=registerNotificationHost(host);await settle();
 check(host.matches(':popover-open'),'A fresh registration must remain usable after previous teardown');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:box.x+box.width/2,y:box.y+box.height/2,button:'left'});
 await settle();check(!host.querySelector('.notification-card'),'Native dismissal failed after lifecycle recovery');
 nextRelease();branch.remove();focus.remove();
 return {detachedRegistration:true,reconnectedPresentation:true,focusPreserved:true,queuedCleanup:true,nativeDismissal:true};
});`

it('defers disconnected popovers and restores the same Host after reattachment without reviving a released registration', async () => {
  const audit = await runElectronRendererAudit<{
    detachedRegistration: boolean
    reconnectedPresentation: boolean
    focusPreserved: boolean
    queuedCleanup: boolean
    nativeDismissal: boolean
  }>({ label: 'notification-detach-reconnect', module: reconnectModule, width: 1280, height: 820, graphics: 'warp' })
  expect(audit.result).toEqual({
    detachedRegistration: true,
    reconnectedPresentation: true,
    focusPreserved: true,
    queuedCleanup: true,
    nativeDismissal: true,
  })
}, 60_000)
