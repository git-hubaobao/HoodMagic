import { cp, mkdir } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

it('renders eleven Settings categories and honors Diagnostics deep links on mount and prop changes', async () => {
  const { result, directory } = await runElectronRendererAudit({
    label: 'settings-eleven-page-legacy-navigation',
    width: 1180,
    height: 820,
    graphics: 'warp',
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {SettingsView,resolveSettingsSection} from '/src/renderer/src/views/SettingsView.tsx';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {emptyCanonicalUsageSummary} from '/src/shared/usage/canonicalUsage.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,visibleAuditElement as visible,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
let diagnosticReads=0,diagnosticExports=0;
const api={
 creative:async request=>request.type==='settings'?{result:{revision:1,settings:{modelId:'model-one',providerId:'',runtimeExecutable:'',inferenceConcurrency:2,mediaConcurrency:2,generationBudget:20,renderConcurrency:1,creationMode:'mixed'}}}:request.type==='readiness'?{result:{runtime:{state:'ready'},effectiveModel:{modelConfigId:request.modelId||'model-one',label:request.modelId==='model-two'?'Second model':'First model',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'model-one',label:'First model',providerLabel:'Fixture',state:'ready'},{modelConfigId:'model-two',label:'Second model',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}}:request.type==='extensions'?{result:[]}:{snapshot:{projects:[]}},
 animation:{environment:async()=>({components:[{id:'compiler',status:'available',version:'bundled'}]})},
 listProviderInstallationDefinitions:async()=>({registryFingerprint:'legacy-navigation',definitions:[]}),
 listProviderInstallations:async()=>[],listManagedProviderModels:async()=>[],
 queryGenerationHistory:async()=>({revision:1,items:[],summary:emptyCanonicalUsageSummary()}),
 onCanonicalUsageChanged:()=>()=>{},
 getDiagnosticSnapshot:async()=>{diagnosticReads++;throw Error('Simulated unavailable local snapshot');},
 exportDiagnosticBundle:async()=>{diagnosticExports++;throw Error('Settings must not export diagnostics');}
};
const host=document.createElement('main');host.className='settings-modal';host.style.cssText='width:min(1000px,calc(100vw - 48px));height:calc(100dvh - 48px);margin:24px auto;padding:16px';document.body.append(host);
const root=createRoot(host),settings=createDefaultVideoToolSettings();
const render=async(language,initialSection)=>{
 flushSync(()=>root.render(h(SettingsView,{key:language,api,settings,language,initialSection,onSave:async()=>{},onObjectStorageSaved(){},onError:message=>{throw Error(message);},onToast:()=>{throw Error('Unexpected settings success');}})));
 await paint();
};
const active=()=>host.querySelector('.settings-nav [aria-pressed=true] .selection-label')?.textContent;
const general=async language=>{
 await wait(()=>visible('.general-settings-fields',host)&&active()===getCopy(language).settings.general.title,'ordinary entry opens General');
 check(!host.querySelector('.diagnostics-settings'),'Diagnostics mounted behind General');
 check(host.querySelectorAll('.settings-content > .settings-retained-section:not([hidden])').length===1,'Legacy link rendered an empty or ambiguous settings page');
};
runRendererAudit(async()=>{
 check(resolveSettingsSection('diagnostics')==='diagnostics'&&resolveSettingsSection('usage')==='tasks','Legacy section resolution changed');
 for(const section of ['assistant','extensions','animation','general','api','models','storage','network','tasks'])check(resolveSettingsSection(section)===section,'Visible section was redirected: '+section);
 for(const language of ['zh','en']){
  const t=getCopy(language).settings;
  document.documentElement.dataset.theme=language==='zh'?'dark':'light';
  await render(language,'diagnostics');await wait(()=>active()===t.aboutTitle&&host.textContent.includes(t.license),'About and diagnostics');
  await render(language,'assistant');await wait(()=>visible('.creative-settings',host)&&active()===t.assistant,'Assistant deep link');const modelLabel=language==='zh'?'默认文本模型':'Default text model',model=visible('button[aria-label="'+modelLabel+'"]',host);await wait(()=>model.dataset.value==='model-one','Saved assistant model');await click(model);await click(await wait(()=>document.querySelector('[role=option][data-value="model-two"]'),'second model'));check(model.dataset.value==='model-two','Assistant model draft not selected');
  await render(language,'animation');await wait(()=>visible('.creative-environment-status',host)&&active()===t.animationEnvironment,'Animation environment deep link');
  await render(language,undefined);await general(language);
  await render(language,'assistant');await wait(()=>visible('button[aria-label="'+modelLabel+'"]',host)?.dataset.value==='model-two','Assistant draft survives other sections and ordinary General entry');
  await render(language,undefined);await general(language);
  const labels=[...host.querySelectorAll('.settings-nav .selection-label')].map(item=>item.textContent);
  const search=host.querySelector('.settings-search');
  await value(search,'no-such-setting-1234');
  const clear=await wait(()=>visible('.settings-no-match button',host),'clear empty search');
  check(clear.textContent===t.clearSearch&&!active(),'Empty result must offer a localized action');
  await click(clear);await paint();
  check(!search.value&&document.activeElement===search&&active()===t.general.title&&!visible('.settings-no-match',host),'Clear restores search focus and current section');
  check(JSON.stringify(labels)===JSON.stringify([t.general.title,t.creationDefaults,t.providers,t.modelManagement,t.assistant,t.storage,t.shortcutTitle,t.extensions,t.animationEnvironment,t.network.nav,t.aboutTitle]),'Navigation order differs from the eleven visible pages');
  await render(language,'models');await wait(()=>active()===t.modelManagement,'Models section');
  await render(language,'diagnostics');await wait(()=>active()===t.aboutTitle&&host.textContent.includes(t.license),'About and diagnostics');
  await render(language,'tasks');await wait(()=>visible('.canonical-usage-panel',host)&&!active(),'Tasks section');
  await render(language,'usage');await wait(()=>visible('.canonical-usage-panel',host)&&!active(),'legacy Usage opens Tasks');
  await render(language,'diagnostics');await wait(()=>active()===t.aboutTitle&&host.textContent.includes(t.license),'About and diagnostics');
  await wait(()=>visible('.diagnostics-settings [role=alert]',host),'Unavailable snapshot should be recoverable');
  await auditBridge().capture('settings-about-'+language);
 }
 check(diagnosticReads===6&&diagnosticExports===0,'Read once per explicit visit without an export');
 root.unmount();return{languages:2,pages:11,diagnosticsPage:true,legacyUsageTasks:true,assistantAndAnimationDeepLinks:true,ordinaryEntryGeneral:true,assistantDraftRetained:true,propChanges:true,diagnosticReads,diagnosticExports};
});`,
  })
  const destination = resolve('../../output/creative-assistant-ux-2026-11-09', basename(directory))
  await mkdir(destination, { recursive: true })
  await cp(resolve('../..', directory), destination, { recursive: true })
  expect(result).toEqual({
    languages: 2,
    pages: 11,
    diagnosticsPage: true,
    legacyUsageTasks: true,
    assistantAndAnimationDeepLinks: true,
    ordinaryEntryGeneral: true,
    assistantDraftRetained: true,
    propChanges: true,
    diagnosticReads: 6,
    diagnosticExports: 0,
  })
}, 90_000)
