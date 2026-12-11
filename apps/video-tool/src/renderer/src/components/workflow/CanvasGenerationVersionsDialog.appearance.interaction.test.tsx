import { expect, it } from 'vitest'

import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanvasGenerationVersionsDialog} from '/src/renderer/src/components/workflow/CanvasGenerationVersionsDialog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';

const host=document.createElement('main');
host.className='canvas-workbench';
host.style.cssText='position:relative;width:100vw;height:100vh';
document.body.append(host);
const root=createRoot(host);
const probe=document.createElement('span');
probe.style.cssText='position:fixed;pointer-events:none;box-shadow:var(--shadow-version-card);background:var(--selection-bg);color:var(--selection-fg)';
document.body.append(probe);

const artifactsFor=mediaKind=>['first','second'].map((id,index)=>({
  id,runId:'run-'+id,workflowId:'fixture',nodeId:'node-'+mediaKind,mediaKind,
  origin:'provider_generation',role:'primary',outputIndex:0,availability:'available',
  createdAt:'2026-10-15T00:00:00.000Z',metadata:{},
  // Expired synthetic references keep this card-chrome test independent of media decoding and networks.
  locator:mediaKind==='text'
    ?{kind:'inline_text',text:Array.from({length:40},(_,line)=>'Version '+index+' / paragraph '+line+' — complete multiline preview.').join('\\n')+'\\nEND OF VERSION '+index}
    :{kind:'remote_reference',url:'https://example.invalid/expired-'+mediaKind+'-'+index,expiresAt:'2000-01-01T00:00:00.000Z'}
}));
const geometry=card=>{
  const box=card.getBoundingClientRect();
  return [box.x,box.y,box.width,box.height];
};
const inspect=(card,label)=>{
  const style=getComputedStyle(card),expected=getComputedStyle(probe);
  check(expected.boxShadow!=='none',label+': missing theme card-shadow token');
  check(style.boxShadow===expected.boxShadow,label+': expected '+expected.boxShadow+', got '+style.boxShadow);
  for(const side of ['Top','Right','Bottom','Left'])
    check(parseFloat(style['border'+side+'Width'])===0,label+': visible border '+side);
  check(parseFloat(style.outlineWidth)===0,label+': visible outline');
  check(style.backgroundImage==='none',label+': gradient ring');
  check(style.transform==='none'&&style.translate==='none'&&style.scale==='none',label+': card lifted or scaled');
  for(const pseudo of ['::before','::after']){
    const content=getComputedStyle(card,pseudo).content;
    check(content==='none'||content==='normal',label+': unexpected decorative pseudo-element '+pseudo);
  }
  if(card.dataset.selected==='true'){
    check(style.backgroundColor===expected.backgroundColor,label+': selected surface changed');
    check(style.color===expected.color,label+': selected text changed');
    const adopted=card.querySelector('.generation-version-adoption[aria-pressed="true"]');
    check(adopted?.disabled&&adopted.textContent.trim()==='Adopted',label+': adopted action changed');
  }
  return style.boxShadow;
};

