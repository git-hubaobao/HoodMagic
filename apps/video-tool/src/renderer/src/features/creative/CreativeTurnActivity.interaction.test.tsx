import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps concrete collapsed execution feedback alive, renders useful bounded steps, and isolates real state by session and turn', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'execution-activity', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', graphics: 'warp', width: 800, height: 640, timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeTurnActivity} from '/src/renderer/src/features/creative/CreativeTurnActivity.tsx';
import {assertAudit as check,waitForAudit as wait,clickAudit as click,nextPaint,runRendererAudit,auditBridge,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='max-width:800px;padding:24px;margin:auto;box-sizing:border-box';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 let language='en',sessionId='A',turnId='turn',tools=[],state='running',outcome,waitingReason;const calls=[],scenarios=[];
 const event=(sequence,nextState='completed',category='read')=>({projectId:'P',sessionId:'A',turnId:'turn',sequence,partId:'part-'+sequence,type:'tool_summary',state:nextState,tool:category==='read'?'project_context_read':'canvas_create_nodes',messageZh:'读取项目资料',messageEn:'Read project context',activity:{action:{zh:category==='read'?'读取项目资料内容':'添加画板节点',en:category==='read'?'Read project record contents':'Add canvas nodes'},object:{zh:'开场镜头',en:'Opening shot'},detail:{zh:'3 个可编辑节点',en:'3 editable nodes'},...(nextState==='completed'?{result:{zh:category==='read'?'已读取保存的内容':'已保存节点',en:category==='read'?'Saved contents read':'Nodes saved'}}:{}),category}});
 const api={creative:async input=>{calls.push(input);throw Error('No API reads expected before a receipt or locator is deliberately opened')}};
 const render=()=>flushSync(()=>root.render(h(CreativeTurnActivity,{key:sessionId+':'+turnId,tools,sessionId,turnId,execution:{sessionId,turnId,state,outcome,waitingReason},finalTargets:[],api,language,onOpen(){throw Error('No native navigation expected in activity test')}})));
 const activity=()=>host.querySelector('[data-testid=creative-turn-activity]');
 const summary=()=>activity().querySelector(':scope > summary');
 const dynamic=()=>activity().dataset.executionDynamic;
 const change=async(next,extra={})=>{state=next;outcome=extra.outcome;waitingReason=extra.waitingReason;render();await nextPaint();return activity()};
 const assertPhase=(phase,dyn)=>{check(activity().dataset.executionPhase===phase,'Exact execution phase '+phase);check(dynamic()===String(dyn),'Real dynamic flag '+phase);check(!activity().open,'State updates do not force activity open')};
 try{
  render();await nextPaint();assertPhase('running',true);check(summary().textContent.includes('Processing your request'),'Running is visible before any tool receipt');
  check(!host.querySelector('[data-testid=creative-execution-step]')&&!host.querySelector('[data-part-id]'),'Collapsed history is not mounted');
  const indicator=()=>summary().querySelector('.creative-execution-indicator');
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animationBefore=getComputedStyle(indicator()).animationName;
  check(reducedMotion?animationBefore==='none':animationBefore==='creative-execution-turn','Motion follows the actual reduced-motion query');
  if(!reducedMotion){const animation=indicator().getAnimations().find(value=>value.animationName==='creative-execution-turn');check(animation&&animation.playState==='running','Collapsed current status has a real running animation');const before=animation.currentTime;await nextPaint();check(animation.currentTime>before,'Collapsed indicator advances across real rendered frames')}
  await auditBridge().capture('execution-running-collapsed');
  tools=[event(1,'waiting_tool','write')];await change('waiting_tool');assertPhase('waiting_tool',true);check(summary().textContent.includes('Add canvas nodes · Opening shot'),'Current action contains specific Main-projected verb and safe object');check(!summary().textContent.includes('canvas_create_nodes'),'Wire identity does not substitute for user-facing action');
  await change('waiting_user',{waitingReason:'approval'});assertPhase('approval',false);check(summary().textContent.includes('Waiting for review'),'Review wait has no active spinner');
  await change('waiting_user',{waitingReason:'decision'});assertPhase('decision',false);check(summary().textContent.includes('Waiting for your decision'),'Decision wait is distinct from review');
  await change('waiting_media');assertPhase('waiting_media',true);check(summary().textContent.includes('Waiting for media'),'Media waiting remains explicit');
  await change('paused');assertPhase('paused',false);check(!summary().textContent.includes('Stopped'),'Pause does not assert an acknowledged stop');
  await change('paused',{outcome:'stopped'});assertPhase('stopped',false);
  tools=[event(1,'completed')];await change('failed');assertPhase('failed',false);check(summary().textContent.includes('Failed'),'Known runtime failure is visible despite an earlier successful read');
  tools=[event(1,'reconciliation_required'),event(2,'completed')];await change('completed');assertPhase('reconciliation_required',false);check(summary().textContent.includes('Needs reconciliation'),'Later success does not erase an unknown operation');
  await auditBridge().capture('execution-unknown-preserved');

  tools=Array.from({length:100},(_,index)=>event(index+1));await change('completed');check(!host.querySelector('[data-part-id]'),'A hundred successful reads stay unmounted while folded');
  await click(summary());await wait(()=>host.querySelectorAll('[data-testid=creative-execution-step]').length===1,'coalesced repeated reads');
  check(host.querySelectorAll('[data-part-id]').length===0,'Coalesced group keeps receipts behind their own disclosure');
  check(host.querySelector('.creative-execution-step').textContent.includes('3 editable nodes')&&host.querySelector('.creative-execution-step').textContent.includes('Saved contents read'),'Safe parameters and result remain visible in useful step');
  const receipts=host.querySelector('.creative-execution-receipts');check(receipts.querySelector('summary').textContent.includes('100 reads'),'Repeated read count is clear');await click(receipts.querySelector('summary'));await wait(()=>host.querySelectorAll('[data-part-id]').length===100,'all original read receipts');
  check([...host.querySelectorAll('[data-part-id]')].map(item=>item.dataset.partId).join(',')===Array.from({length:100},(_,index)=>'part-'+(index+1)).join(','),'Every original operation receipt remains in sequence');
  await click(summary());await wait(()=>!host.querySelector('[data-part-id]'),'fold unmounts audit history');

  tools=Array.from({length:100},(_,index)=>event(index+1,'completed','write'));tools[1]=event(2,'failed_before_submit','write');tools[2]=event(3,'reconciliation_required','write');await change('completed');await click(summary());
  await wait(()=>host.querySelectorAll('[data-testid=creative-execution-step]').length===10,'bounded recent steps plus unresolved failures');
  check(host.querySelector('[data-step-state=failed_before_submit]')&&host.querySelector('[data-step-state=reconciliation_required]'),'Older failure and unknown remain visible outside older successes');
  const earlier=host.querySelector('[data-testid=creative-execution-earlier]');check(earlier&&!earlier.open&&earlier.querySelector('summary').textContent.includes('90 earlier steps'),'Older successful work stays compact');
  await click(earlier.querySelector('summary'));await wait(()=>host.querySelectorAll('[data-testid=creative-execution-step]').length===100,'all older successful steps remain auditable');
  await click(summary());await wait(()=>!host.querySelector('[data-testid=creative-execution-step]'),'fold bounded history');

  const foreign={...event(200,'reconciliation_required'),sessionId:'B'};tools=[foreign];sessionId='C';turnId='other';await change('running');assertPhase('running',true);check(!summary().textContent.includes('Opening shot')&&!summary().textContent.includes('Needs reconciliation'),'A different session cannot inherit previous action or unknown status');
  await click(summary());check(host.querySelectorAll('[data-testid=creative-execution-step]').length===0,'Foreign receipts never mount in another session');await click(summary());
  sessionId='A';turnId='turn';tools=[event(1,'waiting_tool','write')];
  for(const theme of ['dark','light'])for(const locale of ['en','zh']){
   language=locale;document.documentElement.dataset.theme=theme;await change('waiting_tool');
   check(summary().textContent.includes(locale==='zh'?'添加画板节点 · 开场镜头':'Add canvas nodes · Opening shot'),'Current action localizes immediately');
   check(!summary().textContent.includes(locale==='zh'?'Add canvas nodes':'添加画板节点'),'Only current language is shown');
   assertWithinViewport(summary(),'activity summary '+theme+' '+locale);check(summary().scrollWidth<=summary().clientWidth+1,'Summary remains within narrow native window');
   await auditBridge().capture('execution-'+theme+'-'+locale);scenarios.push({theme,language:locale,width:innerWidth,height:innerHeight,status:'Passed'});
  }
  const mediaRules=[];const collectRules=rules=>{for(const rule of rules){if(rule instanceof CSSMediaRule&&rule.conditionText.includes('prefers-reduced-motion'))mediaRules.push(rule);if('cssRules'in rule)collectRules(rule.cssRules)}};
  for(const sheet of document.styleSheets){try{collectRules(sheet.cssRules)}catch{}}
  const reducedRule=mediaRules.find(rule=>rule.conditionText.includes('reduce')&&[...rule.cssRules].some(child=>child instanceof CSSStyleRule&&indicator().matches(child.selectorText)&&child.style.animationName==='none'));
  check(reducedRule,'Find the production reduced-motion branch that actually matches the current indicator');
  // Exercise the production reduction declarations without changing Windows preferences.
  const query=reducedRule.media.mediaText;reducedRule.media.mediaText='all';await nextPaint();check(getComputedStyle(indicator()).animationName==='none','The production reduced-motion declarations stop active motion');reducedRule.media.mediaText=query;await nextPaint();
  check(calls.length===0,'Reading activities never invokes model, Main mutation or native locator eagerly');
  return{status:'Passed',collapsedRealMotion:'Passed',stateTransitions:'Passed',specificSafeAction:'Passed',reviewDecisionDistinct:'Passed',unknownPreserved:'Passed',longHistoryBounded:'Passed',allReceiptsRetained:'Passed',scopeIsolation:'Passed',themeLanguageNarrow:scenarios,reducedMotionDeclarations:'Passed',actualReducedMotionPreference:reducedMotion,mainApiCalls:calls.length,boundary:'Production activity component in isolated test-owned Electron Renderer; state and safe activity projections are fixtures. No product App, production Main integration, packaged profile, model or media provider call. Reduced-motion production CSS branch exercised in test stylesheet; Windows accessibility setting not changed.'};
 }finally{root.unmount()}
});`,
  })
  expect(result).toMatchObject({ status: 'Passed', collapsedRealMotion: 'Passed', stateTransitions: 'Passed', specificSafeAction: 'Passed', reviewDecisionDistinct: 'Passed', unknownPreserved: 'Passed', longHistoryBounded: 'Passed', allReceiptsRetained: 'Passed', scopeIsolation: 'Passed', reducedMotionDeclarations: 'Passed', mainApiCalls: 0 })
}, 90_000)
