import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {DateField} from '/src/renderer/src/components/DateField.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let changes=0,submissions=0;
function Sample(){const [value,setValue]=useState('a'),[date,setDate]=useState('2026-10-10');return h('section',{style:{display:'grid',gap:16,padding:24,width:'min(620px,100%)',background:'var(--surface-1)'}},
h('h1',null,'双主题控件 / Theme states'),
h('button',{id:'primary',className:'primary-button',onClick:()=>submissions++},h('span',{className:'action-label'},'生成 Generate')),
h('button',{id:'disabled',className:'primary-button',disabled:true},h('span',{className:'action-label'},'Unavailable')),
h('label',{className:'field'},h('span',null,'Draft'),h('input',{id:'draft',defaultValue:'保留中文草稿 Draft'})),
h(SelectMenu,{ariaLabel:'Choice',value,onChange:v=>{changes++;setValue(v)},options:[{value:'a',label:'当前选择 Alpha'},{value:'b',label:'另一个长中文选项 Beta'}]}),
h(DateField,{ariaLabel:'日期',value:date,onChange:setDate}));}
const host=document.createElement('main');document.body.append(host);createRoot(host).render(h(Sample));
const key=async (keyCode,modifiers)=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,...(modifiers?{modifiers}:{})});await paint()};
const settle=async()=>{await new Promise(r=>setTimeout(r,180));await paint()};
const css=(el)=>getComputedStyle(el),color=(name)=>{const el=document.createElement('i');el.style.color='var(--'+name+')';document.body.append(el);const value=css(el).color;el.remove();return value};
const pointer=async(el,type)=>{const b=el.getBoundingClientRect();await auditBridge().input({type,x:b.x+b.width/2,y:b.y+b.height/2,button:'left'});await settle()};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('#primary'),'controls');
 const checks=[];
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;await settle();
  const primary=document.querySelector('#primary'),disabled=document.querySelector('#disabled'),input=document.querySelector('#draft');
  await auditBridge().input({type:'mouseMove',x:900,y:700});input.focus();await key('Tab',['shift']);await settle();
  check(document.activeElement===primary&&primary.matches(':focus-visible'),theme+' primary keyboard focus');
  check(css(primary).backgroundColor===color('brand-solid'),theme+' focused primary retains brand');
  check(css(primary.firstElementChild).backgroundColor==='rgba(0, 0, 0, 0)'&&css(primary.firstElementChild).color===color('brand-on-solid'),theme+' primary focus retains paired foreground');
  check(css(primary.firstElementChild).textDecorationLine==='underline',theme+' primary keyboard position remains visible');
  check(css(primary).borderRadius==='9999px'&&primary.offsetHeight>=40,theme+' capsule geometry');
  primary.blur();await pointer(primary,'mouseMove');check(css(primary).backgroundColor===color('brand-hover'),theme+' primary hover');
  await pointer(primary,'mouseDown');check(css(primary).backgroundColor===color('brand-pressed'),theme+' primary pressed');
  await pointer(primary,'mouseUp');check(submissions===checks.length+1,theme+' one explicit activation');
  check(css(disabled).backgroundColor===color('state-disabled-bg')&&css(disabled).opacity==='1',theme+' disabled primary');
  input.focus();const stable=css(input).backgroundColor;input.setAttribute('aria-invalid','true');await settle();
  check(css(input).backgroundColor===stable&&input.value==='保留中文草稿 Draft',theme+' error retains field surface/draft');input.removeAttribute('aria-invalid');
  const trigger=document.querySelector('[aria-label=Choice]');trigger.focus();await key('Down');await settle();
  const selected=document.querySelector('[role=option][aria-selected=true]');
  check(selected.matches(':focus-visible')&&css(selected.firstElementChild).backgroundColor===color('focus-bg'),theme+' selected keyboard focus distinct from hover');
  check(css(selected).backgroundColor===color('selection-hover-bg'),theme+' selected semantic surface');
  await key('Down');await settle();check(css(document.activeElement).backgroundColor===color('focus-bg'),theme+' unselected focus neutral');
  await key('Enter');await settle();check(!document.querySelector('.select-menu-popover')&&document.activeElement===trigger,theme+' selection closes and returns focus');
  await auditBridge().capture(theme+'-selected-focus');check(document.activeElement===trigger,theme+' focus returned');
  // Reset value through the real selector for the next theme.
  trigger.click();await paint();document.querySelector('[role=option][data-value=a]').click();await paint();
  document.querySelector('.date-field > button').click();await settle();await key('Right');await key('Left');await settle();
  const day=document.querySelector('.date-field-grid [aria-pressed=true]');
  check(css(day.firstElementChild).backgroundColor===color('focus-bg'),theme+' calendar selected focus label');
  await auditBridge().capture(theme+'-calendar');await key('Escape');
  checks.push(theme);
 }
 return {checks,submissions,changes};
});
`
it('renders paired primary, selection, date and stable field states with actual Electron input', async () => {
  const audit = await runElectronRendererAudit<{ checks: string[]; submissions: number }>({
    label: 'paired-theme-states',
    module,
    width: 1024,
    height: 768,
    evidenceDirectory: 'visual-unification',
  })
  expect(audit.result.checks).toEqual(['dark', 'light'])
  expect(audit.result.submissions).toBe(2)
}, 90000)