runRendererAudit(async()=>{
  const records=[];
  for(const theme of ['dark','light']){
    document.documentElement.dataset.theme=theme;
    for(const mediaKind of ['text','image','video','audio']){
      const artifacts=artifactsFor(mediaKind);
      let selected='first';
      const render=()=>flushSync(()=>root.render(h(CanvasGenerationVersionsDialog,{
        key:mediaKind,artifacts,runs:[...artifacts.map(artifact=>({id:artifact.runId,mediaKind,status:'succeeded'})),
          {id:'failed-task',mediaKind,status:'failed',error:{code:'internal-diagnostic',message:'Internal task failure'}},
          {id:'unknown-task',mediaKind,status:'submission_unknown'}],
        disabled:false,language:'en',mediaKind,nodeLabel:mediaKind+' node',
        selectionArtifactId:selected,selectionPolicy:'pinned',onClose:()=>{},
        onPin:(runId,artifactId)=>{
          check(runId==='run-'+artifactId,'Pin must preserve artifact/run identity');
          selected=artifactId;
          render();
        }
      })));
      render();
      await auditBridge().input({type:'mouseMove',x:1,y:1});
      await paint();
      const cards=[...host.querySelectorAll('[data-generation-version-card]')];
      check(cards.length===2&&cards.every(card=>card.dataset.generationVersionCard===mediaKind),'Missing '+mediaKind+' version cards');
      const content=host.querySelector('.canvas-generation-versions-dialog__content');
      const header=host.querySelector('.canvas-generation-versions-dialog__header');
      const gap=cards[0].getBoundingClientRect().top-header.getBoundingClientRect().bottom;
      check(gap>=0&&gap<=6,'Excess title-to-card spacing: '+gap);
      let scroll;
      if(mediaKind==='text'){
        check(!host.querySelector('[data-text-task-history],details'),'Result versions exposed task history');
        check(!content.textContent.includes('internal-diagnostic')&&!content.textContent.includes('Task history'),'Result versions exposed internal task diagnostics');
        const text=cards[0].querySelector('.canvas-generation-version-card__text');
        const footer=cards[0].querySelector('footer');
        const footerBefore=geometry(footer);
        check(text&&text.tabIndex===0&&text.scrollHeight>text.clientHeight,'Long text needs a keyboard-accessible inner scroller');
        check(cards[0].getBoundingClientRect().height<350,'Long text expanded the entire card');
        check(text.textContent.includes('END OF VERSION 0'),'Full text was truncated');
        const box=text.getBoundingClientRect();
        await auditBridge().input({type:'mouseMove',x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)});
        await auditBridge().input({type:'mouseWheel',x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2),deltaY:-180});
        await wait(()=>text.scrollTop>0,'native wheel text scroll');
        const wheelTop=text.scrollTop;
        text.focus();
        await auditBridge().input({type:'keyDown',keyCode:'End',modifiers:['control']});
        await auditBridge().input({type:'keyUp',keyCode:'End',modifiers:['control']});
        await wait(()=>text.scrollTop+text.clientHeight>=text.scrollHeight-2,'keyboard scroll to full text end');
        await auditBridge().input({type:'mouseWheel',x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2),deltaY:-300});
        await paint();
        check(content.scrollTop===0&&document.documentElement.scrollTop===0,'Inner text scrolling escaped into its container');
        check(JSON.stringify(geometry(footer))===JSON.stringify(footerBefore),'Scrolling text moved the version actions');
        check(selected==='first','Scrolling accidentally pinned a different artifact');
        scroll={wheelTop,endTop:text.scrollTop,clientHeight:text.clientHeight,scrollHeight:text.scrollHeight};
      }else{
        check(cards.every(card=>!card.querySelector('.canvas-generation-version-card__text,[role="region"]')),'Media acquired a text scroll region');
      }
      const states=[];
      for(const card of cards){
        const label=theme+'/'+mediaKind+'/'+card.dataset.selected;
        const box=geometry(card);
        inspect(card,label+'/default');
        await auditBridge().input({type:'mouseMove',x:Math.round(box[0]+6),y:Math.round(box[1]+6)});
        await paint();
        check(card.matches(':hover'),label+': native pointer did not hover the card');
        inspect(card,label+'/hover');
        check(JSON.stringify(geometry(card))===JSON.stringify(box),label+': hover changed geometry');
        states.push(card.dataset.selected);
      }
      const select=cards.find(card=>card.dataset.selected==='false').querySelector('.canvas-generation-version-card__footer button');
      select.focus();
      await paint();
      inspect(select.closest('[data-generation-version-card]'),theme+'/'+mediaKind+'/focus-within');
      flushSync(()=>select.click());
      await paint();
      check(selected==='second','Explicit version selection did not update');
      for(const card of cards){
        check(card.dataset.selected===(card.dataset.artifactId==='second'?'true':'false'),'Selected identity changed');
        inspect(card,theme+'/'+mediaKind+'/after-pin');
      }
      await auditBridge().capture('version-cards-'+theme+'-'+mediaKind);
      records.push({theme,mediaKind,states,gap,scroll,shadow:inspect(cards[0],theme+'/'+mediaKind+'/final')});
    }
  }
  flushSync(()=>root.unmount());
  host.remove();
  probe.remove();
  return records;
});
`

it('scrolls full text within its card and keeps all four version kinds compact and shadowed in both themes', async () => {
  const { result } = await runElectronRendererAudit<
    { theme: string; mediaKind: string; states: string[]; shadow: string; gap: number; scroll?: { wheelTop: number; endTop: number; clientHeight: number; scrollHeight: number } }[]
  >({
    label: 'canvas-version-card-shadows',
    evidenceDirectory: 'ui-simplification-2026-10-23',
    module,
    width: 1100,
    height: 760,
  })
  expect(result).toHaveLength(8)
  expect(result.map(({ theme, mediaKind }) => `${theme}/${mediaKind}`)).toEqual(
    ['dark', 'light'].flatMap((theme) => ['text', 'image', 'video', 'audio'].map((kind) => `${theme}/${kind}`)),
  )
  for (const record of result) {
    expect(record.states).toEqual(['true', 'false'])
    expect(record.shadow).not.toBe('none')
    expect(record.gap).toBeLessThanOrEqual(6)
    if (record.mediaKind === 'text') {
      const scroll = record.scroll
      expect(scroll).toBeDefined()
      if (!scroll) throw new Error('Missing text scroll evidence')
      expect(scroll.wheelTop).toBeGreaterThan(0)
      expect(scroll.endTop + scroll.clientHeight).toBeGreaterThanOrEqual(scroll.scrollHeight - 2)
    } else expect(record.scroll).toBeUndefined()
  }
}, 90_000)

const denseModule = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanvasGenerationVersionsDialog} from '/src/renderer/src/components/workflow/CanvasGenerationVersionsDialog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.className='canvas-workbench';host.style.cssText='height:100vh';document.body.append(host);
const root=createRoot(host);
const artifacts=Array.from({length:12},(_,index)=>({
 id:'text-'+index,runId:'run-'+index,workflowId:'fixture',nodeId:'text',mediaKind:'text',
 origin:'provider_generation',role:'primary',outputIndex:0,availability:'available',
 createdAt:'2026-10-15T00:00:00.000Z',metadata:{},
 locator:{kind:'inline_text',text:Array.from({length:50},(_,line)=>'第'+line+'段完整内容 / paragraph '+line).join('\\n')}
}));
runRendererAudit(async()=>{
 await auditBridge().viewport({width:700,height:600,zoom:1.5});
 const records=[];
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;
  flushSync(()=>root.render(h(CanvasGenerationVersionsDialog,{
   key:theme,artifacts,runs:artifacts.map(artifact=>({id:artifact.runId,status:'succeeded'})),
   disabled:false,language:'zh',mediaKind:'text',nodeLabel:'长正文与多版本',
   selectionArtifactId:'text-0',onClose:()=>{},onPin:()=>{throw new Error('Scrolling must not select a version')}
  })));
  await paint();
  const dialog=host.querySelector('[data-generation-versions-dialog]');
  const header=host.querySelector('.canvas-generation-versions-dialog__header');
  const content=host.querySelector('.canvas-generation-versions-dialog__content');
  const text=host.querySelector('.canvas-generation-version-card__text');
  const headerTop=header.getBoundingClientRect().top;
  const rect=dialog.getBoundingClientRect();
  check(rect.left>=0&&rect.top>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight,'Dense history clipped at application zoom');
  check(content.scrollHeight>content.clientHeight,'Dense history must exercise the outer scroller');
  const box=text.getBoundingClientRect();
  // Electron sendInputEvent uses window DIPs; this fixture has real application
  // zoom, so CSS coordinates need conversion before injecting native input.
  const inputScale=700/innerWidth;
  const point={x:Math.round((box.left+box.width/2)*inputScale),y:Math.round((box.top+Math.min(box.height/2,40))*inputScale)};
  await auditBridge().input({type:'mouseMove',...point});
  await auditBridge().input({type:'mouseWheel',...point,deltaY:-180});
  await wait(()=>text.scrollTop>0,'dense text native wheel');
  text.focus();
  await auditBridge().input({type:'keyDown',keyCode:'End',modifiers:['control']});
  await auditBridge().input({type:'keyUp',keyCode:'End',modifiers:['control']});
  await wait(()=>text.scrollTop+text.clientHeight>=text.scrollHeight-2,'dense text keyboard end');
  await auditBridge().input({type:'mouseWheel',...point,deltaY:-600});
  await paint();
  check(content.scrollTop===0,'Text boundary scrolled the version list');
  const footer=host.querySelector('.canvas-generation-version-card__footer').getBoundingClientRect();
  const listPoint={x:Math.round((footer.left+footer.width/2)*inputScale),y:Math.round((footer.top+footer.height/2)*inputScale)};
  const wheelEvidence=[];
  const observeWheel=event=>wheelEvidence.push({trusted:event.isTrusted,target:event.target?.className,deltaY:event.deltaY,prevented:event.defaultPrevented});
  document.addEventListener('wheel',observeWheel,{passive:true});
  const scrollEvidence=()=>({theme,point,listPoint,scale:inputScale,hit:document.elementFromPoint(listPoint.x/inputScale,listPoint.y/inputScale)?.outerHTML?.slice(0,500),innerTop:text.scrollTop,outerTop:content.scrollTop,outerClient:content.clientHeight,outerHeight:content.scrollHeight,wheelEvidence});
  await auditBridge().input({type:'mouseMove',...listPoint});
  // Begin a distinct wheel gesture after leaving the nested text scroller.
  // Back-to-back injected wheels can remain latched to its previous scroll node.
  await new Promise(resolve=>setTimeout(resolve,600));
  await auditBridge().input({type:'mouseWheel',...listPoint,deltaY:-800});
  try { await wait(()=>content.scrollTop>0,'version list native wheel'); }
  catch(error){throw new Error(String(error)+'; wheel evidence='+JSON.stringify(scrollEvidence()));}
  finally{document.removeEventListener('wheel',observeWheel);}
  check(header.getBoundingClientRect().top===headerTop,'Outer history scroll moved its header');
  check(document.documentElement.scrollTop===0,'History scrolling escaped into the app');
  await auditBridge().capture('dense-history-'+theme);
  records.push({theme,innerTop:text.scrollTop,outerTop:content.scrollTop,width:innerWidth,height:innerHeight});
 }
 flushSync(()=>root.unmount());
 return records;
});
`

it('keeps nested text and history scrolling independent in a narrow window at 150% application zoom', async () => {
  const { result } = await runElectronRendererAudit<
    { theme: string; innerTop: number; outerTop: number; width: number; height: number }[]
  >({
    label: 'canvas-version-dense-scroll',
    evidenceDirectory: 'ui-simplification-2026-10-23',
    module: denseModule,
    width: 700,
    height: 600,
    zoom: 1.5,
    graphics: 'warp',
  })
  expect(result.map(({ theme }) => theme)).toEqual(['dark', 'light'])
  for (const record of result) {
    expect(record.innerTop).toBeGreaterThan(0)
    expect(record.outerTop).toBeGreaterThan(0)
    expect(record.width).toBeLessThan(700)
  }
}, 90_000)
