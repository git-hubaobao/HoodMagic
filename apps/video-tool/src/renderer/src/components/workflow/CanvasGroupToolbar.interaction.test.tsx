import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {CanvasMultiSelectionToolbar} from '/src/renderer/src/components/workflow/CanvasMultiSelectionToolbar.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let colors=[],closed=0,ungrouped=0;
function App(){const stage=useRef(null),[ready,setReady]=useState(false),[color,setColor]=useState('neutral');return h('div',{className:'canvas-workbench',style:{width:1000,height:700}},h('div',{ref:node=>{stage.current=node;if(node&&!ready)setReady(true)},className:'canvas-stage',style:{position:'relative',width:1000,height:700}},h('div',{className:'canvas-group-frame','data-group-id':'g',style:{position:'absolute',left:180,top:8,width:520,height:280}},h('span',null,'Group title')),ready?h(CanvasMultiSelectionToolbar,{disabled:false,language:'zh',stageElement:stage.current,state:{clientPoint:{x:420,y:8},nodeCount:2,canGroup:false,canUngroup:true,selectionGroupId:'g'},groupColor:color,onGroupColorChange:value=>{colors.push(value);setColor(value)},onArrange:()=>{},onClose:()=>closed++,onCopy:()=>{},onDelete:()=>{},onGroup:()=>{},onUngroup:()=>ungrouped++}):null))}
const host=document.createElement('main');document.body.append(host);createRoot(host).render(h(App));
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint()};
runRendererAudit(async()=>{
 const toolbar=await wait(()=>document.querySelector('.canvas-multi-selection-toolbar'),'toolbar');
 await paint();
 const frame=document.querySelector('.canvas-group-frame'),tb=toolbar.getBoundingClientRect(),fb=frame.getBoundingClientRect();
 check(tb.top>fb.bottom,'Toolbar not wholly below frame when overhead space is unavailable');
 check(frame.style.top==='8px','Group moved to make toolbar room');
 const trigger=toolbar.querySelector('[aria-label=编组颜色]');
 const checkClosed=()=>{
  check(!document.querySelector('[role=listbox]')&&trigger.getAttribute('aria-expanded')==='false','Color menu still open');
  check(document.activeElement===trigger&&closed===0,'Color menu failed to restore focus inside the toolbar');
 };
 const openColor=async color=>{
  trigger.click();
  await paint();
  const selected=document.querySelector('[role=option][aria-selected=true]');
  check(selected?.dataset.value===color&&document.activeElement===selected,'Expected selected color focus: '+color);
 };
 await openColor('neutral');
 document.querySelector('[role=option][data-value=blue]').click();
 await paint();
 checkClosed();
 await openColor('blue');
 await key('Down');
 check(document.activeElement?.dataset.value==='purple','Down did not focus purple');
 await key('Enter');
 checkClosed();
 await openColor('purple');
 await auditBridge().capture('group-color-toolbar');
 await key('Escape');
 checkClosed();
 check(colors.join()==='blue,purple','Color callbacks changed identity or fired on Escape');
 const ungroup=toolbar.querySelector('[aria-label=取消编组]');
 check(ungroup.textContent.includes('取消编组'),'Ungroup lacks visible name');
 ungroup.click();
 check(ungrouped===1,'Ungroup did not execute exactly once');
 return {colors,stationary:true,ungrouped};
});
`
it('uses the space below a group without moving it and keeps colors selectable', async () => {
  const { result } = await runElectronRendererAudit({ label: 'group-color-toolbar', module, graphics: 'warp', width: 1100, height: 800, evidenceDirectory: 'visual-unification' })
  expect(result).toEqual({ colors: ['blue', 'purple'], stationary: true, ungrouped: 1 })
}, 90000)
