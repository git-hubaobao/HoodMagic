import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';
import {ComposerSelect} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {ImageParameterPicker} from '/src/renderer/src/image/ImageParameterPicker.tsx';
import {WorkflowParameterOptionGroup} from '/src/renderer/src/components/workflow/WorkflowParameterControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='padding:150px;display:flex;gap:30px';document.body.append(host);
let choices=[];createRoot(host).render(h('div',{className:'media-composer'},h(ComposerSelect,{choice:{label:'Model',value:'a',options:[{value:'a',label:'Selected model'},{value:'b',label:'Other model'},{value:'c',label:'Disabled model',disabled:true}],onChange:v=>choices.push(v)}}),h(ImageParameterPicker,{aspectRatio:'1:1',resolutionTier:'2k',supportedSizes:['2048x2048'],secondaryContent:['Quality','Format','Count'].map(label=>h(WorkflowParameterOptionGroup,{key:label,label,value:'a',options:[{value:'a',label:label+' selected'},{value:'b',label:label+' other'}],onSelect:()=>{}}))})));
const hover=async el=>{el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect();await auditBridge().input({type:'mouseMove',x:r.x+r.width/2,y:r.y+r.height/2});await paint();await new Promise(resolve=>setTimeout(resolve,220));};
const expected=variable=>{const el=document.createElement('span');el.style.backgroundColor='var('+variable+')';document.body.append(el);const value=getComputedStyle(el).backgroundColor;el.remove();return value;};
runRendererAudit(async()=>{await wait(()=>host.querySelector('button'),'render');const evidence=[];for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;host.querySelector('[aria-label=Model]').click();await paint();const buttons=[...document.querySelectorAll('.select-menu-option')];await hover(buttons[1]);check(getComputedStyle(buttons[1]).backgroundColor===expected('--surface-hover'),'Model hover is not neutral '+getComputedStyle(buttons[1]).backgroundColor+' expected '+expected('--surface-hover')+' hover '+buttons[1].matches(':hover'));const disabledBg=getComputedStyle(buttons[2]).backgroundColor;await hover(buttons[2]);check(getComputedStyle(buttons[2]).backgroundColor===disabledBg,'Disabled model gained hover background');buttons[2].click();check(choices.length===0,'Disabled model selected');check(getComputedStyle(buttons[0]).backgroundColor===(buttons[0].matches(':focus-visible,:hover')?expected('--selection-hover-bg'):expected('--selection-bg')),'Model selected differs');check(!!buttons[0].querySelector('svg'),'Selected model has no check');await auditBridge().input({type:'keyDown',keyCode:'Escape'});await paint();host.querySelector('.image-parameter-picker__trigger').click();await paint();const selected=[...document.querySelectorAll('.workflow-parameter-option[aria-pressed=true]')];check(selected.length===3,'Missing quality/format/count');for(const button of selected){check(getComputedStyle(button).backgroundColor===(button.matches(':focus-visible,:hover')?expected('--selection-hover-bg'):expected('--selection-bg')),button.textContent+' has incorrect selected style');check(getComputedStyle(button).boxShadow==='none','Selected param has extra shadow');check(getComputedStyle(button).borderTopWidth==='0px','Selected param has extra border');await hover(button);check(button.matches(':hover'),'Pointer did not reach selected parameter '+button.textContent);check(getComputedStyle(button).backgroundColor===expected('--selection-hover-bg'),'Selected parameter hover lost green '+JSON.stringify({theme,label:button.textContent,actual:getComputedStyle(button).backgroundColor,expected:expected('--selection-hover-bg')}));}await auditBridge().capture('parameter-states-'+theme);evidence.push({theme,selected:selected.map(b=>({label:b.textContent,background:getComputedStyle(b).backgroundColor}))});await auditBridge().input({type:'keyDown',keyCode:'Escape'});await paint();}return {evidence};});
`
it('keeps actual selected menus and parameters green while disabled choices remain inert', async () => {
  const { result } = await runElectronRendererAudit<{ evidence: unknown[] }>({
    label: 'parameter-state-colors',
    module,
    width: 1024,
    height: 768,
    graphics: 'warp',
    evidenceDirectory: 'visual-unification',
  })
  expect(result.evidence).toHaveLength(2)
}, 90000)
