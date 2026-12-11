import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('compacts only exact final artifacts in the owning turn while preserving Main state and native actions', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'assistant-exact-turn-artifact-placement', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend',
    width: 1000, height: 800, timeoutMs: 50_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeConversationMessages} from '/src/renderer/src/features/creative/CreativeConversationMessages.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const exact={kind:'document',id:'actual-document',revision:1},newer={...exact,revision:2},calls=[],opened=[],states=new Map();let language='en';
const row=(id,role,turnId,refs=[])=>({id,role,turnId,refs,text:role==='assistant'?'Readable assistant body':'User input',createdAt:'2026-11-09T00:00:00.000Z'});
const tool=(turnId,refs,partId=turnId)=>({projectId:'P',sessionId:'A',sequence:1,turnId,partId,type:'tool_summary',tool:'project_document',state:'completed',messageZh:'已保存作品',messageEn:'Work saved',targetRefs:refs});
const api={creative:async request=>{calls.push(structuredClone(request));check(request.type==='artifactPresentation','Projection must be read-only');return{result:request.refs.map(ref=>({ref,title:'Actual saved document',sourceRevision:ref.revision,readOnly:false,openable:!states.has(ref.id),state:states.get(ref.id)??'available'}))}}};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-messages';host.style.cssText='max-width:800px;margin:auto;height:100vh;overflow:auto;padding:24px;box-sizing:border-box';const root=createRoot(host);
const render=(messages,events)=>flushSync(()=>root.render(h(CreativeConversationMessages,{messages,events,sessionId:'A',projectId:'P',api,language,onCopy(){},onSave(){},onOpen:(...args)=>opened.push(args)})));
const activity=id=>host.querySelector('.creative-turn-activity[data-turn-id="'+id+'"]');
const expand=async id=>{const details=activity(id);check(details,'Missing owning activity');if(!details.open)await click(details.querySelector('summary'));await wait(()=>details.querySelector('.creative-execution-receipts'),'actual operation receipts disclosure');for(const receipts of details.querySelectorAll('.creative-execution-receipts'))if(!receipts.open)await click(receipts.querySelector('summary'));await wait(()=>details.querySelector('.creative-activity'),'original tool summary');const tool=details.querySelector('.creative-activity');if(!tool.open)await click(tool.querySelector('summary'));return details};
const ready=async element=>wait(()=>[...element.querySelectorAll('[data-object-id]')].every(card=>card.dataset.artifactState),'Main presentation status');
const cards=element=>element.querySelectorAll('.creative-artifact-card'),locators=element=>element.querySelectorAll('.creative-artifact-locator');
runRendererAudit(async()=>{
 const streaming=[row('u1','user','turn-1',[exact]),row('a1','assistant','turn-1')],events=[tool('turn-1',[exact])];render(streaming,events);
 check(cards(activity('turn-1')).length===0&&locators(activity('turn-1')).length===0,'Folded tool must not mount target projections');
 const detail=await expand('turn-1');await ready(detail);check(cards(detail).length===1&&locators(detail).length===0,'Input reference must not suppress a tool card before a final result exists');
 render([streaming[0],row('a1','assistant','turn-1',[exact])],events);await ready(detail);
 check(activity('turn-1')===detail&&detail.open,'Final arrival resets expanded tool state');check(cards(detail).length===0&&locators(detail).length===1,'Same-turn exact result should use one compact native locator');
 const answer=host.querySelector('[data-message-id="a1"]');check(cards(answer).length===1,'Assistant final must contain exactly one full result card');check(detail.querySelector('.creative-activity>summary').textContent==='Work saved'&&detail.querySelector('.creative-activity>small').textContent==='Project document · Completed'&&detail.querySelector('.creative-activity').dataset.toolId==='project_document','Localized summary/status or the real diagnostic tool identity were lost');
 const locator=locators(detail)[0];check(locator.dataset.objectKind==='document'&&locator.dataset.objectId===exact.id&&locator.dataset.objectRevision==='1','Compact target identity changed');
 await click(locator.querySelector('button'));check(JSON.stringify(opened)===JSON.stringify([['document','actual-document','P',exact]]),'Native action lost exact kind/id/project scope');
 render([row('u1','user','turn-1'),row('a1','assistant','turn-1',[exact,newer])],[tool('turn-1',[exact,newer])]);await ready(detail);check(cards(answer).length===2&&locators(detail).length===2&&cards(detail).length===0,'Same ID different revisions must retain separate final cards and compact entries');
 const versionNodes=[...answer.querySelectorAll(':scope>.creative-artifact-card')];check(versionNodes[0]!==versionNodes[1],'Version cards reuse one React identity');
 const version3={...exact,revision:3},otherKind={...exact,kind:'project_document'};
 render([row('u1','user','turn-1'),row('a1','assistant','turn-1',[exact]),row('u2','user','turn-2'),row('a2','assistant','turn-2')],[tool('turn-1',[exact,version3,otherKind]),tool('turn-2',[exact])]);
 await ready(detail);const second=await expand('turn-2');await ready(second);check(locators(detail).length===1&&cards(detail).length===2,'Different revision/kind should stay full cards');check(cards(second).length===1&&locators(second).length===0,'A different turn must not inherit prior final-artifact compaction');
 const wrongSession={...tool('turn-1',[exact],'foreign-session'),sessionId:'B'};render([row('u1','user','turn-1'),row('a1','assistant','turn-1',[exact])],[tool('turn-1',[exact]),wrongSession]);check(!host.querySelector('[data-part-id="foreign-session"]'),'Another session activity crossed the boundary');
 const stateFacts=[];for(const locale of ['en','zh']){language=locale;for(const state of ['available','processing','outcome_unknown','unavailable','trashed']){const ref={kind:'document',id:locale+'-'+state,revision:7};if(state!=='available')states.set(ref.id,state);render([row('u1','user','turn-1'),row('a1','assistant','turn-1',[ref])],[tool('turn-1',[ref])]);await ready(detail);const link=locators(detail)[0];check(link.dataset.artifactState===state&&link.querySelector('button').disabled===(state!=='available'),'Compact action ignores Main state/openable '+locale+'/'+state);check(!link.querySelector('img,video,audio,details'),'Compact locator duplicates the complete card body');if(state!=='available')check(link.querySelector('small')?.textContent,'Unavailable/unknown state has no readable label');stateFacts.push({language:locale,state,label:link.textContent,disabled:link.querySelector('button').disabled});}}
 await auditBridge().viewport({width:800,height:768,zoom:1.25});await paint();check(document.documentElement.scrollWidth<=innerWidth+1&&host.scrollWidth<=host.clientWidth+1,'Compact receipt causes narrow overflow');await auditBridge().capture('same-turn-compact-locator-and-final-card');
 check(calls.every(call=>call.type==='artifactPresentation'&&call.projectId==='P'&&call.refs.length===1),'A compact locator bypasses Main projection or changes scope');
 root.unmount();return{sameTurnExactCompacted:true,streamingToolCardRetained:true,inputReferenceNotFinal:true,differentRevisionRetained:true,differentKindRetained:true,crossTurnRetained:true,crossSessionIsolated:true,versionReactIdentity:true,summaryAndStatusRetained:true,nativeOpenExact:true,mainOpenableEnforced:true,readOnlyMainProjection:true,stateFacts,boundary:'Production Renderer components and CSS with controlled public Main API projection in isolated Electron. No actual packaged Main, native editor, runtime or paid provider proof.'};
});`,
  })
  expect(result).toMatchObject({ sameTurnExactCompacted: true, streamingToolCardRetained: true, inputReferenceNotFinal: true, differentRevisionRetained: true, differentKindRetained: true, crossTurnRetained: true, crossSessionIsolated: true, versionReactIdentity: true, summaryAndStatusRetained: true, nativeOpenExact: true, mainOpenableEnforced: true, readOnlyMainProjection: true })
}, 65_000)
