import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

it('passes notification decoration hits to Canvas while preserving message scrolling and native actions', async () => {
  const { result } = await runElectronRendererAudit<{
    exactHistoryHit: boolean
    decorationHits: number
    nativeActions: number
    nativeScroll: boolean
    messageSelection: boolean
    focusRestored: boolean
  }>({
    label: 'notification-decoration-hit-targets',
    width: 1280,
    height: 900,
    graphics: 'warp',
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {UserPreferenceSaveNotice} from '/src/renderer/src/app/UserPreferenceSaveNotice.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const mount=document.createElement('main');document.body.append(mount);
let control,nativeActions=0,historyClicks=0,retries=0,decorationHits=0;
const originalMessage='生成任务已创建，正在准备提交。可在生成任务历史查看状态。';
function App(){
 const [message,setMessage]=useState(originalMessage),[preference,setPreference]=useState(false);
 control={setMessage,setPreference};
 return h('div',null,
  h('header',{className:'desktop-window-titlebar',style:{position:'fixed',top:0,left:0,right:0,height:30}}),
  h('header',{className:'canvas-toolbar',style:{position:'fixed',top:30,left:56,right:0,height:48}}),
  h('button',{id:'history',type:'button','aria-label':'版本管理',style:{position:'fixed',left:1199.265,top:123.52,width:35.735,height:35.84,padding:0},onClick:event=>{check(event.nativeEvent.isTrusted,'History must receive native input');historyClicks++}},'0'),
  h('button',{id:'under-decoration',type:'button',style:{position:'fixed',left:0,top:0,width:2,height:2,padding:0},onClick:event=>{check(event.nativeEvent.isTrusted,'Decoration must pass a native click');decorationHits++}},' '),
  h(NotificationHost,null,preference?h(UserPreferenceSaveNotice,{failed:{appearanceTheme:'light'},retrying:false,language:'en',onRetry:async()=>{retries++}}):h(NotificationCard,{message,closeLabel:'Close generation receipt',onDismiss:()=>setMessage('')})));
}
const root=createRoot(mount),settle=async()=>{await paint();await paint();await paint()};
const card=()=>document.querySelector('.notification-card');
const hit=(element,x,y)=>element.contains(document.elementFromPoint(x,y));
async function click(element,x,y){
 const rect=element.getBoundingClientRect();x??=rect.x+rect.width/2;y??=rect.y+rect.height/2;
 check(hit(element,x,y)&&!element.closest('[inert]'),'Native pointer target is obstructed: '+element.id+' '+x+','+y);
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});
 nativeActions++;await settle();
}
async function throughDecoration(x,y){
 const behind=document.getElementById('under-decoration');Object.assign(behind.style,{left:(x-1)+'px',top:(y-1)+'px'});
 await paint();await click(behind,x,y);
}
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(App)));await settle();
 const history=document.getElementById('history'),box=history.getBoundingClientRect();
 check(Math.abs(box.x+box.width/2-1217.1325)<0.1&&Math.abs(box.y+box.height/2-141.44)<0.1,'Measured history fixture drifted');
 const note=card().getBoundingClientRect();check(Math.abs(note.top-90)<1&&Math.abs(note.right-1264)<1,'Receipt must use the actual failure placement');
 const content=card().querySelector('.notification-card__content'),textBox=content.getBoundingClientRect(),close=card().querySelector('.notification-dismiss'),closeBox=close.getBoundingClientRect();
 const contains=(rect,x,y)=>x>=rect.left&&x<rect.right&&y>=rect.top&&y<rect.bottom,hx=box.x+box.width/2,hy=box.y+box.height/2;
 check(contains(note,hx,hy)&&!contains(textBox,hx,hy)&&!contains(closeBox,hx,hy),'Original history center must fall on card decoration outside message/actions: '+JSON.stringify({history:box.toJSON(),text:textBox.toJSON(),dismiss:closeBox.toJSON(),card:note.toJSON()}));
 await click(history);check(historyClicks===1,'Column gap must reach the original version action once');
 await throughDecoration(note.left+3,note.top+3);
 await throughDecoration((textBox.right+closeBox.left)/2,note.top+note.height/2);
 await auditBridge().capture('canvas-history-through-receipt-decoration');
 // Text remains selectable and a pointer target, rather than passing through
 // the entire notification as an inert bitmap.
 check(hit(content,textBox.x+8,textBox.y+8),'Message content lost its hit target');
 const range=document.createRange();range.selectNodeContents(content);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
 check(selection.toString()===originalMessage,'Message must remain selectable');selection.removeAllRanges();
 history.focus();await click(close);check(!card()&&historyClicks===1,'Dismiss must not fall through to History');
 check(document.activeElement===history,'Dismiss must restore the previously focused Canvas action');
 flushSync(()=>control.setMessage('Scrollable response failure. '.repeat(600)));await settle();
 const longContent=card().querySelector('.notification-card__content'),longBox=longContent.getBoundingClientRect();
 check(longContent.scrollHeight>longContent.clientHeight,'Long response error must have its bounded scroll area');
 check(hit(longContent,longBox.x+longBox.width/2,longBox.y+longBox.height/2),'Long text cannot receive native scrolling');
 await auditBridge().input({type:'mouseWheel',x:Math.round(longBox.x+longBox.width/2),y:Math.round(longBox.y+longBox.height/2),deltaY:-300});
 await settle();check(longContent.scrollTop>0,'Native wheel must scroll the message');
 await auditBridge().capture('notification-content-scroll-retained');
 await click(card().querySelector('.notification-dismiss'));check(!card(),'Long error close control is native-clickable');
 flushSync(()=>control.setPreference(true));await settle();
 const actions=card().querySelector('.notification-card__actions'),retry=actions.querySelector('.secondary-button'),dismiss=actions.querySelector('.notification-dismiss');
 const retryBox=retry.getBoundingClientRect(),dismissBox=dismiss.getBoundingClientRect();
 check(dismissBox.left>retryBox.right,'Retry and dismiss require an action gap');
 await throughDecoration((retryBox.right+dismissBox.left)/2,Math.max(retryBox.top,dismissBox.top)+Math.min(retryBox.height,dismissBox.height)/2);
 await click(retry);check(retries===1,'Native preference retry must remain an action');
 await click(dismiss);check(!card()&&retries===1&&historyClicks===1,'Dismiss must not retry or activate an underlying action');
 check(decorationHits===3,'Only decoration gaps pass through to their underlying native target');
 root.unmount();mount.remove();
 return {exactHistoryHit:true,decorationHits,nativeActions,nativeScroll:true,messageSelection:true,focusRestored:true};
});`,
  })
  expect(result).toMatchObject({
    exactHistoryHit: true,
    decorationHits: 3,
    nativeScroll: true,
    messageSelection: true,
    focusRestored: true,
  })
  expect(result.nativeActions).toBe(8)
}, 60_000)
