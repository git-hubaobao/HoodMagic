import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {UserPreferenceSaveNotice} from '/src/renderer/src/app/UserPreferenceSaveNotice.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {lockWindowCloseBackground} from '/src/renderer/src/hooks/modalBackground.ts';
import {WINDOW_TITLEBAR_HEIGHT} from '/src/shared/windowAppearance.ts';
import '/src/renderer/src/styles/renderer.css';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);
const root=createRoot(host);
let setMessage,setDepth;
function App(){
 const [message,update]=useState('Local failure '+ 'long message '.repeat(24));
 const [depth,updateDepth]=useState(0);setMessage=update;setDepth=updateDepth;
 return h('div',{className:'app-shell'},h('button',{id:'background'},'Canvas background'),
  h(NotificationHost,{source:depth>0?{kind:'modal',instanceId:depth===2?'nested':'settings'}:{kind:'canvas',itemId:'canvas-A',sessionId:'visit-1'}},h(NotificationCard,{message,error:true,closeLabel:'Close',onDismiss:()=>update('')})),
  depth>0?h(ModalSurface,{open:true,portal:true,notificationOwnerId:'settings',labelledBy:'settings-title',onClose:()=>{},children:[
   h('h2',{key:'title',id:'settings-title'},'Settings'),h('button',{key:'control',id:'settings-control'},'Setting'),
   h(depth===3?'div':'footer',{key:'footer',className:depth===3?'settings-save-button-slot':undefined,style:{width:500,paddingTop:48}},h('button',{id:'settings-save'},'Save settings')),
   depth===2?h(ModalSurface,{key:'nested',open:true,portal:true,notificationOwnerId:'nested',labelledBy:'nested-title',onClose:()=>{},children:[
    h('h2',{key:'title',id:'nested-title'},'Nested editor'),h('textarea',{key:'input',id:'draft',defaultValue:'preserve draft'})
   ]}):null
  ]}):null);
}
runRendererAudit(async()=>{
 console.info('notification audit: render');
 flushSync(()=>root.render(h(App)));await paint();
 console.info('notification audit: rendered');
 const results=[];
 for(const depth of [0,1,3,2]){
  console.info('notification audit: depth '+depth);
  flushSync(()=>{setDepth(depth);setMessage('Local failure '+ 'long message '.repeat(24))});await paint();
  const button=document.querySelector('.notification-dismiss');check(button,'Missing close control');
  const box=button.getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;
  check(box.width>=32&&box.height>=32,'Dismiss hit target must be >=32px');
  const hit=document.elementFromPoint(x,y);
  check(button===hit||button.contains(hit),'Real pointer is obstructed at depth '+depth);
  check(!button.closest('[inert],[aria-hidden="true"]'),'Notification is inert at depth '+depth);
  if(depth>0)check(document.getElementById('background').closest('[inert]'),'Modal must still lock business background');
  const notice=button.closest('.notification-host'),note=notice.getBoundingClientRect();
  check(Math.abs(note.right-(innerWidth-16))<1&&note.top>=WINDOW_TITLEBAR_HEIGHT+12,'Feedback must occupy the window upper-right safe area');
  check(!notice.style.bottom&&notice.style.top,'Legacy inline bottom must not override the shared top coordinate');
  check(notice.matches(':popover-open'),'Feedback must escape modal clipping in its owned top layer');
  if(depth===2){
   document.getElementById('draft').focus();
   for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});
   // Chromium makes overflowing content keyboard-scrollable. It stays in the same modal owner.
   if(document.activeElement?.matches('.notification-card__content')){
    const content=document.activeElement;
    check(content.scrollHeight>content.clientHeight,'Only genuinely scrollable feedback may add a Tab stop');
    for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});
   }
   check(document.activeElement===button,'Native Tab must include the owned notification close control');
  }
  await auditBridge().capture('notification-depth-'+depth);
  for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});
  await paint();check(!document.querySelector('.error-toast'),'Trusted pointer must dismiss error');
  if(depth===2)check(document.getElementById('draft').value==='preserve draft','Dismissing must not clear draft');
  results.push({depth,trustedPointer:true,hitTarget:[box.width,box.height]});
 }
 const release=lockWindowCloseBackground(document);
 check(!document.body.inert,'Close guard cannot inert body or block save decisions');
 check(!document.getElementById('draft').closest('[inert]'),'Top recovery decision must remain interactive during close');
 release();
 flushSync(()=>setDepth(0));await paint();
 const releaseA=lockWindowCloseBackground(document),releaseB=lockWindowCloseBackground(document);
 check(!document.body.inert&&document.getElementById('background').closest('[inert]'),'Close lock only blocks business branches');
 releaseA();check(document.getElementById('background').closest('[inert]'),'One close owner cannot release another owner');
 releaseB();check(!document.getElementById('background').closest('[inert]'),'Last close owner restores original background');
 // Growing bottom composers and page footers must not move the upper-right column.
 const action=document.createElement('footer');host.append(action);
 Object.assign(action.style,{position:'fixed',left:'250px',right:'24px',bottom:'16px',height:'120px'});
 action.className='dream-composer-dock';
 const clearAction=async(label)=>{
  await paint();await paint();await paint();
  const note=document.querySelector('.notification-host').getBoundingClientRect(),control=action.getBoundingClientRect();
  check(note.bottom<=control.top-11,label+' feedback overlaps action');
  check(Math.abs(note.top-(WINDOW_TITLEBAR_HEIGHT+12))<1&&Math.abs(note.right-(innerWidth-16))<1,label+' moved the notification from the shared upper-right position');
  check(note.top>=0&&note.right<=innerWidth,label+' feedback exceeds viewport');
 };
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;
  flushSync(()=>setMessage('Local failure '+ 'long message '.repeat(24)));
  await clearAction(theme+' composer');
  action.style.height='220px';await clearAction(theme+' growing composer');
  action.style.height='48px';action.className='director-editor-footer';await clearAction(theme+' director footer');
  action.className='dream-composer-dock';action.style.height='120px';
 }
 action.remove();
 const failed={appearanceTheme:'light'};let retries=0,setRetrying;
 function PreferenceApp(){
  const [retrying,update]=useState(false);setRetrying=update;
  return h(NotificationHost,null,h(UserPreferenceSaveNotice,{failed,retrying,language:'en',onRetry:async()=>{retries++}}));
 }
 flushSync(()=>root.render(h(PreferenceApp)));await paint();
 const pointer=async(button)=>{
  const box=button.getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;
  check(button.contains(document.elementFromPoint(x,y)),'Preference feedback is covered');
  for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,button:'left'});
  await paint();
 };
 await pointer(document.querySelector('.notification-card__actions .secondary-button'));
 check(retries===1,'Native pointer must invoke explicit retry');
 await pointer(document.querySelector('.notification-dismiss'));
 check(!document.querySelector('.error-toast')&&failed.appearanceTheme==='light'&&retries===1,'Dismiss must only hide feedback, not save or discard failed settings');
 flushSync(()=>setRetrying(true));await paint();
 flushSync(()=>setRetrying(false));await paint();
 check(document.querySelector('.error-toast'),'A real retry failure must become visible again');
 return {results,preferenceNotice:true};
});`

it('keeps real notification pointer targets available above ordinary and nested modal surfaces', async () => {
  const audit = await runElectronRendererAudit<{ results: { depth: number }[]; preferenceNotice: boolean }>({
    label: 'ui-notification-ownership',
    module,
    width: 1264,
    height: 813,
    graphics: 'warp',
  })
  expect(audit.result.results.map((entry) => entry.depth)).toEqual([0, 1, 3, 2])
  expect(audit.result.preferenceNotice).toBe(true)
}, 60000)

const mediaModule = (scenario: string) => `
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {useModalFocus} from '/src/renderer/src/hooks/useModalFocus.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/mediaWorkspace/mediaWorkspace.css';
import '/src/renderer/src/features/mediaWindow/mediaWindow.css';
import '/src/renderer/src/components/generation/video-annotation-session-input.css';
import '/src/renderer/src/components/generation/video-composer.css';
import '/src/renderer/src/components/generation/video-annotation-editor.css';
import '/src/renderer/src/components/generation/ImageMaskEditor.css';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const scenario=${JSON.stringify(scenario)},host=document.createElement('main');document.body.append(host);
const root=createRoot(host);let setMode,setMessage,actions=0,expectedActions=0,rangeInputs=0;
const button=(label,key)=>h('button',{key,id:key,type:'button','aria-label':label,onClick:event=>{check(event.nativeEvent.isTrusted,'Media action must be a native click');actions++},style:{minHeight:34}},label);
const range=key=>h('input',{id:key,type:'range',min:0,max:100,defaultValue:0,'aria-label':'Video time',onChange:event=>{check(event.nativeEvent.isTrusted,'Timebar must receive native input');rangeInputs++},style:{flex:1,minWidth:80}});
const timebar=()=>h('div',{className:'video-annotation-timebar',style:{flexShrink:0}},button('Play','media-play'),range('media-time'),h('output',null,'00:00 / 00:05'),button('Mute','media-mute'));
const tools=kind=>h('div',{className:kind==='image'?'image-mask-editor__tools':'video-advanced-editor__tools',role:'toolbar','aria-label':'Marking tools',style:{flexShrink:0,justifyContent:'space-between',margin:'0 16px'}},
 button('Select','media-select'),button('Brush','media-brush'),button('Undo','media-undo'),button('Redo','media-redo'));
