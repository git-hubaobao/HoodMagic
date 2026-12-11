import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.each(['zh', 'en'] as const)('keeps short A/B conversations stable through delayed readiness and preserves real first setup in %s', async language => {
  const { result } = await runElectronRendererAudit({
    label: `creative-readiness-short-session-layout-${language}`,
    evidenceDirectory: 'creative-assistant-ux-2026-11-09',
    graphics: 'warp', width: 1280, height: 820, timeoutMs: 35_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {assertAudit as check,waitForAudit as wait,auditButton as button,clickAudit as click,nextPaint as paint,auditBridge,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const language=${JSON.stringify(language)},c=(zh,en)=>language==='zh'?zh:en,at='2026-11-09T00:00:00Z',base={revision:1,createdAt:at,updatedAt:at};
const project=id=>({...base,id:'p'+id,kind:'project',value:{title:'Project '+id,brief:'',lifecycle:'active',creationMode:'mixed'}});
const session=(id,projectId)=>({...base,id:'s'+id,kind:'session',projectId,value:{title:'Session '+id,workspaceId:'w'+id,role:'primary',lifecycle:'active',draft:'Preserved '+id+' draft',messages:id==='c'?[]:[{id:id+'-user',role:'user',text:'Read '+id,createdAt:at},{id:id+'-assistant',role:'assistant',text:'A short answer stays in the same reading position.',createdAt:at}]}});
const snapshot={projects:[project('a'),project('c')],sessions:[session('a','pa'),session('b','pa'),session('c','pc')],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const held={sa:true,sb:true,sc:true},releases={},counts={sa:0,sb:0,sc:0},listeners=new Set(),errors=[];let sendCalls=0,firstSetup='runtime';
const readiness=id=>({runtime:{state:id==='sc'&&firstSetup==='runtime'?'missing':'ready',version:'fixture'},...(id==='sc'&&firstSetup==='model'?{}:{effectiveModel:{modelConfigId:'model-'+id,label:'Configured '+id,source:'session'}}),model:{state:id==='sc'&&firstSetup==='model'?'missing':'ready'},models:[{modelConfigId:'model-'+id,label:'Configured '+id,providerLabel:'Fixture',state:'ready'}],canSubmit:id!=='sc',blockers:id==='sc'&&firstSetup==='runtime'?[{code:'runtime_missing',scope:'runtime',retryable:false,messageZh:'请安装助手环境',messageEn:'Install the assistant environment',action:'install_runtime'}]:[],run:{state:'idle'},queue:[]});
const api={creative:async request=>{
 if(request.type==='snapshot')return{snapshot:structuredClone(snapshot)};
 if(request.type==='readiness'){const id=request.sessionId??'sa';counts[id]++;if(held[id])await new Promise(resolve=>{releases[id]=()=>{held[id]=false;resolve()}});return{result:readiness(id)}};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 if(request.type==='effectGates'||request.type==='toolApprovals'||request.type==='extensions')return{result:[]};
 if(request.type==='send'){sendCalls++;throw Error('Unknown readiness must not submit')};
 throw Error('Unexpected '+request.type);
},onCreativeConversation:listener=>{listeners.add(listener);return()=>listeners.delete(listener)}};
sessionStorage.setItem('creative-project','pa');sessionStorage.setItem('creative-session','sa');localStorage.clear();
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex';document.body.append(host);const root=createRoot(host);
const props={api,language,items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:e=>errors.push(e),onPublished:async()=>{},onOpenObject(){}};
flushSync(()=>root.render(h(CreativeAssistantWorkspace,props)));
const read=id=>{const scroller=host.querySelector('.creative-messages'),row=scroller?.querySelector('[data-message-id="'+id+'-user"]'),form=host.querySelector('.creative-composer'),send=form?.querySelector('button[type=submit]'),model=button(c('会话模型','Chat model'),host);return{sessionId:host.querySelector('[data-testid=creative-assistant]')?.dataset.sessionId,messageId:row?.dataset.messageId,offset:row?row.getBoundingClientRect().top-scroller.getBoundingClientRect().top:null,scrollTop:scroller?.scrollTop,rows:scroller?.querySelectorAll('.creative-message').length,setupCards:scroller?.querySelectorAll('.creative-readiness').length,sendDisabled:send?.disabled,draft:form?.querySelector('textarea').value,modelLabel:model.textContent.trim(),modelDisabled:model.disabled}};
const tryUnknownSend=async()=>{const form=host.querySelector('.creative-composer');flushSync(()=>form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));await paint()};
const settled=async id=>{await wait(()=>button(c('会话模型','Chat model'),host).textContent.includes('Configured '+id),'actual '+id+' readiness');await paint()};
runRendererAudit(async()=>{
 await wait(()=>releases.sa&&host.querySelector('.creative-message[data-message-id=a-user]')&&host.querySelector('.creative-composer textarea')?.value==='Preserved a draft','deferred A with its persisted text and draft');
 const unknownA=read('a');await tryUnknownSend();releases.sa();await settled('sa');const readyA=read('a');
 await click(button('Session b',host));await wait(()=>releases.sb&&host.querySelector('[data-testid=creative-assistant]')?.dataset.sessionId==='sb'&&host.querySelector('.creative-composer textarea')?.value==='Preserved b draft','deferred B with its own short conversation');
 const unknownB=read('b');await tryUnknownSend();
 snapshot.sessions[0].value.messages.push({id:'a-background',role:'assistant',text:'Background A activity',createdAt:at});for(const listener of listeners)listener({sessionId:'sa'});await paint();const backgroundB=read('b');
 releases.sb();await settled('sb');const readyB=read('b');
 const facts={unknownA,readyA,unknownB,backgroundB,readyB,sendCalls,counts};console.info('[readiness-layout-facts] '+JSON.stringify(facts));
 check(unknownB.messageId===readyB.messageId&&Math.abs(unknownB.offset-readyB.offset)<1.5,'Short B anchor moved while its readiness completed: '+JSON.stringify(facts));
 check(unknownA.messageId===readyA.messageId&&Math.abs(unknownA.offset-readyA.offset)<1.5,'Short A anchor moved while its readiness completed: '+JSON.stringify(facts));
 check(unknownA.setupCards===0&&unknownB.setupCards===0,'Unknown reads must not invent missing-model/setup guidance');
 check(unknownA.modelLabel===c('读取模型…','Loading model…')&&unknownB.modelLabel===c('读取模型…','Loading model…')&&unknownA.modelDisabled&&unknownB.modelDisabled,'Unknown model catalog uses its loading label and cannot open a false configuration menu: '+JSON.stringify(facts));
 check(unknownA.sendDisabled&&unknownB.sendDisabled&&sendCalls===0,'Unknown readiness blocks button and form submission without losing drafts');
 check(unknownA.draft===readyA.draft&&unknownB.draft===readyB.draft,'Readiness checks preserve both session drafts');
 check(backgroundB.messageId===unknownB.messageId&&Math.abs(backgroundB.offset-unknownB.offset)<1.5&&backgroundB.sessionId==='sb','A background notification leaves B position and identity unchanged');
 check(!readyA.sendDisabled&&!readyB.sendDisabled,'Actual ready responses enable the correct session input');
 check(readyA.modelLabel==='Configured sa'&&readyB.modelLabel==='Configured sb'&&!readyA.modelDisabled&&!readyB.modelDisabled,'Resolved model controls keep the actual per-session model label');
 await auditBridge().capture('short-conversation-ready');
 flushSync(()=>root.render(h(CreativeAssistantWorkspace,{...props,key:'first-missing',initialLocation:{projectId:'pc',sessionId:'sc'}})));
 await wait(()=>releases.sc&&host.querySelector('[data-testid=creative-assistant]')?.dataset.sessionId==='sc','first missing environment read is pending');
 check(!host.querySelector('.creative-readiness'),'First visit waits for actual Main status before showing setup');
 check(host.querySelector('.creative-composer button[type=submit]').disabled,'First unknown environment still cannot submit');
 releases.sc();await wait(()=>host.querySelector('.creative-readiness[data-runtime-state=missing]'),'actual first missing environment guide');
 check(button(c('安装助手环境','Install assistant environment'),host),'Real missing runtime retains the install action');
 check(host.querySelector('.creative-readiness').textContent.includes('Configured sc'),'Real setup uses the actual configured model');
 check(host.querySelector('.creative-composer button[type=submit]').disabled&&sendCalls===0,'Actual missing environment continues to block sends');
 const firstMissing={state:host.querySelector('.creative-readiness').dataset.runtimeState,configuredModelShown:true,sendDisabled:true};await auditBridge().capture('actual-first-missing-environment');
 firstSetup='model';window.dispatchEvent(new Event('hoodmagic:creative-readiness-changed'));await wait(()=>host.querySelector('.creative-readiness[data-runtime-state=ready]')?.textContent.includes(c('选择默认文本模型','Choose a default text model')),'actual missing model guide');
 check(button(c('前往设置','Open settings'),host.querySelector('.creative-readiness')),'Real missing model retains configuration action');
 check(!host.querySelector('.creative-readiness').textContent.includes('Configured sc')&&host.querySelector('.creative-composer button[type=submit]').disabled,'Actual missing model is distinct from unknown loading and blocks sends');
 check(button(c('会话模型','Chat model'),host).textContent.trim()===c('选择文本模型','Choose text model')&&!button(c('会话模型','Chat model'),host).disabled,'Resolved missing model keeps the configuration label and usable model choice');
 await auditBridge().capture('actual-missing-model');
 check(!errors.length,errors.join(';'));root.unmount();
 return{...facts,shortSessionAnchorsStable:true,unknownSetupSuppressed:true,unknownModelLoadingExplicit:true,resolvedModelLabelsPreserved:true,unknownSubmissionBlocked:true,sessionDraftsPreserved:true,backgroundSessionPreserved:true,realFirstMissingGuidePreserved:true,realMissingModelGuidePreserved:true,firstMissing,evidence:'Production React workspace and CSS in isolated Electron with delayed read-only per-session API fixtures; no production Main/runtime/provider or packaged App claim'};
});`,
  })
  expect(result).toMatchObject({ shortSessionAnchorsStable: true, unknownSetupSuppressed: true, unknownModelLoadingExplicit: true, resolvedModelLabelsPreserved: true, unknownSubmissionBlocked: true, sessionDraftsPreserved: true, backgroundSessionPreserved: true, realFirstMissingGuidePreserved: true, realMissingModelGuidePreserved: true, sendCalls: 0 })
}, 45_000)
