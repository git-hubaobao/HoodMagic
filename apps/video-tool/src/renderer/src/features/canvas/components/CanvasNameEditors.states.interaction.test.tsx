import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanvasGroupNameEditor} from '/src/renderer/src/features/canvas/components/CanvasGroupNameEditor.tsx';
import {WorkflowNodeName} from '/src/renderer/src/components/workflow/WorkflowNodeName.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
let mode='accept',attempts=0,nodeAttempts=0,resolveRename,scale=1,selected=false,disabled=false;
const long='非常长的名称 Long title '+ 'x'.repeat(38);
function App(){
 const [groupName,setGroupName]=useState(long),[nodeName,setNodeName]=useState(long);
 const actions={language:'en',workflow:{nodes:[],edges:[]},mutationsDisabled:disabled,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),onRenameNode:(id,name)=>{nodeAttempts++;setNodeName(name);return true}};
 return h(WorkflowNodeActionsProvider,{value:actions},h('article',{className:'canvas-workbench',style:{display:'block',padding:48}},
  h('div',{style:{transform:'scale('+scale+')',transformOrigin:'top left',width:360,marginTop:48}},
   h('div',{className:'canvas-group-frame',style:{position:'relative',height:70,width:360}},h(CanvasGroupNameEditor,{groupId:'group',name:groupName,selected,mutationsDisabled:disabled,onSelectGroup(){},onRenameGroup:(id,name)=>{attempts++;if(mode==='pending')return new Promise(resolve=>resolveRename=resolve);if(mode==='throw')throw new Error('Injected');if(mode==='reject')return false;setGroupName(name);return true}})),
   h('div',{className:'workflow-node workflow-node-unified','data-selected':selected?'true':'false',style:{position:'relative',width:340,height:80}},h('header',{className:'workflow-node-header workflow-node-title'},h(WorkflowNodeName,{nodeId:'node',label:nodeName})))),
  h('button',{id:'outside',style:{position:'absolute',bottom:20}},'Outside')));
}
const render=async()=>{flushSync(()=>root.render(h(App)));await paint()};
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint()};
const transparent=element=>{const style=getComputedStyle(element);check(style.backgroundColor==='rgba(0, 0, 0, 0)'&&style.backgroundImage==='none','Name background visible');check(style.borderTopWidth==='0px'&&style.outlineStyle==='none'&&style.boxShadow==='none','Name outline visible')};
runRendererAudit(async()=>{
 let states=0;
 for(const theme of ['dark','light'])for(scale of [.5,1,2])for(selected of [false,true]){
  document.documentElement.dataset.theme=theme;disabled=false;await render();
  for(const [buttonClass,inputClass] of [['.canvas-group-frame__name','.canvas-group-frame__name-input'],['.workflow-node-name__button','.workflow-node-name__input']]){
   const trigger=document.querySelector(buttonClass);transparent(trigger);check(trigger.getAttribute('aria-label').includes(long),'Full name lost');
   const box=trigger.getBoundingClientRect();await auditBridge().input({type:'mouseMove',x:box.x+8,y:box.y+8});await paint();transparent(trigger);
   trigger.focus();await key('Z');transparent(trigger);check(trigger.matches(':focus-visible'),'Keyboard focus not represented');
   const style=getComputedStyle(trigger),before=['fontSize','lineHeight','fontWeight','paddingLeft'].map(key=>style[key]);
   await click(trigger);const input=document.querySelector(inputClass);transparent(input);const after=input.getBoundingClientRect();
   check(Math.abs(box.x-after.x)<1&&Math.abs(box.width-after.width)<1&&Math.abs(box.height-after.height)<1,'Inline name moved or resized');
   check(before.every((item,index)=>item===getComputedStyle(input)[['fontSize','lineHeight','fontWeight','paddingLeft'][index]]),'Inline typography changed');
   await value(input,'   ');await key('Enter');transparent(input);check(input.getAttribute('aria-invalid')==='true','Invalid name closed editor');
   await key('Escape');check(document.activeElement===document.querySelector(buttonClass),'Escape focus lost');states++;
  }
  disabled=true;await render();transparent(document.querySelector('.workflow-node-name__button'));transparent(document.querySelector('.canvas-group-frame__name'));disabled=false;
 }
 scale=1;selected=true;await render();const trigger=()=>document.querySelector('.canvas-group-frame__name'),input=()=>document.querySelector('.canvas-group-frame__name-input');
 await click(trigger());await value(input(),'Deferred');mode='pending';const base=attempts;await key('Enter');check(input().readOnly,'Pending rename allows draft replacement');document.querySelector('#outside').focus();await paint();check(attempts===base+1,'Enter/blur submitted twice');
 resolveRename(false);await paint();check(input()?.value==='Deferred'&&input().getAttribute('aria-invalid')==='true','Deferred failure lost draft');
 input().focus();document.querySelector('#outside').focus();await paint();check(attempts===base+1,'Blur automatically repeated rejected mutation');
 input().focus();await key('Escape');await click(trigger());await value(input(),'Late rejection');await key('Enter');const late=resolveRename;await key('Escape');await click(trigger());await value(input(),'New session');late(false);await paint();check(input().value==='New session'&&!input().hasAttribute('aria-invalid'),'Old rejection contaminated new session');
 mode='accept';await key('Enter');check(trigger().textContent==='New session','Fresh session unable to save');
 for(mode of ['reject','throw']){await click(trigger());await value(input(),'Retained');await key('Enter');transparent(input());check(input().value==='Retained'&&document.querySelector('[role="alert"]'),'Rename failure missing');await key('Escape')}
 await click(trigger());await value(input(),'IME blur');const composingInput=input();composingInput.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const previous=attempts;document.querySelector('#outside').focus();await paint();check(attempts===previous&&input().value==='IME blur','Composition blur submitted');composingInput.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));input().focus();input().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,bubbles:true}));await paint();check(attempts===previous,'IME 229 submitted');await key('Escape');
 await auditBridge().capture('transparent-names-states');flushSync(()=>root.render(null));return {states,asyncDedup:true,staleFailure:true,imeBlur:true,nodeAttempts};
});
`

it('keeps transparent stable name states across themes/Canvas scales and isolates pending rename sessions', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'canvas-name-states-345',
    module,
    width: 1264,
    height: 780,
    graphics: 'warp',
    evidenceDirectory: 'ui-optimization',
    timeoutMs: 90_000,
  })
  expect(result).toEqual({ states: 24, asyncDedup: true, staleFailure: true, imeBlur: true, nodeAttempts: 0 })
}, 120_000)