function Decision({pending}){
 const ref=useRef(null);useModalFocus({active:true,dialogRef:ref,onClose:()=>{}});
 return h('section',{ref,className:pending?'video-annotation-working-notice':'media-window__leave',role:'alertdialog','aria-modal':true,'data-window-close-decision':true,'data-notification-owner-id':pending?'decision-pending':'decision-leave',tabIndex:-1,
  style:pending?{position:'absolute',left:16,right:16,bottom:16,padding:16,background:'var(--surface-raised)'}:undefined},
  h('p',null,pending?'说明或当前帧尚未添加。请选择添加当前帧、继续编辑或放弃未添加内容。':'编辑尚未保存。先保存草稿可保留标注；放弃只撤销未保存的内容。'),
  pending?h('div',null,button('添加当前帧','decision-save'),button('继续编辑','decision-keep'),button('放弃未添加内容','decision-discard'))
   :[button('保存草稿','decision-save'),button('放弃未保存更改','decision-discard'),button('继续编辑','decision-keep')]);
}
function App(){
 const [mode,updateMode]=useState('video'),[message,updateMessage]=useState('无法打开画板媒体窗口。请确认原件和节点仍可用后重试。');setMode=updateMode;setMessage=updateMessage;
 const video=h('div',{className:'video-advanced-editor--annotations',style:{flexShrink:0}},
  timebar(),tools('video'),h('div',{className:'video-advanced-editor__session',style:{margin:16}},h('div',{className:'video-annotation-session-input'},
   h('div',{style:{flex:1}},'00:00 视频帧标注 latest-tail-Z!'),h('div',{className:'video-annotation-session-input__action'},button('保存','media-save')))));
 const image=h('div',{style:{flexShrink:0}},tools('image'),h('div',{className:'image-mask-editor__prompt-dock',style:{margin:16}},h('textarea',{defaultValue:'Current image edit prompt'}),
  h('div',{className:'media-composer__toolbar',style:{display:'flex',justifyContent:'flex-end',padding:8}},
   h('div',{className:'image-mask-editor__submit-actions'},button('保存草稿','media-save'),button('生成','media-generate')))));
 const preview=h('div',{'data-media-workspace-video-controls':true,style:{display:'flex',alignItems:'center',gap:8,flexShrink:0,margin:16,padding:8}},
  button('Play preview','media-save'),range('preview-time'),button('Mute preview','preview-mute'));
 return h('div',null,h('button',{id:'background'},'Canvas background'),
  h(NotificationHost,{source:{kind:'modal',instanceId:mode==='leave'||mode==='pending'?'decision-'+mode:'media'}},h(NotificationCard,{message,error:true,closeLabel:'关闭通知',onDismiss:()=>updateMessage('')})),
  h(ModalSurface,{open:true,portal:true,notificationOwnerId:'media',labelledBy:'media-title',backdropClassName:'media-workspace-backdrop',surfaceClassName:'media-workspace-dialog',onClose:()=>{}},
   h('div',{className:'media-workspace-dialog__body'},h('main',{className:'media-window'},
    h('header',{className:'media-window__edit-toolbar'},h('strong',{id:'media-title'},'高级编辑')),
    h('div',{style:{flex:1,minHeight:0,background:'var(--surface-control)',margin:12}},'原比例媒体区'),
    mode==='image'?image:mode==='preview'?preview:video,mode==='leave'||mode==='pending'?h(Decision,{pending:mode==='pending'}):null))));
}
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(App)));await paint();flushSync(()=>setMode(scenario));await paint();
 const results=[];
 for(const theme of ['dark','light'])for(const zoom of [1,1.25,1.5]){
  document.documentElement.dataset.theme=theme;
  await auditBridge().viewport({width:zoom===1?1264:980,height:zoom===1?813:640,zoom});
  if(scenario==='video')document.querySelector('.video-annotation-session-input').style.minHeight=zoom===1.25?'112px':'64px';
  // Hidden playback bars must not keep reserving space; the marking tools then
  // become the highest visible protected controls in the same media owner.
  if(scenario==='video')document.querySelector('.video-annotation-timebar').hidden=zoom===1.25;
  if(scenario==='image')document.querySelector('.media-composer__toolbar').style.paddingBottom=zoom===1.25?'40px':'8px';
  flushSync(()=>setMessage('无法打开画板媒体窗口。请确认原件和节点仍可用后重试。'+(zoom===1.5?' 长错误详情用于检查内部滚动与关闭按钮。'.repeat(24):'')));
  await paint();await paint();await paint();
  const notice=document.querySelector('.notification-host'),card=notice.querySelector('.notification-card');
  const owner=document.querySelector(scenario==='leave'||scenario==='pending'?'[data-window-close-decision]':'.media-workspace-dialog');
  const save=document.getElementById(scenario==='leave'||scenario==='pending'?'decision-save':'media-save');
  const protectedSelector=scenario==='video'?'.video-annotation-timebar,.video-advanced-editor__tools,.video-advanced-editor__session':scenario==='image'?'.image-mask-editor__tools,.media-composer__toolbar':scenario==='preview'?'[data-media-workspace-video-controls]':':scope > button,:scope > div > button';
  const protectedBars=[...owner.querySelectorAll(protectedSelector)].filter(element=>!element.closest('[hidden]')&&element.getBoundingClientRect().height>0);
  const control=protectedBars.map(element=>element.getBoundingClientRect()).sort((a,b)=>a.top-b.top)[0];
  const note=notice.getBoundingClientRect(),bar=document.querySelector('.media-window__edit-toolbar').getBoundingClientRect();
  const saveBox=save.getBoundingClientRect(),x=saveBox.x+saveBox.width/2,y=saveBox.y+saveBox.height/2;
  const hit=document.elementFromPoint(x,y),clear=hit===save||save.contains(hit);
  const facts={scenario,theme,zoom,notice:{left:note.left,top:note.top,right:note.right,bottom:note.bottom},actions:{top:control.top,bottom:control.bottom},saveHit:clear,protectedBars:protectedBars.map(element=>({selector:element.className||element.tagName,top:element.getBoundingClientRect().top})),maxHeight:parseFloat(notice.style.getPropertyValue('--notification-max-height'))};
  console.info('MEDIA_NOTIFICATION_GEOMETRY:'+JSON.stringify(facts));
  await auditBridge().capture('notification-'+scenario+'-'+theme+'-'+Math.round(zoom*100));
  check(owner.contains(notice),'Notification must remain physically owned by the top media interaction');
  check(!notice.closest('[inert]')&&document.getElementById('background').closest('[inert]'),'Notification ownership must preserve background lock');
  check(note.left>=0&&Math.abs(note.right-(innerWidth-16))<1&&Math.abs(note.top-(bar.bottom+12))<1&&note.bottom<=innerHeight-15,'Media feedback must use the window upper-right coordinates beyond modal clipping: '+JSON.stringify(facts));
  check(clear,scenario+' Save pointer is covered by feedback');
  const protectedButtons=[...new Set(protectedBars.flatMap(bar=>bar.matches('button')?[bar]:[...bar.querySelectorAll('button')]))];
  const before=actions;
  for(const action of protectedButtons){
   const box=action.getBoundingClientRect(),px=box.x+box.width/2,py=box.y+box.height/2;
   check(action.contains(document.elementFromPoint(px,py)),'Feedback covers media tool/playback/decision action '+action.id+': '+JSON.stringify(facts));
   for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:px*zoom,y:py*zoom,button:'left'});await paint();
  }
  expectedActions+=protectedButtons.length;
  check(actions===before+protectedButtons.length,'Every native tool/playback/Save/decision must reach its action exactly once');
  for(const input of protectedBars.flatMap(bar=>[...bar.querySelectorAll('input[type=range]')])){
   const box=input.getBoundingClientRect(),px=box.x+box.width*(Number(input.value)<50?.75:.25),py=box.y+box.height/2,count=rangeInputs;
   check(input===document.elementFromPoint(px,py),'Feedback covers video timebar native hit target');
   for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:px*zoom,y:py*zoom,button:'left'});await paint();
   check(rangeInputs>count,'Native timebar input did not change');
  }
  check(note.bottom<=control.top-11,scenario+' notification overlaps primary actions: '+JSON.stringify(facts));
  const content=card.querySelector('.notification-card__content'),longScrolled=content.scrollHeight>content.clientHeight;
  if(zoom===1.5){check(longScrolled,'Long media note must scroll within its clamped height');check(note.height<=facts.maxHeight+1,'Long media note exceeds clamped height')}
  facts.longScrolled=longScrolled;facts.nativeTargets=protectedButtons.length;
  const dismiss=card.querySelector('.notification-dismiss'),box=dismiss.getBoundingClientRect(),dx=box.x+box.width/2,dy=box.y+box.height/2;
  check(box.height>=32&&box.top>=note.top&&box.bottom<=note.bottom,'Dismiss target must fit inside the clamped card');
  check(dismiss.contains(document.elementFromPoint(dx,dy)),'Notification dismiss must remain reachable');
  for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:dx*zoom,y:dy*zoom,button:'left'});await paint();
  check(!document.querySelector('.notification-card')&&actions===before+protectedButtons.length,'Dismiss must not trigger Save, playback or discard');
  check(document.getElementById('background').closest('[inert]'),'Native notification dismissal must not unlock the background');
  results.push(facts);
 }
 return {results,actions,expectedActions,rangeInputs};
});`

it.each(['video', 'image', 'preview', 'leave', 'pending'])(
  'keeps media %s save and decision actions clear of owned notifications',
  async (scenario) => {
    const audit = await runElectronRendererAudit<{
      results: { saveHit: boolean; longScrolled: boolean; zoom: number }[]
      actions: number
      expectedActions: number
      rangeInputs: number
    }>({
      label: `notification-media-${scenario}`,
      module: mediaModule(scenario),
      width: 1264,
      height: 813,
      graphics: 'warp',
    })
    expect(audit.result.results).toHaveLength(6)
    expect(audit.result.results.every((entry) => entry.saveHit)).toBe(true)
    expect(audit.result.actions).toBe(audit.result.expectedActions)
    expect(audit.result.results.filter((entry) => entry.zoom === 1.5).every((entry) => entry.longScrolled)).toBe(true)
    if (scenario === 'video' || scenario === 'preview') expect(audit.result.rangeInputs).toBeGreaterThan(0)
  },
  60000,
)
