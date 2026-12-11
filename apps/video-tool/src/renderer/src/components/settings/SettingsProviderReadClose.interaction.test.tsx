import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('closes cleanly during a passive language catalog refresh while protecting an actual provider save', async () => {
  const { result } = await runElectronRendererAudit<{
    cases: { language: string; theme: string; passiveReadCloses: boolean; pendingWriteProtected: boolean; writeRefreshProtected: boolean; writes: number }[]
  }>({
    label: 'settings-provider-read-close', evidenceDirectory: 'creative-assistant-ux-2026-11-09', graphics: 'warp',
    timeoutMs: 45_000,
    module: `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {MediaCatalogSettings} from '/src/renderer/src/components/settings/MediaCatalogSettings.tsx';
import {SettingsSessionBoundary} from '/src/renderer/src/components/settings/SettingsSessionBoundary.tsx';
import {SettingsDraftContext} from '/src/renderer/src/components/settings/SettingsDraftContext.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const clone=value=>structuredClone(value),host=document.body.appendChild(document.createElement('main')),root=createRoot(host),cases=[];
const definition={id:'volcengine',displayNameKey:'provider.volcengine.label',vendorGroupId:'volcengine',vendorGroupLabelKey:'provider.volcengine.label',classification:'official',officialUrlPreset:'https://ark.cn-beijing.volces.com',mediaKinds:['video'],setupFields:[{key:'baseUrl',labelKey:'endpoint.baseUrl',control:'text',required:true},{key:'apiKey',labelKey:'credential.apiKey',control:'secret_text',required:true}]};
const base={id:'fixture',providerDefinitionId:'volcengine',connectionKind:'official',vendorGroupId:'volcengine',displayName:'Creative Harness local video fixture',enabled:true,mediaKinds:['video'],modelCount:1,fieldStatuses:[{key:'baseUrl',configured:true},{key:'apiKey',configured:true}],configurationStatus:{state:'ready'}};
const panel=()=>document.querySelector('.settings-discard-panel');
host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';
runRendererAudit(async()=>{
 for(const [language,theme] of [['zh','light'],['en','dark']]){
  document.documentElement.dataset.theme=theme;document.documentElement.lang=language;
  let current=clone(base),session,requestClose,closes=0,holdRead=false,releaseRead,pendingWrite,reads=0,hidden=true;const writes=[],errors=[];
  const api={
   listProviderInstallationDefinitions:async()=>({registryFingerprint:'fixture',definitions:[clone(definition)],setupTemplates:[{id:'volcengine',officialUrlPreset:definition.officialUrlPreset}]}),
   listProviderInstallations:async()=>{reads++;if(holdRead)await new Promise(resolve=>releaseRead=resolve);return[clone(current)]},
   listManagedProviderModels:async()=>[],listProviderRuntimeCatalog:async()=>({models:[]}),
   getProviderInstallationEditorData:async()=>({id:current.id,displayName:current.displayName,editableValues:{},fieldStatuses:current.fieldStatuses}),
   upsertProviderInstallation:request=>{check(!pendingWrite,'One provider write owns its receipt');writes.push(clone(request));return new Promise(resolve=>pendingWrite=()=>{current={...current,displayName:request.displayName??current.displayName};pendingWrite=undefined;resolve(clone(current))})},
  };
  function Harness({locale}){const[open,setOpen]=useState(true);return open?h(SettingsSessionBoundary,{language:locale,onClose(){closes++;setOpen(false)}},close=>h(SettingsDraftContext.Consumer,null,value=>{session=value;requestClose=close;return h('section',{className:'settings-modal',style:{position:'fixed',inset:20,overflow:'auto',padding:20,background:'var(--surface-1)'}},h('button',{type:'button',onClick:close},locale==='zh'?'关闭设置':'Close Settings'),h('div',{className:'settings-retained-section',hidden,inert:hidden},h(MediaCatalogSettings,{api,language:locale,section:'providers',onError:message=>errors.push(message)})))})):h('output',{'data-settings-closed':true},'Settings closed')}
  const render=(key,locale)=>flushSync(()=>root.render(h(Harness,{key,locale})));
  render(language+'-read',language);await wait(()=>host.querySelector('input[name=baseUrl]')&&!session.hasPendingSave,'initial untouched provider');check(!session.hasChanges,'Untouched provider starts clean');
  holdRead=true;render(language+'-read',language==='zh'?'en':'zh');await wait(()=>typeof releaseRead==='function'&&host.querySelector('.media-catalog-settings')?.getAttribute('aria-busy')==='true','language starts passive catalog reload');
  check(!session.hasChanges&&!session.hasPendingSave,'A passive catalog reload never owns dirty state or pending save');await workspaceLeaveBarrier.prepare('window-close');requestClose();await wait(()=>closes===1&&host.querySelector('[data-settings-closed]'),'close during passive language reload');check(!panel(),'Read-only close shows no save/discard prompt');holdRead=false;releaseRead();await paint();check(writes.length===0&&!panel(),'A late read cannot reopen Settings or submit');
  await auditBridge().capture(language+'-passive-read-closed');flushSync(()=>root.render(null));await paint();closes=0;hidden=false;releaseRead=undefined;
  render(language+'-write',language);await wait(()=>host.querySelector('.settings-provider-detail form input')&&!session.hasPendingSave,'actual provider editor');
  const name=host.querySelector('.settings-provider-detail form input'),edited=language==='zh'?'保留供应商保存':'Retain provider save';await fill(name,edited);await click(button(language==='zh'?'保存供应商':'Save provider',host));await wait(()=>pendingWrite&&session.hasPendingSave,'actual provider mutation pending');
  check(session.hasChanges&&writes.length===1&&writes[0].providerInstallationId===base.id&&writes[0].displayName===edited,'Actual save pins existing provider and edited name');
  requestClose();await wait(()=>panel()?.querySelector('h2')?.textContent===(language==='zh'?'设置正在保存':'Settings are being saved'),'actual save blocks Settings close');check(closes===0&&![...panel().querySelectorAll('button')].some(item=>item.textContent.trim()===(language==='zh'?'放弃未保存修改':'Discard unsaved changes')),'Pending mutation cannot be discarded');
  let rejected=false;try{await workspaceLeaveBarrier.prepare('window-close')}catch{rejected=true}check(rejected,'Pending provider write blocks window leave');await auditBridge().capture(language+'-actual-provider-save-protected');
  await click(button(language==='zh'?'继续编辑':'Continue editing',panel()));await wait(()=>!panel(),'return to provider mutation');holdRead=true;pendingWrite();await wait(()=>typeof releaseRead==='function'&&session.hasPendingSave,'write receipt refresh remains owned');
  requestClose();await wait(()=>panel()?.querySelector('h2')?.textContent===(language==='zh'?'设置正在保存':'Settings are being saved'),'receipt refresh keeps mutation protected');check(closes===0,'Mutation receipt refresh did not close');holdRead=false;releaseRead();await wait(()=>!session.hasPendingSave&&!session.hasChanges,'provider save and refresh accepted');
  await click(button(language==='zh'?'继续编辑':'Continue editing',panel()));await wait(()=>!panel(),'return after accepted save');requestClose();await wait(()=>closes===1&&host.querySelector('[data-settings-closed]'),'accepted provider save closes cleanly');check(writes.length===1&&!errors.length&&!panel(),'One real provider save, no stale close prompt');await workspaceLeaveBarrier.prepare('window-close');
  cases.push({language,theme,passiveReadCloses:true,pendingWriteProtected:true,writeRefreshProtected:true,writes:writes.length});flushSync(()=>root.render(null));await paint();
 }
 root.unmount();return{cases,boundary:'Production MediaCatalogSettings, ProviderForm, SettingsDraftSession, SettingsSessionBoundary and renderer window-close barrier in isolated Electron; held public read/save APIs. No production Main, supplier request or actual OS window close.'};
});`,
  })
  expect(result.cases).toHaveLength(2)
  for (const row of result.cases) expect(row).toMatchObject({ passiveReadCloses: true, pendingWriteProtected: true, writeRefreshProtected: true, writes: 1 })
}, 60_000)
