import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';

const host=document.createElement('main');document.body.append(host);
const root=createRoot(host);
const input=async(keyCode,modifiers=[])=>{
  for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,modifiers});
  await paint();
};
const pathEntry=()=>({tag:document.activeElement?.tagName,id:document.activeElement?.id});
const follow=async(target,shift=false)=>{
  const path=[];
  for(let count=0;count<40&&document.activeElement!==target;count++){
    await input('Tab',shift?['shift']:[]);path.push(pathEntry());
  }
  check(document.activeElement===target,'Native Tab did not reach '+target.id+': '+JSON.stringify(path));
  return path;
};
const events=[];
document.addEventListener('keydown',event=>{
  if(event.key==='Tab')events.push({trusted:event.isTrusted,target:event.target?.tagName,prevented:event.defaultPrevented,shift:event.shiftKey});
});

runRendererAudit(async()=>{
  const results=[];
  for(const kind of ['video','audio']){
    flushSync(()=>root.render(h(ModalSurface,{
      key:kind,open:true,labelledBy:'title',backdropClassName:'test-backdrop',surfaceClassName:'test-dialog',
      onClose:()=>{},children:[
        h('h2',{key:'title',id:'title'},'Native media modal'),
        h('button',{key:'close',id:'close',type:'button'},'Close'),
        // The test-owned WAV is decoded locally by the real native media
        // element. No supplier URL, application Main or user profile is used.
        h(kind,{key:'media',id:'media',controls:true,src:'hoodmagic-media://artifact/ui-audio-0'}),
        h('button',{key:'toolbar',id:'toolbar',type:'button'},'Annotation tool'),
        h('details',{key:'style',id:'style-details'},
          h('summary',{id:'style-summary'},'Style / time range'),
          h('p',null,'Native disclosure content')),
        h('details',{key:'attachments',id:'attachment-details'},
          h('summary',{id:'attachment-summary'},'More attachments'),
          h('p',null,'Native attachment disclosure content')),
        h('textarea',{key:'prompt',id:'prompt',defaultValue:'Historical prompt with a native selection'}),
        h('button',{key:'save',id:'save',type:'button'},'Save'),
      ],
    })));
    await paint();
    const close=document.getElementById('close'),media=document.getElementById('media');
    const prompt=document.getElementById('prompt'),save=document.getElementById('save');
    const styleSummary=document.getElementById('style-summary'),styleDetails=document.getElementById('style-details');
    const attachmentSummary=document.getElementById('attachment-summary');
    await wait(()=>media.readyState>=1,'local native '+kind+' metadata');
    check(media.getAttribute('tabindex')===null,'Media must retain its native tabindex contract');
    check(styleSummary.getAttribute('tabindex')===null&&attachmentSummary.getAttribute('tabindex')===null,
      'Summaries must retain their native tabindex contract');
    check(document.activeElement===close,'Modal starts on Close');
    const beforeEvents=events.length;
    const throughSummary=await follow(styleSummary);
    await input('Enter');
    check(styleDetails.open,'Native Enter must expand the focused summary');
    await input('Enter');
    check(!styleDetails.open,'Native Enter must collapse the focused summary');
    const forward=[...throughSummary,...await follow(prompt)];
    check(forward.some(item=>item.id==='media'),'Native '+kind+' controls must remain keyboard reachable');
    const forwardIds=forward.map(item=>item.id);
    check(forwardIds.indexOf('media')<forwardIds.indexOf('toolbar')&&
      forwardIds.indexOf('toolbar')<forwardIds.indexOf('style-summary')&&
      forwardIds.indexOf('style-summary')<forwardIds.indexOf('attachment-summary')&&
      forwardIds.indexOf('attachment-summary')<forwardIds.indexOf('prompt'),
      'Tab must traverse native media, toolbar and both summaries before the prompt');
    const backwards=await follow(close,true);
    check(backwards.some(item=>item.id==='media'),'Shift+Tab must traverse native '+kind+' controls');
    const backwardsIds=backwards.map(item=>item.id);
    check(backwardsIds.indexOf('attachment-summary')>=0&&
      backwardsIds.indexOf('attachment-summary')<backwardsIds.indexOf('style-summary')&&
      backwardsIds.indexOf('style-summary')<backwardsIds.indexOf('media'),
      'Shift+Tab must traverse both summaries back through native media');
    await follow(prompt);
    prompt.setSelectionRange(0,0);
    await input('Home');
    for(let count=0;count<3;count++)await input('Right',['shift']);
    check(prompt.selectionStart===0&&prompt.selectionEnd===3,'Native textarea selection remains usable');
    const selected=prompt.value.slice(prompt.selectionStart,prompt.selectionEnd);
    check(selected==='His','System selection must retain the original prompt text');
    await follow(save);
    await input('Tab');
    check(document.activeElement===close,'Last control wraps to first within the modal');
    await input('Tab',['shift']);
    check(document.activeElement===save,'First control wraps back to last within the modal');
    const nativeEvents=events.slice(beforeEvents);
    check(nativeEvents.every(event=>event.trusted),'Every traversal must use Electron native keyboard events');
    check(nativeEvents.filter(event=>event.target===kind.toUpperCase()).every(event=>!event.prevented),
      'The modal must not hijack native media control navigation');
    check(nativeEvents.some(event=>event.target==='SUMMARY')&&
      nativeEvents.filter(event=>event.target==='SUMMARY').every(event=>!event.prevented),
      'The modal must not hijack native summary navigation');
    results.push({kind,mediaTabIndex:media.tabIndex,summaryTabIndex:styleSummary.tabIndex,forward,backwards,selected,nativeEvents});
  }
  flushSync(()=>root.unmount());host.remove();
  return {results};
});
`

it('keeps native media and details summaries before the prompt reachable by real Tab in a hidden offscreen modal', async () => {
  // Software audits use show:false + offscreen:true; never showInactive/focus a
  // native application window or import the production Main entry.
  const { result } = await runElectronRendererAudit<{
    results: { kind: string; selected: string; mediaTabIndex: number; summaryTabIndex: number }[]
  }>({ label: 'modal-native-media-summary-tab', module, graphics: 'software', width: 900, height: 650 })
  expect(result.results.map((entry) => entry.kind)).toEqual(['video', 'audio'])
  expect(result.results.every((entry) => entry.selected === 'His')).toBe(true)
  expect(result.results.every((entry) => entry.summaryTabIndex === 0)).toBe(true)
}, 60000)
