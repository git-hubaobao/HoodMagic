import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('bounds settings polling during slow reads and rejects old-model status after a model switch and probe completion', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-settings-readiness-backpressure', evidenceDirectory: 'creative-assistant-ux-2026-11-09', graphics: 'warp', width: 1280, height: 920, timeoutMs: 35_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeSettingsPanel} from '/src/renderer/src/features/creative/CreativeSettingsPanel.tsx';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as select,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const settings={modelId:'a',providerId:'provider',runtimeExecutable:'',inferenceConcurrency:2,mediaConcurrency:2,generationBudget:20,renderConcurrency:1,creationMode:'mixed'};
const counts={a:0,b:0},active={a:0,b:0},maximum={a:0,b:0};let holdA=true,releaseA,releaseRuntime,runtimeStarted=false,probeCalls=0,bPassed=false;const errors=[];
const status=id=>({runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:id,label:'Model '+id,source:'settings'},model:{state:id==='a'||bPassed?'ready':'untested'},models:['a','b'].map(model=>({modelConfigId:model,label:'Model '+model,providerLabel:'Fixture',state:model==='a'||bPassed?'ready':'untested'})),canSubmit:id==='a'||bPassed,blockers:[],run:{state:'idle'},queue:[]});
const api={creative:async request=>{
 if(request.type==='settings')return{result:{revision:1,settings:{...settings},agentModelProbe:{state:'passed'}}};
 if(request.type==='readiness'){const id=request.modelId??'a';counts[id]++;active[id]++;maximum[id]=Math.max(maximum[id],active[id]);try{if(id==='a'&&holdA)await new Promise(resolve=>{releaseA=resolve});return{result:status(id)}}finally{active[id]--}};
 if(request.type==='runtimeCheck'){runtimeStarted=true;await new Promise(resolve=>{releaseRuntime=resolve});return{result:{state:'ready'}}};
 if(request.type==='testAgentModel'){check(request.modelId==='b','Explicit probe targets the selected unsaved B');probeCalls++;bPassed=true;return{result:{status:'passed'}}};
 throw Error('Unexpected '+request.type);
}};
const host=document.createElement('main');host.style.cssText='height:100vh;overflow:auto;padding:24px';document.body.append(host);const root=createRoot(host);flushSync(()=>root.render(h(CreativeSettingsPanel,{api,language:'en',section:'assistant',onError:e=>errors.push(e)})));
runRendererAudit(async()=>{
 await wait(()=>releaseA,'initial deferred catalog read');const loading=button('Default text model',host);check(loading.disabled&&loading.textContent.trim()==='Loading models…','Initial deferred catalog shows a loading label instead of the raw model ID');await click(loading);check(!document.querySelector('[role=listbox]'),'Loading catalog cannot open a false empty menu');holdA=false;releaseA();releaseA=undefined;await wait(()=>host.querySelector('[data-agent-model-probe-state=passed]')&&!button('Default text model',host).disabled&&button('Default text model',host).textContent.includes('Model a'),'initial real model menu');
 const initial=counts.a;holdA=true;await click(button('Check updates',host));await wait(()=>runtimeStarted&&releaseA,'slow readiness while runtime action busy');
 const slowStart=counts.a;await new Promise(resolve=>setTimeout(resolve,2300));check(counts.a===slowStart&&maximum.a===1,'Busy timer must not enqueue overlapping slow A reads');
 await select(button('Default text model',host),'b');await wait(()=>host.querySelector('[data-agent-model-probe-state=untested]'),'B untested status');
 check(button('Default text model',host).dataset.value==='b','Selected model is actual B');
 releaseA();holdA=false;await paint();await paint();check(host.querySelector('[data-agent-model-probe-state]').dataset.agentModelProbeState==='untested','Late passed A must not overwrite untested B');
 releaseRuntime();await wait(()=>!button('Test model tools',host).disabled,'completed runtime action releases save barrier');
 check(button('Default text model',host).dataset.value==='b','Settings refresh retains unsaved B');check(counts.a===initial+1,'Exactly one slow A inspection');
 await click(button('Test model tools',host));await wait(()=>host.querySelector('[data-agent-model-probe-state=passed]')&&!button('Test model tools',host).disabled,'fresh B proof and completed UI action');
 check(probeCalls===1&&maximum.b===1,'One explicit probe and bounded B reads');check(!errors.length,errors.join(';'));root.unmount();
 return{initialCatalogLoadingExplicit:true,slowPollingBounded:true,maximum,counts,lateModelStatusRejected:true,unsavedModelPreserved:true,probeCalls,probeCompletionReleasesBusy:true,evidence:'Production React in isolated Electron with delayed read-only API and explicit probe fixtures; no production Main/model request claim'};
});`,
  })
  expect(result).toMatchObject({ initialCatalogLoadingExplicit: true, slowPollingBounded: true, lateModelStatusRejected: true, unsavedModelPreserved: true, probeCalls: 1, probeCompletionReleasesBusy: true })
}, 45_000)

it('coalesces workspace focus and polling while keeping switched sessions and configuration refresh independent', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-workspace-readiness-backpressure', evidenceDirectory: 'creative-assistant-ux-2026-11-09', graphics: 'warp', width: 1280, height: 920, timeoutMs: 35_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';import '/src/renderer/src/styles/renderer.css';
const at='2026-11-09T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at};const project=id=>({...base,id:'p'+id,kind:'project',value:{title:'Project '+id,brief:'',lifecycle:'active',creationMode:'mixed'}}),session=id=>({...base,id:'s'+id,kind:'session',projectId:'p'+id,value:{title:'Session '+id,workspaceId:'w'+id,role:'primary',draft:'',messages:[]}});
const snapshot={projects:[project('a'),project('b')],sessions:[session('a'),session('b')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0},counts={sa:0,sb:0},active={sa:0,sb:0},maximum={sa:0,sb:0};let releaseA,holdA=true,bReady=false;const errors=[];
const readiness=id=>({runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'model-'+id,label:'Model '+id,source:'session'},model:{state:id==='sa'||bReady?'ready':'untested'},models:[{modelConfigId:'model-'+id,label:'Model '+id,providerLabel:'Fixture',state:id==='sa'||bReady?'ready':'untested'}],canSubmit:id==='sa'||bReady,blockers:[],run:{state:'idle'},queue:[]});
const api={creative:async request=>{if(request.type==='snapshot')return{snapshot:structuredClone(snapshot)};if(request.type==='readiness'){const id=request.sessionId;if(!id)return{result:readiness('sa')};counts[id]++;active[id]++;maximum[id]=Math.max(maximum[id],active[id]);try{if(id==='sa'&&holdA)await new Promise(resolve=>{releaseA=resolve});return{result:readiness(id)}}finally{active[id]--}};if(request.type==='effectGates'||request.type==='toolApprovals'||request.type==='extensions')return{result:[]};if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};throw Error('Unexpected '+request.type)}};
sessionStorage.setItem('creative-project','pa');sessionStorage.setItem('creative-session','sa');localStorage.clear();const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex';document.body.append(host);const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:e=>errors.push(e),onPublished:async()=>{},onOpenObject(){}})));
runRendererAudit(async()=>{
 await wait(()=>releaseA&&host.querySelector('.creative-composer[data-session-id=sa]'),'held session A');for(let i=0;i<20;i++)window.dispatchEvent(new Event('focus'));
 await new Promise(resolve=>setTimeout(resolve,4500));check(counts.sa===1&&maximum.sa===1,'Focus and timer must share unfinished session A read');
 await click(button('Project b',host));await wait(()=>host.querySelector('.creative-composer[data-session-id=sb]')&&counts.sb>0,'session B independent read');
 releaseA();holdA=false;await paint();await paint();check(host.querySelector('.creative-composer[data-session-id=sb]'),'Late A preserves B scope');
 const previous=counts.sb;bReady=true;window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'));await wait(()=>counts.sb>previous&&host.textContent.includes('Model sb'),'fresh configuration/proof status');
 check(maximum.sb===1,'Session B reads remain bounded');check(!errors.length,errors.join(';'));root.unmount();return{focusAndPollBounded:true,maximum,counts,sessionSwitchIndependent:true,lateSessionResultRejected:true,configurationRefreshObserved:true,evidence:'Production React workspace in isolated Electron with delayed per-session API fixtures; no packaged/runtime/provider claim'};
});`,
  })
  expect(result).toMatchObject({ focusAndPollBounded: true, sessionSwitchIndependent: true, lateSessionResultRejected: true, configurationRefreshObserved: true })
}, 45_000)
