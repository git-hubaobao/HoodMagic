import { cp, mkdir, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('removes references through prompt history and retains input after a failed material action', async () => {
  const module = `
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAnnotationMaterialStack,VideoAnnotationMaterials} from '/src/renderer/src/components/generation/VideoAnnotationMaterials.tsx';
import {UnifiedVideoPromptEditor} from '/src/renderer/src/components/generation/UnifiedVideoPromptEditor.tsx';
import {unifiedVideoPromptBindingIds} from '/src/renderer/src/components/generation/unifiedVideoPromptModel.ts';
import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,auditBridge,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/app-design-system.css';
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><rect width="360" height="640" fill="#ccc"/></svg>');
const bindings=[{bindingId:'annotation-b',entryId:'b',frameId:'frame-b',sourceRevision:'source',timestamp:3.05},{bindingId:'annotation-a',entryId:'a',frameId:'frame-a',sourceRevision:'source',timestamp:3.01}];
const materials=bindings.map(b=>({...b,previewUrl:image,imageAssetId:'image-'+b.entryId,description:'旧说明'}));
const initial='前文{{hoodmagic:material-ref:annotation-b}}后文{{hoodmagic:material-ref:annotation-a}}末尾';
const host=document.createElement('main');host.style.cssText='max-width:700px;margin:80px auto';document.body.append(host);
const root=createRoot(host);let control,fail=false,generated=[],opened=[];
function Harness(){
 const [value,setValue]=useState(initial),prompt=useRef(null),actions=useRef(null);control=actions;
 const ids=new Set(unifiedVideoPromptBindingIds(value)),active=materials.filter(m=>ids.has(m.bindingId));
 return h('div',{className:'media-composer','data-video-edit-inline':true},
  h(UnifiedVideoPromptEditor,{ref:prompt,value,bindings,materials,onChange:setValue,chinese:true}),
  h(VideoAnnotationMaterialStack,{materials:active,chinese:true,onOpen:id=>opened.push(id),onActions:(id,anchor)=>actions.current.openActions(id,anchor)}),
  h(VideoAnnotationMaterials,{ref:actions,materials:active,chinese:true,onOpen:id=>opened.push(id),onRemove:async id=>{if(fail)throw Error('fixture action failed');prompt.current.removeReference('annotation-'+id);prompt.current.focus()}}),
  h('button',{'aria-label':'生成',onClick:async()=>{try{await actions.current.flush();generated.push(await prompt.current.flush())}catch{}}},'生成'));
}
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label||b.getAttribute('aria-label')===label);
const value=()=>serializePromptMentionEditor(host.querySelector('.unified-video-prompt-editor__body'));
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(Harness)));await paint();
 check(host.querySelectorAll('[contenteditable=true]').length===1&&!host.querySelector('[data-annotation-description]'),'Material actions created an independent editable text source');
 check(!host.querySelector('.video-annotation-stack__add'),'Saved annotation thumbnails still carry an overlapping add button');
 flushSync(()=>button('浏览 2 项输入素材').click());await paint();
 check(document.querySelector('[aria-label="继续编辑 00:03.010"]')&&document.querySelector('[aria-label="继续编辑 00:03.050"]'),'Same-second frames lost precision');
 flushSync(()=>button('继续编辑 00:03.010').click());check(opened[0]==='frame-a','Material thumbnail inferred the wrong frame from display time');
 const menu=document.querySelector('[aria-label="00:03.010 标注图片操作"]');flushSync(()=>menu.click());await paint();
 fail=true;flushSync(()=>button('移除标注图片').click());await wait(()=>host.querySelector('[role=alert]'),'failed action notice');
 flushSync(()=>button('生成').click());await paint();check(value()===initial&&generated.length===0,'Failed material action removed input or generated');
 fail=false;flushSync(()=>button('重试').click());await wait(()=>!host.querySelector('[role=alert]'),'action retry');
 check(value()==='前文{{hoodmagic:material-ref:annotation-b}}后文末尾','Removing a label deleted surrounding user text');
 await auditBridge().input({type:'keyDown',keyCode:'Z',modifiers:['control']});await auditBridge().input({type:'keyUp',keyCode:'Z',modifiers:['control']});await paint();
 flushSync(()=>button('浏览 2 项输入素材').click());await paint();
 check(value()===initial&&document.querySelector('[aria-label="继续编辑 00:03.010"]'),'Unified undo failed to restore the material projection');
 check(!host.textContent.includes('撤销删除')&&!host.querySelector('textarea'),'Legacy deletion button or textarea remains');
 await control.current.flush();root.unmount();host.remove();
 return {singleHost:true,noOverlappingAdd:true,precision:true,pinnedFrame:true,failurePreserved:true,retry:true,freeTextRetained:true,unifiedUndo:true};
});`
  const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
  const result = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-annotations-unified-actions',
    module,
    graphics: 'warp',
    width: 900,
    height: 700,
  })
  const evidence = resolve(projectRoot, 'output/video-edit-display-loading-followup-2026-10-12/annotation-actions')
  await mkdir(evidence, { recursive: true })
  await cp(resolve(projectRoot, result.directory), resolve(evidence, basename(result.directory)), { recursive: true })
  await writeFile(resolve(evidence, 'material-actions-results.json'), JSON.stringify(result.result, null, 2))
  expect(Object.values(result.result).every(Boolean)).toBe(true)
}, 90_000)
