import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.each([{language:'zh',theme:'dark',width:460,zoom:1 as const},{language:'en',theme:'light',width:760,zoom:1.25 as const}])(
  'keeps AnimateAnyone explicit and ignores late receipts ($language/$theme)', async ({language,theme,width,zoom}) => {
  const {result}=await runElectronRendererAudit<{explicit:boolean;lateIgnored:boolean;preserved:boolean;created:number}>({
    label:`animate-template-picker-${language}-${theme}`,width,height:900,zoom,graphics:'warp',timeoutMs:60000,
    module:`
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {AnimateAnyoneTemplatePicker} from '/src/renderer/src/components/generation/AnimateAnyoneTemplatePicker.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const zh=${JSON.stringify(language)}==='zh';document.documentElement.setAttribute('data-theme',${JSON.stringify(theme)});
let created=0,reads=0,refreshes=0,forgets=0,changes=0,currentValue='11111111-1111-4111-8111-111111111111',lateResolve,hideResolve;
const ready={receiptId:currentValue,name:'Original motion',state:'ready',durationSeconds:5,canRefresh:false,canForget:true};
const scopeA='a'.repeat(64),scopeB='b'.repeat(64);let bRows=[];
window.videoTool={
 listAnimateAnyoneTemplates:async r=>{reads++;return {scope:r.modelConfigId==='a'?scopeA:scopeB,resources:r.modelConfigId==='a'?[ready]:bRows}},
 createAnimateAnyoneTemplate:async r=>{check(r.consentConfirmed&&r.requestId&&r.name==='My motion','explicit creation context');created++;
  if(r.modelConfigId==='a')return new Promise(resolve=>{lateResolve=resolve});
  bRows=[{...ready,receiptId:'22222222-2222-4222-8222-222222222222',name:'New motion',state:'submitted',canRefresh:true,canForget:false}];return {scope:scopeB,resources:bRows};},
 refreshAnimateAnyoneTemplate:async r=>{check(r.expectedScope===scopeB&&r.receiptId===bRows[0].receiptId,'known scoped task');refreshes++;bRows=[{...bRows[0],state:'ready',canRefresh:false,canForget:true}];return {scope:scopeB,resources:bRows}},
 forgetAnimateAnyoneTemplate:async r=>{check(r.confirmed&&r.expectedScope===scopeB,'confirmed local hide');forgets++;bRows=[];if(!zh)return new Promise(resolve=>{hideResolve=resolve});return {scope:scopeB,resources:bRows}},
};
function Harness(){const[model,setModel]=useState('a'),[value,setValue]=useState(currentValue);currentValue=value;
 return h('main',{className:'advanced-strip video-specialized-controls',style:{width:'380px',maxWidth:'100%',padding:'12px',boxSizing:'border-box'}},
 h('button',{onClick:()=>setModel('b')},'Switch model'),h('button',{onClick:()=>setValue(ready.receiptId)},'Choose another draft'),h(AnimateAnyoneTemplatePicker,{modelConfigId:model,value,onChange:next=>{changes++;setValue(next)},chinese:zh}));}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(Harness));
const button=text=>[...document.querySelectorAll('button')].find(x=>x.textContent===text);
async function click(el){check(el&&!el.disabled,'available target');el.scrollIntoView({block:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
const read=()=>button(zh?'读取动作模板':'Read action templates'),create=()=>button(zh?'选择视频并创建模板':'Choose video and create template');
runRendererAudit(async()=>{
 await wait(()=>read(),'mounted');check(reads===0&&created===0&&changes===0,'mount must be idle');
 await click(read());await wait(()=>document.body.textContent.includes('Original motion'),'local receipt');check(reads===1&&created===0,'local read only');
 await fill(document.querySelector('input[aria-label="'+(zh?'新模板名称':'New template name')+'"]'),'My motion');
 await click(document.querySelector('input[type="checkbox"]'));await click(create());await wait(()=>created===1,'explicit create');
 check(create().disabled,'duplicate create disabled');await click(button('Switch model'));await paint();
 check(reads===1&&changes===0,'switch must retain draft and remain idle');lateResolve({scope:scopeA,resources:[{...ready,name:'LATE WRONG ACCOUNT'}]});await paint();await paint();
 check(!document.body.textContent.includes('LATE WRONG ACCOUNT')&&currentValue===ready.receiptId,'late account reply must not overwrite draft');
 await click(read());await wait(()=>reads===2,'B local read');await paint();
 await click(document.querySelector('input[type="checkbox"]'));await click(create());await wait(()=>document.body.textContent.includes('New motion'),'B created');
 check(created===2&&refreshes===0&&changes===0,'create must not query or generate or select');
 await click(button(zh?'刷新任务':'Refresh task'));await wait(()=>refreshes===1&&button(zh?'隐藏本地回执':'Hide local receipt'),'ready after explicit query');
 const selector=document.querySelector('button[aria-label="'+(zh?'动作模板':'Action template')+'"]');await click(selector);await wait(()=>document.querySelector('[role="listbox"]'),'template menu');
 await click([...document.querySelectorAll('[role="option"]')].find(x=>x.textContent.includes('New motion')));check(!document.querySelector('[role=listbox]')&&document.activeElement===selector&&selector.getAttribute('aria-expanded')==='false','Selection must close the list and return focus');
 check(currentValue==='22222222-2222-4222-8222-222222222222'&&changes===1,'only opaque selected receipt stored');
 await click(button(zh?'隐藏本地回执':'Hide local receipt'));check(forgets===0,'opening confirm must be idle');await click(button(zh?'取消':'Cancel'));check(forgets===0,'cancel');
 await auditBridge().capture('explicit-template-picker');
 await click(button(zh?'隐藏本地回执':'Hide local receipt'));await click(button(zh?'确认隐藏':'Confirm hide'));await wait(()=>forgets===1,'hide');
 if(zh){check(currentValue===undefined&&changes===2,'explicit hide removes selected reference')}else{await click(button('Choose another draft'));hideResolve({scope:scopeB,resources:[]});await paint();await paint();check(currentValue===ready.receiptId&&changes===1,'late hide must preserve newer selection')}
 return {explicit:true,lateIgnored:true,preserved:true,created};
});
`})
  expect(result).toEqual({explicit:true,lateIgnored:true,preserved:true,created:2})
},90000)
