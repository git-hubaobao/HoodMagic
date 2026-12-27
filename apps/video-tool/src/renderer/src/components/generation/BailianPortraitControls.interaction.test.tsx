import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
it.each(['zh', 'en'] as const)('keeps %s portrait services explicit and draft-safe', async language => {
  const {result} = await runElectronRendererAudit<{noOpeningMutation:boolean;presets:number;retained:boolean;live:boolean}>({
    label:`provider-portrait-services-${language}`,width:700,height:850,graphics:'warp',timeoutMs:60000,
    module:`
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {BailianVideoControls} from '/src/renderer/src/components/generation/BailianVideoControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const zh=${JSON.stringify(language)}==='zh';let current,changes=0;
function Harness(){const[value,setValue]=useState({}),[allowed,setAllowed]=useState(['emojiPreset']);current=value;return h('main',{className:'advanced-strip video-specialized-controls',style:{width:'420px',maxWidth:'90vw'}},h(BailianVideoControls,{value,allowed,chinese:zh,onChange:next=>{changes++;setValue(next)}}),...['emojiPreset','emo','livePortrait'].map(mode=>h('button',{key:mode,onClick:()=>setAllowed([mode])},mode)));}
const host=document.createElement('div');host.style.padding='24px';document.body.append(host);createRoot(host).render(h(Harness));
async function click(el){check(el&&!el.disabled,'target');el.scrollIntoView({block:'nearest'});await paint();await wait(()=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'uncovered target');const r=el.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
function button(text){return [...document.querySelectorAll('button')].find(e=>e.textContent===text)}
async function choose(label,text){const trigger=document.querySelector('button[aria-label="'+label+'"]');await click(trigger);await wait(()=>document.querySelector('[role="listbox"]'),'menu');const options=[...document.querySelectorAll('[role="option"]')];await click(options.find(e=>e.textContent.includes(text)));check(!document.querySelector('[role=listbox]')&&document.activeElement===trigger&&trigger.getAttribute('aria-expanded')==='false','Selection must close the list and return focus');}
runRendererAudit(async()=>{const preset=zh?'表情模板':'Expression preset';await wait(()=>document.querySelector('button[aria-label="'+preset+'"]'),'preset');check(changes===0&&Object.keys(current).length===0,'opening changed intent');
const trigger=document.querySelector('button[aria-label="'+preset+'"]');await click(trigger);await wait(()=>document.querySelector('[role="listbox"]'),'preset menu');const presets=[...document.querySelectorAll('[role="option"]')].filter(e=>e.getAttribute('aria-disabled')!=='true');check(presets.length===20,'all documented presets');await click(presets[0]);check(!document.querySelector('[role=listbox]')&&document.activeElement===trigger&&trigger.getAttribute('aria-expanded')==='false','Selection must close the list and return focus');check(current.emojiPreset==='mengwa_kaixin','selected preset stored');
const saved=JSON.stringify(current),count=changes;await click(button('emo'));check(JSON.stringify(current)===saved&&changes===count,'switch must retain original preset');await choose(zh?'动作风格':'Motion style',zh?'平静':'Calm');check(current.emo.styleLevel==='calm'&&current.emojiPreset==='mengwa_kaixin','EMO explicit choice');
await click(button('livePortrait'));await choose(zh?'表演风格':'Performance style',zh?'活跃':'Active');await choose(zh?'合成回原图':'Composite onto original',zh?'关闭':'Disabled');check(current.livePortrait.template==='active'&&current.livePortrait.pasteBack===false,'LivePortrait choices');check(current.emo.styleLevel==='calm'&&current.emojiPreset==='mengwa_kaixin','incompatible drafts retained');
await auditBridge().capture('portrait-parameters-retained');await click(button(zh?'移除不支持的服务参数':'Remove unsupported service parameters'));check(!current.emo&&!current.emojiPreset&&current.livePortrait.template==='active','explicit removal keeps active service');return {noOpeningMutation:true,presets:20,retained:true,live:true};});
`});expect(result).toEqual({noOpeningMutation:true,presets:20,retained:true,live:true})
},90000)
