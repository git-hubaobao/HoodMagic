import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CanvasFlowStage} from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import {CanvasStageOverlays} from '/src/renderer/src/features/canvas/components/CanvasStageOverlays.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let executed=0,resizeObserverLoops=0;
window.addEventListener('error',event=>{if(String(event.message).includes('ResizeObserver loop'))resizeObserverLoops++;});
function App(){
 const stage=useRef(null),[menu,setMenu]=useState(null),[groupColor,setGroupColor]=useState('neutral');
 const point={x:268,y:185};
 return h('main',null,
  h('nav',{style:{position:'fixed',left:12,top:12}},...['context','port','reference','group'].map(kind=>h('button',{id:kind,key:kind,onClick:()=>setMenu(kind)},kind))),
  h('section',{className:'canvas-workbench',id:'workbench',style:{position:'fixed',left:240,top:150,width:340,height:280}},
   h(CanvasFlowStage,{stageRef:stage,stageAriaLabel:'Canvas boundary stage',stageOnKeyDown:()=>{},spacePanActive:false,nodes:[],edges:[],minZoom:0.2,maxZoom:2},
    h(CanvasStageOverlays,{
      contextMenu:menu==='context'?{language:'en',mutationsDisabled:false,state:{target:{kind:'pane'},clientPoint:point,flowPoint:{x:10,y:10}},stageElement:stage.current,onCommand:()=>executed++,onClose:()=>setMenu(null)}:undefined,
      portCreate:menu==='port'?{language:'en',options:['text','image','video','audio','image_editor','video_editor','video_extender'],state:{originNodeId:'test',handleType:'source',clientPoint:point,flowPoint:{x:10,y:10}},stageElement:stage.current,onSelect:()=>{executed++;setMenu(null)},onClose:()=>setMenu(null)}:undefined,
      multiSelection:menu==='group'?{language:'en',disabled:false,state:{clientPoint:point,nodeCount:2,canGroup:false,canUngroup:true,selectionGroupId:'fixture-group'},stageElement:stage.current,onArrange:()=>{},onClose:()=>setMenu(null),onCopy:()=>{},onDelete:()=>{},onGroup:()=>{},onUngroup:()=>{},groupColor,onGroupColorChange:setGroupColor}:undefined,
      referencePicker:menu==='reference'?{key:'reference',props:{language:'en',mediaType:'Image',assets:[],currentCount:0,position:{x:320,y:240},onSelect:()=>{},onClose:()=>setMenu(null),onRefresh:()=>{}}}:undefined
    }))));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(App));
