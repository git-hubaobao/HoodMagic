import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

it('keeps production primary actions and their wrappers on one surface through native interaction states', async () => {
  const { result } = await runElectronRendererAudit<{ records: unknown[]; activations: number; disabledActivations: number }>({
    label: 'primary-actions-single-surface', evidenceDirectory: 'creative-assistant-ux-2026-11-09',
    width: 1180, height: 850, timeoutMs: 100_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
import '/src/renderer/src/features/director/director.css';
import '/src/renderer/src/features/animation/animation.css';
import '/src/renderer/src/features/creative/creative.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {SettingsSaveButton} from '/src/renderer/src/components/settings/SettingsSaveButton.tsx';
import {ActionMenu} from '/src/renderer/src/components/ActionMenu.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {VersionAdoptionButton} from '/src/renderer/src/components/generation/VersionAdoptionButton.tsx';
import {ComposerSubmit} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let activations=0,disabledActivations=0;const records=[],host=document.body.appendChild(document.createElement('main')),root=createRoot(host);
const input=value=>auditBridge().input(value),settle=async()=>{await new Promise(resolve=>setTimeout(resolve,160));await paint()},css=element=>getComputedStyle(element);
const color=name=>{const probe=document.body.appendChild(document.createElement('i'));probe.style.color='var(--'+name+')';const value=css(probe).color;probe.remove();return value};
function slot(id,className,node){return h('section',{key:id,'data-case':id,className,style:{position:'relative',inset:'auto',width:'auto',maxWidth:'none',maxHeight:'none',height:76,padding:8,minWidth:0,overflow:'visible',display:'flex',gap:8,alignItems:'center',background:'transparent',boxShadow:'none',borderRadius:0}},node)}
function sample(){return h('div',{style:{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:8,padding:24}},
 ...['canvas-workbench','storyboard-dialog','storyboard-confirm','settings-modal','director-dialog','chat-audio-dialog','asset-upload-actions','animation-editor','creative-settings'].map(name=>slot(name,name,h(SettingsSaveButton,{label:'保存并关闭',saveState:'idle',onClick:()=>activations++}))),
 slot('saving','settings-modal',h(SettingsSaveButton,{label:'保存中…',saveState:'saving',onClick:()=>disabledActivations++})),
 slot('save-error','storyboard-confirm',h(SettingsSaveButton,{label:'重试保存',saveState:'error',onClick:()=>activations++})),
 slot('director-export','director-editor',h(ActionMenu,{className:'director-export-menu',appearance:'primary',label:'导出',items:[]})),
 slot('primary-choice','canvas-workbench',h(SelectMenu,{appearance:'primary',ariaLabel:'Primary model',value:'a',options:[{value:'a',label:'选择模型'},{value:'b',label:'另一个模型'}],onChange:()=>{}})),
 slot('adopt','generation-version-card',h('footer',{className:'canvas-generation-version-card__footer'},h(VersionAdoptionButton,{language:'zh',onClick:()=>activations++}))),
 slot('adopt-busy','generation-version-card',h('footer',{className:'canvas-generation-version-card__footer'},h(VersionAdoptionButton,{language:'zh',pending:true,onClick:()=>disabledActivations++}))),
 slot('send','media-composer',h(ComposerSubmit,{label:'发送',onClick:()=>activations++})),
 slot('send-busy','media-composer',h(ComposerSubmit,{label:'处理中',status:'busy',disabled:true,reason:'任务仍在处理',onClick:()=>disabledActivations++})),
 slot('assistant','creative-dialog',h('button',{className:'primary',type:'button',onClick:()=>activations++},h('span',null,'建立项目'))),
 slot('animation','animation-catalog-dialog',h('button',{className:'primary-button',type:'button',onClick:()=>activations++},h('span',null,'新建动画'))),
 slot('storyboard-export','storyboard-actions',h('button',{className:'primary-button storyboard-export-button',type:'button',onClick:()=>activations++},h('span',null,'导出分镜本'))),
 slot('mask-generate','image-mask-editor__submit-actions',h('span',{className:'image-mask-editor__submit-help'},h('button',{className:'image-mask-editor__generate',type:'button',onClick:()=>activations++},h('span',null,'生成图片')))),
 slot('advanced-video','video-advanced-editor__actions',h('button',{className:'video-composer-control--primary',type:'button',onClick:()=>activations++},h('span',null,'视频续改')))
 )}
async function pointer(button,type){const box=button.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;check(button.contains(document.elementFromPoint(x,y)),'native primary hit target is visible '+button.closest('[data-case]').dataset.case+' '+JSON.stringify({x,y,hit:document.elementFromPoint(x,y)?.outerHTML?.slice(0,300)}));await input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await settle()}
function record(button,state,theme){const style=css(button),expected=button.disabled?'state-disabled-bg':state==='hover'?'brand-hover':state==='pressed'?'brand-pressed':'brand-solid';check(style.backgroundColor===color(expected),theme+' '+button.closest('[data-case]').dataset.case+' '+state+' owns one paired surface '+style.backgroundColor+' expected '+color(expected));
 for(const child of button.querySelectorAll('span,svg'))check(css(child).backgroundColor==='rgba(0, 0, 0, 0)'&&css(child).boxShadow==='none',state+' has no grey label/icon plate');
 for(const wrapper of button.closest('[data-case]').querySelectorAll('.settings-save-button-slot,.media-composer__submit-help,.image-mask-editor__submit-help'))check(css(wrapper).backgroundColor==='rgba(0, 0, 0, 0)'&&css(wrapper).boxShadow==='none'&&css(wrapper).padding==='0px',state+' has no grey dedicated wrapper');
 if(state==='focus')check(button.matches(':focus-visible')&&style.outlineStyle==='solid'&&style.outlineWidth==='2px',theme+' '+button.closest('[data-case]').dataset.case+' visible keyboard focus ring '+JSON.stringify({visible:button.matches(':focus-visible'),outline:style.outline}));
 records.push({theme,id:button.closest('[data-case]').dataset.case,state,background:style.backgroundColor,color:style.color,outline:style.outline,box:button.getBoundingClientRect().toJSON()});}
runRendererAudit(async()=>{
 for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;flushSync(()=>root.render(sample()));await settle();
  const buttons=[...host.querySelectorAll('[data-case] > button,[data-case] .settings-save-button,[data-case] .action-menu-trigger,[data-case] .select-menu-button,[data-case] .generation-version-adoption,[data-case] .media-composer__send,[data-case] .image-mask-editor__generate')];
  check(buttons.length===22,'all production primary variants rendered');
  for(const button of buttons){await input({type:'mouseMove',x:1175,y:845});document.activeElement?.blur();await settle();const before=button.getBoundingClientRect();record(button,'default',theme);if(button.disabled){await pointer(button,'mouseDown');await pointer(button,'mouseUp');check(disabledActivations===0,'disabled/loading cannot activate');continue;}
   await input({type:'keyDown',keyCode:'Tab'});await input({type:'keyUp',keyCode:'Tab'});button.focus();await settle();record(button,'focus',theme);button.blur();await pointer(button,'mouseMove');record(button,'hover',theme);await pointer(button,'mouseDown');record(button,'pressed',theme);await pointer(button,'mouseUp');
   if(host.querySelector('.popover-surface')){await input({type:'keyDown',keyCode:'Escape'});await input({type:'keyUp',keyCode:'Escape'});await settle();}
   const after=button.getBoundingClientRect();check(Math.abs(before.width-after.width)<0.5&&Math.abs(before.height-after.height)<0.5,'interaction keeps primary geometry stable '+button.closest('[data-case]').dataset.case+' '+JSON.stringify({before:before.toJSON(),after:after.toJSON()}));
  }
  await input({type:'mouseMove',x:1175,y:845});await input({type:'keyDown',keyCode:'Tab'});await input({type:'keyUp',keyCode:'Tab'});host.querySelector('[data-case=director-export] button').focus();await settle();await auditBridge().capture('primary-actions-'+theme);
 }
 return {records,activations,disabledActivations,classification:'Production shared React components and CSS, native Electron input; isolated public API-free renderer'};
});`,
  })
  expect(result.records.length).toBeGreaterThan(100)
  expect(result.activations).toBeGreaterThan(20)
  expect(result.disabledActivations).toBe(0)
}, 120_000)
