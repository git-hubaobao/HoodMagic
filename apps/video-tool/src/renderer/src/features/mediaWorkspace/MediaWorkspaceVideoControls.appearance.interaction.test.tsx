import { execFile } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps every shared inline and complete-preview transport transparent with native pointer and keyboard input', async () => {
  const parent = fileURLToPath(new URL('../../../../../../../tmp/renderer-tests/', import.meta.url))
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(join(parent, 'media-transport-appearance-'))
  const video = join(temporary, 'transport.mp4')
  await promisify(execFile)(createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24',
    '-t', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video,
  ], { windowsHide: true })
  const audit = await runElectronRendererAudit<{ states: unknown[]; functions: Record<string, boolean> }>({
    label: 'media-shared-transport-appearance-20261029', evidenceDirectory: 'generation-interaction-2026-10-29',
    width: 1280, height: 760, graphics: 'warp', timeoutMs: 90_000,
    mediaFixtures: { 'hoodmagic-media://artifact/transport-appearance': { filePath: video, mimeType: 'video/mp4' } },
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {InlineChatVideoPlayer} from '/src/renderer/src/components/generation/InlineChatVideoPlayer.tsx';
import {MediaViewerContent} from '/src/renderer/src/components/generation/MediaViewerContent.tsx';
import {MediaWorkspaceAppVideoControls} from '/src/renderer/src/features/mediaWorkspace/MediaWorkspaceVideoControls.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const src='hoodmagic-media://artifact/transport-appearance',states=[],functions={};let previews=0;
window.videoTool={};
const root=createRoot(document.body.appendChild(document.createElement('main')));
flushSync(()=>root.render(h('div',{style:{display:'flex',gap:24,padding:20}},
 h('section',{id:'inline',className:'generation-message-entry', 'data-compact-message':true,style:{width:450}},h('h2',null,'Inline video'),h(InlineChatVideoPlayer,{taskId:'appearance-inline',src,language:'en',dimensions:{width:320,height:180},availableWidth:420,onOpenPreview:()=>{previews++}})),
 h('section',{id:'complete',style:{width:700,height:520}},h(MediaWorkspaceAppVideoControls.Provider,{value:true},h(MediaViewerContent,{item:{kind:'video',src,alt:'Complete video'},language:'en',onClose:()=>{throw Error('Appearance audit must not close the preview')}})))
)));
const input=value=>auditBridge().input(value);async function move(x,y){await input({type:'mouseMove',x,y});await paint()}
async function key(keyCode,modifiers){for(const type of ['keyDown','keyUp'])await input({type,keyCode,...(modifiers?{modifiers}:{})});await paint()}
async function click(button){const r=button.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;await move(x,y);await input({type:'mouseDown',x,y,button:'left'});await input({type:'mouseUp',x,y,button:'left'});await paint()}
function snapshot(button,theme,entry,index,state){const s=getComputedStyle(button),r=button.getBoundingClientRect(),svg=button.querySelector('svg');const value={theme,entry,index,state,background:s.backgroundColor,backgroundImage:s.backgroundImage,color:s.color,boxShadow:s.boxShadow,textDecoration:s.textDecorationLine,strokeWidth:svg?getComputedStyle(svg).strokeWidth:null,width:r.width,height:r.height,hover:button.matches(':hover'),active:button.matches(':active'),focus:button===document.activeElement,focusVisible:button.matches(':focus-visible')};states.push(value);check(value.width>=32&&value.height>=32,entry+' transport retains hit size');check(value.background==='rgba(0, 0, 0, 0)'&&value.backgroundImage==='none',theme+' '+entry+' '+index+' '+state+' transparent: '+JSON.stringify(value));if(state==='hover')check(value.hover,'native hover reached button');if(state==='pressed')check(value.active,'native pressed state reached button');if(state==='focus'){check(value.focus&&value.focusVisible,'native keyboard focus reached button');check(Number.parseFloat(value.strokeWidth)>=2.5||value.textDecoration.includes('underline'),'visible keyboard focus is retained')}return value}
async function appearance(button,theme,entry,index){button.blur();await move(25,690);snapshot(button,theme,entry,index,'default');const r=button.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;await move(x,y);snapshot(button,theme,entry,index,'hover');await input({type:'mouseDown',x,y,button:'left'});await paint();snapshot(button,theme,entry,index,'pressed');const heading=document.querySelector(entry==='complete'?'#complete .media-preview__heading strong':'#inline h2'),safe=heading.getBoundingClientRect(),sx=safe.x+Math.min(12,safe.width/2),sy=safe.y+safe.height/2;await move(sx,sy);await input({type:'mouseUp',x:sx,y:sy,button:'left'});button.focus();await key('Tab');await key('Tab',['shift']);snapshot(button,theme,entry,index,'focus')}
runRendererAudit(async()=>{
 await wait(()=>[...document.querySelectorAll('video')].every(v=>v.readyState>=2&&v.videoWidth===320&&v.duration===12),'both real production players decode the local original');
 for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await paint();for(const entry of ['inline','complete']){const buttons=[...document.querySelectorAll('#'+entry+' .chat-inline-video__controls .chat-inline-video__button')];check(buttons.length===3,entry+' retains all three transport buttons');for(const [index,button]of buttons.entries())await appearance(button,theme,entry,index)}await auditBridge().capture(theme+'-shared-transport');}
 for(const entry of ['inline','complete']){const container=document.getElementById(entry),v=container.querySelector('video'),play=container.querySelector('.chat-inline-video__controls .chat-inline-video__button');await click(play);await wait(()=>!v.paused&&v.currentTime>.05,entry+' native play advances decoded frames');await click(play);await wait(()=>v.paused,entry+' native pause');const range=container.querySelector('.chat-inline-video__progress');range.focus();await key('Home');await key('Right');check(v.paused&&v.currentTime>0&&v.currentTime<1,entry+' keyboard seek keeps decoder paused');functions[entry+'PlaybackAndSeek']=true;}
 const complete=document.getElementById('complete'),completeVideo=complete.querySelector('video'),mute=complete.querySelectorAll('.chat-inline-video__controls .chat-inline-video__button')[2],before=completeVideo.muted;await click(mute);check(completeVideo.muted!==before,'complete preview native mute changes actual decoder');await click(mute);check(completeVideo.muted===before,'complete preview mute restores');functions.completeMute=true;
 const level=complete.querySelector('[aria-label="Video volume"],[aria-label="视频音量"]')
 check(level,'full preview volume slider')
 level.focus();await key('Home');await key('Right');await wait(()=>Math.abs(completeVideo.volume-.01)<.001,'keyboard volume reaches decoder')
 await key('Home');await click(mute);check(!completeVideo.muted&&Math.abs(completeVideo.volume-.01)<.001,'unmute restores previous nonzero volume')
 const inline=document.getElementById('inline'),volume=inline.querySelectorAll('.chat-inline-video__controls .chat-inline-video__button')[2];await click(volume);await wait(()=>document.querySelector('.chat-inline-video__volume'),'inline volume popover');const volumeMute=document.querySelector('.chat-inline-video__volume button'),inlineVideo=inline.querySelector('video'),inlineBefore=inlineVideo.muted;await click(volumeMute);check(inlineVideo.muted!==inlineBefore,'inline volume popover changes actual mute');await click(volumeMute);check(inlineVideo.muted===inlineBefore,'inline mute restores');await key('Escape');functions.inlineVolume=true;await click(inline.querySelector('.chat-inline-video__preview'));check(previews===1,'inline preview retains independent action');functions.inlinePreview=true;
 root.unmount();return{states,functions,classification:'Production components in real Electron with native mouse/key input, local MP4 and no provider calls'};
});`,
  })
  expect(audit.result.states).toHaveLength(48)
  expect(audit.result.functions).toEqual({ inlinePlaybackAndSeek: true, completePlaybackAndSeek: true, completeMute: true, inlineVolume: true, inlinePreview: true })
}, 110_000)
