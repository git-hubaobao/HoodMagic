import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps native work references and primary controls reachable beside long external decisions without chat messages', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-native-dock-references-and-decisions',
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui',
    width: 1280, height: 820, graphics: 'warp', timeoutMs: 80_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx';
import {CreativeDecisions} from '/src/renderer/src/features/creative/CreativeDecisions.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,auditButton as button,clickAudit as click,assertWithinViewport as fits,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/creative/creative.css';
const at='2026-11-13T00:00:00.000Z',draft='Keep the human draft and every native identity. 人工末字。';
const session={kind:'session',id:'A',projectId:'P',revision:1,createdAt:at,updatedAt:at,value:{title:'External client conversation',workspaceId:'W',role:'primary',messages:[],draft}};
const readiness={runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'local',label:'Local acceptance model',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'local',label:'Local acceptance model',providerLabel:'Local fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]};
const originals=Array.from({length:6},(_,index)=>({kind:'object',id:'native-'+index,objectKind:'task',revision:index+1,label:index+' · '+('原生作品 long native identity reference '.repeat(20))}));
const decision={kind:'document',id:'decision',projectId:'P',revision:1,createdAt:at,updatedAt:at,value:{kind:'decision',status:'pending',question:Array.from({length:42},(_,index)=>index+'. Inspect the original native work and preserve the human edit. 核对原生作品。').join('\\n'),answerType:'choice',choices:[{id:'retain',label:'Retain native identities'}]}};
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;min-width:0';const root=createRoot(host);let language='en',refs=originals,previewed=[],removed=[],sent=0;
const project=()=>h(SelectMenu,{className:'media-composer__choice creative-composer-project',ariaLabel:language==='zh'?'会话项目':'Chat project',value:'P',options:[{value:'P',label:'Native project'}],onChange(){}});
const render=()=>flushSync(()=>root.render(h('div',{className:'creative-workspace'},h('section',{className:'creative-conversation','data-empty':'true'},h('header',{className:'creative-header'},h('strong',null,'External client · no model chat messages')),h('div',{className:'creative-messages'},h(CreativeDecisions,{documents:[decision],projectId:'P',language,onAnswer:async()=>{},onRevise:async()=>{},onResolveReview:async()=>{},onAnswered:async()=>{}})),h('div',{className:'creative-composer-dock'},h(CreativeComposer,{projectSlot:project(),session,readiness,draft,language,busy:false,context:refs,onRemoveContext:index=>{removed.push(refs[index].id);refs=refs.filter((_,i)=>i!==index);render()},onPreviewReference:ref=>previewed.push(ref.id),onDraft(){},onSend:()=>sent++,onModel(){},onAdd(){},onControl(){},onOpenSettings(){},onComposition(){}}))))));
const hittable=element=>{const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===element||element.contains(hit)};
runRendererAudit(async()=>{const layouts=[];for(const theme of ['dark','light'])for(const locale of ['zh','en'])for(const [width,height]of [[1280,820],[800,640]])for(const zoom of [1,1.25]){
language=locale;refs=originals;document.documentElement.dataset.theme=theme;await auditBridge().viewport({width,height,zoom});render();await paint();
const composer=host.querySelector('.creative-composer'),dock=host.querySelector('.creative-composer-dock'),messages=host.querySelector('.creative-messages'),tray=composer.querySelector('.creative-context-chips'),send=button(locale==='zh'?'发送':'Send',composer),model=button(locale==='zh'?'会话模型':'Chat model',composer),input=composer.querySelector('textarea');
fits(composer,'Complete native composer');for(const [element,label]of [[send,'Send'],[model,'Model'],[input,'Human draft']]){fits(element,label);check(hittable(element),label+' stays directly actionable')}
check(messages.scrollHeight>messages.clientHeight&&messages.clientHeight>=48,'Long external decision retains its own readable scroll range');check(tray.scrollHeight>tray.clientHeight,'All six long native references have a local scroll range');check(composer.querySelectorAll('.creative-input-reference').length===6,'No reference is hidden or removed to fit');
const last=composer.querySelectorAll('.creative-input-reference-open')[5];last.focus();await paint();fits(last,'Last native reference reached by keyboard focus');check(hittable(last)&&dock.scrollTop===0,'Reference focus scrolls its own tray without moving primary controls');await click(last);check(previewed.at(-1)==='native-5','Preview retains exact original native identity');
await click(composer.querySelectorAll('.creative-input-reference-remove')[5]);check(removed.at(-1)==='native-5'&&host.querySelectorAll('.creative-input-reference').length===5,'Human removes only the chosen reference');check(host.querySelector('.creative-composer textarea').value===draft&&sent===0,'Reference continuation preserves draft and never submits a model');
const key=theme+'-'+locale+'-'+width+'-'+String(zoom).replace('.','p');await auditBridge().capture(key);layouts.push({theme,language:locale,width,height,zoom,referenceCount:6,referencePreviewAndRemoval:true,composerVisible:true,modelVisible:true,sendVisible:true,longDecisionScroll:true});
}flushSync(()=>root.unmount());return{layouts,draftPreserved:true,allReferencesReachable:true,noModelSubmission:sent===0}});
`,
  })
  expect(result).toMatchObject({ draftPreserved: true, allReferencesReachable: true, noModelSubmission: true })
  expect((result as { layouts: unknown[] }).layouts).toHaveLength(16)
}, 95_000)
