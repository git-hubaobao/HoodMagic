import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

it('combines shared calendar and local time without changing timezone or incomplete-input semantics', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'local-date-time-field',
    width: 880,
    height: 700,
    evidenceDirectory: 'ui-optimization',
    module: `
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {LocalDateTimeField} from '/src/renderer/src/components/LocalDateTimeField.tsx';
import {auditBridge,assertAudit as check,waitForAudit as wait,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
document.documentElement.dataset.theme='dark';
const host=document.createElement('main');host.style.cssText='padding:32px;max-width:420px';document.body.append(host);
let current;
function Fixture(){const [value,setValue]=useState('2026-10-03T23:45');current=value;return h('div',null,h(LocalDateTimeField,{id:'local-date',value,onChange:setValue,ariaLabel:'开始日期'}),h('output',null,value));}
flushSync(()=>createRoot(host).render(h(Fixture)));
async function nativeClick(element){
 await paint();
 const point=await wait(()=>{
  const b=element.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
  const hit=document.elementFromPoint(x,y);
  return b.width>0&&b.height>0&&!element.disabled&&!element.closest('[inert]')&&hit&&(hit===element||element.contains(hit))&&{x,y};
 },'unobstructed native calendar pointer target');
 await auditBridge().input({type:'mouseMove',x:point.x,y:point.y});
 await paint();
 const b=element.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2,hit=document.elementFromPoint(x,y);
 check(Math.abs(x-point.x)<.5&&Math.abs(y-point.y)<.5&&hit&&(hit===element||element.contains(hit)),'Calendar pointer target moved or became obstructed before click');
 await auditBridge().input({type:'mouseDown',x,y,button:'left'});
 await auditBridge().input({type:'mouseUp',x,y,button:'left'});
 await paint();
}
async function closeCalendar(){await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();await wait(()=>!document.querySelector('.date-field-calendar'),'Escape closes calendar');}
runRendererAudit(async()=>{
 await nativeClick(button('开始日期，打开日历'));await wait(()=>document.querySelector('.date-field-calendar'),'calendar');await auditBridge().capture('shared-calendar');
 await nativeClick(button('2026-10-04'));check(current==='2026-10-04T23:45','Calendar changed local time');
 check(!document.querySelector('.date-field-calendar')&&document.activeElement===button('开始日期，打开日历'),'Date should close and return focus');await nativeClick(button('开始日期，打开日历'));await closeCalendar();check(current==='2026-10-04T23:45','Escape reverted the chosen date');
 const time=host.querySelector('input[type=time]');await setValue(time,'00:15');check(current==='2026-10-04T00:15','Time did not update date-time');
 check(new Date(current).toISOString()===new Date(2026,9,4,0,15).toISOString(),'Local timezone conversion changed');await auditBridge().capture('cross-midnight-value');
 await nativeClick(button('开始日期，打开日历'));await nativeClick(button('清空'));check(current==='T00:15','Clearing calendar silently changed time');check(Number.isNaN(Date.parse(current)),'Incomplete date silently accepted');
 await nativeClick(button('开始日期，打开日历'));await closeCalendar();check(current==='T00:15','Escape changed the incomplete date-time draft');
 await setValue(time,'');check(current==='','Clearing both did not clear filter');
 await setValue(time,'18:30');check(current==='T18:30','Time-first draft lost');
 const date=host.querySelector('#local-date');await setValue(date,'2026-10-05');date.focus();await auditBridge().input({type:'keyDown',keyCode:'Enter'});await auditBridge().input({type:'keyUp',keyCode:'Enter'});await paint();check(current==='2026-10-05T18:30','Date typing did not preserve time-first input');await auditBridge().capture('typed-date-time');
 return {calendar:true,time:true,clear:true,crossDay:true,localTimezone:true,timeFirst:true};
});`,
  })
  expect(result).toEqual({
    calendar: true,
    time: true,
    clear: true,
    crossDay: true,
    localTimezone: true,
    timeFirst: true,
  })
}, 60000)
