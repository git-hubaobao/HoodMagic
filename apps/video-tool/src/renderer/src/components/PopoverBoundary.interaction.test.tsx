import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {PopoverSurface} from '/src/renderer/src/components/PopoverSurface.tsx';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {ActionMenu} from '/src/renderer/src/components/ActionMenu.tsx';
import {VideoPromptMentionEditorSurface} from '/src/renderer/src/components/workflow/VideoPromptMentionEditorSurface.tsx';
import {VideoPromptMentionMenu} from '/src/renderer/src/components/workflow/VideoPromptMentionMenu.tsx';
import {VideoPromptMentionTrigger} from '/src/renderer/src/components/workflow/VideoPromptMentionTrigger.tsx';
import {useVideoPromptMentionEditorController} from '/src/renderer/src/components/workflow/useVideoPromptMentionEditorController.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let actions=0,wheels=0;
const options=Array.from({length:35},(_,i)=>({value:String(i),label:'Option '+i+' with a long wrapping description'}));
function Choice({label='Canvas choice',boundaryRef}){
  const [value,setValue]=useState('0');return h(SelectMenu,{value,onChange:setValue,options,ariaLabel:label,boundaryRef});
}
function Mention(){
  const [value,setValue]=useState('');
  const candidates=Array.from({length:18},(_,i)=>({bindingId:'edge:'+i,sourceNodeId:'source-'+i,mediaKind:'image',targetHandle:'referenceImages',name:'Local candidate '+i,connected:true,bindingMode:'follow_active',available:true,ordinal:i+1}));
  const controller=useVideoPromptMentionEditorController({value,candidates,language:'en',ariaLabel:'Mention prompt',onChange:setValue,onMentionSelect:async()=>{}});
  return h('section',{id:'mentions'},h(VideoPromptMentionEditorSurface,controller.surfaceProps),h(VideoPromptMentionTrigger,controller.triggerProps),controller.open?h(VideoPromptMentionMenu,controller.menuProps):null);
}
function App(){
  const stage=useRef(null),anchor=useRef(null),modalAnchor=useRef(null),[open,setOpen]=useState(false),[modal,setModal]=useState(false),[modalParent,setModalParent]=useState(false);
  return h('main',null,
    h('section',{id:'chat',style:{position:'fixed',left:20,top:12,width:180}},h(Choice,{label:'Chat choice'})),
    h(PopoverBoundaryProvider,{boundaryRef:stage},
      h('section',{ref:stage,id:'stage',onWheel:()=>wheels++,style:{position:'fixed',left:220,top:180,width:420,height:360,background:'var(--surface-1)'}},
        h('div',{id:'scaled',style:{position:'absolute',left:160,top:14,transform:'scale(0.5)',transformOrigin:'top left'}},
          h('button',{ref:anchor,id:'parameters',onClick:()=>setOpen(true)},'Parameters'),
          h(Choice)),
        h('div',{style:{position:'absolute',left:16,bottom:20}},h(ActionMenu,{label:'Canvas actions',items:[{id:'local',label:'Local command',onSelect:()=>actions++}]})),
        h('div',{style:{position:'absolute',left:20,top:150,width:280}},h(Mention)),
        open?h(PopoverSurface,{anchor,onClose:()=>setOpen(false),label:'Canvas parameters',className:'test-parameters'},h('div',{style:{width:700}},h(Choice,{label:'Nested choice'}),h('p',null,'Tall parameters'),h('div',{style:{height:440}},'Body'),h('button',{id:'last-parameter'},'Last parameter'))):null),
      h('button',{id:'show-modal',style:{position:'fixed',left:20,top:110},onClick:()=>setModal(true)},'Show modal'),
      modal?createPortal(h('section',{'aria-modal':'true',role:'dialog',id:'modal',style:{position:'fixed',left:24,top:72,width:170,zIndex:2000,background:'var(--surface-raised)'}},
        h(Choice,{label:'Settings choice'}),
        h('button',{ref:modalAnchor,id:'modal-parameters',onClick:()=>setModalParent(true)},'Modal parameters'),
        modalParent?h(PopoverSurface,{anchor:modalAnchor,onClose:()=>setModalParent(false),label:'Modal parameters'},h(Choice,{label:'Modal nested choice'})):null),document.body):null));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const click=async selector=>{const target=document.querySelector(selector);check(!!target,'Missing '+selector);target.click();await paint();};
const escape=async()=>{await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();};
const inside=(menu,stage=document.querySelector('#stage'))=>{
  const m=menu.getBoundingClientRect(),s=stage.getBoundingClientRect();
  const b={left:Math.max(0,s.left),top:Math.max(0,s.top),right:Math.min(innerWidth,s.right),bottom:Math.min(innerHeight,s.bottom)};
  check(m.left>=b.left+11.5&&m.right<=b.right-11.5&&m.top>=b.top+11.5&&m.bottom<=b.bottom-11.5,'Out of actual stage '+JSON.stringify({m:m.toJSON(),b}));
  return m;
};
runRendererAudit(async()=>{
  await wait(()=>document.querySelector('#parameters'),'parameters');
  await click('#parameters');let parent=document.querySelector('.test-parameters');inside(parent);
  check(parent.parentElement===document.body,'Parent not body portal');
  parent.scrollTop=parent.scrollHeight;await paint();const lastParameter=parent.querySelector('#last-parameter').getBoundingClientRect();check(lastParameter.bottom<=parent.getBoundingClientRect().bottom+1,'Tall parameter final action unreachable');parent.scrollTop=0;await paint();
  await click('[aria-label="Nested choice"]');let child=document.querySelector('.select-menu-popover');inside(child);
  check(child.dataset.parameterPanelOwner===parent.id,'Child ownership missing');
  const option=child.querySelector('[data-value="2"]');option.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));option.click();await paint();
  check(!!document.querySelector('.test-parameters'),'Selecting child closed parent');
  check(!document.querySelector('.select-menu-popover')&&document.activeElement===document.querySelector('[aria-label="Nested choice"]'),'Selecting must close the child and return focus');
  await click('[aria-label="Nested choice"]');child=document.querySelector('.select-menu-popover');inside(child);
  check(document.querySelector('[aria-label="Nested choice"]').dataset.value==='2','Value identity not committed');
  child.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:200}));check(wheels===0,'Wheel leaked to stage');
  const buttons=[...child.querySelectorAll('[role="option"]')];buttons[0].focus();buttons[0].dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));await paint();
  check(document.activeElement===buttons.at(-1),'Last option not keyboard reachable');
  const last=buttons.at(-1).getBoundingClientRect(),list=child.querySelector('.select-menu-options').getBoundingClientRect();check(last.bottom<=list.bottom+1,'Last focused option not scroll visible');
  await auditBridge().capture('nested-constrained-menu');
  for(let i=0;i<3;i++)await paint();let styleWrites=0;const styleObserver=new MutationObserver(records=>styleWrites+=records.length);styleObserver.observe(child,{attributes:true,attributeFilter:['style']});for(let i=0;i<6;i++)await paint();styleObserver.disconnect();check(styleWrites===0,'Stable popup repeatedly resizes: '+styleWrites);
  await escape();check(!document.querySelector('.select-menu-popover')&&!!document.querySelector('.test-parameters'),'Escape did not close only leaf');check(document.activeElement===document.querySelector('[aria-label="Nested choice"]'),'Child focus not restored');
  await escape();check(!document.querySelector('.test-parameters'),'Parent did not close');check(document.activeElement===document.querySelector('#parameters'),'Parent focus not restored');

  await click('[aria-label="Canvas choice"]');child=document.querySelector('.select-menu-popover');const width=inside(child).width;
  document.querySelector('#scaled').style.transform='scale(2)';await paint();await paint();check(Math.abs(inside(child).width-width)<0.6,'Portal scaled with Flow');
  const stage=document.querySelector('#stage');stage.style.left='340px';stage.style.top='210px';stage.style.width='170px';stage.style.height='230px';document.querySelector('#scaled').style.left='16px';await paint();await paint();
  check(inside(child).width<=146.5,'Narrow stage did not constrain width');check(getComputedStyle(child).fontSize==='14px','Font was scaled instead of wrapping');
  stage.style.left='-30px';stage.style.top='-20px';stage.style.width='440px';stage.style.height='400px';document.querySelector('#scaled').style.top='30px';await paint();await paint();inside(child);
  await auditBridge().capture('partial-stage-intersection');
  document.querySelector('#scaled').style.left='900px';await wait(()=>!document.querySelector('.select-menu-popover'),'offstage anchor closes');
  stage.style.left='220px';stage.style.top='180px';stage.style.width='420px';stage.style.height='360px';document.querySelector('#scaled').style.left='160px';document.querySelector('#scaled').style.top='14px';document.querySelector('#scaled').style.transform='scale(0.5)';
  await click('[aria-label="Canvas choice"]');document.querySelector('#scaled').remove();await wait(()=>!document.querySelector('.select-menu-popover'),'deleted anchor closes');

  await click('[aria-label="Canvas actions"]');inside(document.querySelector('.action-menu-popover'));await click('.action-menu-item');check(actions===1&&!document.querySelector('.action-menu-popover'),'Command did not execute once and close');
  await click('#mentions [data-video-prompt-material-trigger]');await wait(()=>document.querySelector('[data-video-prompt-material-menu]'),'mention menu');inside(document.querySelector('[data-video-prompt-material-menu]'));check(document.activeElement===document.querySelector('[contenteditable=true]'),'Mention lost editor focus');await escape();check(!document.querySelector('[data-video-prompt-material-menu]'),'Mention Escape failed');
  await click('[aria-label="Chat choice"]');check(document.querySelector('.select-menu-popover').getBoundingClientRect().left<stage.getBoundingClientRect().left,'Canvas boundary leaked into Chat');await escape();
  await click('#show-modal');await click('[aria-label="Settings choice"]');check(document.querySelector('.select-menu-popover').getBoundingClientRect().left<stage.getBoundingClientRect().left,'Canvas boundary leaked into settings modal');await escape();
  await click('#modal-parameters');await click('[aria-label="Modal nested choice"]');check(document.querySelector('.select-menu-popover').getBoundingClientRect().left<stage.getBoundingClientRect().left,'Modal child inherited stale Canvas boundary');await escape();check(!!document.querySelector('[aria-label="Modal parameters"].popover-surface'),'Modal leaf Escape closed parent');await escape();
  await auditBridge().capture('modal-viewport-boundary');
  return {nested:true,persistent:true,scrollReachable:true,wheelIsolated:true,portalCssPixels:true,dynamicStage:true,invalidAnchorCloses:true,commands:true,mentions:true,chat:true,modal:true};
});
`

describe('owned Canvas popover boundary interactions', () => {
  it.each([1, 1.25] as const)(
    'uses real stage rects and preserves other surfaces at desktop zoom %s',
    async (zoom) => {
      const { result } = await runElectronRendererAudit<Record<string, boolean>>({
        label: `canvas-popover-boundary-${zoom === 1 ? 'normal' : 'zoomed'}`,
        module,
        width: 1180,
        height: 820,
        zoom,
        graphics: 'warp',
      })
      expect(Object.values(result)).toEqual(Array(11).fill(true))
    },
    90000,
  )
})
