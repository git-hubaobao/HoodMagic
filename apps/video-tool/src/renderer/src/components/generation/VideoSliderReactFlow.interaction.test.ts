import { spawnSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps actual ReactFlow node and viewport positions unchanged while dragging duration and playback sliders', async () => {
  const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
  const temporary = resolve(appRoot, '../../tmp/renderer-tests/slider-flow')
  await mkdir(temporary, { recursive: true })
  const videoPath = resolve(temporary, 'fixture.mp4')
  const clip = spawnSync(
    resolve(appRoot, 'node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe'),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x527484:s=160x90:r=12',
      '-t',
      '4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      videoPath,
    ],
    { windowsHide: true },
  )
  if (clip.status !== 0) throw Error('Fixture failed')
  const encoded = (await readFile(videoPath)).toString('base64')
  const module = `
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {ReactFlow,useNodesState} from '@xyflow/react';
import {VideoParameterDurationPicker} from '/src/renderer/src/components/generation/VideoParameterPicker.tsx';
import {CanvasNodeVideoPlayer} from '/src/renderer/src/components/workflow/CanvasNodeVideoPlayer.tsx';
import {auditBridge,runRendererAudit,assertAudit as check,waitForAudit as wait,nextPaint as paint} from '/src/test-support/rendererAuditClient.ts';
const url=URL.createObjectURL(new Blob([Uint8Array.from(atob('${encoded}'),c=>c.charCodeAt(0))],{type:'video/mp4'}));
window.videoTool={notifyCanvasMediaPlayback:async()=>{},onCanvasMediaPlayback:()=>()=>{}};
const host=document.createElement('main');host.className='canvas-stage';host.style.cssText='position:fixed;inset:0';document.body.append(host);
let flow,liveNodes,duration,changes=0;const report={checks:{},geometry:[]};
const Node=()=>{const [value,setValue]=useState(undefined);duration=value;return h('article',{className:'workflow-node',style:{width:360,padding:16}},h('header',{style:{height:35}},'Slider interaction fixture'),h(VideoParameterDurationPicker,{duration:value,onChange:next=>{changes++;setValue(next)},capabilities:{durationMin:4,durationMax:12},chinese:false}),h('div',{style:{height:220}},h(CanvasNodeVideoPlayer,{src:url,label:'Local video',language:'en'})))};
const nodeTypes={fixture:Node};function App(){const [nodes,setNodes,onNodesChange]=useNodesState([{id:'a',type:'fixture',position:{x:120,y:120},data:{}}]);liveNodes=nodes;return h(ReactFlow,{nodes,nodeTypes,onNodesChange,onInit:api=>flow=api,panOnDrag:true,nodesDraggable:true,defaultViewport:{x:0,y:0,zoom:1}})}
createRoot(host).render(h(App));
let holding=false;const pointer=async(type,x,y)=>{if(type==='mouseDown')holding=true;await auditBridge().input({type,x,y,button:'left',...(type==='mouseMove'&&holding?{modifiers:['leftButtonDown']}:{})});if(type==='mouseUp')holding=false;await paint()};
const drag=async el=>{const b=el.getBoundingClientRect(),start=[b.x+b.width*.25,b.y+b.height/2],end=[b.x+b.width*.7,b.y+b.height/2];await pointer('mouseMove',...start);await pointer('mouseDown',...start);for(let i=1;i<=8;i++)await pointer('mouseMove',start[0]+(end[0]-start[0])*i/8,start[1]);await pointer('mouseUp',...end)};
const click=async el=>{const b=el.getBoundingClientRect();await pointer('mouseDown',b.x+b.width/2,b.y+b.height/2);await pointer('mouseUp',b.x+b.width/2,b.y+b.height/2)};
const snapshot=()=>JSON.stringify({nodes:liveNodes.map(n=>({id:n.id,position:n.position})),viewport:flow.getViewport(),nodeTransform:host.querySelector('.react-flow__node').style.transform,viewportTransform:host.querySelector('.react-flow__viewport').style.transform});
runRendererAudit(async()=>{
 await wait(()=>flow&&host.querySelector('video')?.readyState>=2,'actual graph media');
 for(const zoom of [.75,1,1.5]){
  await flow.setViewport({x:20,y:20,zoom});await paint();const before=snapshot();
  await click(host.querySelector('.video-duration-trigger'));const slider=await wait(()=>document.querySelector('.video-duration-controls input[type=range]'),'duration portal');await drag(slider);check(duration>=4&&duration<=12,'Duration changed explicitly');check(snapshot()===before,'Duration drag moved actual graph');await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();
  const progress=host.querySelector('.canvas-node-video-player input[type=range]');check(progress,'Playback progress missing');await drag(progress);check(host.querySelector('video').currentTime>1,'Actual seek did not occur');check(snapshot()===before,'Playback seek drag moved actual graph');report.geometry.push({zoom,before,after:snapshot(),duration,time:host.querySelector('video').currentTime});await auditBridge().capture('sliders-flow-'+Math.round(zoom*100));
  const player=host.querySelector('.canvas-node-video-player'),v=player.querySelector('video'),play=player.querySelector('[data-canvas-video-control=play-pause]'),mute=player.querySelector('[data-canvas-video-control=mute]');
  // Seeking with the native pointer has already entered this node, so the
  // current hover may be playing. Retain an explicit native pause/play cycle
  // instead of treating the next toggle as an unconditional Play command.
  await wait(()=>player.dataset.playing===String(!v.paused),'controls reflect actual current hover playback');
  const hoverWasPlaying=!v.paused;
  if(hoverWasPlaying){await click(play);await wait(()=>v.paused&&player.dataset.playing==='false','native pause of current hover before explicit playback');}
  report.geometry[report.geometry.length-1].hoverWasPlayingBeforeNativeControls=hoverWasPlaying;
  await click(play);await wait(()=>!v.paused,'actual node play');const previousMute=v.muted;await click(mute);check(v.muted!==previousMute,'Actual mute event missing');await click(play);await wait(()=>v.paused,'actual node pause');
  progress.focus();await auditBridge().input({type:'keyDown',keyCode:'Right'});await auditBridge().input({type:'keyUp',keyCode:'Right'});await paint();
  const p=progress.getBoundingClientRect();await auditBridge().input({type:'mouseWheel',x:p.x+p.width/2,y:p.y+p.height/2,deltaY:120});await paint();
  const target=play.getBoundingClientRect();for(const clickCount of [1,2])for(const type of ['mouseDown','mouseUp'])await auditBridge().input({type,x:target.x+target.width/2,y:target.y+target.height/2,button:'left',clickCount});await paint();
  check(snapshot()===before,'Playback pointer/key/wheel/double-click moved the node or zoomed the Canvas');
 }
 report.checks.durationExplicit=changes>0;report.checks.threeZoomsUnchanged=report.geometry.length===3;return report;
});`
  const result = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'slider-reactflow',
    module,
    graphics: 'warp',
    width: 1264,
    height: 900,
  })
  expect(result.result.checks).toEqual({ durationExplicit: true, threeZoomsUnchanged: true })
}, 60_000)
