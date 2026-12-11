import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,Fragment,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PopoverSurface} from '/src/renderer/src/components/PopoverSurface.tsx';
import {CanvasComposerModalScope,ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const canvas = __HOST_CANVAS__;
let selected=0, parentCloses=0;
function App(){
  const anchor=useRef(null), nestedAnchor=useRef(null), [parent,setParent]=useState(false), [owned,setOwned]=useState(false),
    [child,setChild]=useState(false), [unrelated,setUnrelated]=useState(false), [anchorVisible,setAnchorVisible]=useState(true);
  const closeParent=()=>{parentCloses++;setChild(false);setOwned(false);setParent(false)};
  return h(Fragment,null,
    h(CanvasComposerModalScope,{enabled:canvas},
      h('section',{id:'background',style:{position:'fixed',left:80,top:80,width:720,height:600,background:'var(--surface-1)',padding:80}},
        anchorVisible?h('button',{id:'open-parent',ref:anchor,onClick:()=>setParent(true)},'Cell'):null,
        h('button',{id:'background-action'},'Background action'),
        parent?h(PopoverSurface,{anchor,label:'Parent cell editor',className:'ownership-parent',onClose:closeParent},
          h('div',{style:{width:300,padding:16}},
            h('button',{id:'open-owned',onClick:()=>setOwned(true)},'Choose local original'),
            h('button',{id:'open-unrelated',onClick:()=>setUnrelated(true)},'Open unrelated dialog'),
            owned?h(ModalSurface,{open:true,portal:true,labelledBy:'owned-title',backdropClassName:'modal-backdrop',surfaceClassName:'ownership-modal',onClose:()=>{setChild(false);setOwned(false)}},
              h('h2',{id:'owned-title'},'Owned original picker'),
              h('button',{id:'open-child',ref:nestedAnchor,onClick:()=>setChild(true)},'Nested parameter'),
              h('button',{id:'remove-anchor',onClick:()=>setAnchorVisible(false)},'Remove anchor'),
              h('button',{id:'close-owned',onClick:()=>{setChild(false);setOwned(false)}},'Close picker'),
              child?h(PopoverSurface,{anchor:nestedAnchor,label:'Nested parameter',className:'ownership-child',onClose:()=>setChild(false)},
                h('button',{id:'choose-nested',onClick:()=>selected++},'Choose one')):null
            ):null
          )):null
      )),
    unrelated?h(ModalSurface,{open:true,portal:true,labelledBy:'unrelated-title',backdropClassName:'modal-backdrop',surfaceClassName:'unrelated-modal',onClose:()=>setUnrelated(false)},
      h('h2',{id:'unrelated-title'},'Unrelated dialog'),h('button',{id:'close-unrelated',onClick:()=>setUnrelated(false)},'Close unrelated')):null
  );
}
const mount=document.createElement('div');mount.id='root';document.body.append(mount);const root=createRoot(mount);root.render(h(App));
const query=selector=>document.querySelector(selector);
async function click(element){
  check(element&&!element.disabled,'Enabled native target');
  element.scrollIntoView({block:'nearest',inline:'nearest'});await paint();
  const rect=element.getBoundingClientRect(), point={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
  check(element.contains(document.elementFromPoint(point.x,point.y)),'Native target is not occluded');
  for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,...point,...(type==='mouseMove'?{}:{button:'left'})});
  await paint();
}
async function key(keyCode){for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint()}
async function open(){await click(query('#open-parent'));await wait(()=>query('.ownership-parent'),'Parent popup');await click(query('#open-owned'));await wait(()=>query('.ownership-modal'),'Owned modal');await paint()}
runRendererAudit(async()=>{
  await wait(()=>query('#open-parent'),'Root controls');
  await open();
  const parent=query('.ownership-parent'), modal=query('.ownership-modal');
  check(parent&&document.querySelectorAll('.ownership-parent').length===1,'Owned modal unmounted or duplicated parent popup');
  check(query('#open-parent').closest('[inert]'),'Modal must keep the background inert');
  check(!modal.closest('[inert]'),'Owned modal is inert');
  check(modal.dataset.parameterPanelOwner===parent.id,'Modal does not name its actual parent popup');
  check(Boolean(modal.closest('[data-canvas-composer-portal="true"]'))===canvas,'Modal DOM owner was mistaken for Canvas identity');
  await auditBridge().capture('owned-modal-background-and-parent');
  await click(query('#open-child'));await wait(()=>query('.ownership-child'),'Nested popup');
  check(query('.ownership-child').dataset.parameterPanelOwner===modal.id,'Nested popup did not name the Modal owner');
  await click(query('#choose-nested'));
  check(selected===1&&query('.ownership-parent')&&query('.ownership-modal')&&query('.ownership-child'),'Native child portal click closed its ancestor');
  await key('Escape');await wait(()=>!query('.ownership-child'),'First Escape closes child popup');
  check(query('.ownership-modal')&&query('.ownership-parent'),'First Escape closed an ancestor');
  check(document.activeElement===query('#open-child'),'Child popup did not return focus to its modal trigger');
  await key('Escape');await wait(()=>!query('.ownership-modal'),'Second Escape closes owned modal');await paint();
  check(query('.ownership-parent')&&document.querySelectorAll('.ownership-parent').length===1,'Modal Escape closed the parent popup');
  check(document.activeElement===query('#open-owned'),'Modal did not restore its original parent trigger');
  check(!query('#root').inert,'Modal close left a background lock behind');
  await auditBridge().capture('owned-modal-closed-parent-focus');
  await key('Escape');await wait(()=>!query('.ownership-parent'),'Third Escape closes parent');
  check(document.activeElement===query('#open-parent')&&parentCloses===1,'Parent focus or close count changed');
  await click(query('#open-parent'));await wait(()=>query('.ownership-parent'),'Parent reopened');
  await click(query('#open-unrelated'));await wait(()=>query('.unrelated-modal'),'Unrelated sibling modal');
  await wait(()=>!query('.ownership-parent'),'Unrelated modal does not preserve an inert parent anchor');
  check(!query('.unrelated-modal').dataset.parameterPanelOwner,'Unrelated modal acquired an arbitrary popup owner');
  await click(query('#close-unrelated'));await wait(()=>!query('.unrelated-modal'),'Unrelated close');await paint();
  check(!query('#root').inert&&parentCloses===2,'Unrelated modal left the background locked');
  await open();await click(query('#remove-anchor'));
  await wait(()=>!query('.ownership-parent')&&!query('.ownership-modal'),'Disconnected anchor closes the complete owned tree');await paint();
  check(!query('#root').inert&&parentCloses===3,'Disconnected anchor retained a modal background lock');
  await auditBridge().capture('owned-tree-removed-anchor');
  root.unmount();return {nested:true,unrelated:true,removedAnchor:true};
});
`

describe.each(['main', 'canvas'] as const)('popup-owned modal lifecycle: %s', (host) => {
  it('keeps owned modal descendants, preserves background locks and closes only the active leaf', async () => {
    const { result } = await runElectronRendererAudit<{ nested: boolean; unrelated: boolean; removedAnchor: boolean }>({
      label: 'popup-owned-modal-' + host,
      width: 1280,
      height: 900,
      graphics: 'warp',
      timeoutMs: 60000,
      module: module.replace('__HOST_CANVAS__', JSON.stringify(host === 'canvas')),
    })
    expect(result).toEqual({ nested: true, unrelated: true, removedAnchor: true })
  }, 90000)
})
