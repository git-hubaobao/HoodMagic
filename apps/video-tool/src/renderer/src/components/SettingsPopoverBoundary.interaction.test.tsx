import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit,escapeAudit,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const options=Array.from({length:6},(_,i)=>({value:String(i),label:'Provider '+i}));
function Choice({label}){
  const [value,setValue]=useState('0');
  return h(SelectMenu,{value,onChange:setValue,options,ariaLabel:label});
}
function App(){
  const content=useRef(null),[nested,setNested]=useState(false);
  return h('main',null,h('section',{role:'dialog','aria-modal':'true',style:{position:'fixed',left:48,top:52,right:48,bottom:52,background:'var(--surface-1)'}},
    h('header',{id:'heading',style:{height:52}},'Settings'),
    h(PopoverBoundaryProvider,{boundaryRef:content},
      h('div',{ref:content,id:'content',style:{position:'absolute',top:52,bottom:0,left:0,right:0}},
        h('div',{id:'filter',style:{position:'absolute',left:20,top:160,width:160}},h(Choice,{label:'Provider filter'})),
        h('div',{id:'bottom-filter',style:{position:'absolute',left:200,bottom:20,width:160}},h(Choice,{label:'Lower filter'})),
        h('button',{id:'nested-open',style:{position:'absolute',left:20,top:20},onClick:()=>setNested(true)},'Open nested')),
      nested?h(ModalSurface,{open:true,portal:true,labelledBy:'nested-title',backdropClassName:'nested-test-backdrop',surfaceClassName:'nested-test-dialog',onClose:()=>setNested(false)},
        h('h2',{id:'nested-title'},'Nested settings'),
        h(Choice,{label:'Nested choice'})):null)));
}
const style=document.createElement('style');style.textContent='.nested-test-backdrop{z-index:2000}.modal-surface.nested-test-dialog{position:fixed;left:12px;top:12px;width:280px;height:auto;max-height:calc(100vh - 24px)}';document.head.append(style);
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const inside=()=>{
  const menu=document.querySelector('.select-menu-popover'),m=menu.getBoundingClientRect(),b=document.querySelector('#content').getBoundingClientRect();
  check(m.top>=b.top+11.5&&m.bottom<=b.bottom-11.5&&m.left>=b.left+11.5&&m.right<=b.right-11.5,'Settings menu escaped safe content bounds '+JSON.stringify({m:m.toJSON(),b:b.toJSON()}));
  return menu;
};
runRendererAudit(async()=>{
  await wait(()=>document.querySelector('[aria-label="Provider filter"]'),'filter');
  await clickAudit(document.querySelector('[aria-label="Provider filter"]'));await paint();
  let menu=inside();check(menu.dataset.placement==='bottom','Menu must flip before reaching the modal heading');
  check(menu.getBoundingClientRect().top>=document.querySelector('[aria-label="Provider filter"]').getBoundingClientRect().bottom+5.5,'Downward menu overlaps trigger');
  await auditBridge().capture('settings-filter-safe-bottom');
  await escapeAudit();check(document.activeElement===document.querySelector('[aria-label="Provider filter"]'),'Escape did not restore filter focus');
  await clickAudit(document.querySelector('[aria-label="Lower filter"]'));await paint();
  menu=inside();check(menu.dataset.placement==='top','Bottom-edge filter lost upward placement');
  const last=menu.querySelector('[data-value="5"]');await clickAudit(last);await paint();
  check(document.querySelector('[aria-label="Lower filter"]').dataset.value==='5','Filter selection identity changed');
  await escapeAudit();
  await clickAudit(document.querySelector('#nested-open'));await clickAudit(await wait(()=>document.querySelector('[aria-label="Nested choice"]'),'nested choice'));await paint();
  menu=document.querySelector('.select-menu-popover');
  check(menu.getBoundingClientRect().left<document.querySelector('#content').getBoundingClientRect().left,'Nested modal inherited outer settings boundary');
  check(!document.querySelector('#nested-open').contains(document.activeElement),'Nested menu did not receive focus');
  await escapeAudit();check(!!document.querySelector('.nested-test-dialog'),'Leaf Escape closed its modal owner');
  await escapeAudit();check(!document.querySelector('.nested-test-dialog'),'Nested modal Escape stopped working');
  return {earlyFlip:true,bounded:true,upward:true,selection:true,keyboard:true,nestedModal:true};
});
`

describe('settings content popover safety', () => {
  it.each([1, 1.25, 1.5] as const)('avoids the title and keeps nested modal ownership at application zoom %s', async (zoom) => {
    const { result } = await runElectronRendererAudit<Record<string, boolean>>({
      label: `settings-popover-safe-${String(zoom).replace('.', '-')}`,
      module,
      width: 1280,
      height: 900,
      zoom,
      graphics: 'warp',
    })
    expect(result).toEqual({
      earlyFlip: true, bounded: true, upward: true, selection: true, keyboard: true, nestedModal: true,
    })
  }, 90_000)
})
