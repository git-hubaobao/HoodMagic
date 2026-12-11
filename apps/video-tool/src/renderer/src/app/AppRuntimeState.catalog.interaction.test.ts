import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {useAppRuntimeState} from '/src/renderer/src/app/AppRuntimeState.ts';
import {useAppActions} from '/src/renderer/src/app/AppActions.ts';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const settings=createDefaultVideoToolSettings(),session={projects:[],conversations:[],folders:[],workspaceItems:[]},pending=[],preferences=[];
const catalog=id=>({schemaVersion:1,models:[{modelConfigId:id,mediaKind:'text',display:{groupLabel:'Local fixture',modelLabel:id},capabilities:{supportsImageInput:false,maxInputChars:10000},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'}}],retiredModels:[],defaults:{text:id}});
let reads=0,active=0,maximum=0,control;
const api=new Proxy({
getSettings:async()=>structuredClone(settings),getSessionState:async()=>structuredClone(session),
listProviderRuntimeCatalog:()=>{reads++;if(reads===1)return Promise.resolve(catalog('initial'));active++;maximum=Math.max(maximum,active);return new Promise((resolve,reject)=>pending.push({resolve:v=>{active--;resolve(v)},reject:e=>{active--;reject(e)}}));},
listAssets:async()=>({items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}),listAssetGroups:async()=>({groups:[]}),
patchUserPreferences:async request=>{preferences.push(structuredClone(request));Object.assign(settings,request.patch);return{operationId:request.operationId,revision:preferences.length,preferences:{appearanceTheme:settings.appearanceTheme,interfaceLanguage:settings.interfaceLanguage}};},
},{get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw Error('Unimplemented isolated bridge '+String(key))};}});
window.videoTool=api;
function Probe(){const runtime=useAppRuntimeState(),actions=useAppActions(runtime);control={runtime,actions};return h('main',null,h('button',{id:'open',onClick:()=>runtime.openSettingsSection('general')},'Settings'),h('button',{id:'close',onClick:runtime.closeSettingsDialog},'Close'),h('output',null,JSON.stringify({catalog:runtime.providerRuntimeCatalog,error:runtime.error,theme:runtime.settings?.appearanceTheme})));}
const root=createRoot(document.body.appendChild(document.createElement('div')));flushSync(()=>root.render(h(Probe)));
const close=async()=>{flushSync(()=>document.querySelector('#open').click());flushSync(()=>document.querySelector('#close').click());await paint();};
runRendererAudit(async()=>{
await wait(()=>!control.runtime.loading&&control.runtime.providerRuntimeCatalog.defaults.text==='initial','initial App runtime');
for(let i=0;i<13;i++){await control.actions.patchSettings({appearanceTheme:i%2?'dark':'light'});await close();}
check(preferences.length===13&&reads===2&&maximum===1,'Repeated settings/theme close stacked catalog IPC: '+JSON.stringify({preferences:preferences.length,reads,maximum}));
pending.shift().resolve(catalog('obsolete-model'));await wait(()=>reads===3,'one fresh trailing catalog');await paint();
check(control.runtime.providerRuntimeCatalog.defaults.text==='initial','Obsolete model overwrote the visible catalog');
pending.shift().resolve(catalog('latest-model'));await wait(()=>control.runtime.providerRuntimeCatalog.defaults.text==='latest-model','latest actual default');
check(control.runtime.providerRuntimeCatalog.models[0].modelConfigId==='latest-model'&&reads===3&&maximum===1,'Latest catalog identity/default not preserved');
await close();await close();pending.shift().reject(Error('obsolete configuration read'));await wait(()=>reads===5,'fresh read after obsolete failure');await paint();
check(!control.runtime.error,'Obsolete catalog request displayed an error');pending.shift().resolve(catalog('last-model'));await wait(()=>control.runtime.providerRuntimeCatalog.defaults.text==='last-model','latest catalog after obsolete failure');
await close();pending.shift().reject(Error('current configuration read failed'));await wait(()=>control.runtime.error,'current catalog failure remains visible');
check(reads===6&&maximum===1,'Unexpected concurrent/final catalog reads');
root.unmount();return{actualAppRuntime:true,actualPreferenceActions:13,closes:16,reads,maximum,latestDefault:'last-model',obsoleteSuccessIgnored:true,obsoleteFailureIgnored:true,currentFailureVisible:true,paidCalls:0};
});`

it('coalesces actual settings/theme closes and keeps only the fresh model/default and current error', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'app-runtime-catalog-refresh', module, graphics: 'warp', timeoutMs: 45000,
    evidenceDirectory: 'creative-assistant-ux-2026-11-09',
  })
  expect(result).toMatchObject({ actualAppRuntime: true, actualPreferenceActions: 13, maximum: 1,
    reads: 6, latestDefault: 'last-model', obsoleteSuccessIgnored: true, obsoleteFailureIgnored: true,
    currentFailureVisible: true, paidCalls: 0 })
}, 60000)
