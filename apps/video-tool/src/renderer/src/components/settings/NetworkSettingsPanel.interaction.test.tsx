import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NetworkSettingsPanel} from '/src/renderer/src/components/settings/NetworkSettingsPanel.tsx';
import {SettingsDraftContext} from '/src/renderer/src/components/settings/SettingsDraftContext.tsx';
import {SettingsDraftSession} from '/src/renderer/src/components/settings/SettingsDraftSession.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='max-width:850px;margin:16px auto;padding:16px';document.body.append(host);const root=createRoot(host);
let reads=0,failRead=true;
const session=new SettingsDraftSession();
const api={getNetworkConfiguration:async()=>{reads++;if(failRead)throw Error('fixture-read-failed');return{version:1,mode:'direct',revision:9}},listProviderInstallations:async()=>[{id:'p',displayName:'Fixture',enabled:true}]};
const nativeClick=async element=>{element.scrollIntoView({block:'center'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Target occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(SettingsDraftContext.Provider,{value:session},h(NetworkSettingsPanel,{api,language:'en',onError(){},onToast(){}}))));
 await wait(()=>host.querySelector('[role=alert]'),'failed read');
 check(!host.textContent.includes('Network settings saved on this device.'),'Failed read was presented as a successfully loaded baseline');
 failRead=false;await nativeClick(button('Reload network settings'));await wait(()=>host.querySelector('input[value=direct]')?.checked,'read retry');
 check(reads===2,'Retry did not read current Main configuration');
 root.unmount();session.dispose();return{readFailureRetry:true};
});
`

it('recovers a failed network read without inventing a saved baseline in isolated Electron', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'network-settings-draft-recovery',
    graphics: 'warp',
    module,
    timeoutMs: 60_000,
  })
  expect(result).toEqual({ readFailureRetry: true })
}, 90_000)

const lifecycleModule = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {NetworkSettingsPanel} from '/src/renderer/src/components/settings/NetworkSettingsPanel.tsx';
import {SettingsDraftContext} from '/src/renderer/src/components/settings/SettingsDraftContext.tsx';
import {SettingsDraftSession} from '/src/renderer/src/components/settings/SettingsDraftSession.ts';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='max-width:850px;margin:16px auto;padding:16px';document.body.append(host);const root=createRoot(host);
const session=new SettingsDraftSession(),requests=[],saves=[],cancels=[],pending=new Map(),errors=[],toasts=[];
let dto={version:1,mode:'manual',revision:9,manualProxy:{protocol:'https',host:'proxy.fixture',port:8088,authEnabled:true,username:'fixture-user',hasSavedPassword:true}},failSave=false,conflict=false,holdSave=false,releaseSave,reads=0;
const api={
 getNetworkConfiguration:async()=>{reads++;return structuredClone(dto)},
 listProviderInstallations:async()=>[{id:'a',displayName:'Provider A',enabled:true},{id:'b',displayName:'Provider B',enabled:true}],
 testNetworkConfiguration:request=>{requests.push(structuredClone(request));return new Promise((resolve,reject)=>pending.set(request.testId,{resolve,reject}))},
 cancelNetworkConfigurationTest:async id=>{cancels.push(id)},
 saveNetworkConfiguration:async request=>{
  saves.push(structuredClone(request));if(holdSave)await new Promise(resolve=>releaseSave=resolve);
  if(failSave)throw Error('untrusted raw detail with fixture-password');
  if(conflict)throw Error('network_configuration_conflict');
  check(request.expectedRevision===dto.revision,'Save did not use loaded revision');
  const proxy=request.manualProxy;
  dto={version:1,mode:request.mode,revision:dto.revision+1,...(proxy?{manualProxy:{protocol:proxy.protocol,host:proxy.host,port:proxy.port,authEnabled:proxy.authEnabled,username:proxy.username,hasSavedPassword:proxy.authEnabled&&(proxy.passwordAction==='replace'||proxy.passwordAction==='keep'&&dto.manualProxy?.hasSavedPassword)}}:{})};
  return structuredClone(dto);
 }
};
const nativeClick=async element=>{
 check(element,'Missing target');element.scrollIntoView({block:'center'});await paint();
 const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 check(element.contains(document.elementFromPoint(x,y)),'Target occluded '+element.textContent);
 for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();
};
const nativeKey=async(keyCode,modifiers)=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,...(modifiers?{modifiers}:{})});await paint()};
const choose=async(label,value)=>{await nativeClick(button(label));await nativeClick(await wait(()=>document.querySelector('[role=option][data-value="'+value+'"]'),'option '+value))};
const render=async(enabled=true,language='en')=>{host.hidden=!enabled;flushSync(()=>root.render(h(SettingsDraftContext.Provider,{value:session},h(NetworkSettingsPanel,{api,language,enabled,onError:message=>errors.push(message),onToast:message=>toasts.push(message)}))));await paint()};
const hostField=()=>host.querySelector('[id$="-host"]');
const password=()=>host.querySelector('[id$="-password"]');
const credentialChoice=()=>host.querySelector('.network-settings-test input[type=checkbox]');
const result=()=>host.querySelector('.network-settings-test-result')?.textContent??'';
const settle=(request,authentication='not_checked')=>pending.get(request.testId).resolve({testId:request.testId,draftRevision:request.draftVersion,status:'passed',connectivity:'connected',authentication,directory:authentication==='rejected'?'not_checked':'valid',route:'proxy',targetHost:'supplier.fixture',durationMs:10});
const checks={},keyboard=[];
document.addEventListener('keydown',event=>keyboard.push({key:event.key,trusted:event.isTrusted}));
runRendererAudit(async()=>{
 await render();await wait(()=>hostField()?.value==='proxy.fixture','configuration loaded');
 check(!credentialChoice().checked&&password().type==='password'&&password().value==='','Test must default to anonymous and saved password must not echo');
 await nativeClick(button('Test connection'));const anonymous=requests.at(-1);check(anonymous.useSavedProviderCredential===false&&anonymous.draft.manualProxy.passwordAction==='keep'&&!('password' in anonymous.draft.manualProxy),'Anonymous/keep contract changed');settle(anonymous,'rejected');await wait(()=>result().includes('Authentication required or rejected'),'anonymous 401 semantics');
 check(result().includes('Network connected')&&!result().includes('Directory response is valid'),'401 reported authenticated directory success');checks.anonymous401=true;
 await nativeClick(credentialChoice());await nativeClick(button('Test connection'));const authenticated=requests.at(-1);check(authenticated.useSavedProviderCredential===true,'Explicit saved credential choice lost');settle(authenticated,'accepted');await wait(()=>result().includes('Authentication accepted'),'explicit credentials result');check(saves.length===0&&!session.hasChanges,'Test implicitly saved configuration');checks.explicitAuthentication=true;
 await nativeClick(button('Test connection'));const targetRequest=requests.at(-1);await choose('Test target','b');check(cancels.includes(targetRequest.testId),'Changing target did not cancel old consumer');settle(targetRequest);await paint();check(!result().includes('Network connected'),'Late old target result displayed');checks.targetIdentity=true;
 await nativeClick(button('Test connection'));const draftRequest=requests.at(-1);await fill(hostField(),'draft.fixture');check(cancels.includes(draftRequest.testId)&&session.hasChanges,'Draft edit did not cancel test or register dirty state');settle(draftRequest);await paint();check(!result().includes('Network connected'),'Late old draft result displayed');checks.draftIdentity=true;
 await nativeClick(hostField());await nativeKey('End');await nativeKey('Backspace');check(hostField().value==='draft.fixtur','Native keyboard change was not persisted');await nativeKey('Tab');check(document.activeElement===host.querySelector('[id$="-port"]'),'Tab did not reach port');checks.nativeKeyboard=keyboard.some(event=>event.key==='Backspace'&&event.trusted)&&keyboard.some(event=>event.key==='Tab'&&event.trusted);
 await nativeClick(button('Test connection'));const hiddenRequest=requests.at(-1);await render(false);check(cancels.includes(hiddenRequest.testId),'Hidden panel kept active test consumer');const beforeErrors=errors.length;pending.get(hiddenRequest.testId).reject(Error('late hidden failure'));await paint();check(errors.length===beforeErrors,'Hidden panel emitted a late error');await render();await wait(()=>!button('Test connection').disabled,'returned panel ready');check(hostField().value==='draft.fixtur'&&credentialChoice().checked&&!result().includes('Network connected'),'Hidden panel lost draft or accepted late result');checks.hiddenConsumer=true;
 await nativeClick(button('Test connection'));const cancelRequest=requests.at(-1);await nativeClick(button('Cancel test'));settle(cancelRequest);await paint();check(result().includes('cancelled')&&!result().includes('Network connected'),'Cancel consumer accepted late success');checks.cancelConsumer=true;
 flushSync(()=>root.render(null));await paint();await render();await wait(()=>!button('Test connection').disabled,'cache remounted targets');check(hostField().value==='draft.fixtur'&&button('Test target').dataset.value==='b'&&reads===1,'Remount lost draft/target or reread baseline');checks.remountCache=true;
 await fill(password(),'new-fixture-password');await nativeClick(password());await nativeKey('Tab');check(document.activeElement===button('Show password'),'Tab did not reach reveal');await nativeKey('Enter');check(password().type==='text','Keyboard reveal failed');await nativeKey('Enter');check(password().type==='password','Keyboard conceal failed');
 failSave=true;await nativeClick(button('Save network settings'));await wait(()=>host.querySelector('[role=alert]'),'save error');check(password().value==='new-fixture-password'&&!host.textContent.includes('untrusted raw')&&!session.hasPendingSave&&session.hasChanges,'Save failure leaked details, locked Settings or lost draft');checks.saveRecovery=true;
 failSave=false;conflict=true;await nativeClick(button('Save network settings'));await wait(()=>host.textContent.includes('configuration changed elsewhere'),'conflict');dto={...dto,revision:10,manualProxy:{...dto.manualProxy,host:'other.fixture'}};await nativeClick(button('Reload network settings'));await wait(()=>!button('Save network settings').disabled,'conflict reload');check(hostField().value==='draft.fixtur'&&password().value==='new-fixture-password','Conflict reload overwrote draft');
 conflict=false;holdSave=true;await nativeClick(button('Save network settings'));check(session.hasPendingSave&&saves.at(-1).expectedRevision===10,'Pending write or reloaded revision missing');const submissionCount=saves.length;await nativeClick(button('Saving…'));check(saves.length===submissionCount,'Duplicate save admitted');holdSave=false;releaseSave();await wait(()=>!session.hasPendingSave&&!session.hasChanges,'saved baseline');check(password().value===''&&dto.manualProxy.hasSavedPassword&&!JSON.stringify(dto).includes('new-fixture-password'),'Saved proxy password echoed');checks.conflictRecovery=true;checks.singleWrite=true;
 await nativeClick(button('Clear saved password'));check(!host.querySelector('.network-settings-auth-toggle input').checked,'Clear did not disable proxy authentication');await nativeClick(button('Save network settings'));await wait(()=>!session.hasChanges,'clear save');check(saves.at(-1).manualProxy.passwordAction==='clear'&&!dto.manualProxy.hasSavedPassword,'Clear action not sent');checks.clearCredential=true;
 const writesBeforeDefault=saves.length;await nativeClick(button('Restore default'));check(host.querySelector('input[value=system]').checked&&dto.mode==='manual'&&saves.length===writesBeforeDefault,'Restore default implicitly saved');await nativeClick(button('Save network settings'));await wait(()=>dto.mode==='system'&&!session.hasChanges,'default saved');checks.defaultDraftOnly=true;
 await nativeClick(host.querySelector('input[value=direct]'));check(dto.mode==='system','Direct choice changed effective settings');await nativeClick(button('Save network settings'));await wait(()=>dto.mode==='direct'&&!session.hasChanges,'direct save');check(!('manualProxy' in saves.at(-1)),'Non-manual request transmitted proxy fields');checks.modes=true;
 await nativeClick(host.querySelector('input[value=manual]'));await fill(hostField(),'visual.fixture');await fill(host.querySelector('[id$="-port"]'),'8080');
 for(const entry of [{language:'en',theme:'light',width:980,height:820,zoom:1.25},{language:'zh',theme:'dark',width:1280,height:820,zoom:1}]){document.documentElement.dataset.theme=entry.theme;await auditBridge().viewport(entry);await render(true,entry.language);check(host.scrollWidth<=host.clientWidth+1&&document.body.scrollWidth<=innerWidth+1,'Network page horizontal overflow');await auditBridge().capture('network-'+entry.language+'-'+entry.theme+'-'+Math.round(entry.zoom*100))}
 checks.layout=true;checks.failureOnlyFeedback=errors.length>0&&toasts.length===0&&!host.querySelector('.save-button-saved')&&!host.textContent.includes('Network settings saved on this device.');check(Object.values(checks).every(Boolean),'A lifecycle check failed '+JSON.stringify(checks));
 root.unmount();const cache=session.cache('network-settings-draft',()=>null);session.dispose();check(cache.draft.password==='','Disposed session retained draft password');checks.disposedSecret=true;
 return{checks,tests:requests.length,saves:saves.length,cancellations:cancels.length,realSupplierCalls:0};
});
`

