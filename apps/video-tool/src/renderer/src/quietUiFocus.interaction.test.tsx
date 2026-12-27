import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {VideoComposerSurface} from '/src/renderer/src/components/generation/VideoComposerSurface.tsx';
import {WorkflowNodeKeyboardActivator} from '/src/renderer/src/components/workflow/WorkflowNodeKeyboardActivator.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='padding:24px;width:600px';document.body.append(host);
const choice={label:'Model',value:'model',options:[{value:'model',label:'Model'}],onChange:()=>{}};
flushSync(()=>createRoot(host).render(h('div',null,
 h('button',{type:'button',className:'text-button'},'Start'),
 h('section',{className:'generation-source-anchor',tabIndex:-1,'data-generation-source-id':'local-fixture'},h('p',null,'Saved source message')),
 h('div',{className:'dream-composer-card'},h(VideoComposerSurface,{draft:{prompt:'Prompt',modelConfigId:'model',duration:5,resolution:'720p',outputFormat:'mp4',direction:'forward'},onChange:()=>{},operation:'edit',capabilities:{supportedRatios:['adaptive'],supportedResolutions:['720p'],durationMin:4,durationMax:12,outputFormats:['mp4']},model:choice,mode:choice,onChooseSource:()=>{}})),
 h('div',{className:'canvas-stage',tabIndex:0,style:{height:120,position:'relative'}},h('article',{className:'workflow-node',style:{height:100,position:'relative'}},h('header',{className:'workflow-node-title'},'Node'),h(WorkflowNodeKeyboardActivator,{label:'Activate node',onActivate:()=>{}}))))));
const settle=()=>new Promise(r=>setTimeout(r,240));
runRendererAudit(async()=>{const records=[];for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await settle();for(const [label,surface,target] of [['source','.generation-source-anchor','.generation-source-anchor'],['composer','.dream-composer-card','.unified-video-prompt-editor__body'],['prompt','.media-composer__prompt','.unified-video-prompt-editor__body'],['canvas','.canvas-stage','.canvas-stage'],['node','.workflow-node','.workflow-node-keyboard-activation'],['activation','.workflow-node-keyboard-activation','.workflow-node-keyboard-activation']]){document.activeElement.blur();await settle();const element=host.querySelector(surface),control=host.querySelector(target);check(element&&control,'Focus fixture target missing '+label);const before=getComputedStyle(element).backgroundColor;await auditBridge().input({type:'keyDown',keyCode:'Tab'});await auditBridge().input({type:'keyUp',keyCode:'Tab'});control.focus({preventScroll:true});await settle();const after=getComputedStyle(element).backgroundColor;check(document.activeElement===control,'Focus must be preserved '+label);check(control.matches(':focus-visible'),'Real keyboard modality '+label);check(before===after,'Container background must remain identical '+theme+' '+label+': '+before+' => '+after);const style=getComputedStyle(control);
 if(control.isContentEditable){
  check(style.caretColor===style.color&&style.color===(theme==='dark'?'rgb(245, 245, 245)':'rgb(23, 23, 28)'),'Prompt caret must follow foreground');
  check(style.backgroundColor==='rgba(0, 0, 0, 0)'&&style.outlineStyle==='none','Prompt editing surface must stay transparent');
 }else{
  const ring=theme==='dark'?'rgb(133, 186, 255)':'rgb(35, 94, 171)';
  check(style.outlineColor===ring&&style.outlineStyle==='solid'&&style.outlineWidth==='2px'&&style.outlineOffset==='2px','Missing keyboard ring '+label+' '+style.outline);
 }
 records.push({theme,label,before,after,focusVisible:true,outline:style.outline,caret:style.caretColor});}await auditBridge().capture('quiet-focus-'+theme);}return {records}});
`
it('preserves source, prompt, canvas and full node backgrounds under real keyboard and programmatic focus', async () => {
  const { result } = await runElectronRendererAudit<{ records: { before: string; after: string }[] }>({label:'quiet-container-focus',module,graphics:'warp',evidenceDirectory:'quiet-ui',width:1266,height:813})
  expect(result.records).toHaveLength(12)
  expect(result.records.every(record => record.before === record.after)).toBe(true)
},60000)
