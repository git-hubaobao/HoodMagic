import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {useAppNotifications} from '/src/renderer/src/app/useAppNotifications.ts';
import {notificationSourceKey} from '/src/renderer/src/app/NotificationOwnership.ts';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {NewTaskDialog} from '/src/renderer/src/components/workspace/NewTaskDialog.tsx';
import {activeModalRoot,modalNotificationId} from '/src/renderer/src/hooks/modalBackground.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/mediaWorkspace/mediaWorkspace.css';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
let control,sequence=0,currentZoom=1;
function App(){
 const notices=useAppNotifications(),[task,setTask]=useState('A'),[modal,setModal]=useState(),[nested,setNested]=useState(false);
 const source=useMemo(()=>({kind:task==='chat'?'workspace':'canvas',itemId:task,sessionId:'visit-'+(++sequence)}),[task]);
 const callbacks=useMemo(()=>notices.bindNotifications(source),[source,notices.bindNotifications]);
 const close=()=>setModal(undefined);
 control={...notices,callbacks,source,setTask,setModal,setNested};
 const shell=modal&&modal.kind!=='new-task'?h(ModalSurface,{open:true,portal:true,notificationOwnerId:modal.id,labelledBy:'modal-title',onClose:close,
  backdropClassName:modal.kind==='media'?'media-workspace-backdrop':'settings-modal-backdrop',
  surfaceClassName:modal.kind==='media'?'media-workspace-dialog':'settings-modal'},
  h('h2',{id:'modal-title'},modal.kind),h('input',{id:'modal-draft',defaultValue:'preserve this draft'}),
  h('footer',null,h('button',{id:'modal-save',onClick:()=>notices.captureNotificationOperation().showError('Modal own failure')},'Save')),
  nested?h(ModalSurface,{open:true,portal:true,notificationOwnerId:modal.id+'-nested',labelledBy:'nested-title',onClose:()=>setNested(false),backdropClassName:'dialog-backdrop',surfaceClassName:'dialog-card'},
   h('h2',{id:'nested-title'},'Nested decision'),h('textarea',{id:'nested-draft',defaultValue:'nested draft'}),h('button',{id:'nested-keep'},'Keep editing')):null):null;
 return h('div',null,h('button',{id:'background'},'Canvas '+task),
  h(NewTaskDialog,{open:modal?.kind==='new-task',language:'zh',folders:[],onClose:close,onCreate:async()=>{
   const operation=notices.captureNotificationOperation();
   await Promise.resolve();operation.showError('Create task failed');throw new Error('Owned fixture failure');
  }}),shell,
  notices.notifications.map(notice=>h(NotificationHost,{key:notice.id,source:notice.source,
   visible:notice.source.kind==='app'||notice.source.kind==='modal'||notificationSourceKey(notice.source)===notificationSourceKey(source)},
   h(NotificationCard,{message:notice.message,error:notice.error,announcementId:notice.id,closeLabel:'Close notice',onDismiss:()=>notices.dismissNotification(notice)}))));
}
const pointer=async(button)=>{
 check(button,'Missing pointer target');const box=button.getBoundingClientRect(),zoom=currentZoom;
 const x=box.x+box.width/2,y=box.y+box.height/2;
 check(button.contains(document.elementFromPoint(x,y)),'Owned notification or modal action is covered');
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,button:'left'});
 await paint();
};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(App)));await paint();
 flushSync(()=>control.callbacks.showError('Canvas A failed','canvas-event'));await paint();
 check(document.querySelector('.error-toast')?.textContent.includes('Canvas A failed'),'Canvas failure missing');
 const lateA=control.callbacks;
 const observations=[];
 for(const theme of ['dark','light'])for(const zoom of [1,1.25]){
  document.documentElement.dataset.theme=theme;currentZoom=zoom;
  await auditBridge().viewport({width:zoom===1?1276:980,height:zoom===1?820:680,zoom});await paint();
  for(const kind of ['new-task','settings','templates','media']){
   flushSync(()=>control.setModal({kind,id:kind+'-'+(++sequence)}));await paint();await paint();
   const owner=activeModalRoot(document);
   check(owner,'Modal did not acquire focus owner');
   check(!document.querySelector('.error-toast'),'Existing canvas failure entered unrelated '+kind);
   check(!owner.querySelector('[data-notification-host]'),'Canvas feedback must be absent from unrelated modal DOM');
   check(document.getElementById('background').closest('[inert]'),'Modal background lost inert');
   for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});
   check(owner.contains(document.activeElement)&&!document.activeElement?.matches('.notification-dismiss'),'Canvas notification entered modal Tab sequence');
   await auditBridge().capture('canvas-error-hidden-'+kind+'-'+theme+'-'+Math.round(zoom*100));
   if(kind==='new-task'){
    await pointer(owner.querySelector('button[type=submit]'));
    check(owner.querySelector('.error-toast')?.textContent.includes('Create task failed'),'New task own failure missing');
    check(owner.querySelector('input').value.length>0,'Create failure erased form');
    await pointer(owner.querySelector('.notification-dismiss'));
    check(!document.querySelector('.error-toast'),'Dismiss did not stay local');
   }
   flushSync(()=>control.setModal(undefined));await paint();
   check(document.querySelector('.error-toast')?.textContent.includes('Canvas A failed'),'Closing unrelated modal lost canvas failure');
   check(document.querySelector('.error-toast').getAttribute('aria-live')==='off','Restored old error must not be announced again');
   observations.push({kind,theme,zoom,backgroundLocked:true,canvasHidden:true});
  }
 }
 currentZoom=1;await auditBridge().viewport({width:1276,height:820,zoom:1});await paint();
 flushSync(()=>control.setModal({kind:'settings',id:'parent-instance'}));await paint();
 const parentOperation=control.captureNotificationOperation();
 const parentId=modalNotificationId(activeModalRoot(document));
 flushSync(()=>control.setNested(true));await paint();
 flushSync(()=>parentOperation.showError('Parent late failure'));await paint();
 check(!document.querySelector('.error-toast'),'Parent operation migrated into nested modal');
 const nestedOperation=control.captureNotificationOperation();
 flushSync(()=>nestedOperation.showError('Nested own failure'));await paint();
 check(activeModalRoot(document).querySelector('.error-toast')?.textContent.includes('Nested own failure'),'Nested operation not locally owned');
 document.getElementById('nested-draft').focus();
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});
 check(activeModalRoot(document).contains(document.activeElement),'Nested Tab escaped focus owner');
 await pointer(document.querySelector('.notification-dismiss'));
 check(document.getElementById('nested-draft').value==='nested draft','Dismiss erased nested draft');
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});
 await paint();
 check(modalNotificationId(activeModalRoot(document))===parentId,'Escape did not restore parent modal');
 check(document.querySelector('.error-toast')?.textContent.includes('Parent late failure'),'Parent error did not resume with its owner');
 const lateParent=control.captureNotificationOperation();
 flushSync(()=>control.setModal(undefined));await paint();
 flushSync(()=>control.setModal({kind:'settings',id:'new-parent-instance'}));await paint();
 flushSync(()=>lateParent.showError('Closed modal late error'));await paint();
 check(!document.querySelector('.error-toast'),'Closed modal error entered reopened instance');
 flushSync(()=>control.setModal(undefined));await paint();
 flushSync(()=>control.setTask('B'));await paint();
 flushSync(()=>lateA.showError('Late Canvas A error'));await paint();
 check(!document.querySelector('.error-toast'),'Late Canvas A callback polluted B');
 flushSync(()=>control.callbacks.showError('Canvas B error'));await paint();
 const clearOriginal=control.callbacks.captureErrorDismissal();
 flushSync(()=>control.callbacks.showError('Canvas B new error'));await paint();
 flushSync(()=>clearOriginal());await paint();
 check(document.querySelector('.error-toast')?.textContent.includes('Canvas B new error'),'Reload erased newer failure');
 flushSync(()=>control.setTask('chat'));await paint();
 check(!document.querySelector('.error-toast'),'Canvas failure entered Chat');
 flushSync(()=>control.setTask('A'));await paint();
 check(!document.querySelector('.error-toast'),'Old Canvas session error revived on new visit');
 return {observations,nestedOwner:true,lateCallbacks:true,capturedDismissal:true,modalLifetime:true};
});`

it('keeps canvas feedback out of unrelated modals, new tasks and later sessions in Electron', async () => {
  const audit = await runElectronRendererAudit<{
    observations: unknown[]
    nestedOwner: boolean
    lateCallbacks: boolean
    capturedDismissal: boolean
    modalLifetime: boolean
  }>({ label: 'notification-scope-regression', module, width: 1276, height: 820, graphics: 'warp', timeoutMs: 90_000 })
  expect(audit.result.observations).toHaveLength(16)
  expect(audit.result).toMatchObject({ nestedOwner: true, lateCallbacks: true, capturedDismissal: true, modalLifetime: true })
}, 100_000)
