import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('observes Main preparation read-only and exposes compatible-version operations without losing unsaved settings', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'assistant-environment-settings', evidenceDirectory: 'assistant-environment-2026-11-10', graphics: 'warp', width: 1280, height: 820, timeoutMs: 55_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeSettingsPanel} from '/src/renderer/src/features/creative/CreativeSettingsPanel.tsx';
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as select,escapeAudit as escape,auditBridge,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const settings={modelId:'a',providerId:'provider',runtimeExecutable:'',inferenceConcurrency:2,mediaConcurrency:2,generationBudget:20,renderConcurrency:1,creationMode:'mixed'};
const errors=[],requests=[],cases=[];let runtime,releaseRepair,readinessReads=0,probeCalls=0,passed=false;
const network={code:'runtime_network_failed',scope:'runtime',retryable:true,action:'install_runtime',messageZh:'下载连接失败，请检查网络后重试安装。',messageEn:'The download connection failed. Check the network and retry installation.'};
const cancelled={...network,code:'runtime_install_cancelled',messageZh:'助手环境安装已取消。',messageEn:'Assistant environment installation was cancelled.'};
const api={creative:async request=>{
 if(request.type==='settings')return{result:{revision:3,settings:{...settings},agentModelProbe:{state:passed?'passed':'untested'}}};
 if(request.type==='readiness'){readinessReads++;return{result:{runtime:{...runtime},effectiveModel:{modelConfigId:request.modelId??'a',label:'Configured '+(request.modelId??'a'),source:'settings'},model:{state:passed?'ready':'untested'},models:['a','b'].map(id=>({modelConfigId:id,label:'Configured '+id,providerLabel:'Fixture',state:passed?'ready':'untested'})),canSubmit:runtime.state==='ready'&&passed,blockers:runtime.error?[runtime.error]:[],run:{state:'idle'},queue:[]}}};
 if(request.type==='testAgentModel'){requests.push(request);check(request.modelId==='b','Probe binds the actual unsaved model B');probeCalls++;passed=true;return{result:{status:'passed'}}};
 if(request.type==='runtimeCheck'){requests.push(request);if(request.action==='repair'){runtime={...runtime,state:'installing',phase:'extracting',updateAvailable:false,error:undefined};if(releaseRepair===undefined){await new Promise(resolve=>{releaseRepair=resolve});return{result:{...runtime}}}runtime={...runtime,state:'failed',phase:undefined,error:network};throw creativeBridgeError(network)}return{result:{...runtime}}};
 if(request.type==='cancelRuntimeInstall'){requests.push(request);runtime={...runtime,state:'failed',phase:undefined,error:cancelled};releaseRepair?.();return{result:{cancelled:true}}};
 throw Error('Unexpected '+request.type);
}};
const host=document.createElement('main');host.style.cssText='height:100vh;overflow:auto;padding:24px;box-sizing:border-box';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 for(const [language,theme,width] of [['zh','dark',1280],['en','light',720],['zh','light',720],['en','dark',1280]]){
  document.documentElement.dataset.theme=theme;await auditBridge().viewport({width,height:820,zoom:1});
  runtime={state:'installing',version:'1.19.5',compatibleVersion:'1.19.5',installedVersion:'1.19.4',source:'bundled',updateAvailable:true,phase:'verifying'};releaseRepair=undefined;passed=false;
  const start=requests.length,probeStart=probeCalls,reads=readinessReads,c=(zh,en)=>language==='zh'?zh:en;
  flushSync(()=>root.render(h(CreativeSettingsPanel,{key:language+theme,api,language,section:'assistant',onError:e=>errors.push(e)})));
  await wait(()=>host.querySelector('[data-runtime-state=installing]'),'automatic preparation state');
  check(button(c('取消安装','Cancel installation'),host),'Main preparation can be cancelled even when local busy is false');
  await wait(()=>readinessReads>reads+1,'read-only automatic preparation poll');check(requests.length===start&&probeCalls===probeStart,'Opening and polling do not install, check updates or probe the model');
  check(host.textContent.includes('1.19.4')&&host.textContent.includes('1.19.5')&&host.textContent.includes(c('App 内置','Bundled with App')),'Current and supported versions and real source are visible');
  if(language==='zh'&&theme==='dark')await auditBridge().capture('settings-zh-dark-auto-preparing');
  runtime={...runtime,state:'ready',phase:'complete'};await wait(()=>host.querySelector('[data-runtime-state=ready]'),'automatic preparation finishes without a frontend mutation');
  await select(button(c('默认文本模型','Default text model'),host),'b');await escape();
  runtime={...runtime,state:'missing'};await click(button(c('检查更新','Check updates'),host));await wait(()=>!button(c('安装助手环境','Install assistant environment'),host).disabled,'actual missing runtime');check(!host.textContent.includes(c('可更新到 App','An App-compatible version')),'A missing runtime asks for installation rather than an update');
  runtime={...runtime,state:'corrupt'};await click(button(c('检查更新','Check updates'),host));await wait(()=>!button(c('修复助手环境','Repair assistant environment'),host).disabled,'actual corrupt runtime');check(!host.textContent.includes(c('可更新到 App','An App-compatible version')),'A corrupt runtime asks for repair rather than an update');
  runtime={...runtime,state:'ready',installedVersion:'1.19.5',updateAvailable:false};await click(button(c('检查更新','Check updates'),host));await wait(()=>host.textContent.includes(c('已是 App 支持的兼容版本。','Already using the App-supported compatible version.')),'explicit current-compatible feedback');
  runtime={...runtime,installedVersion:'1.19.4',updateAvailable:true};await click(button(c('检查更新','Check updates'),host));await wait(()=>!button(c('测试模型工具能力','Test model tools'),host).disabled,'compatible check settled');
  check(requests.at(-1).action==='check_update'&&!requests.at(-1).install,'Update check is explicit and does not request installation');
  check(host.querySelector('.creative-model-test')?.textContent.includes(c('可能产生费用','may incur charges')),'Explicit probe keeps one adjacent charge notice');check([...host.querySelectorAll('small')].filter(node=>node.textContent.includes(c('可能产生费用','may incur charges'))).length===1,'Charge notice is not duplicated');await click(button(c('测试模型工具能力','Test model tools'),host));await wait(()=>host.querySelector('[data-agent-model-probe-state=passed]'),'explicit probe completed');
  await click(button(c('更新到兼容版本','Update compatible version'),host));await wait(()=>host.querySelector('[data-runtime-state=installing]'),'real update progress');
  check(!button(c('取消安装','Cancel installation'),host).disabled,'Cancel remains available while the repair request is pending');await click(button(c('取消安装','Cancel installation'),host));
  await wait(()=>host.querySelector('.creative-runtime-error')?.textContent===c(cancelled.messageZh,cancelled.messageEn)&&!button(c('修复助手环境','Repair assistant environment'),host).disabled,'Main cancellation result');
  await click(button(c('修复助手环境','Repair assistant environment'),host));await wait(()=>host.querySelector('.creative-runtime-error')?.textContent===c(network.messageZh,network.messageEn)&&!button(c('修复助手环境','Repair assistant environment'),host).disabled,'safe download failure');
  check(button(c('默认文本模型','Default text model'),host).dataset.value==='b','Inspect, update, cancel and failed repair preserve unsaved model B');
  check(errors.length===0,'A displayed runtime failure does not also trigger the outer error banner');
  check(!host.textContent.includes(c('环境检查已更新。','Environment check updated.')),'No redundant successful-check banner');
  const actions=requests.slice(start);check(actions.filter(r=>r.type==='runtimeCheck'&&r.action==='repair').length===2&&actions.filter(r=>r.type==='cancelRuntimeInstall').length===1,'Only deliberate actions mutate the environment');
  check(probeCalls===probeStart+1,'Only the deliberate model probe ran');
  const box=host.querySelector('.creative-runtime-status').getBoundingClientRect();check(box.left>=0&&box.right<=innerWidth,'Runtime status stays within narrow and wide viewports');
  if((language==='en'&&theme==='light')||(language==='zh'&&theme==='light'))await auditBridge().capture('settings-'+language+'-'+theme+'-network-failure');
  cases.push({language,theme,width,readonlyAutomaticPreparation:true,explicitCompatibleActions:true,cancelWhilePending:true,unsavedModelPreserved:true,singleErrorOwner:true});
 }
 root.unmount();const stopped=readinessReads;await new Promise(resolve=>setTimeout(resolve,1200));check(readinessReads===stopped,'Unmount cleans read-only polling timers');
 return{cases,probeCalls,explicitRequests:requests.map(r=>({type:r.type,...(r.action?{action:r.action}:{})})),pollingCleanedUp:true,evidence:'Production React in isolated Electron with safe API fixtures; no production Main, runtime installation, model charge or packaged App claim'};
});`,
  })
  expect(result).toMatchObject({ pollingCleanedUp: true, probeCalls: 4 })
  expect((result as { cases: unknown[] }).cases).toHaveLength(4)
}, 65_000)

it('shows one scoped environment failure and preserves unrelated input errors and the chat draft', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'assistant-environment-error-ownership', evidenceDirectory: 'assistant-environment-2026-11-10', graphics: 'warp', width: 1280, height: 820, timeoutMs: 35_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as select,escapeAudit as escape,auditBridge,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';import '/src/renderer/src/styles/renderer.css';
const at='2026-11-10T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at},draft='Keep this unsent creative idea.';
const snapshot={projects:[{...base,id:'p',kind:'project',value:{title:'Project',brief:'',lifecycle:'active',creationMode:'mixed'}}],sessions:[{...base,id:'s',kind:'session',projectId:'p',value:{title:'Session',workspaceId:'w',role:'primary',draft,messages:[],modelId:'a'}}],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const initial={code:'runtime_corrupt',scope:'runtime',retryable:false,action:'install_runtime',messageZh:'助手环境需要修复。',messageEn:'The assistant environment needs repair.'},network={...initial,code:'runtime_network_failed',retryable:true,messageZh:'下载连接失败，请检查网络后重试安装。',messageEn:'The download connection failed. Check the network and retry installation.'},input={code:'input_scope_changed',scope:'input',retryable:false,messageZh:'输入范围已变化，请核对。',messageEn:'The input scope changed. Review this input.'};
let current=initial,repairCalls=0,modelCalls=0;const outer=[];
const api={creative:async request=>{if(request.type==='snapshot')return{snapshot:structuredClone(snapshot)};if(request.type==='readiness')return{result:{runtime:{state:'failed',version:'1.19.5',error:current},effectiveModel:{modelConfigId:'a',label:'Configured A',source:'session'},model:{state:'ready'},models:['a','b'].map(id=>({modelConfigId:id,label:'Configured '+id,providerLabel:'Fixture',state:'ready'})),canSubmit:false,blockers:[current],run:{state:'idle'},queue:[]}};if(request.type==='effectGates'||request.type==='toolApprovals'||request.type==='extensions')return{result:[]};if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};if(request.type==='runtimeCheck'){check(request.action==='repair','Setup uses explicit repair');repairCalls++;current=network;throw new Error(creativeBridgeError(network).message)};if(request.type==='updateSession'){modelCalls++;throw creativeBridgeError(input)};throw Error('Unexpected '+request.type)}};
sessionStorage.setItem('creative-project','p');sessionStorage.setItem('creative-session','s');localStorage.clear();const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{for(const [language,theme] of [['zh','dark'],['en','light']]){document.documentElement.dataset.theme=theme;current=initial;const c=(zh,en)=>language==='zh'?zh:en;flushSync(()=>root.render(h(CreativeAssistantWorkspace,{key:language,api,language,items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:e=>outer.push(e),onPublished:async()=>{},onOpenObject(){}})));
 await wait(()=>host.querySelector('textarea')?.value===draft&&host.querySelector('.creative-readiness'),'loaded draft and setup');await click(button(c('修复助手环境','Repair assistant environment'),host));await wait(()=>host.querySelector('.creative-readiness-reason')?.textContent===c(network.messageZh,network.messageEn),'safe failure in setup');
 check([...host.querySelectorAll('p')].filter(p=>p.textContent===c(network.messageZh,network.messageEn)).length===1&&!host.querySelector('.creative-error'),'The exact runtime failure appears once in its preparation card');check(host.querySelector('textarea').value===draft,'Failed repair preserves the unsent draft');
 await select(button(c('会话模型','Chat model'),host),'b');await escape();await wait(()=>host.querySelector('.creative-error')?.textContent.includes(c(input.messageZh,input.messageEn)),'unrelated input error');
 check(host.querySelector('.creative-readiness-reason').textContent===c(network.messageZh,network.messageEn),'Unrelated input failure does not erase the environment reason');check(host.querySelector('textarea').value===draft,'Input error preserves the draft');await auditBridge().capture('workspace-'+language+'-'+theme+'-scoped-error');}
 check(!outer.length,'No unnecessary global error callback');root.unmount();return{bothLanguages:true,exactRuntimeErrorDeduplicated:true,unrelatedInputErrorPreserved:true,draftPreserved:true,repairCalls,modelCalls,evidence:'Production React workspace in isolated Electron with serialized safe Main error fixtures; no production runtime or packaged App claim'};
});`,
  })
  expect(result).toMatchObject({ bothLanguages: true, exactRuntimeErrorDeduplicated: true, unrelatedInputErrorPreserved: true, draftPreserved: true, repairCalls: 2, modelCalls: 2 })
}, 45_000)
