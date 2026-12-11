import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('silently previews the hovered node, preserves manual audio and retires late play promises', async () => {
  const parent = fileURLToPath(new URL('../../../../../../../tmp/renderer-tests/', import.meta.url))
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(join(parent, 'video-hover-'))
  const video = join(temporary, 'hover.mp4')
  await promisify(execFile)(createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100', '-t', '12', '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', video,
  ], { windowsHide: true })
  const { result } = await runElectronRendererAudit<{ passed: boolean; seekChecks: { automatic: boolean; paused: boolean; ended: boolean; observationDelayMs: number }[] }>({
    label: 'canvas-node-video-hover-20261029', evidenceDirectory: 'generation-interaction-2026-10-29',
    width: 1000, height: 700, graphics: 'warp', timeoutMs: 60000,
    mediaFixtures: { 'hoodmagic-media://artifact/hover-video': { filePath: video, mimeType: 'video/mp4' } },
    module: `
import '/src/renderer/src/styles/renderer.css';import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CanvasNodeVideoPlayer} from '/src/renderer/src/components/workflow/CanvasNodeVideoPlayer.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const src='hoodmagic-media://artifact/hover-video',notices=[],root=createRoot(document.body.appendChild(document.createElement('main')));window.videoTool={notifyCanvasMediaPlayback:async request=>notices.push(request),onCanvasMediaPlayback:()=>()=>{}};
const video=id=>document.getElementById(id).querySelector('video'),sleep=ms=>new Promise(r=>setTimeout(r,ms));async function move(x,y,drag=false){await auditBridge().input({type:'mouseMove',x,y,...(drag?{modifiers:['leftButtonDown']}:{})});await paint()}async function enter(id){const r=document.getElementById(id).getBoundingClientRect();await move(r.x+r.width/2,r.y+r.height/2)}async function leave(){await move(900,600)}
const seekChecks=[];async function seekHeld(automatic){const v=video('one'),range=document.querySelector('#one [data-canvas-video-control=seek]'),r=range.getBoundingClientRect(),y=r.y+r.height/2;await move(r.x+r.width*.15,y);await auditBridge().input({type:'mouseDown',x:r.x+r.width*.15,y,button:'left'});await auditBridge().input({type:'mouseMove',x:r.x+r.width*.35,y,modifiers:['leftButtonDown']});await sleep(80);const state={automatic,paused:v.paused,ended:v.ended,currentTime:v.currentTime,duration:v.duration,mouseButtonHeld:true,observationDelayMs:80,intendedTimelineFraction:.35};seekChecks.push(state);check(!state.ended&&state.duration===12,'seek observation precedes natural ending');check(state.paused===automatic,'native held seek stops automatic hover and preserves explicit manual playback');await auditBridge().input({type:'mouseUp',x:r.x+r.width*.35,y,button:'left'});await paint();return state}
runRendererAudit(async()=>{
// Establish the actual pointer outside both future node bounds before mounting.
await leave();
flushSync(()=>root.render(h('div',{className:'canvas-workbench',style:{display:'block',padding:40,width:'100vw',height:'100vh'}},...['one','two'].map((id,i)=>h('div',{id,className:'react-flow__node',style:{position:'absolute',left:40+i*380,top:80,width:320,height:180}},h(CanvasNodeVideoPlayer,{src,label:id,language:'en'}))),h('audio',{id:'manual-audio',controls:true,src,style:{position:'absolute',top:400,left:40}}))));
await wait(()=>[...document.querySelectorAll('video')].every(v=>v.readyState>=2),'real video decoded');check(video('one').muted&&video('two').muted&&video('one').paused,'initial actual mute and pause');
const audio=document.getElementById('manual-audio');await audio.play();await wait(()=>audio.currentTime>0,'manual audio advances');await leave();await enter('one');await wait(()=>!video('one').paused&&video('one').currentTime>.1,'hover actual decoding');check(!audio.paused&&!notices.some(n=>n.playing),'silent hover does not acquire audible playback ownership');await leave();const stopped=video('one').currentTime;await sleep(150);check(video('one').paused&&Math.abs(video('one').currentTime-stopped)<.1,'leave pauses and preserves progress');
await enter('one');await wait(()=>!video('one').paused,'reentry starts');const play=document.querySelector('#one [data-canvas-video-control=play-pause]');play.focus();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Tab'});await paint();check(document.activeElement.matches('.canvas-node-video-player__button'),'native keyboard focus reaches video mute');check(getComputedStyle(document.activeElement).backgroundColor==='rgba(0, 0, 0, 0)','actual Canvas player focus has no preselection block');play.focus();check(getComputedStyle(play).backgroundColor==='rgba(0, 0, 0, 0)','playback keyboard focus stays transparent');for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Enter'});await paint();check(video('one').paused,'manual pause');await move(210,160);await sleep(150);check(video('one').paused,'manual pause respected through same hover');await leave();await enter('one');await wait(()=>!video('one').paused,'new hover resumes');
await seekHeld(true);const automaticSeekTime=video('one').currentTime;await move(210,160);await sleep(180);check(video('one').paused&&Math.abs(video('one').currentTime-automaticSeekTime)<.05,'releasing seek stays paused in the same hover');const seek=document.querySelector('#one [data-canvas-video-control=seek]');seek.focus();const beforeKey=video('one').currentTime;for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Right'});await paint();check(video('one').paused&&video('one').currentTime>beforeKey,'keyboard seek retains paused state and moves the native decoder');play.focus();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Enter'});await wait(()=>!video('one').paused,'manual keyboard play after stopped hover');await seekHeld(false);const manualSeekTime=video('one').currentTime;await sleep(180);check(!video('one').paused&&video('one').currentTime>manualSeekTime,'manual playback continues after seeking');play.focus();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Enter'});await paint();check(video('one').paused,'manual pause still works after seek');await leave();await enter('one');await wait(()=>!video('one').paused,'next hover resumes after seek interruption');await enter('two');await wait(()=>video('one').paused&&!video('two').paused,'one hovered preview');
await leave();await auditBridge().input({type:'mouseDown',x:900,y:600,button:'left'});await move(180,160,true);check(video('one').paused,'drag across node does not autoplay');await auditBridge().input({type:'mouseUp',x:180,y:160,button:'left'});await leave();
let release;const original=video('one'),nativePlay=original.play.bind(original);original.play=()=>new Promise(resolve=>{release=()=>nativePlay().then(resolve)});await enter('one');await wait(()=>release,'pending hover play');await enter('two');await release();await paint();check(original.paused&&!video('two').paused,'late play does not resume departed node');delete original.play;
await leave();let firstRelease,calls=0;original.play=()=>++calls===1?new Promise(resolve=>{firstRelease=()=>nativePlay().then(resolve)}):nativePlay();await enter('one');await wait(()=>firstRelease,'first hover waits');await leave();await enter('one');await wait(()=>!original.paused&&calls===2,'new hover starts before old promise settles');await firstRelease();await paint();check(!original.paused,'old play completion preserves newer valid hover');delete original.play;await enter('two');
document.getElementById('two').style.top='1200px';await wait(()=>video('two').paused,'viewport exit pauses');check(!audio.paused,'manual audio continues');await auditBridge().capture('silent-hover-manual-audio');audio.pause();root.unmount();return{passed:true,seekChecks};
});`,
  })
  expect(result.passed).toBe(true)
  expect(result.seekChecks).toEqual([
    expect.objectContaining({ automatic: true, paused: true, ended: false, observationDelayMs: 80 }),
    expect.objectContaining({ automatic: false, paused: false, ended: false, observationDelayMs: 80 }),
  ])
}, 80000)
