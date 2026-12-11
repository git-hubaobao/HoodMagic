import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const require = createRequire(import.meta.url)
const moduleSource = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {AssociatedAudioVideoPanel} from '/src/renderer/src/components/generation/AssociatedAudioVideoPanel.tsx';
import {assertAudit as check,nextPaint,waitForAudit,runRendererAudit,auditBridge,setAuditValue} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/chatAudio/chatAudio.css';
import '/src/renderer/src/features/chatAudio/chatAudioCompact.css';
const host=document.createElement('div'); document.body.append(host);
host.style.cssText='display:flex;gap:24px;padding:24px;align-items:flex-start';
const root=createRoot(host),calls=[],measurements=[];
const target={workflowId:'workflow',nodeId:'audio-node',runId:'audio-run',parentArtifactId:'primary-audio',associatedArtifactId:'companion-video'};
const artifact={id:'primary-audio',mediaKind:'audio',workflowId:'workflow',nodeId:'audio-node',runId:'audio-run',associatedArtifacts:[{id:'companion-video',version:1,mediaKind:'video',role:'soundtrack_video',parentArtifactId:'primary-audio',workflowId:'workflow',nodeId:'audio-node',runId:'audio-run',availability:'available',metadata:{},contentIdentity:'sha256:fixture',locator:{kind:'controlled_local',url:'hoodmagic-media://artifact/companion-video'}}]};
let completeExport;
const api={
 exportAssociatedAudioVideo:value=>{calls.push(['export',value]);return new Promise(resolve=>{completeExport=resolve})},
 revealAssociatedAudioVideo:async value=>{calls.push(['reveal',value]);return{}},
 saveAssociatedAudioVideoToLibrary:async value=>{calls.push(['library',value]);return{}},
};
const probe=document.createElement('span');document.body.append(probe);
function colorToken(name){probe.style.color='var('+name+')';return getComputedStyle(probe).color}
async function nativeClick(element){
 const r=element.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
 check(element===document.elementFromPoint(x,y)||element.contains(document.elementFromPoint(x,y)),'Native target occluded');
 await auditBridge().input({type:'mouseMove',x,y});await auditBridge().input({type:'mouseDown',x,y,button:'left'});await auditBridge().input({type:'mouseUp',x,y,button:'left'});await nextPaint();
}
async function previousTab(){
 await auditBridge().input({type:'keyDown',keyCode:'Tab',modifiers:['shift']});
 await auditBridge().input({type:'keyUp',keyCode:'Tab',modifiers:['shift']});await nextPaint();
}
async function neutralPointer(){
 document.activeElement?.blur();await auditBridge().input({type:'mouseMove',x:1050,y:700});await nextPaint();
}
runRendererAudit(async()=>{
 for(const theme of ['dark','light'])for(const language of ['en','zh'])for(const surface of ['canvas','chat'])for(const width of [240,520]){
  document.documentElement.dataset.theme=theme;
  const render=value=>flushSync(()=>root.render(h('section',{className:surface==='canvas'?'canvas-workbench':'chat-audio-workspace',style:{width,minWidth:0,flex:'0 0 '+width+'px'}},h('article',{className:surface==='chat'?'generation-message-entry chat-audio-message':undefined},h(AssociatedAudioVideoPanel,{artifact:value,language,api})))));
  render(artifact);
  const neighbor=document.createElement('button');neighbor.textContent='Adjacent node';let adjacent=0;neighbor.onclick=()=>adjacent++;host.append(neighbor);
  await nextPaint();await nativeClick(host.querySelector('summary'));await neutralPointer();
  const video=await waitForAudit(()=>host.querySelector('video'),'companion video');
  await waitForAudit(()=>video.readyState>=2&&video.videoWidth===1280,'decoded 1280px companion');
  const panel=host.querySelector('.associated-audio-video'),p=panel.getBoundingClientRect(),v=video.getBoundingClientRect();
  check(Math.abs(host.firstElementChild.getBoundingClientRect().width-width)<=1,'Audit fixture must retain the requested host width');
  check(v.width<=width+1&&v.right<=p.right+1&&v.height<=181,'Companion escaped panel: '+JSON.stringify({surface,width,theme,language,panelWidth:p.width,videoWidth:v.width,videoHeight:v.height}));
  for(const el of panel.querySelectorAll('input,button')){const b=el.getBoundingClientRect();check(b.left>=p.left-1&&b.right<=p.right+1,'Action escaped panel');}
  const buttons=[...panel.querySelectorAll('button')], [exportButton,revealButton,saveButton]=buttons;
  check(buttons.length===3,'Companion actions changed');
  for(const button of buttons){
   const s=getComputedStyle(button),b=button.getBoundingClientRect();
   check(button.classList.contains('ghost-button'),'Companion must reuse shared ghost actions');
   check(s.backgroundColor==='rgba(0, 0, 0, 0)'&&s.color===colorToken('--text-secondary'),'Default action must remain neutral and transparent');
   check(s.borderTopWidth==='0px'&&s.boxShadow==='none'&&s.outlineStyle==='none','Companion action must be borderless');
   check(b.height>=32&&s.fontSize==='13px'&&s.lineHeight==='20px'&&s.borderRadius==='6px','Compact action geometry changed');
  }
  const neutral=getComputedStyle(exportButton).color,r=exportButton.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);
  await auditBridge().input({type:'mouseMove',x,y});
  await waitForAudit(()=>getComputedStyle(exportButton).backgroundColor===colorToken('--surface-hover'),'shared hover surface');
  await auditBridge().input({type:'mouseDown',x,y,button:'left'});
  await waitForAudit(()=>getComputedStyle(exportButton).backgroundColor===colorToken('--surface-pressed'),'shared pressed surface');
  await auditBridge().input({type:'mouseMove',x:1050,y:700});
  await auditBridge().input({type:'mouseUp',x:1050,y:700,button:'left'});
  const input=panel.querySelector('input');input.focus();await previousTab();await previousTab();
  check(document.activeElement===exportButton&&exportButton.matches(':focus-visible'),'Keyboard must reach the export action');
  await waitForAudit(()=>getComputedStyle(exportButton).backgroundColor===colorToken('--focus-bg')&&getComputedStyle(exportButton).color===colorToken('--focus-fg'),'shared keyboard focus');
  const before=calls.length,shape=exportButton.getBoundingClientRect();await nativeClick(exportButton);
  await waitForAudit(()=>calls.length===before+1&&buttons.every(button=>button.disabled),'pending export disables companion actions');
  check(JSON.stringify(calls.at(-1)[1])===JSON.stringify(target),'Export must target associated identity, not primary audio');
  const pendingShape=exportButton.getBoundingClientRect();
  check(shape.width===pendingShape.width&&shape.height===pendingShape.height,'Pending actions must retain their size');
  await waitForAudit(()=>buttons.every(button=>getComputedStyle(button).color===colorToken('--state-disabled-text')),'shared disabled tones');
  for(const button of buttons){button.click();check(getComputedStyle(button).color===colorToken('--state-disabled-text')&&getComputedStyle(button).opacity==='1','Disabled actions must retain readable shared styling: '+JSON.stringify({label:button.textContent,color:getComputedStyle(button).color,opacity:getComputedStyle(button).opacity,focusVisible:button.matches(':focus-visible')}));}
  check(calls.length===before+1,'Pending action must not run twice or allow another action');
  completeExport({});await waitForAudit(()=>buttons.every(button=>!button.disabled),'finished export enables companion actions');
  await nativeClick(revealButton);await waitForAudit(()=>calls.length===before+2&&!revealButton.disabled,'native reveal handler');
  check(JSON.stringify(calls.at(-1)[1])===JSON.stringify(target),'Reveal must retain the complete associated identity');
  const title=input.value;await setAuditValue(input,' ');
  check(saveButton.disabled&&!exportButton.disabled&&!revealButton.disabled,'Only library save depends on a nonempty title');
  await setAuditValue(input,title);await nativeClick(saveButton);await waitForAudit(()=>calls.length===before+3&&!saveButton.disabled,'native library handler');
  const saved=calls.at(-1)[1];
  check(Object.entries(target).every(([key,value])=>saved[key]===value)&&saved.title===title&&saved.folderId===null&&typeof saved.operationId==='string','Library save must retain the associated identity and operation ID');
  await nativeClick(neighbor);check(adjacent===1,'Adjacent node was occluded');
  video.muted=true;await video.play();await waitForAudit(()=>video.currentTime>0,'companion playback');video.pause();
  await neutralPointer();await auditBridge().capture(surface+'-'+width+'-'+theme+'-'+language);
  render({...artifact,associatedArtifacts:artifact.associatedArtifacts.map(item=>({...item,availability:'unavailable'}))});await nextPaint();
  check([...panel.querySelectorAll('button')].every(button=>button.disabled),'Missing companion must keep every action disabled');
  for(const button of panel.querySelectorAll('button'))button.click();
  check(calls.length===before+3,'Missing companion must not invoke any API');
  measurements.push({surface,width,theme,language,videoWidth:v.width,videoHeight:v.height,neutralColor:neutral,associatedArtifactId:saved.associatedArtifactId,states:['default','hover','pressed','keyboard-focus','pending','disabled']});
  neighbor.remove();flushSync(()=>root.render(null));
 }
 root.unmount();probe.remove();return {measurements};
});
`

it('keeps companion controls themed, bounded, and bound to the selected video in Chat and Canvas', async () => {
  const parent = join(appRoot, '../../tmp/renderer-tests')
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(join(parent, 'associated-layout-media-'))
  try {
    const video = join(temporary, 'video.mp4')
    const encoded = spawnSync(require.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=5', '-pix_fmt', 'yuv420p', '-n', video], { windowsHide: true, timeout: 30000 })
    expect(encoded.status, encoded.stderr?.toString()).toBe(0)
    const audit = await runElectronRendererAudit<{measurements: {associatedArtifactId: string}[]}>({
      label: 'associated-audio-video-layout', module: moduleSource, graphics: 'warp',
      width: 1100, height: 760, timeoutMs: 90000,
      mediaFixtures: { 'hoodmagic-media://artifact/companion-video': {filePath: video, mimeType: 'video/mp4'} },
    })
    expect(audit.result.measurements).toHaveLength(16)
    expect(audit.result.measurements.every(row => row.associatedArtifactId === 'companion-video')).toBe(true)
  } finally { await rm(temporary, {recursive: true, force: true}) }
}, 120000)
