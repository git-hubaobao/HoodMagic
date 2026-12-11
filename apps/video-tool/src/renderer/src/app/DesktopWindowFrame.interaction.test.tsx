import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {DesktopWindowFrame} from '/src/renderer/src/app/DesktopWindowFrame.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
let fullscreen=false,onFullscreen;window.hoodmagic={windowFrame:{titleBarOverlay:true,initialTheme:'dark',isFullScreen:()=>fullscreen,onFullScreenChanged:listener=>{onFullscreen=listener;return()=>{onFullscreen=undefined}}}};
const overlay=new EventTarget();overlay.visible=true;Object.defineProperty(navigator,'windowControlsOverlay',{configurable:true,value:overlay});
const mount=document.createElement('div');mount.id='root';document.body.append(mount);const root=createRoot(mount);
flushSync(()=>root.render(h(DesktopWindowFrame,null,h('div',{className:'app-shell app-layout'},h('aside',{className:'sidebar app-navigation-rail'},h('div',{className:'brand-mark',role:'img','aria-label':'HoodMagic'})),h('section',{className:'workspace app-workspace'},h('div',{className:'workspace-content'},h('main',{id:'retained-editor'},'Retained editor')))))));
const settle=async()=>{await paint();await paint()};const observations=[];
runRendererAudit(async()=>{
 const editor=document.getElementById('retained-editor');
 for(const theme of ['dark','light'])for(const zoom of [1,1.25,1.5]){
  await auditBridge().viewport({width:1280,height:820,zoom});document.documentElement.dataset.theme=theme;await settle();
  const bar=document.querySelector('.desktop-window-titlebar'),rail=document.querySelector('.app-navigation-rail'),content=document.querySelector('.desktop-window-content'),workspace=document.querySelector('.workspace-content');
  check(bar&&bar.childElementCount===0&&bar.textContent===''&&bar.getAttribute('aria-hidden')==='true','Window caption logo or name remains');
  check(getComputedStyle(bar).backgroundColor===getComputedStyle(rail).backgroundColor,'Caption and rail colors differ');
  check(getComputedStyle(bar).getPropertyValue('-webkit-app-region')==='drag','Caption lost drag region');
  check(Math.abs(content.getBoundingClientRect().top-bar.getBoundingClientRect().bottom)<1,'Caption leaves a blank row');
  check(Math.abs(workspace.getBoundingClientRect().top-content.getBoundingClientRect().top)<1&&Math.abs(workspace.getBoundingClientRect().bottom-innerHeight)<1,'Workspace does not fill remaining window height');
  check(document.getElementById('retained-editor')===editor&&document.body.scrollWidth<=innerWidth+1,'Frame remounted editor or overflowed');
  observations.push({theme,zoom,color:getComputedStyle(bar).backgroundColor});
  await auditBridge().capture('empty-caption-'+theme+'-'+Math.round(zoom*100));
 }
 fullscreen=true;flushSync(()=>onFullscreen(true));await settle();
 check(!document.querySelector('.desktop-window-titlebar')&&document.querySelector('.desktop-window-content').getBoundingClientRect().top===0,'Fullscreen retained caption space');
 fullscreen=false;flushSync(()=>onFullscreen(false));await settle();
 check(document.querySelector('.desktop-window-titlebar')&&document.getElementById('retained-editor')===editor,'Fullscreen exit lost frame or editor');
 flushSync(()=>root.unmount());return {observations,fullscreenRetained:true,captionEmpty:true};
});`

it('keeps an empty draggable caption in navigation colors without shrinking or remounting the workspace', async () => {
  const audit = await runElectronRendererAudit<{
    observations: unknown[]
    fullscreenRetained: boolean
    captionEmpty: boolean
  }>({ label: 'empty-window-caption', module, width: 1280, height: 820, graphics: 'warp' })
  expect(audit.result.observations).toHaveLength(6)
  expect(audit.result).toMatchObject({ fullscreenRetained: true, captionEmpty: true })
}, 60_000)
