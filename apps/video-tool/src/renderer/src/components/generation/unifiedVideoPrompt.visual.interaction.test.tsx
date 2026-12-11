import { cp, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps the editor readable and focus geometry stable in both themes at 100/125/150 percent application zoom', async () => {
  const audit = await runElectronRendererAudit<{
    snapshots: unknown[]
    focusStable: boolean
    controlsKeepOwnership: boolean
  }>({
    label: 'unified-video-prompt-editor-appearance',
    module: `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {encodeWorkflowMaterialMention as marker} from '@hoodmagic/video-core';
import {UnifiedVideoPromptEditor} from '/src/renderer/src/components/generation/UnifiedVideoPromptEditor.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit,auditBridge as bridge} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const bindings=[{bindingId:'annotation-second',entryId:'second',frameId:'f-second',sourceRevision:'r',timestamp:5.8},{bindingId:'annotation-first',entryId:'first',frameId:'f-first',sourceRevision:'r',timestamp:2.4}];
const initial='保持镜头运动，'+marker('annotation-second')+'将衣服改成蓝色，'+marker('annotation-first')+'移除路牌。标签前、标签之间和标签后仍是同一段文字。\\n下一行普通描述保持完整。';
let api,state,controls=0;
const host=document.createElement('main');host.style.cssText='box-sizing:border-box;width:min(700px,calc(100vw - 32px));margin:32px auto;padding:16px;background:var(--surface-app)';document.body.append(host);
const root=createRoot(host);
function Fixture(){const [value,setValue]=useState(initial);state=value;return h('div',{style:{background:'var(--surface-1)',borderRadius:'12px'}},h(UnifiedVideoPromptEditor,{ref:r=>api=r,value,bindings,chinese:true,scopeKey:'appearance/chat/r',onChange:setValue,mentionCandidates:[{bindingId:'direct:ordinary',mediaKind:'image',name:'普通参考',ordinal:1,group:'connected',connected:true,available:true,targetHandle:'referenceImages'}]}),h('div',{style:{padding:'8px 12px'}},h('button',{onClick:()=>controls++},'模型参数'),h('button',{onClick:()=>controls++},'保存')))}
const body=()=>host.querySelector('[role=textbox]');
const geometry=()=>{const css=getComputedStyle(body()),box=body().getBoundingClientRect();return [box.width,box.height,css.padding,css.backgroundColor,css.fontSize,css.lineHeight,css.borderWidth,css.outlineWidth,css.boxShadow].join('|')};
runRendererAudit(async()=>{
flushSync(()=>root.render(h(Fixture)));await paint();const snapshots=[];
for(const theme of ['light','dark'])for(const zoom of [1,1.25,1.5]){
await bridge().viewport({width:zoom===1?1180:860,height:zoom===1?820:640,zoom});document.documentElement.dataset.theme=theme;await paint();
host.tabIndex=0;host.focus();const before=geometry();api.focus();await paint();check(geometry()===before,'Focus changed the prompt background, padding or geometry');
const box=body().getBoundingClientRect(),css=getComputedStyle(body());
check(box.left>=0&&box.right<=innerWidth+1&&box.bottom<innerHeight,'Editor exceeds the supported audit viewport');
check(css.fontSize==='14px'&&css.lineHeight==='22px'&&css.borderWidth==='0px'&&css.outlineWidth==='0px'&&css.boxShadow==='none','Editor uses incompatible text or outline styles');
check(body().querySelectorAll('[data-video-frame-reference]').length===2,'References disappeared at a theme/zoom change');
const save=[...host.querySelectorAll('button')].at(-1);save.focus();save.click();check(document.activeElement===save,'Input blank-area focus stole the parameter/action button focus');
await bridge().capture(theme+'-'+Math.round(zoom*100));snapshots.push({theme,zoom,viewport:[innerWidth,innerHeight],body:{width:box.width,height:box.height},style:{fontSize:css.fontSize,lineHeight:css.lineHeight,background:css.backgroundColor}});
}
check(controls===6&&state===initial,'Action controls mutated the prompt');
flushSync(()=>api.commitSnapshot(marker('direct:ordinary')));await paint();check(body().textContent.includes('@图片1 · 普通参考'),'Ordinary material mention presentation regressed');
root.unmount();host.remove();return {snapshots,focusStable:true,controlsKeepOwnership:true};
});`,
  })
  const project = fileURLToPath(new URL('../../../../../../../', import.meta.url))
  const evidence = resolve(project, 'output/video-edit-unified-prompt-repair-2026-10-12/editor-appearance')
  await mkdir(evidence, { recursive: true })
  await cp(resolve(project, audit.directory), evidence, { recursive: true })
  await writeFile(resolve(evidence, 'appearance-assertions.json'), JSON.stringify(audit.result, null, 2))
  expect(audit.result.snapshots).toHaveLength(6)
  expect(audit.result.focusStable).toBe(true)
  expect(audit.result.controlsKeepOwnership).toBe(true)
}, 60_000)
