import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useAppNotifications} from '/src/renderer/src/app/useAppNotifications.ts';
import {useSettingsNotifications} from '/src/renderer/src/components/settings/useSettingsNotifications.ts';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {UserPreferenceContext} from '/src/renderer/src/app/UserPreferenceContext.ts';
import {SettingsView} from '/src/renderer/src/views/SettingsView.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {activeModalRoot} from '/src/renderer/src/hooks/modalBackground.ts';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,auditButton as button,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const api={
 listProviderInstallationDefinitions:async()=>({registryFingerprint:'fixture',definitions:[]}),
 listProviderInstallations:async()=>[],listManagedProviderModels:async()=>[]
};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
let control,preferenceCallbacks,preferenceWrites=0;
function Harness(){
 const notices=useAppNotifications(),[open,setOpen]=useState(false),[nested,setNested]=useState(false);
 const [settings,setSettings]=useState(createDefaultVideoToolSettings);
 const source=useMemo(()=>({kind:'modal',instanceId:crypto.randomUUID()}),[open]);
 const owner=useMemo(()=>notices.bindNotifications(source),[source,notices.bindNotifications]);
 const feedback=useSettingsNotifications(owner,notices.captureNotificationOperation,open);
 const preferences=useMemo(()=>({
  failedPreferences:{},retryingPreferences:false,
  async patchSettings(patch,callbacks){preferenceWrites++;preferenceCallbacks=callbacks;setSettings(current=>({...current,...patch}));callbacks.onToast('Preference saved');},
  async retryPreferences(callbacks){callbacks.onToast('Preference retried');}
 }),[]);
 control={...notices,feedback,setOpen,setNested,source};
 return h(UserPreferenceContext.Provider,{value:preferences},
  h('button',{id:'background'},'Workbench'),
  open?h(ModalSurface,{open:true,portal:true,notificationOwnerId:source.instanceId,labelledBy:'settings-title',onClose:()=>setOpen(false),backdropClassName:'settings-modal-backdrop',surfaceClassName:'settings-modal'},
   h('header',{className:'settings-modal-header'},h('h2',{id:'settings-title'},'Settings')),
   h('div',{className:'settings-modal-body'},h(SettingsView,{api,settings,language:'en',onSave:async()=>{},onObjectStorageSaved(){},onError:feedback.showError,onToast:feedback.showToast,captureNotificationOperation:feedback.captureNotificationOperation})),
   nested?h(ModalSurface,{open:true,portal:true,notificationOwnerId:source.instanceId+'-nested',labelledBy:'nested-title',onClose:()=>setNested(false),backdropClassName:'dialog-backdrop',surfaceClassName:'dialog-card'},
    h('h2',{id:'nested-title'},'Nested model editor'),h('input',{id:'nested-input',defaultValue:'preserved draft'})):null):null,
  notices.notifications.map(notice=>h(NotificationHost,{key:notice.id,source:notice.source},
   h(NotificationCard,{message:notice.message,error:notice.error,announcementId:notice.id,closeLabel:'Dismiss',onDismiss:()=>notices.dismissNotification(notice)}))));
}
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(Harness)));await paint();
 flushSync(()=>control.showToast('Canvas copied'));await paint();
 check(document.querySelector('.notification-card')?.textContent.includes('Canvas copied'),'Non-settings success was disabled');
 flushSync(()=>control.setOpen(true));await paint();
 await fill(button('Select appearance theme'),'light');
 check(preferenceWrites===1&&!control.notifications.some(n=>n.message==='Preference saved'),'General success entered a notification channel');
 flushSync(()=>preferenceCallbacks.onError('Preference write failed'));await paint();
 await wait(()=>document.querySelector('.error-toast')?.textContent.includes('Preference write failed'),'General failure is visible');
 const panel=document.querySelector('.general-settings-panel'),scroller=document.querySelector('.settings-content');
 panel.style.minHeight='1400px';await paint();
 const position=()=>{const r=document.querySelector('.notification-host').getBoundingClientRect();return[r.top,r.right]};
 const fixedPosition=position(),scrollBox=scroller.getBoundingClientRect();
 await auditBridge().input({type:'mouseWheel',x:scrollBox.x+scrollBox.width/2,y:scrollBox.y+scrollBox.height/2,deltaY:-320});
 await wait(()=>scroller.scrollTop>0,'native settings content scroll');await paint();
 check(position().every((value,index)=>Math.abs(value-fixedPosition[index])<1),'Scrolling settings moved the notification: '+JSON.stringify({before:fixedPosition,after:position(),header:document.querySelector('.settings-modal-header').getBoundingClientRect().toJSON()}));
 await auditBridge().capture('settings-notification-fixed-after-scroll');
 await click(button('Providers',document.querySelector('.settings-nav')));await paint();
 check(position().every((value,index)=>Math.abs(value-fixedPosition[index])<1),'Switching settings pages moved the notification');
 await click(button('General',document.querySelector('.settings-nav')));panel.style.minHeight='';await paint();
 const parent=control.feedback.captureNotificationOperation();
 flushSync(()=>control.setNested(true));await paint();
 check(!document.querySelector('.error-toast'),'Parent failure entered nested owner');
 const nested=control.feedback.captureNotificationOperation();
 flushSync(()=>{parent.showToast('Parent saved');nested.showToast('Model added');nested.showError('Nested model rejected');});await paint();
 check(activeModalRoot(document).querySelector('.error-toast')?.textContent.includes('Nested model rejected'),'Nested failure not visible on its owner');
 check(control.notifications.filter(n=>!n.error).map(n=>n.message).join(',')==='Canvas copied','Settings success escaped through a nested owner');
 await auditBridge().capture('settings-nested-failure-only');
 await click(button('Dismiss',activeModalRoot(document)));
 check(document.getElementById('nested-input').value==='preserved draft','Dismissing failure lost input');
 flushSync(()=>control.setNested(false));await paint();
 check(document.querySelector('.error-toast')?.textContent.includes('Preference write failed'),'Nested dismissal erased parent failure');
 const old=control.feedback,late=control.feedback.captureNotificationOperation();
 flushSync(()=>control.setOpen(false));await paint();
 check(!control.notifications.some(n=>n.source.kind==='modal'),'Closing settings retained session feedback');
 flushSync(()=>control.setOpen(true));await paint();
 const before=control.notifications.length;
 flushSync(()=>{old.showToast('Late preference saved');old.showError('Late direct failure');late.showError('Late nested failure');});await paint();
 check(control.notifications.length===before&&!document.querySelector('.error-toast'),'Closed settings callbacks polluted a new session');
 flushSync(()=>control.feedback.showError('New settings failure'));await paint();
 check(document.querySelector('.error-toast')?.textContent.includes('New settings failure'),'Reopened settings lost failure delivery');
 await wait(()=>!document.querySelector('.error-toast'),'settings failure auto-dismiss',7500);
 check(!control.notifications.some(n=>n.message==='New settings failure'),'Expired settings feedback stayed in state');
 flushSync(()=>control.feedback.showError('Close before expiry'));await paint();
 flushSync(()=>control.setOpen(false));await paint();
 check(!control.notifications.some(n=>n.source.kind==='modal'),'Closing before expiry kept an old settings failure');
 flushSync(()=>control.showToast('Outside success after settings'));await paint();
 check(document.querySelector('.notification-card')?.textContent.includes('Outside success after settings'),'Outside success stopped after closing settings');
 root.unmount();
 return{generalSuccessSilent:true,generalFailureVisible:true,nestedFailureVisible:true,nonSettingsSuccess:true,lateSessionIgnored:true,fixedWhileScrolling:true,autoDismissed:true,clearedOnClose:true,providerCalls:0};
});
`

it('keeps Settings and nested owners failure-only while preserving outside success and session isolation in Electron', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'settings-failure-only-notifications', module, width: 1280, height: 850, graphics: 'warp',
  })
  expect(result).toEqual({
    generalSuccessSilent: true, generalFailureVisible: true, nestedFailureVisible: true,
    nonSettingsSuccess: true, lateSessionIgnored: true, fixedWhileScrolling: true, autoDismissed: true, clearedOnClose: true, providerCalls: 0,
  })
}, 90_000)