it('owns draft, target, credentials, cancellation and saves with real Electron pointer and keyboard input', async () => {
  const { result } = await runElectronRendererAudit<{
    checks: Record<string, boolean>
    realSupplierCalls: number
  }>({
    label: 'network-settings-lifecycle',
    module: lifecycleModule,
    graphics: 'warp',
    width: 1280,
    height: 820,
    timeoutMs: 90_000,
  })
  for (const [name, passed] of Object.entries(result.checks)) expect(passed, name).toBe(true)
  expect(result.realSupplierCalls).toBe(0)
}, 120_000)

const navigationModule = `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {SettingsView} from '/src/renderer/src/views/SettingsView.tsx';
import {SettingsSessionBoundary} from '/src/renderer/src/components/settings/SettingsSessionBoundary.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const definition={id:'openai-compatible',displayNameKey:'provider.openaiCompatible.label',vendorGroupId:'openai',vendorGroupLabelKey:'provider.openaiCompatible.label',classification:'custom',mediaKinds:['text'],setupFields:[{key:'baseUrl',labelKey:'endpoint.baseUrl',control:'text',required:true},{key:'apiKey',labelKey:'credential.apiKey',control:'secret_text',required:true}]};
const provider=id=>({id,providerDefinitionId:definition.id,connectionKind:'custom',vendorGroupId:'openai',displayName:'Provider '+id,enabled:true,mediaKinds:['text'],modelCount:0,fieldStatuses:[{key:'baseUrl',configured:true},{key:'apiKey',configured:true}],configurationStatus:{state:'ready'}});
const providers=[provider('A'),provider('B')],errors=[],tests=[],cancels=[];let pending,closed=0,mutations=0;
const providerReads={definitions:0,installations:0,models:0,editor:0};
const api={
 listProviderInstallationDefinitions:async()=>{providerReads.definitions++;return{registryFingerprint:'fixture',definitions:[definition]}},
 listProviderInstallations:async()=>{providerReads.installations++;return providers},
 listManagedProviderModels:async()=>{providerReads.models++;return[]},
 getProviderInstallationEditorData:async request=>{providerReads.editor++;return{id:request.providerInstallationId,displayName:'Provider '+request.providerInstallationId,editableValues:{baseUrl:'https://provider.fixture/v1'},fieldStatuses:providers[0].fieldStatuses}},
 setProviderInstallationEnabled:async()=>{mutations++;throw Error('network_dns')},
 getNetworkConfiguration:async()=>({version:1,mode:'system',revision:2}),
 testNetworkConfiguration:request=>{tests.push(request);return new Promise((resolve,reject)=>pending={resolve,reject})},
 cancelNetworkConfigurationTest:async id=>{cancels.push(id)},
};
function Harness(){const[open,setOpen]=useState(true);return open?h(SettingsSessionBoundary,{language:'en',onClose:()=>{closed++;setOpen(false)}},requestClose=>h(ModalSurface,{open:true,labelledBy:'settings-title',backdropClassName:'settings-modal-backdrop',surfaceClassName:'settings-modal',onClose:requestClose},
 h('header',{className:'settings-modal-header'},h('h2',{id:'settings-title'},'Settings'),h('button',{id:'close-settings',className:'secondary-button',type:'button',onClick:requestClose},'Close settings')),
 h('div',{className:'settings-modal-body'},h(SettingsView,{api,settings:{appearanceTheme:'dark',interfaceLanguage:'en',objectStorage:{}},language:'en',onSave:async()=>{},onObjectStorageSaved(){},onError:message=>errors.push(message),onToast(){}})))):h('output',null,'Settings closed')}
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const nativeClick=async element=>{check(element,'Missing target');element.scrollIntoView({block:'center'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'Settings target occluded '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()};
const nativeKey=async keyCode=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint()};
const providerKey=()=>host.querySelector('.settings-provider-detail input[name=apiKey]');
const providerButtons=()=>[...host.querySelectorAll('.settings-provider-sidebar nav>.settings-provider-sort-row>button:not(.settings-provider-order-handle)')];
const selected=()=>providerButtons().find(item=>item.getAttribute('aria-pressed')==='true')?.textContent??'';
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(Harness)));await wait(()=>host.querySelector('.general-settings-panel')&&!host.querySelector('.general-settings-panel').closest('[hidden]'),'default General page');await paint();
 check(!host.querySelector('.settings-provider-sidebar')&&providerButtons().length===0,'General must not mount provider settings before a user opens Providers');
 check(Object.values(providerReads).every(count=>count===0),'General must not load the provider catalog or editor');
 await nativeClick(button('Providers',host));
 await wait(()=>providerButtons().length===2&&providerButtons().every(item=>item.getClientRects().length>0),'two providers loaded on the visible Providers page');
 check(providerReads.definitions>0&&providerReads.installations>0,'Opening Providers must load its real fixture catalog');
 await nativeClick(providerButtons().find(item=>item.textContent.includes('Provider B')));
 await wait(()=>providerKey()&&!providerKey().disabled,'selected editor');
 await fill(providerKey(),'provider-draft');await nativeClick(providerKey());await nativeKey('End');await nativeKey('Backspace');check(providerKey().value==='provider-draf','Native provider input not kept');
 await nativeClick(button('Disable provider'));await wait(()=>host.querySelector('.settings-operation-error'),'provider network failure');await nativeClick(button('Open network settings'));
 await wait(()=>host.querySelector('.network-settings-panel')&&!host.querySelector('.network-settings-panel').closest('[hidden]')&&!button('Test connection').disabled,'network page');
 await nativeClick(host.querySelector('.network-settings-panel input[value=manual]'));await fill(host.querySelector('[id$="-host"]'),'unsaved.proxy');await fill(host.querySelector('[id$="-port"]'),'8080');
 await nativeClick(button('Test connection'));const current=tests.at(-1),errorCount=errors.length;
 await nativeClick(button('Return to provider settings'));check(cancels.includes(current.testId),'Returning to provider retained test consumer');
 pending.reject(Error('late network failure'));await paint();check(errors.length===errorCount,'Hidden network result polluted provider notifications');
 check(selected().includes('Provider B')&&providerKey().value==='provider-draf','Return lost provider identity or credential draft');
 await nativeClick(button('Open network settings'));await wait(()=>!button('Test connection').disabled,'network returned');check(host.querySelector('[id$="-host"]').value==='unsaved.proxy','Network return lost its unsaved draft');
 await nativeClick(button('Return to provider settings'));await nativeClick(button('Close settings'));await wait(()=>document.querySelector('.settings-discard-panel'),'leave protection');check(closed===0,'Dirty settings closed without protection');await nativeClick(button('Continue editing'));check(providerKey().value==='provider-draf','Continue editing lost provider draft');
 await auditBridge().capture('network-provider-return-drafts');
 await nativeClick(button('Close settings'));await nativeClick(button('Discard unsaved changes'));await wait(()=>closed===1,'discard closes');check(mutations===1&&tests.length===1,'Navigation implicitly repeated provider operation or test');
 root.unmount();return{generalInitiallyReadOnly:true,providerMountedOnDemand:true,providerSelection:true,providerDraft:true,networkDraft:true,hiddenCancelled:true,lateErrorIgnored:true,leaveProtection:true,realMouse:true,nativeKeyboard:true,realSupplierCalls:0};
});
`

it('returns from Network to the same provider draft and protects both drafts in a real Settings modal', async () => {
  const { result } = await runElectronRendererAudit<Record<string, boolean | number>>({
    label: 'network-settings-provider-navigation',
    module: navigationModule,
    graphics: 'warp',
    width: 1280,
    height: 820,
    timeoutMs: 60_000,
  })
  for (const [name, passed] of Object.entries(result)) {
    expect(passed, name).toBe(name === 'realSupplierCalls' ? 0 : true)
  }
}, 90_000)
