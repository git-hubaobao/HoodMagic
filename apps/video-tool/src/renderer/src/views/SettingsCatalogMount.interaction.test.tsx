import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

it('loads catalogs only after a real catalog visit and retains the actual SettingsView draft and pending-close owner', async () => {
  const { result } = await runElectronRendererAudit<{
    general: { language: string; theme: string; reads: number; preferenceChanges: number; cleanClose: boolean }[]
    catalog: { language: string; entry: string; directLink: boolean; sameCatalog: boolean; draftRetained: boolean; pendingCloseProtected: boolean; receiptRefreshProtected: boolean; writes: number }[]
  }>({
    label: 'settings-view-catalog-first-visit', evidenceDirectory: 'creative-assistant-ux-2026-11-09',
    width: 1180, height: 820, graphics: 'warp', timeoutMs: 70_000,
    module: `
import {createElement as h,useEffect,useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {SettingsView} from '/src/renderer/src/views/SettingsView.tsx';
import {UserPreferenceContext} from '/src/renderer/src/app/UserPreferenceContext.ts';
import {SettingsSessionBoundary} from '/src/renderer/src/components/settings/SettingsSessionBoundary.tsx';
import {SettingsDraftContext} from '/src/renderer/src/components/settings/SettingsDraftContext.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as fill,visibleAuditElement as visible,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const copy=value=>structuredClone(value),host=document.body.appendChild(document.createElement('main')),root=createRoot(host),general=[],catalog=[];
host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';
const definition={id:'volcengine',displayNameKey:'provider.volcengine.label',vendorGroupId:'volcengine',vendorGroupLabelKey:'provider.volcengine.label',classification:'official',officialUrlPreset:'https://ark.cn-beijing.volces.com',mediaKinds:['video'],setupFields:[{key:'baseUrl',labelKey:'endpoint.baseUrl',control:'text',required:true},{key:'apiKey',labelKey:'credential.apiKey',control:'secret_text',required:true}]};
const base={id:'catalog-visit-provider',providerDefinitionId:'volcengine',connectionKind:'official',vendorGroupId:'volcengine',displayName:'Local catalog provider',enabled:true,mediaKinds:['video'],modelCount:1,fieldStatuses:[{key:'baseUrl',configured:true},{key:'apiKey',configured:true}],configurationStatus:{state:'ready'}};
const panel=()=>document.querySelector('.settings-discard-panel'),providerName=()=>host.querySelector('.settings-provider-detail form input');
runRendererAudit(async()=>{
 for(const [language,theme] of [['zh','light'],['en','dark']]){
  let settings=Object.assign(createDefaultVideoToolSettings(),{interfaceLanguage:language,appearanceTheme:theme}),current=copy(base),session,requestClose,closes=0,pendingWrite,holdRead=false,releaseRead;
  const reads=[],writes=[],errors=[],preferenceChanges=[],unexpected=[];
  const read=name=>{reads.push(name)};
  const api={
   listProviderInstallationDefinitions:async()=>{read('definitions');return{registryFingerprint:'catalog-first-visit',definitions:[copy(definition)],setupTemplates:[{id:'volcengine',officialUrlPreset:definition.officialUrlPreset}]}},
   listProviderInstallations:async()=>{read('installations');if(holdRead)await new Promise(resolve=>releaseRead=resolve);return[copy(current)]},
   listManagedProviderModels:async()=>{read('models');return[]},
   listProviderRuntimeCatalog:async()=>{read('runtime-voice-models');return{models:[{modelConfigId:'fixture-audio',mediaKind:'audio',readiness:'ready',capabilities:{canListVoices:true},display:{groupLabel:'Fixture',modelLabel:'Voice'}}]}},
   getVoiceResourceScope:async()=>{read('voice-scope');return'fixture-scope'},listVoiceResources:async()=>{read('voices');return[]},
   getProviderInstallationEditorData:async()=>{read('provider-editor');return{id:current.id,displayName:current.displayName,editableValues:{baseUrl:'https://fixture.invalid'},fieldStatuses:current.fieldStatuses}},
   upsertProviderInstallation:request=>{check(!pendingWrite,'Only one actual provider mutation');writes.push(copy(request));return new Promise(resolve=>pendingWrite=()=>{current={...current,displayName:request.displayName??current.displayName};pendingWrite=undefined;resolve(copy(current))})},
   testProviderInstallation:async()=>{unexpected.push('provider-test');throw Error('Unexpected supplier test')},
  };
  function Harness({initialSection}){
   const[open,setOpen]=useState(true),[value,setValue]=useState(settings);
   const preferences=useMemo(()=>({failedPreferences:{},retryingPreferences:false,retryPreferences:async()=>{},patchSettings:async patch=>{preferenceChanges.push(copy(patch));setValue(previous=>({...previous,...patch}))}}),[]);
   useEffect(()=>{settings=value;document.documentElement.dataset.theme=value.appearanceTheme;document.documentElement.lang=value.interfaceLanguage},[value]);
   return open?h(UserPreferenceContext.Provider,{value:preferences},h(SettingsSessionBoundary,{language:value.interfaceLanguage,onClose(){closes++;setOpen(false)}},close=>h(SettingsDraftContext.Consumer,null,owner=>{session=owner;requestClose=close;return h('section',{className:'settings-modal',style:{position:'fixed',inset:20,padding:16,overflow:'auto',background:'var(--surface-1)'}},h('button',{type:'button',onClick:close},value.interfaceLanguage==='zh'?'关闭设置':'Close Settings'),h(SettingsView,{api,settings:value,language:value.interfaceLanguage,initialSection,onSave:async()=>{throw Error('Legacy save must not run')},onObjectStorageSaved(){},onError:message=>errors.push(message),onToast(){}}))}))):h('output',{'data-settings-closed':true},'Settings closed');
  }
  const render=(key,initialSection)=>flushSync(()=>root.render(h(Harness,{key,initialSection})));
  const nav=async section=>{await click(host.querySelector('.settings-nav [data-settings-section='+section+']'));await wait(()=>host.querySelector('.settings-nav [aria-pressed=true]')?.dataset.settingsSection===section,'selected section '+section)};
  const continueEditing=async()=>{await click(button(settings.interfaceLanguage==='zh'?'继续编辑':'Continue editing',panel()));await wait(()=>!panel(),'continue actual Settings owner')};
  render(language+'-general');await wait(()=>visible('.general-settings-panel',host),'ordinary General entry');await paint();
  check(reads.length===0,'Ordinary General mounted provider/model/voice readers: '+JSON.stringify(reads));
  const initialCopy=getCopy(settings.interfaceLanguage);await fill(button(initialCopy.app.selectTheme,host),theme==='light'?'dark':'light');
  await wait(()=>document.documentElement.dataset.theme!==theme,'actual theme preference rendered');check(reads.length===0,'General theme choice read provider/model/voice catalogs');
  await fill(button(getCopy(settings.interfaceLanguage).app.selectLanguage,host),language==='zh'?'en':'zh');
  await wait(()=>document.documentElement.lang!==language&&visible('.general-settings-panel',host),'actual language preference rendered');await paint();
  check(reads.length===0,'General locale choice read provider/model/voice catalogs: '+JSON.stringify(reads));check(!session.hasChanges&&!session.hasPendingSave,'General preference choices do not create catalog draft or pending save');
  await auditBridge().capture(language+'-general-no-catalog-read');requestClose();await wait(()=>closes===1&&host.querySelector('[data-settings-closed]'),'General clean close');check(!panel(),'General clean close does not prompt');
  general.push({language,theme,reads:reads.length,preferenceChanges:preferenceChanges.length,cleanClose:true});flushSync(()=>root.render(null));await paint();
  for(const entry of ['api','models']){
   settings=Object.assign(createDefaultVideoToolSettings(),{interfaceLanguage:language,appearanceTheme:theme});current=copy(base);closes=0;reads.length=0;writes.length=0;errors.length=0;pendingWrite=undefined;holdRead=false;releaseRead=undefined;
   render(language+'-direct-'+entry,entry);await wait(()=>visible('.media-catalog-settings',host)&&providerName()&&!session.hasPendingSave,'actual direct catalog entry '+entry);
   if(entry==='models')await wait(()=>visible('.settings-model-management-body',host)&&reads.includes('voices'),'direct Models and voice reads');
   await wait(()=>['definitions','installations','models','runtime-voice-models'].every(name=>reads.includes(name)),'Direct catalog entry must use actual catalog hook');
   const catalogNode=host.querySelector('.media-catalog-settings');await nav('api');await wait(()=>visible('.settings-provider-detail',host)&&!providerName().disabled,'real provider draft');
   const draft=language==='zh'?'保留未保存供应商 '+entry:'Retain unsaved provider '+entry;await fill(providerName(),draft);await wait(()=>session.hasChanges,'actual provider dirty draft');
   for(const section of ['models','general','models','api']){await nav(section);check(host.querySelector('.media-catalog-settings')===catalogNode,'Catalog remounted on cross-page navigation '+section)}
   check(providerName().value===draft&&session.hasChanges,'API/Models/General navigation lost unsaved provider draft');
   await nav('general');await fill(button(getCopy(settings.interfaceLanguage).app.selectLanguage,host),language==='zh'?'en':'zh');await wait(()=>document.documentElement.lang!==language,'visited catalog locale switch');await nav('api');await wait(()=>providerName()?.value===draft&&!providerName().disabled,'draft survives visited catalog locale refresh');
   check(host.querySelector('.media-catalog-settings')===catalogNode,'Locale remounted visited catalog');requestClose();await wait(()=>panel()?.querySelector('h2')?.textContent===(settings.interfaceLanguage==='zh'?'保留未保存的修改？':'Keep your unsaved changes?'),'unsaved provider close decision');check(closes===0,'Dirty catalog closed');await continueEditing();
   await click(button(settings.interfaceLanguage==='zh'?'保存供应商':'Save provider',host));await wait(()=>pendingWrite&&session.hasPendingSave,'actual provider save pending');check(writes.length===1&&writes[0].providerInstallationId===base.id&&writes[0].displayName===draft,'Provider save pins unchanged real identity and retained draft');
   await nav('models');await nav('general');requestClose();await wait(()=>panel()?.querySelector('h2')?.textContent===(settings.interfaceLanguage==='zh'?'设置正在保存':'Settings are being saved'),'pending hidden catalog protects close');
   check(closes===0&&![...panel().querySelectorAll('button')].some(item=>/^(放弃未保存修改|Discard unsaved changes)$/.test(item.textContent.trim())),'Pending write offered discard or lost owner');
   let blocked=false;try{await workspaceLeaveBarrier.prepare('window-close')}catch{blocked=true}check(blocked,'Actual hidden catalog save must block window leave');await continueEditing();
   holdRead=true;pendingWrite();await wait(()=>typeof releaseRead==='function'&&session.hasPendingSave,'write receipt catalog refresh remains pending');requestClose();await wait(()=>panel()?.querySelector('h2')?.textContent===(settings.interfaceLanguage==='zh'?'设置正在保存':'Settings are being saved'),'receipt refresh protects close');check(closes===0,'Receipt refresh closed Settings early');
   holdRead=false;releaseRead();await wait(()=>!session.hasPendingSave&&!session.hasChanges,'actual provider mutation and refresh accepted');await continueEditing();await nav('api');check(providerName().value===draft&&host.querySelector('.media-catalog-settings')===catalogNode,'Saved provider owner or field changed');
   await auditBridge().capture(language+'-'+entry+'-retained-after-save');requestClose();await wait(()=>closes===1&&host.querySelector('[data-settings-closed]'),'accepted provider save closes cleanly');await workspaceLeaveBarrier.prepare('window-close');check(!errors.length&&!unexpected.length&&writes.length===1,'Unexpected errors, supplier calls or duplicate saves');
   catalog.push({language,entry,directLink:true,sameCatalog:true,draftRetained:true,pendingCloseProtected:true,receiptRefreshProtected:true,writes:writes.length,reads:[...reads]});flushSync(()=>root.render(null));await paint();
  }
 }
 root.unmount();return{general,catalog,boundary:'Actual SettingsView, GeneralSettings, MediaCatalogSettings, provider editor, SettingsSessionBoundary and window-leave barrier in isolated Electron; public API fixtures and actual DOM choices. No production Main, supplier request, root App/profile or OS close.'};
});`,
  })
  expect(result.general).toHaveLength(2)
  for (const row of result.general) expect(row).toMatchObject({ reads: 0, preferenceChanges: 2, cleanClose: true })
  expect(result.catalog).toHaveLength(4)
  for (const row of result.catalog) expect(row).toMatchObject({ directLink: true, sameCatalog: true, draftRetained: true, pendingCloseProtected: true, receiptRefreshProtected: true, writes: 1 })
}, 90_000)
