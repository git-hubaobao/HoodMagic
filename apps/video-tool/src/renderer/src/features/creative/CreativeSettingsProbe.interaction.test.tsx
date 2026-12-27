import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('shows preserved historical model evidence as expired and probes only after a deliberate click in both languages', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-settings-probe-evidence-v2', evidenceDirectory: 'creative-assistant-ux-2026-11-09', graphics: 'warp', timeoutMs: 45_000,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CreativeSettingsPanel} from '/src/renderer/src/features/creative/CreativeSettingsPanel.tsx';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const settings={modelId:'preserved-selected-model',providerId:'provider',runtimeExecutable:'',inferenceConcurrency:2,mediaConcurrency:2,generationBudget:20,renderConcurrency:1,creationMode:'chat'};
let probeState='retest_required',probeCalls=0,settingsReads=0;const errors=[];
const api={listProviderRuntimeCatalog:async()=>({models:[]}),creative:async request=>{
 if(request.type==='snapshot')return{snapshot:{projects:[{id:'project-one',value:{title:'Project one',lifecycle:'active'}}]}};
 if(request.type==='extensions')return{result:[{id:'mcp-current',revision:1,value:{kind:'mcp',name:'Connected local MCP',enabled:true,projectIds:['project-one'],version:'fixed-v1',hash:'hash',source:'local',transport:'stdio',connectionState:'connected',lastTest:'2026-11-09T01:02:03Z',tools:[]}},{id:'mcp-untested',revision:1,value:{kind:'mcp',name:'Untested local MCP',enabled:false,projectIds:[],version:'fixed-v1',hash:'hash',source:'local',transport:'stdio',connectionState:'disconnected'}}]};
 if(request.type==='settings'){settingsReads++;return{result:{revision:4,settings:{...settings},agentModelProbe:{state:probeState,...(probeState==='passed'?{evidenceVersion:2}:{})}}};}
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:request.modelId??settings.modelId,label:'Selected model fixture',source:'settings'},model:{state:probeState==='passed'?'ready':probeState},models:[{modelConfigId:settings.modelId,label:'Selected model fixture',providerLabel:'Fixture',state:probeState==='passed'?'ready':probeState}],canSubmit:probeState==='passed',blockers:[],run:{state:'idle'},queue:[]}};
 if(request.type==='testAgentModel'){check(request.modelId===settings.modelId,'Probe must bind actual selected model ID');probeCalls++;probeState='passed';return{result:{evidenceVersion:2,status:'passed',returnedNonceVerified:true}};}
 throw Error('Unexpected request '+request.type);
}};
const host=document.createElement('main');host.style.cssText='height:100vh;overflow:auto;padding:24px';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 for(const language of ['zh','en']){
  probeState='retest_required';const before=probeCalls;
  flushSync(()=>root.render(h(CreativeSettingsPanel,{key:language,api,language,section:'assistant',onError:message=>errors.push(message)})));
  await wait(()=>host.querySelector('[data-agent-model-probe-state="retest_required"]'),'historical evidence requires retest');
  const advanced=host.querySelector('details.creative-advanced');
  await click(advanced.querySelector('summary'));
  check(advanced.open&&advanced.textContent.includes(language==='zh'?'每个项目生成预算':'Generation budget per project'),'Advanced controls should remain accessible');
  check(!/默认作品落点偏好|Preferred workspace for new work/.test(advanced.textContent)&&!advanced.querySelector('[data-value="chat"]'),'A legacy profile must not offer Chat as an output destination');
  const status=host.querySelector('[data-agent-model-probe-state]');
  check(status.textContent.includes(language==='zh'?'可直接发送或重新测试':'Send directly or retest'),'Stale evidence should allow sending without a probe');
  check(probeCalls===before,'Read-only settings must never automatically probe the model');
  check(settings.modelId==='preserved-selected-model','Retest must not change the selected model');
  const action=button(language==='zh'?'测试模型工具能力':'Test model tools',host);
  check(action&&!action.disabled,'Explicit tool test must be available after loading saved settings');
  check(!action.textContent.includes(language==='zh'?'一次请求':'one request'),'Action must not promise a single HTTP request');
  await click(action);await wait(()=>host.querySelector('[data-agent-model-probe-state="passed"]'),'new verified evidence status');
  check(probeCalls===before+1,'One explicit action must start exactly one capability probe');
 }
 for(const language of ['zh','en']){flushSync(()=>root.render(h(CreativeSettingsPanel,{key:'extensions-'+language,api,language,section:'extensions',onError:message=>errors.push(message)})));await wait(()=>host.querySelector('[data-extension-connection=connected]'),'actual connection state rendered');const connected=host.querySelector('[data-extension-connection=connected]'),disconnected=host.querySelector('[data-extension-connection=disconnected]');check(connected.textContent.includes(language==='zh'?'当前已连接':'Currently connected')&&connected.textContent.includes(language==='zh'?'最近测试通过':'Last test passed'),'Live connection and historical successful test are distinguished');check(disconnected.textContent.includes(language==='zh'?'当前未连接':'Currently disconnected')&&disconnected.textContent.includes(language==='zh'?'尚未测试':'Not tested'),'Untested/disconnected status is accurate');check(host.textContent.includes((language==='zh'?'授权项目':'Granted projects')+' (1): Project one'),'Project count and actual project title remain visible');}
 check(errors.length===0,errors.join('; '));root.unmount();return{extensionLiveConnectionState:true,extensionLastTestHistory:true,extensionProjectCount:true,bothLanguages:true,historicalEvidenceRequiresRetest:true,noAutomaticProbe:true,preservedModelSelection:true,explicitProbeCalls:probeCalls,settingsReads,evidence:'Production React settings panel in isolated Electron with a read-only status/API fixture; no real model requests or production Main claim'};
});`,
  })
  expect(result).toMatchObject({ bothLanguages: true, historicalEvidenceRequiresRetest: true, noAutomaticProbe: true, preservedModelSelection: true, explicitProbeCalls: 2 })
}, 60_000)
