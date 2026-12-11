import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps intrinsic materials readable in themes, languages and scaled small windows', async () => {
  const audit = await runElectronRendererAudit<{ checks: number }>({
    label: 'ui-repair-composer-matrix', width: 1264, height: 781, timeoutMs: 90000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {MediaComposer,ComposerPrompt,ComposerSubmit} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {ReferenceImageTray} from '/src/renderer/src/components/image/ReferenceImageTray.tsx';
import {ChatMaterialTray} from '/src/renderer/src/components/generation/ChatMaterialTray.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('div');host.style.cssText='width:min(700px,calc(100vw - 48px));margin:24px auto';document.body.append(host);const root=createRoot(host);
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#697f86"/><circle cx="60" cy="40" r="24" fill="#d7d4ba"/></svg>');
runRendererAudit(async()=>{
 let checks=0;
 for(const theme of ['dark','light'])for(const language of ['zh','en'])for(const zoom of [1,1.25,1.5]){
  document.documentElement.dataset.theme=theme;await auditBridge().viewport({width:zoom===1?1264:980,height:zoom===1?781:640,zoom});
  for(const count of [0,1,3]){
   const label=language==='zh'?'添加素材':'Add materials';
   const items=Array.from({length:count},(_,i)=>({id:'image-'+i,label:'Image '+i,kind:'Image',previewUrl:image}));
   flushSync(()=>root.render(h(MediaComposer,{variant:'chat',references:h(ChatMaterialTray,{items,chinese:language==='zh',addLabel:label,onAdd:()=>{},onRemove:()=>{}}),
    prompt:h(ComposerPrompt,{'aria-label':'Prompt',value:language==='zh'?'保留素材顺序与精确版本，描述希望生成的画面。':'Describe the scene while retaining the exact material versions.',onChange:()=>{}}),
    parameters:h('span',null,'16:9 · 720P'),submit:h(ComposerSubmit,{label:'Generate',onClick:()=>{}})})));
   await paint();await paint();
   const prompt=host.querySelector('textarea'),rail=host.querySelector('.media-composer__references'),send=host.querySelector('.media-composer__send');
   check(rail.getBoundingClientRect().width===(count?112:32),'Unexpected reserved material width');
   check(prompt.getBoundingClientRect().left>=rail.getBoundingClientRect().right,'Prompt overlaps materials');
   check(getComputedStyle(prompt).fontSize==='14px'&&prompt.clientHeight>=72,'Prompt unreadable');
   check(send.getBoundingClientRect().right<=innerWidth&&send.getBoundingClientRect().bottom<=innerHeight,'Send unreachable');
   check(host.scrollWidth<=host.clientWidth+1,'Composer horizontal overflow');checks++;
   if(count===3){host.querySelector('.composer-material-stack__trigger').click();await paint();await paint();const list=document.querySelector('.composer-material-popover__list');check(list&&list.querySelectorAll('.composer-material').length===3,'Stack preview lost');check(getComputedStyle(list).overflowX==='auto','Preview no longer horizontal');await auditBridge().capture('materials-'+theme+'-'+language+'-'+String(zoom).replace('.','-'));document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));await paint();}
  }
 }
 flushSync(()=>root.render(h(MediaComposer,{variant:'canvas',hasReferences:false,references:h(()=>null),prompt:h(ComposerPrompt,{variant:'canvas',value:'',onChange:()=>{}}),parameters:null,submit:h('button',null,'Generate')})));await paint();
 check(!host.querySelector('.media-composer__references'),'Empty component reserved a rail');
 flushSync(()=>root.render(h(MediaComposer,{variant:'canvas',prompt:null,topContent:h('p',null,'Lyrics'),parameters:null,submit:h('button',null,'Generate')})));await paint();check(!host.querySelector('.media-composer__content'),'Dormant prompt reserved a row');
 flushSync(()=>root.render(h(ReferenceImageTray,{items:[],language:'en',maxReferenceImages:0,onChange:()=>{},onPickReferences:async()=>[],onStageFiles:async()=>[],onReleaseReferences:async()=>{}})));await paint();check(!host.querySelector('button[aria-label="Add references"]'),'Unsupported reference capability leaves a permanent add control');
 return {checks};
});`,
  })
  expect(audit.result.checks).toBe(36)
}, 100000)

