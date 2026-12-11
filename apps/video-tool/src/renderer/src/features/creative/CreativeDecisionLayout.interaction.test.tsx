import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps a long choice and its submitted answer inside the narrow conversation while retaining the exact decision identity', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-long-choice-narrow',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui',
    width: 800, height: 640, graphics: 'warp', timeoutMs: 60_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeDecisions} from '/src/renderer/src/features/creative/CreativeDecisions.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,auditButton as button,clickAudit as click,setAuditValue as setValue,assertWithinViewport as fits,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:calc(100vw - 64px);margin-left:64px;min-width:0';const root=createRoot(host),answers=[],layouts=[];
const at='2026-11-13T00:00:00Z',choices=Array.from({length:12},(_,index)=>({id:'keep-'+(index+1),label:(index+1)+'. 保留原生身份与人工内容 / Preserve native identity and human content, explicit layout option '+(index+1)}));
const hit=element=>{const r=element.getBoundingClientRect(),point=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return point===element||element.contains(point)};
runRendererAudit(async()=>{for(const theme of ['dark','light'])for(const language of ['zh','en'])for(const zoom of [1,1.25]){
 document.documentElement.dataset.theme=theme;await auditBridge().viewport({width:800,height:640,zoom});
 const id='long-decision-'+theme+'-'+language+'-'+String(zoom).replace('.','p'),question=Array.from({length:42},(_,index)=>(index+1)+'. 核对当前作品与已保留原件。 Inspect saved native work and retain original identity.').join('\\n');
 const record={kind:'document',id,projectId:'P',revision:7,createdAt:at,updatedAt:at,value:{kind:'decision',status:'pending',sessionId:'S',answerType:'choice',question,choices}};
 flushSync(()=>root.render(h('div',{className:'creative-workspace'},h('section',{className:'creative-conversation'},h('div',{className:'creative-messages'},h(CreativeDecisions,{key:id,documents:[record],projectId:'P',language,onAnswer:async input=>{answers.push(input);return{result:{...input,revision:8,status:'answered'}}},onRevise:async()=>{throw Error('No revise requested')},onResolveReview:async()=>{throw Error('No review requested')},onAnswered:async()=>{}}))))));await paint();
 const card=host.querySelector('[data-decision-id]'),choice=card.querySelector('[aria-haspopup=listbox]');choice.scrollIntoView({block:'center'});await paint();fits(choice,'Long choice trigger before selection');check(hit(choice),'Choice can be reached by the human');
 await setValue(choice,'keep-12');await paint();fits(choice,'Selected long choice trigger');
 const submit=button(language==='zh'?'提交决定':'Submit decision',card);submit.scrollIntoView({block:'center'});await paint();fits(submit,'Entire submit control');check(hit(submit)&&!submit.disabled,'Selected original choice is actionable');
 const box=submit.getBoundingClientRect();await click(submit);await paint();check(answers.at(-1).decisionId===id&&answers.at(-1).expectedRevision===7&&answers.at(-1).answer==='keep-12','Submit preserves exact decision, original revision and selected answer');
 card.scrollIntoView({block:'end'});await paint();check(card.scrollWidth<=card.clientWidth+1,'Long accepted answer cannot expand its decision card');check(host.scrollWidth<=host.clientWidth+1,'No horizontal conversation overflow');
 await auditBridge().capture(id);layouts.push({theme,language,zoom,viewport:[innerWidth,innerHeight],submit:{left:box.left,right:box.right},exactAnswer:true});
}root.unmount();return{Passed:true,layouts,exactDecisionWrites:answers.length,boundary:'Production decision component and public SelectMenu/CSS in isolated Electron; controlled Main acknowledgements, no model requests, supplier or final package claim.'}});
`,
  })
  expect(result).toMatchObject({ Passed: true, exactDecisionWrites: 8 })
  expect((result as { layouts: unknown[] }).layouts).toHaveLength(8)
}, 90_000)
