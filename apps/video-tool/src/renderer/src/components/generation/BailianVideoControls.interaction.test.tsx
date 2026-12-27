import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
it.each(['zh', 'en'] as const)(
  'keeps %s service options explicit and retains incompatible drafts until removed',
  async (language) => {
    const { result } = await runElectronRendererAudit<{ initialEmpty: boolean; retained: boolean; cleared: boolean }>({
      label: `provider-video-service-options-${language}`,
      width: 850,
      height: 850,
      graphics: 'warp',
      timeoutMs: 60000,
      module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {BailianVideoControls} from '/src/renderer/src/components/generation/BailianVideoControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const zh=${JSON.stringify(language)}==='zh';let current,changes=0;
function Harness(){const [value,setValue]=useState({}),[allowed,setAllowed]=useState(['style']);current=value;return h('div',{className:'advanced-strip video-specialized-controls',style:{width:'420px',maxWidth:'90vw'}},h(BailianVideoControls,{value,allowed,chinese:zh,onChange:next=>{changes++;setValue(next)}}),h('button',{onClick:()=>setAllowed([])},'Switch contract'));}
const host=document.createElement('div');host.style.padding='24px';document.body.append(host);createRoot(host).render(h(Harness));
async function click(element){check(element&&!element.disabled,'target');element.scrollIntoView({block:'nearest'});await paint();await wait(()=>{const r=element.getBoundingClientRect();return element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))},'click target uncovered');const r=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
runRendererAudit(async()=>{const label=zh?'视频风格':'Video style';await wait(()=>Boolean(document.querySelector('[aria-label="'+label+'"]')),'style');
check(changes===0&&Object.keys(current).length===0,'opening applied implicit defaults');
const trigger=document.querySelector('button[aria-label="'+label+'"]');await click(trigger);await wait(()=>document.querySelectorAll('[role="option"]').length>0,'options');await click([...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.includes(zh?'水墨':'Chinese ink wash')));check(current.style.id===7,'explicit style not stored');check(!document.querySelector('[role=listbox]')&&document.activeElement===trigger&&trigger.getAttribute('aria-expanded')==='false','Selection must close the list and return focus');
const chosen=JSON.stringify(current);await click([...document.querySelectorAll('button')].find(e=>e.textContent==='Switch contract'));check(JSON.stringify(current)===chosen,'switch discarded draft '+chosen+' -> '+JSON.stringify(current)+' changes='+changes);
await auditBridge().capture('retained-unsupported-service-options');await click([...document.querySelectorAll('button')].find(e=>e.textContent===(zh?'移除不支持的服务参数':'Remove unsupported service parameters')));check(Object.keys(current).length===0,'explicit removal failed');
return {initialEmpty:true,retained:true,cleared:true};});
`,
    })
    expect(result).toEqual({ initialEmpty: true, retained: true, cleared: true })
  },
  90000,
)
