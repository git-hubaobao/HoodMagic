import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps adopted-cell expanded previews transparent without changing compact generation references', async () => {
  const audit = await runElectronRendererAudit<{ samples: unknown[]; previews: number; removed: string[] }>({
    label: 'storyboard-adopted-material-appearance-20261029',
    evidenceDirectory: 'generation-interaction-2026-10-29',
    width: 1180, height: 820, graphics: 'warp', timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {StoryboardMediaCell} from '/src/renderer/src/features/storyboard/StoryboardMediaCell.tsx';
import {ComposerMaterialStack,ComposerMaterialItem} from '/src/renderer/src/components/generation/ComposerMaterialStack.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const source='hoodmagic-image://artifact/ui-image-0',samples=[],removed=[];let previews=0;const mount=document.body.appendChild(document.createElement('main')),root=createRoot(mount);
const slots=[0,1].map(index=>({slotId:'original-'+index,order:index,selectedVersionId:'version-'+index,role:'reference_image',includedInVideoInput:true}));
const initial={bookId:'book',rowId:'row',columnId:'image',cellId:'cell',valueRevision:1,draftRevision:1,revision:1,draft:{prompt:'Preserved generation draft',parameters:{},contextSelections:[],mediaSelections:[]},value:{kind:'media',slots}};
const api={getStoryboardCellPreviews:async()=>slots.map((slot,index)=>({slotId:slot.slotId,versionId:slot.selectedVersionId,source:{contentId:'source-'+index,mediaKind:'image',name:'Original '+index,availability:'available',previewUrl:source}}))};
function Fixture(){const[cell,setCell]=useState(structuredClone(initial));return h('section',{style:{display:'flex',gap:80,padding:40}},h('section',{id:'adopted',style:{width:360,height:220}},h('h2',null,'Adopted cell'),h(StoryboardMediaCell,{api,cell,language:'en',onOpen:async()=>{},onRemoveSlot:async slotId=>{removed.push(slotId);setCell(current=>({...current,valueRevision:current.valueRevision+1,value:{...current.value,slots:current.value.slots.filter(slot=>slot.slotId!==slotId)}}))}})),h('section',{id:'compact',className:'media-composer',style:{width:320,height:220}},h('h2',null,'Compact generation references'),h(ComposerMaterialStack,{chinese:false,items:slots.map((slot,index)=>({id:slot.slotId,kind:'Image',label:'Compact '+index,previewUrl:source})),renderItem:item=>h(ComposerMaterialItem,{item,showName:true,previewButtonProps:{onClick:()=>{}}})})));}
const input=value=>auditBridge().input(value);async function move(x,y){await input({type:'mouseMove',x,y});await paint()}async function key(keyCode){for(const type of ['keyDown','keyUp'])await input({type,keyCode});await paint()}async function click(element){check(element&&!element.disabled,'enabled material action');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'native material hit target covered');await move(x,y);await input({type:'mouseDown',x,y,button:'left'});await input({type:'mouseUp',x,y,button:'left'});await paint()}
function state(button,label){const style=getComputedStyle(button),r=button.getBoundingClientRect();return{label,background:style.backgroundColor,image:style.backgroundImage,hover:button.matches(':hover'),active:button.matches(':active'),focused:button===document.activeElement,focusVisible:button.matches(':focus-visible'),width:r.width,height:r.height,rules:label==='focus'?[...document.styleSheets].flatMap(sheet=>{try{return[...sheet.cssRules].filter(rule=>rule.selectorText&&button.matches(rule.selectorText)&&(rule.style?.background||rule.style?.backgroundColor)).map(rule=>rule.cssText)}catch{return[]}}):[]}}
runRendererAudit(async()=>{
 for(const theme of ['light','dark']){document.documentElement.dataset.theme=theme;flushSync(()=>root.render(h(Fixture,{key:theme})));await paint();const trigger=await wait(()=>mount.querySelector('#adopted .composer-material-stack__trigger'),'adopted stack');await click(trigger);const popover=await wait(()=>document.querySelector('.storyboard-cell-material-popover'),'explicit adopted-cell popover scope'),button=popover.querySelector('.composer-material__preview');await wait(()=>button.querySelector('img')?.naturalWidth>0,'local image fixture decoded');
  await move(1120,760);const states={default:state(button,'default')},r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;await move(x,y);states.hover=state(button,'hover');check(states.hover.hover,'actual material hover');await input({type:'mouseDown',x,y,button:'left'});await paint();states.pressed=state(button,'pressed');check(states.pressed.active,'actual material pressed');await move(1120,760);await input({type:'mouseUp',x:1120,y:760,button:'left'});await key('Right');await key('Left');await wait(()=>button.getAnimations().every(animation=>animation.playState!=='running'),'focused material transition settles');states.focus=state(button,'focus');check(states.focus.focused&&states.focus.focusVisible,'native material toolbar keyboard focus');check(getComputedStyle(button.nextElementSibling).textDecorationLine.includes('underline'),'material name retains keyboard focus cue');
  for(const value of Object.values(states))check(value.background==='rgba(0, 0, 0, 0)'&&value.image==='none',theme+' adopted preview '+value.label+' has no preselected fill: '+JSON.stringify(value));
  const style=getComputedStyle(button),list=button.closest('[role=toolbar]').getBoundingClientRect(),box=button.getBoundingClientRect();
  const ring={width:style.outlineWidth,offset:style.outlineOffset,color:style.outlineColor,style:style.outlineStyle,
    clearance:Math.min(box.left-list.left,list.right-box.right,box.top-list.top,list.bottom-box.bottom)};
  check(ring.width==='2px'&&ring.style==='solid'&&ring.offset==='2px'&&ring.clearance>=4,
    theme+' adopted keyboard focus ring must be visible inside the scrollable list '+JSON.stringify(ring));
  await auditBridge().capture(theme+'-adopted-keyboard-focus');
  await key('Enter');const modal=await wait(()=>document.querySelector('.storyboard-reference-preview'),'keyboard opens exact original preview');check(modal.querySelector('h3').textContent==='Original 0','independent preview keeps original name');await wait(()=>modal.querySelector('img')?.naturalWidth>0,'original image preview decodes');previews++;await click([...modal.querySelectorAll('button')].find(element=>element.textContent==='Close'));await wait(()=>!document.querySelector('.storyboard-reference-preview'),'preview closes');
  if(!document.querySelector('.storyboard-cell-material-popover'))await click(trigger);const expanded=document.querySelector('.storyboard-cell-material-popover');await click([...expanded.querySelectorAll('button')].find(element=>element.getAttribute('aria-label')==='Remove material Original 0'));await wait(()=>mount.querySelector('#adopted .composer-material-single'),'removal changes exact slot to single');check(removed.at(-1)==='original-0','independent removal preserves exact slot identity');await key('Escape');
  await click(mount.querySelector('#compact .composer-material-stack__trigger'));
  const compact=await wait(()=>document.querySelector('.composer-material-popover:not(.storyboard-cell-material-popover)'),'normal compact reference popover');
  await move(1120,760);
  // The toolbar focuses the first preview on open. Measure the second in its default state.
  const compactPreview=compact.querySelectorAll('.composer-material__preview')[1];
  await wait(()=>compactPreview?.querySelector('img')?.naturalWidth>0,'compact reference image decoded');
  const compactState=state(compactPreview,'compact-default');
  check(!compactState.focused&&!compactState.hover&&!compactState.active,'compact sample must be idle');
  const probe=document.createElement('i');
  probe.style.backgroundColor='var(--surface-1)';
  compact.append(probe);
  const expected=getComputedStyle(probe).backgroundColor;
  probe.remove();
  check(expected!=='rgba(0, 0, 0, 0)'&&compactState.background===expected&&compactState.image==='none',
    theme+' compact preview should retain surface-1 '+expected+', received '+JSON.stringify(compactState));
  check(compactState.width===72&&compactState.height===72,'compact generation references retain 72px geometry');
  await auditBridge().capture(theme+'-scoped-material-and-compact-reference');
  await key('Escape');
  await wait(()=>!compact.isConnected&&document.activeElement===mount.querySelector('#compact .composer-material-stack__trigger'),'Escape restores compact trigger focus');
  samples.push({theme,states,ring,compact:compactState,expected,compactDefaultBackgroundUnchanged:true,exactPreview:true,exactRemoval:true});
 }root.unmount();return{samples,previews,removed,classification:'Production StoryboardMediaCell and shared ComposerMaterialStack in Electron, native input, local fixture previews; simulated metadata API, no Main or supplier call'};
});`,
  })
  expect(audit.result.samples).toHaveLength(2)
  expect(audit.result.previews).toBe(2)
  expect(audit.result.removed).toEqual(['original-0', 'original-0'])
}, 80_000)
