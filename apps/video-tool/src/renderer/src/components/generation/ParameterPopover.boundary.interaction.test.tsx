import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {WorkflowParameterPanel,WorkflowParameterOptionGroup} from '/src/renderer/src/components/workflow/WorkflowParameterControls.tsx';
import {ImageParameterPicker} from '/src/renderer/src/image/ImageParameterPicker.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let changes=0;
const content=variant=>[
  ...Array.from({length:10},(_,i)=>h(WorkflowParameterOptionGroup,{key:i,label:variant+' parameter '+i,value:'a',options:[{value:'a',label:'Selected value'},{value:'b',label:'Another value with wrapping text'}],onSelect:()=>changes++})),
  h(SelectMenu,{key:'nested',ariaLabel:'Last '+variant+' selector',value:'0',options:Array.from({length:30},(_,i)=>({value:String(i),label:'Nested option '+i})),onChange:()=>changes++}),
  h(WorkflowParameterOptionGroup,{key:'last',label:'Final '+variant+' parameter',value:'a',options:[{value:'a',label:'Last '+variant+' value'},{value:'b',label:'Last '+variant+' alternative'}],onSelect:()=>changes++})
];
function App(){const stage=useRef(null);return h(PopoverBoundaryProvider,{boundaryRef:stage},
  h('section',{id:'parameter-stage',ref:stage,style:{position:'fixed',left:260,top:140,width:210,height:260}},
    ...['image','video','audio','text'].map((variant,i)=>h('div',{id:'variant-'+variant,key:variant,style:{position:'absolute',left:16,top:18+i*44,width:170}},
      variant==='image'?h(ImageParameterPicker,{aspectRatio:'1:1',resolutionTier:'2k',supportedSizes:['2048x2048'],onChange:()=>changes++,secondaryContent:content(variant)}):h(WorkflowParameterPanel,{label:variant+' parameters',summary:'current',variant},content(variant))))));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const bounded=menu=>{const m=menu.getBoundingClientRect(),s=document.querySelector('#parameter-stage').getBoundingClientRect();check(m.left>=s.left+11.5&&m.right<=s.right-11.5&&m.top>=s.top+11.5&&m.bottom<=s.bottom-11.5,'Parameter surface outside narrow stage '+JSON.stringify({m:m.toJSON(),s:s.toJSON()}));};
const escape=async()=>{await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('#variant-image button'),'parameters');const evidence=[];
 for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;
  for(const variant of ['image','video','audio','text']){
   document.querySelector('#variant-'+variant+' button').click();await paint();await paint();const menu=document.querySelector('.popover-surface');check(!!menu,'Missing '+variant+' panel');bounded(menu);check(menu.scrollHeight>menu.clientHeight,'Long parameter body not scrollable');
   const last=menu.querySelector('[aria-label="Last '+variant+' alternative"]');last.scrollIntoView({block:'nearest'});last.focus({preventScroll:true});await paint();const r=last.getBoundingClientRect(),m=menu.getBoundingClientRect();check(r.top>=m.top-1&&r.bottom<=m.bottom+1,'Final '+variant+' parameter not reachable');last.click();await paint();check(menu.isConnected,'Parameter selection closed '+variant+' panel');
   const nested=menu.querySelector('[aria-label="Last '+variant+' selector"]');nested.scrollIntoView({block:'nearest'});await paint();nested.click();await paint();const child=document.querySelector('.select-menu-popover');check(!!child,'Missing nested '+variant+' menu');bounded(child);child.querySelector('[role="option"]').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));await paint();const final=[...child.querySelectorAll('[role="option"]')].at(-1);check(document.activeElement===final,'Final nested '+variant+' option not keyboard reachable');check(final.getBoundingClientRect().bottom<=child.getBoundingClientRect().bottom+1,'Final nested option clipped');
   await escape();check(menu.isConnected&&!document.querySelector('.select-menu-popover'),'Leaf Escape closed '+variant+' parameter panel');
   await auditBridge().capture('narrow-parameters-'+variant+'-'+theme);await escape();check(!document.querySelector('.popover-surface'),'Parameter panel remained open');evidence.push({theme,variant,lastReachable:true,nestedReachable:true});
  }
 }
 return {evidence,changes};
});
`

describe('full parameter shell narrow-stage scrolling', () => {
  it('keeps final fields and nested final options reachable in all four variants and both themes', async () => {
    const { result } = await runElectronRendererAudit<{ evidence: unknown[]; changes: number }>({
      label: 'canvas-full-parameters-narrow',
      module,
      width: 980,
      height: 760,
      graphics: 'warp',
    })
    expect(result.evidence).toHaveLength(8)
    expect(result.changes).toBe(8)
  }, 90000)
})
