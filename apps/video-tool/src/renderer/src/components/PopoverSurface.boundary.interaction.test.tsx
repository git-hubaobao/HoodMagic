import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PopoverSurface} from '/src/renderer/src/components/PopoverSurface.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
function App(){
  const stage=useRef(null),anchor=useRef(null),[open,setOpen]=useState(false);
  return h('main',null,h('section',{ref:stage,id:'stage',style:{position:'fixed',left:220,top:180,width:440,height:360,background:'var(--surface-1)'}},
    h('button',{ref:anchor,id:'trigger',style:{position:'absolute',left:180,top:16},onClick:()=>setOpen(true)},'Parameters'),
    open?h(PopoverSurface,{anchor,boundaryRef:stage,label:'Boundary regression',onClose:()=>setOpen(false)},
      h('div',{style:{width:280,height:220}},'Canvas parameters')):null));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
runRendererAudit(async()=>{
  await wait(()=>document.querySelector('#trigger'),'trigger');document.querySelector('#trigger').click();await paint();
  await wait(()=>document.querySelector('.popover-surface'),'popover');await paint();
  const stage=document.querySelector('#stage').getBoundingClientRect(),menu=document.querySelector('.popover-surface').getBoundingClientRect();
  await auditBridge().capture('stage-boundary');
  check(menu.top>=stage.top+12,'Canvas popover crosses stage top: '+JSON.stringify({stageTop:stage.top,menuTop:menu.top}));
  check(menu.bottom<=stage.bottom-12,'Canvas popover crosses stage bottom');
  check(menu.left>=stage.left+12&&menu.right<=stage.right-12,'Canvas popover crosses stage sides');
  return {stageBounded:true};
});
`

describe('PopoverSurface stage boundary regression', () => {
  it('flips below a top-edge trigger instead of covering the toolbar outside the stage', async () => {
    const { result } = await runElectronRendererAudit<{ stageBounded: boolean }>({
      label: 'canvas-popover-stage-regression',
      module,
      width: 1024,
      height: 768,
      graphics: 'warp',
    })
    expect(result).toEqual({ stageBounded: true })
  }, 90000)
})
