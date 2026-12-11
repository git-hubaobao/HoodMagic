import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

type SurfaceObservation = Readonly<{
  name: string
  theme: 'dark' | 'light'
  shell: readonly number[]
  workspace: readonly number[]
  corners: readonly Readonly<{ x: number; y: number }>[]
  cornerRegions: readonly Readonly<{ x: number; y: number; width: number; height: number }>[]
  interior: Readonly<{ x: number; y: number }>
  media: Readonly<{ x: number; y: number }>
}>

it('paints themed backing behind both workspace corners across live theme and zoom changes without recoloring media', async () => {
  const audit = await runElectronRendererAudit<{ observations: SurfaceObservation[] }>({
    label: 'window-workspace-rounded-surface',
    evidenceDirectory: 'library-cell-refinement-2026-10-19',
    width: 1280,
    height: 820,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {DesktopWindowFrame} from '/src/renderer/src/app/DesktopWindowFrame.tsx';
import {ActionMenu} from '/src/renderer/src/components/ActionMenu.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/app/app-layout.css';
window.hoodmagic={windowFrame:{titleBarOverlay:true,initialTheme:'dark',isFullScreen:()=>false,onFullScreenChanged:()=>()=>{},setBackdrop:()=>{}}};
const overlay=new EventTarget();overlay.visible=true;Object.defineProperty(navigator,'windowControlsOverlay',{configurable:true,value:overlay});
const mount=document.body.appendChild(document.createElement('div'));mount.id='root';const root=createRoot(mount);
flushSync(()=>root.render(h(DesktopWindowFrame,null,h('div',{className:'app-shell app-layout'},
 h('aside',{className:'sidebar app-navigation-rail'},h('div',{className:'brand-mark',role:'img','aria-label':'HoodMagic'})),
 h('section',{className:'workspace app-workspace'},h('div',{className:'workspace-content'},
  h('div',{id:'composited-stage',style:{position:'absolute',inset:0,transform:'translate3d(0,0,0) scale(1)',transformOrigin:'0 0',pointerEvents:'none'}},h('canvas',{id:'composited-canvas',style:{display:'block',width:'100%',height:'100%'}})),
  h('main',{className:'view-stage',style:{position:'relative',background:'transparent'}},
  h('div',{id:'retained-editor',style:{height:'100%',width:'100%',padding:24}},
   h('h1',null,'工作区圆角与底色'),h('textarea',{'aria-label':'Retained draft',defaultValue:'中文输入草稿',style:{background:'var(--surface-control)'}}),
   h(ActionMenu,{label:'Surface menu',items:[{id:'inspect',label:'Inspect',onSelect:()=>{}}]}),
   h('div',{id:'media-black',style:{height:120,width:200,marginTop:30,borderRadius:12,background:'#000'}},h('span',{style:{color:'#fff'}},'Media preview'))
  ))))))));
const color=element=>getComputedStyle(element).backgroundColor.match(/[\\d.]+/g).slice(0,3).map(Number);
const point=(x,y)=>({x,y});
runRendererAudit(async()=>{
 const editor=document.getElementById('retained-editor'),draft=document.querySelector('textarea'),observations=[];
 for(const [theme,zoom,width,height] of [['light',1,1280,820],['dark',1,1280,820],['light',1.25,980,640],['dark',1.25,980,640],['light',1.5,1280,820],['dark',1.5,1280,820],['light',1,1280,820]]){
  await auditBridge().viewport({width,height,zoom});document.documentElement.dataset.theme=theme;await paint();await paint();
  const shell=document.querySelector('.app-shell'),workspace=document.querySelector('.app-workspace'),frame=document.querySelector('.desktop-window-content'),rect=workspace.getBoundingClientRect(),media=document.getElementById('media-black').getBoundingClientRect();
  const canvas=document.getElementById('composited-canvas'),canvasRect=canvas.getBoundingClientRect();canvas.width=Math.round(canvasRect.width*devicePixelRatio);canvas.height=Math.round(canvasRect.height*devicePixelRatio);const context=canvas.getContext('2d');context.fillStyle=getComputedStyle(workspace).backgroundColor;context.fillRect(0,0,canvas.width,canvas.height);await paint();
  check(rect.top===frame.getBoundingClientRect().top&&Math.abs(rect.bottom-innerHeight)<1,'workspace fills themed content');
  check(Math.abs(rect.right-innerWidth)<1&&Math.abs(canvasRect.right-innerWidth)<1&&getComputedStyle(document.getElementById('composited-stage')).transform!=='none','real transformed canvas reaches native right edge');
  check(color(shell).join(',')===(theme==='light'?'250,250,250':'13,13,13'),'shell carries current theme');
  check(document.getElementById('retained-editor')===editor&&draft.value==='中文输入草稿','theme and size preserve editor identity and draft');
  const name='workspace-surface-'+theme+'-'+Math.round(zoom*100)+'-'+observations.length;
  const captured=await auditBridge().capture(name),sx=captured.width/innerWidth,sy=captured.height/innerHeight;
  const sample=(x,y)=>point(Math.floor(x*sx),Math.floor(y*sy));
  const radius=parseFloat(getComputedStyle(workspace).getPropertyValue('--radius-composer')),regionWidth=Math.ceil(radius*sx),regionHeight=Math.ceil(radius*sy),top=Math.floor(rect.top*sy);
  observations.push({name,theme,shell:color(shell),workspace:color(workspace),corners:[sample(rect.left+1,rect.top+1),sample(rect.right-2,rect.top+1)],cornerRegions:[{x:Math.floor(rect.left*sx),y:top,width:regionWidth,height:regionHeight},{x:Math.ceil(rect.right*sx)-regionWidth,y:top,width:regionWidth,height:regionHeight}],interior:sample(rect.right-30,rect.top+5),media:sample(media.left+media.width/2,media.top+media.height/2)});
 }
 const trigger=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')==='Surface menu');trigger.click();
 await wait(()=>document.querySelector('[role=menu]'),'menu after live themes');const menu=document.querySelector('[role=menu]'),box=menu.getBoundingClientRect();
 check(menu.parentElement===document.body&&box.left>=12&&box.right<=innerWidth-11,'fixed portal keeps window geometry');
 check(document.documentElement.scrollWidth<=innerWidth+1,'shell has no window overflow');return{observations};
});
`,
  })
  expect(audit.result.observations).toHaveLength(7)
  for (const observation of audit.result.observations) {
    const { data, info } = await sharp(await readFile(resolve('../..', audit.directory, `${observation.name}.png`)))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const pixel = ({ x, y }: Readonly<{ x: number; y: number }>) => {
      const index = (y * info.width + x) * info.channels
      return [...data.subarray(index, index + 4)]
    }
    for (const corner of observation.corners)
      expect(pixel(corner), `${observation.name}: corner`).toEqual([...observation.shell, 255])
    for (const region of observation.cornerRegions) {
      for (let y = region.y; y < region.y + region.height; y++) {
        for (let x = region.x; x < region.x + region.width; x++) {
          expect(pixel({ x, y })[3], `${observation.name}: opaque corner ${x},${y}`).toBe(255)
        }
      }
    }
    expect(pixel(observation.interior), `${observation.name}: workspace`).toEqual([...observation.workspace, 255])
    expect(pixel(observation.media), `${observation.name}: media black remains`).toEqual([0, 0, 0, 255])
  }
}, 85000)

it('dims both workspace corners with settings and nested dialogs, then restores them in either theme', async () => {
  const audit = await runElectronRendererAudit<{ observations: { name: string; corners: { x: number; y: number }[]; rail: { x: number; y: number } }[] }>({
    label: 'window-rounded-corner-modal',
    width: 1280,
    height: 820,
    graphics: 'warp',
    timeoutMs: 60000,
    module: `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {DesktopWindowFrame} from '/src/renderer/src/app/DesktopWindowFrame.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/app/app-layout.css';
window.hoodmagic={windowFrame:{titleBarOverlay:true,isFullScreen:()=>false,onFullScreenChanged:()=>()=>{},setBackdrop:()=>{}}};
const overlay=new EventTarget();overlay.visible=true;Object.defineProperty(navigator,'windowControlsOverlay',{configurable:true,value:overlay});
const style=document.createElement('style');style.textContent='.modal-surface-backdrop,.settings-modal{animation:none!important}.modal-surface{box-shadow:none!important}';document.head.append(style);
let setOpen,setChild;
function Harness(){const[open,changeOpen]=useState(false),[child,changeChild]=useState(false);setOpen=changeOpen;setChild=changeChild;
 return h('div',{className:'app-shell app-layout'},h('aside',{className:'sidebar app-navigation-rail'}),
 h('section',{className:'workspace app-workspace'},h('div',{className:'workspace-content'},h('textarea',{'aria-label':'Retained text',defaultValue:'保留的中文输入'}))),
 open?h(ModalSurface,{open:true,labelledBy:'settings-title',backdropClassName:'settings-modal-backdrop',surfaceClassName:'settings-modal',onClose:()=>changeOpen(false)},h('h2',{id:'settings-title'},'设置'),h('button',null,'Settings action'),
 child?h(ModalSurface,{open:true,portal:true,labelledBy:'child-title',backdropClassName:'dialog-backdrop',surfaceClassName:'dialog-card',onClose:()=>changeChild(false)},h('h2',{id:'child-title'},'Nested dialog'),h('button',null,'Child action')):null):null);
}
const mount=document.body.appendChild(document.createElement('div'));mount.id='root';const root=createRoot(mount);flushSync(()=>root.render(h(DesktopWindowFrame,null,h(Harness))));
runRendererAudit(async()=>{
 const draft=document.querySelector('textarea'),observations=[];
 const capture=async(name)=>{await paint();await paint();const rect=document.querySelector('.app-workspace').getBoundingClientRect();const image=await auditBridge().capture(name),sx=image.width/innerWidth,sy=image.height/innerHeight;const point=(x,y)=>({x:Math.floor(x*sx),y:Math.floor(y*sy)});observations.push({name,corners:[point(rect.left+1,rect.top+1),point(rect.right-2,rect.top+1)],rail:point(1,rect.top+1)});};
 for(const theme of ['light','dark'])for(const zoom of [1,1.25,1.5]){
  await auditBridge().viewport({width:zoom===1.25?980:1280,height:zoom===1.25?640:820,zoom});document.documentElement.dataset.theme=theme;
  const name=theme+'-'+Math.round(zoom*100);
  flushSync(()=>setOpen(true));await capture(name+'-settings');
  flushSync(()=>setChild(true));await capture(name+'-nested');
  flushSync(()=>setChild(false));await capture(name+'-parent');
  flushSync(()=>setOpen(false));await capture(name+'-restored');
  check(draft===document.querySelector('textarea')&&draft.value==='保留的中文输入','Modal or theme remounted the editor');
 }
 flushSync(()=>root.unmount());return{observations};
});`,
  })
  expect(audit.result.observations).toHaveLength(24)
  for (const observation of audit.result.observations) {
    const { data, info } = await sharp(await readFile(resolve('../..', audit.directory, `${observation.name}.png`)))
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const pixel = ({ x, y }: { x: number; y: number }) => {
      const index = (y * info.width + x) * info.channels
      return [...data.subarray(index, index + 4)]
    }
    for (const corner of observation.corners) {
      expect(pixel(corner), `${observation.name}: corner matches adjacent dimmed shell`).toEqual(pixel(observation.rail))
      expect(pixel(corner)[3]).toBe(255)
    }
  }
}, 85000)
