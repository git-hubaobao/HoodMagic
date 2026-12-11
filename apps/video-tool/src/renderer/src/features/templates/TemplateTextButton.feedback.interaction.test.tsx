import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/templates/templates.css';
import '/src/renderer/src/components/generation/composer-parameters.css';
import {createElement as h,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {MediaComposer,ComposerPrompt} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {TemplateTextButton} from '/src/renderer/src/features/templates/TemplateTextButton.tsx';
import {TemplateTextTarget} from '/src/renderer/src/features/templates/TemplateTextTarget.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:16px';document.body.append(host);
const opened=[];
function Fixture({surface,kind}){
 const id=surface+'-'+kind,inputRef=useRef(null),target=useRef(new TemplateTextTarget());
 const owner=surface==='chat'?{kind:'chat',workspaceItemId:id,field:'prompt'}:surface==='canvas'?{kind:'canvas',workspaceItemId:'fixture',workflowId:'fixture',nodeId:id,field:'prompt'}:{kind:'storyboard',bookId:'book',rowId:'row',columnId:kind,cellId:id,field:'prompt'};
 target.current.update(owner,kind+' prompt',()=>{});
 return h('article',{'data-case':id,className:surface==='chat'?'chat-audio-toolbar':surface==='canvas'?'canvas-node-composer':'storyboard-cell-composer',style:{position:'static',width:'auto',transform:'none',padding:0,margin:0}},
  h('div',{style:{fontSize:12,padding:'6px 12px'}},kind),h(MediaComposer,{variant:surface==='chat'?'chat':'canvas',
   prompt:h(ComposerPrompt,{ref:inputRef,value:kind+' prompt',readOnly:true,'aria-label':id+' prompt'}),
   parameters:h('button',{type:'button',className:'video-composer-control workflow-parameter-control__trigger','data-parameter':true},'Parameters'),
   toolbarExtras:h(TemplateTextButton,{variant:surface==='chat'?'default':'canvas',target:target.current,label:id,language:'en',inputRef,onOpen:request=>{opened.push(request.target.owner);request.target.apply('','insert');}}),submit:null}));
}
const roots=[];
for(const surface of ['chat','canvas','storyboard']){
 const column=document.createElement('section');column.dataset.surface=surface;
 if(surface==='canvas'){column.className='canvas-workbench';column.style.cssText='display:block;position:static;overflow:visible;height:auto;width:auto';}
 const heading=document.createElement('h2');heading.textContent=surface;heading.style.cssText='margin:0 0 8px;font-size:16px';column.append(heading);host.append(column);
 for(const kind of ['text','image','video','audio']){const mount=column.appendChild(document.createElement('div')),root=createRoot(mount);roots.push(root);root.render(h(Fixture,{surface,kind}));}
}
let inputZoom=1;
const point=element=>{const r=element.getBoundingClientRect();return {x:(r.left+r.width/2)*inputZoom,y:(r.top+r.height/2)*inputZoom}};
const settle=async element=>{await paint();await Promise.all(element.getAnimations().map(animation=>animation.finished.catch(()=>{})));await paint();};
const move=async element=>{await auditBridge().input({type:'mouseMove',...point(element)});await settle(element);check(element.matches(':hover'),'Native pointer reached the requested button');};
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint();};
const style=element=>{const s=getComputedStyle(element);return {background:s.backgroundColor,color:s.color,radius:s.borderRadius}};
runRendererAudit(async()=>{
 await wait(()=>host.querySelectorAll('.template-text-trigger').length===12,'all shared generation entries');
 const records=[];
 for(const theme of ['dark','light'])for(const zoom of [1,1.25]){
  document.documentElement.dataset.theme=theme;await auditBridge().viewport({width:1440,height:1100,zoom});inputZoom=zoom;await paint();
  for(const fixture of host.querySelectorAll('[data-case]')){
   const prompt=fixture.querySelector('.template-text-trigger'),parameter=fixture.querySelector('[data-parameter]');assertWithinViewport(prompt,'Prompt entry');
   await auditBridge().input({type:'mouseMove',x:1,y:1});prompt.blur();await settle(prompt);const resting=style(prompt);
   await move(parameter);const parameterHover=style(parameter);await move(prompt);const hovered=style(prompt);
   check(hovered.background!==resting.background&&hovered.background===parameterHover.background,'Prompt hover matches parameter neutral feedback: '+fixture.dataset.case+' '+JSON.stringify({resting,hovered,parameterHover}));
   await auditBridge().capture('prompt-hover-'+theme+'-'+(zoom===1?'100':'125')+'-'+fixture.dataset.case);
   await auditBridge().input({type:'mouseMove',x:1,y:1});parameter.focus();await key('Tab');check(document.activeElement===prompt&&prompt.matches(':focus-visible'),'Native Tab focuses the prompt entry');
   await settle(prompt);const focused=style(prompt);parameter.focus();await settle(parameter);const parameterFocused=style(parameter);
   check(focused.background===parameterFocused.background&&focused.color===parameterFocused.color&&focused.background!==resting.background,'Prompt keyboard feedback matches parameters: '+fixture.dataset.case+' '+JSON.stringify({focused,parameterFocused}));
   prompt.focus();await key('Enter');check(opened.at(-1)?.kind===fixture.dataset.case.split('-')[0],'Prompt action retains its original editor owner');
   prompt.disabled=true;await auditBridge().input({type:'mouseMove',x:1,y:1});await settle(prompt);const disabledResting=style(prompt);await move(prompt);check(getComputedStyle(prompt).backgroundColor===disabledResting.background,'Disabled prompt does not display an active hover');prompt.disabled=false;prompt.blur();
   records.push({theme,zoom,target:fixture.dataset.case,resting,hovered,focused,parameterHover,parameterFocused,nativeHover:true,nativeKeyboard:true});
  }
 }
 roots.forEach(root=>root.unmount());return {records,opened:opened.length,allSurfaces:true,allGenerationKinds:true};
});
`

describe('shared prompt entry feedback in the actual Electron renderer', () => {
  it('matches parameter hover and keyboard feedback on every generation surface in both themes and scales', async () => {
    const result = await runElectronRendererAudit<{ records: unknown[]; opened: number }>({
      label: 'prompt-entry-feedback', module, width: 1440, height: 1100, graphics: 'warp', timeoutMs: 90000,
      evidenceDirectory: 'ui-refinement-2026-10-23/agent-a',
    })
    expect(result.result.records).toHaveLength(48)
    expect(result.result.opened).toBe(48)
  }, 100000)
})