const bounded=menu=>{const r=menu.getBoundingClientRect(),s=document.querySelector('.canvas-stage').getBoundingClientRect();check(r.left>=Math.max(0,s.left)+11.5&&r.right<=Math.min(innerWidth,s.right)-11.5&&r.top>=Math.max(0,s.top)+11.5&&r.bottom<=Math.min(innerHeight,s.bottom)-11.5,'Stage overlay out of bounds '+JSON.stringify({r:r.toJSON(),s:s.toJSON()}));};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.canvas-stage'),'stage');
 const stage=document.querySelector('.canvas-stage');
 for(const [id,left] of [['test',36],['other',84]]){const node=document.createElement('div');node.className='react-flow__node selected';node.dataset.id=id;node.style.cssText='position:absolute;left:'+left+'px;top:40px;width:40px;height:40px';stage.append(node);}
 const frame=document.createElement('div');frame.className='canvas-group-frame';frame.dataset.groupId='fixture-group';frame.style.cssText='position:absolute;left:24px;top:28px;width:124px;height:72px';stage.append(frame);
 for(const [kind,selector] of [['context','.canvas-context-menu'],['port','.canvas-port-create-menu'],['reference','.canvas-reference-picker'],['group','.canvas-multi-selection-toolbar']]){
  document.querySelector('#'+kind).click();await paint();await paint();const menu=document.querySelector(selector);check(!!menu,'Missing '+kind);bounded(menu);
  const last=[...menu.querySelectorAll('button:not(:disabled)')].at(-1);last.focus({preventScroll:true});await paint();const r=last.getBoundingClientRect(),m=menu.getBoundingClientRect();check(r.bottom<=m.bottom+1&&r.top>=m.top-1,'Last control not reachable in '+kind+' '+JSON.stringify({last:r.toJSON(),menu:m.toJSON(),scrollTop:menu.scrollTop,active:document.activeElement?.textContent}));
  await auditBridge().capture('bounded-'+kind);
  document.querySelector('#workbench').style.width='170px';document.querySelector('#workbench').style.height='210px';await paint();await paint();bounded(menu);
  document.querySelector('#workbench').style.left='-24px';document.querySelector('#workbench').style.top='-18px';document.querySelector('#workbench').style.width='440px';document.querySelector('#workbench').style.height='420px';await paint();await paint();bounded(menu);
  menu.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:80}));
  document.querySelector('#workbench').style.left='240px';document.querySelector('#workbench').style.top='150px';document.querySelector('#workbench').style.width='340px';document.querySelector('#workbench').style.height='280px';
  await paint();await paint();
  let writes=0;const observer=new MutationObserver(records=>writes+=records.length);observer.observe(menu,{attributes:true,attributeFilter:['style']});for(let i=0;i<6;i++)await paint();observer.disconnect();check(writes===0,'Idle overlay repeats size/position writes in '+kind+': '+writes);
  if(kind==='group'){document.querySelector('[aria-label="Group color"]').click();await paint();bounded(document.querySelector('.select-menu-popover'));
    for(let round=0;round<3;round++)for(const value of ['green','blue','purple','amber','rose','neutral']){
      const child=document.querySelector('.select-menu-popover'),option=child.querySelector('[data-value="'+value+'"]');check(!!option,'Missing group color '+value);option.click();await paint();await paint();check(!document.querySelector('.select-menu-popover')&&document.activeElement===document.querySelector('[aria-label="Group color"]'),'Single selection must close and return focus');check(document.querySelector('[aria-label="Group color"]').dataset.value===value,'Color value not committed');document.querySelector('[aria-label="Group color"]').click();await paint();bounded(document.querySelector('.select-menu-popover'));
    }
    check(resizeObserverLoops===0,'ResizeObserver loop during continuous group colors: '+resizeObserverLoops);
    await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();check(!!document.querySelector('.canvas-multi-selection-toolbar'),'Color Escape closed group toolbar');}
 }
 document.querySelector('#port').click();await paint();document.querySelector('.react-flow__node[data-id="test"]').remove();await wait(()=>!document.querySelector('.canvas-port-create-menu'),'missing port origin closes');
 document.querySelector('#group').click();await paint();document.querySelector('.react-flow__node[data-id="other"]').style.left='900px';await wait(()=>!document.querySelector('.canvas-multi-selection-toolbar'),'offstage group anchor closes');
 document.querySelector('#context').click();await paint();document.querySelector('#workbench').style.left='700px';await wait(()=>!document.querySelector('.canvas-context-menu'),'invalid context point closes');
 for(let i=0;i<4;i++)await paint();check(resizeObserverLoops===0,'ResizeObserver loop was not tolerated');
 return {pointMenusBounded:true,referenceBounded:true,resizeIntersection:true,lastControlsReachable:true,groupBounded:true,invalidAnchorsClose:true,idleWritesStable:true,resizeObserverLoops};
});
`

describe('Canvas stage-owned point overlays', () => {
  it('caps context, port and reference menus without replacing their domain anchors', async () => {
    const { result } = await runElectronRendererAudit<Record<string, boolean | number>>({
      label: 'canvas-stage-point-boundaries',
      module,
      width: 1024,
      height: 768,
      graphics: 'warp',
    })
    expect(result).toEqual({
      pointMenusBounded: true,
      referenceBounded: true,
      resizeIntersection: true,
      lastControlsReachable: true,
      groupBounded: true,
      invalidAnchorsClose: true,
      idleWritesStable: true,
      resizeObserverLoops: 0,
    })
  }, 90000)
})
