import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ComposerSelect} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {WorkflowCompactOptionMenu} from '/src/renderer/src/components/workflow/WorkflowNodeControls.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.style.cssText='padding:80px;width:400px';document.body.append(host);const root=createRoot(host);
const key=async keyCode=>{await auditBridge().input({type:'keyDown',keyCode});await auditBridge().input({type:'keyUp',keyCode});await paint();};
const token=name=>{const probe=document.createElement('span');probe.style.backgroundColor='var('+name+')';document.body.append(probe);const value=getComputedStyle(probe).backgroundColor;probe.remove();return value;};
const optionFeedback=element=>{
 const selected=element.getAttribute('aria-selected')==='true',focusVisible=element.matches(':focus-visible'),hover=element.matches(':hover');
 const expected=selected?token(focusVisible||hover?'--selection-hover-bg':'--selection-bg'):focusVisible?token('--focus-bg'):hover?token('--surface-hover'):'rgba(0, 0, 0, 0)';
 const background=getComputedStyle(element).backgroundColor;
 check(background===expected,'Option feedback does not match actual selection/focus/hover state '+JSON.stringify({selected,focusVisible,hover,background,expected,active:element===document.activeElement}));
 return{selected,focusVisible,hover,background,expected};
};
runRendererAudit(async()=>{const records=[],searchRecords=[];for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;for(const kind of ['text','image','video','audio'])for(const count of [1,3,9,40]){
 let changes=[];const options=Array.from({length:count},(_,i)=>({value:'model-'+i,label:(i===count-1?'Zeta':'Model')+' '+i}));
 const choice={label:kind+' model',value:'model-'+(count-1),options,onChange:v=>changes.push(v),searchLabel:'Legacy model search'};
 flushSync(()=>root.render(kind==='audio'?h(WorkflowCompactOptionMenu,{label:choice.label,emptyLabel:'Choose',value:choice.value,options,onSelect:choice.onChange}):h(ComposerSelect,{choice,model:true})));await paint();
 const trigger=host.querySelector('button');trigger.blur();await auditBridge().input({type:'mouseMove',x:0,y:0});await paint();await new Promise(r=>setTimeout(r,220));check(getComputedStyle(trigger).backgroundColor==='rgba(0, 0, 0, 0)','Text trigger has permanent plate '+JSON.stringify({kind,count,bg:getComputedStyle(trigger).backgroundColor,focus:trigger.matches(':focus-visible'),hover:trigger.matches(':hover')}));check(trigger.getBoundingClientRect().height>=32,'Hit target below 32px');trigger.click();await paint();
 const panel=document.querySelector('.select-menu-popover'),selected=panel.querySelector('[aria-selected=true]');const search=panel.querySelector('input[type=search]');
 check(!!search===(count>10)&&!!panel.querySelector('.select-menu-search-header')===!!search,'Incorrect model search threshold');check(panel.querySelectorAll('[role=option]').length===count,'Options changed');check(document.activeElement===(search??selected),'Opening did not locate current option');check(selected.querySelectorAll('svg').length===1,'Current model must have one check');check(changes.length===0,'Opening changed model');
 document.activeElement.blur();await new Promise(r=>setTimeout(r,220));const unfocusedSelection=optionFeedback(selected);
 check(unfocusedSelection.selected&&!unfocusedSelection.focusVisible&&changes.length===0,'Unfocused current model must retain business selection without committing');selected.focus();
 await key('Home');check(document.activeElement.dataset.value==='model-0','Home failed');await key('End');check(document.activeElement===selected,'End failed');if(count>1){await key('Home');await key('Z');check(document.activeElement===selected,'Type-ahead failed');await key('Home');check(selected.getAttribute('aria-selected')==='true','Focus changed selection');await new Promise(r=>setTimeout(r,220));check(getComputedStyle(selected).backgroundColor===token('--selection-bg'),'Selected model lost green selection');}
 await new Promise(r=>setTimeout(r,220));const keyboardFeedback=optionFeedback(document.activeElement);check(keyboardFeedback.focusVisible,'Native keyboard candidate lost focus-visible feedback');await key('Escape');check(document.activeElement===trigger&&!document.querySelector('[role=listbox]'),'Escape focus restoration failed');check(changes.length===0,'Navigation committed model');
 trigger.click();await paint();if(search)await key('Down');await key('Home');await key('Enter');check(changes.length===1&&changes[0]==='model-0','Enter did not select exact ID exactly once');check(!document.querySelector('[role=listbox]')&&document.activeElement===trigger,'Selection must close and return focus');records.push({theme,kind,count,unfocusedSelection,keyboardFeedback});
 }
 for(const kind of ['voice','catalog']){
  const changes=[];flushSync(()=>root.render(h(SelectMenu,{value:'a',ariaLabel:kind,searchLabel:'Search '+kind,options:[{value:'a',label:'Alpha'},{value:'b',label:'Beta'}],onChange:value=>changes.push(value)})));await paint();
  const trigger=host.querySelector('button');trigger.click();await paint();const input=document.querySelector('input[type=search]');check(!!input,'Required search disappeared');
  input.blur();await new Promise(r=>setTimeout(r,220));const before={input:getComputedStyle(input).backgroundColor,header:getComputedStyle(input.parentElement).backgroundColor};
  trigger.focus();await key('Tab');check(document.activeElement===input&&input.matches(':focus-visible'),'Tab did not reach native searchable field');
  await new Promise(r=>setTimeout(r,220));const after={input:getComputedStyle(input).backgroundColor,header:getComputedStyle(input.parentElement).backgroundColor};
  check(after.input===before.input&&after.header===before.header,'Search focus repaints its owning surface '+JSON.stringify({theme,kind,before,after}));
  check(getComputedStyle(input).caretColor!=='rgba(0, 0, 0, 0)'&&getComputedStyle(input).outlineStyle==='solid'&&getComputedStyle(input).outlineWidth==='2px','Native search caret/focus contract lost');
  await key('Down');await key('Down');await new Promise(r=>setTimeout(r,220));
  const selected=document.querySelector('[role=option][aria-selected=true]'),active=document.activeElement;
  check(active.dataset.value==='b'&&active.matches(':focus-visible')&&getComputedStyle(active).backgroundColor===token('--focus-bg'),'Keyboard candidate feedback lost');
  check(selected.dataset.value==='a'&&getComputedStyle(selected).backgroundColor===token('--selection-bg')&&changes.length===0,'Search navigation changed business selection');
  searchRecords.push({theme,kind,before,after,keyboardCandidate:active.dataset.value,selected:selected.dataset.value});
  await key('Escape');check(document.activeElement===trigger&&!document.querySelector('[role=listbox]'),'Search Escape restoration failed');
 }
 }return {records,searchRecords};});
`

it('keeps prompt model controls transparent and supports keyboard selection, long-list and management search', async () => {
  const { result } = await runElectronRendererAudit<{ records: unknown[]; searchRecords: unknown[] }>({
    label: 'quiet-model-controls',
    timeoutMs: 85_000,
    module,
    // Keep native key delivery and computed focus CSS, without letting another
    // parallel Electron audit steal this test's OS foreground window.
    graphics: 'warp',
    focusIsolation: true,
    width: 1024,
    height: 768,
    evidenceDirectory: 'borderless',
  })
  expect(result.records).toHaveLength(32)
  expect(result.searchRecords).toHaveLength(4)
}, 90_000)
