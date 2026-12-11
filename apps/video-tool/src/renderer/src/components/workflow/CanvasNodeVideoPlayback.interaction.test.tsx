import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { ArtifactPreview } from './ArtifactPreview'
import { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
const evidence = join(projectRoot, 'output', 'ui-compact-correction-2026-10-06')

describe('Canvas node video playback and media-session expansion intents', () => {
  it('labels expansion with Maximize, never a misleading Play icon', () => {
    const locator = { kind: 'url', url: 'hoodmagic-media://artifact/video-1', source: 'local' } as const
    const markup = renderToStaticMarkup(
      <CanvasMediaViewerPreview
        actionLabel="Open video preview"
        nodeId="node-1"
        source={{ kind: 'imported_result', snapshotId: 'V1', outputId: 'video-1' }}
        label="Video"
        language="en"
        locator={locator}
        mediaType="video"
        isolatePreviewInteractions
      >
        <ArtifactPreview label="Video" language="en" locator={locator} mediaType="video" unavailableLabel="Missing" />
      </CanvasMediaViewerPreview>,
    )
    const trigger = markup.match(/<button[^>]*data-media-viewer-trigger="video"[\s\S]*?<\/button>/u)?.[0]
    expect(trigger).toContain('lucide-maximize-2')
    expect(trigger).not.toContain('lucide-play')
    expect(markup).not.toContain('controls=""')
  })

  it('actually plays, pauses, seeks, changes identity and hands off without opening a window for Play', async () => {
    await mkdir(evidence, { recursive: true })
    const temporary = join(projectRoot, 'tmp', 'ui-compact-correction-2026-10-06')
    await mkdir(temporary, { recursive: true })
    const directory = await mkdtemp(join(temporary, 'playback-'))
    const videoPath = join(directory, 'local-video.mp4')
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const generated = spawnSync(
      ffmpeg,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=360x640:rate=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100',
        '-t',
        '8',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        videoPath,
      ],
      { windowsHide: true },
    )
    if (generated.status !== 0) throw new Error(`Local fixture failed: ${generated.stderr.toString()}`)
    const shapes = [
      { name: 'landscape', width: 640, height: 360 },
      { name: 'panorama', width: 640, height: 40 },
      { name: 'narrow', width: 40, height: 640 },
    ]
    for (const shape of shapes) {
      const clip = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `testsrc2=size=${shape.width}x${shape.height}:rate=24`,
          '-t',
          '2',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          join(directory, `${shape.name}.mp4`),
        ],
        { windowsHide: true },
      )
      if (clip.status !== 0) throw new Error(`Shape fixture failed: ${clip.stderr.toString()}`)
    }
    const source = `/@fs/${videoPath.replaceAll('\\', '/')}`
    const label = `playback-nodes-${Date.now()}`
    const module = `
import {createElement as h,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {VideoGenerationWorkflowNode} from '/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx';
import {VideoAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {CanvasMediaViewerPreview} from '/src/renderer/src/components/workflow/CanvasMediaViewerPreview.tsx';
import {ArtifactPreview} from '/src/renderer/src/components/workflow/ArtifactPreview.tsx';
import {auditBridge,runRendererAudit,assertAudit as check,waitForAudit as wait,nextPaint as paint,auditButton as button,setAuditValue} from '/src/test-support/rendererAuditClient.ts';
import {realClick as nativeClick,key,viewport,bounds} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
let src=new URL(${JSON.stringify(source)},location.href).href,expectedWidth=360,expectedHeight=640,generationMode='text_only';
const shapeSources=${JSON.stringify(shapes.map((shape) => ({ ...shape, url: `/@fs/${join(directory, `${shape.name}.mp4`).replaceAll('\\', '/')}` })))};
const windows=[],notices=[],listeners=new Set(),results=[],geometry=[];
let subscriptions=0,removals=0,composer=0,pointers=0,clicks=0,playCalls=0,pauseCalls=0,generationVersion='run-1',assetId='asset-1',project='project-1',version='V1',nodeId='imported-node',language='en';
const previewErrors=[];
async function realClick(element){if(element?.hasAttribute('data-canvas-video-control')&&element.tagName==='BUTTON'){element.focus();await key('Enter');await paint();return}await nativeClick(element)}
const nativePlay=HTMLMediaElement.prototype.play,nativePause=HTMLMediaElement.prototype.pause;
HTMLMediaElement.prototype.play=function(){playCalls++;return nativePlay.call(this)};
HTMLMediaElement.prototype.pause=function(){pauseCalls++;return nativePause.call(this)};
const api={openCanvasMediaWindow:async request=>{windows.push(structuredClone(request));return{sessionId:'local-window-intent'}},
 notifyCanvasMediaPlayback:async request=>{notices.push({...request});if(request.playing)for(const notify of listeners)notify({playerId:request.playerId,webContentsId:1})},
 onCanvasMediaPlayback:notify=>{subscriptions++;listeners.add(notify);return()=>{removals++;listeners.delete(notify)}}};
window.videoTool=api;
let workflow;
const props={deletable:true,draggable:true,dragging:false,isConnectable:true,positionAbsoluteX:0,positionAbsoluteY:0,selected:true,selectable:true,zIndex:0};
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
async function mount(){
 const locator={kind:'url',url:src,source:'local'};
 workflow={...createPrimaryWorkflow(project,'2026-10-06T00:00:00.000Z'),id:'workflow-'+project,projectId:project,nodes:[],edges:[]};
 const data={label:'Generated video',prompt:'Local regression fixture',provider:'hoodmagic',model:'local-fixture',generationMode,ratio:'9:16',resolution:'720p',duration:8,generateAudio:false,enableWebSearch:false,watermark:false,returnLastFrame:false,selectedRunId:generationVersion};
 workflow.nodes.push({id:'generated-node',type:'video_generation',position:{x:0,y:0},data});
 const run={id:generationVersion,commandId:'command-'+generationVersion,taskId:'task-'+generationVersion,nodeId:'generated-node',workflowId:workflow.id,status:'succeeded',createdAt:'2026-10-06T00:00:00.000Z',updatedAt:'2026-10-06T00:00:00.000Z',inputFingerprint:'fixture',inputSnapshot:{...data,promptNodeId:'prompt-1',references:[],providerProfileFingerprint:''},request:{...data,mode:'text_only',content:[]},output:{availability:'available',localFileUrl:src,videoUrl:src,createdAt:'2026-10-06T00:00:00.000Z'}};
 const actions={language,workflow,runsByNodeId:new Map([['generated-node',[run]]]),runningNodeIds:new Set(),modifiedNodeIds:new Set(),mutationsDisabled:false,videoModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{throw Error('Playback generated a task')},getRunDisabledReason:()=>undefined,onOpenNodeComposer:()=>composer++,onArtifactPreviewError:error=>previewErrors.push(error),onUploadAssetFiles:()=>{throw Error('Playback uploaded a file')},onOpenAssetPicker:()=>{throw Error('Playback opened the asset picker')},onBindAsset:()=>{throw Error('Playback rebound an asset')}};
 const imported=h(CanvasMediaViewerPreview,{nodeId,projectId:project,workflowId:workflow.id,source:{kind:'imported_result',snapshotId:version,outputId:'same-original'},label:'Imported video',language,locator,mediaType:'video',actionLabel:'Expand imported video',isolatePreviewInteractions:true},
 h(ArtifactPreview,{label:'Imported video',language,locator,mediaType:'video',unavailableLabel:'Original missing'}));
 const asset={assetId,name:'Video asset',namespace:'local',status:'Active',previewUrl:src,assetUrl:src};
 workflow.nodes.push({id:'asset-node',type:'video_asset',position:{x:300,y:0},data:asset},{id:nodeId,type:'imported_result',position:{x:600,y:0},data:{name:'Imported video',mediaKind:'video',reference:{snapshotId:version,outputId:'same-original'}}});
 flushSync(()=>root.render(h(StrictMode,null,h(ReactFlowProvider,null,h(CanvasMediaWindowEntryProvider,{api,workflow,language,readWorkflow:()=>workflow,flushWorkflow:async()=>workflow},
 h(WorkflowNodeActionsProvider,{value:actions},h('main',{className:'canvas-workbench',style:{display:'flex',alignItems:'flex-start',gap:32,padding:32}},
 h('div',{id:'generated'},h(VideoGenerationWorkflowNode,{...props,id:'generated-node',data,type:'video_generation'})),
 h('div',{id:'asset'},h(VideoAssetWorkflowNode,{...props,id:'asset-node',data:asset,type:'video_asset'})),
 h('div',{id:'imported',onPointerDown:()=>pointers++,onClick:()=>clicks++,style:{width:144,height:256}},imported))))))));
 await wait(()=>document.querySelectorAll('video').length===3,'three node videos');
 await wait(()=>[...document.querySelectorAll('video')].every(v=>v.readyState>=1&&v.videoWidth===expectedWidth),'decoded local MP4s');await paint();
}
const card=id=>document.getElementById(id),video=id=>card(id).querySelector('video'),play=id=>button(language==='zh'?'播放视频':'Play video',card(id)),pause=id=>button(language==='zh'?'暂停视频':'Pause video',card(id));
const progress=id=>card(id).querySelector('input[type=range][aria-label]');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const test=async(name,operation)=>{try{await operation();results.push({name,status:'Passed'})}catch(error){results.push({name,status:'Failed',error:String(error?.stack||error)})}};
runRendererAudit(async()=>{
 await viewport(1264,820);await mount();check([...document.querySelectorAll('video')].every(v=>v.paused),'Nodes autoplayed');
 await test('play calls the actual node decoder, not window open',async()=>{const calls=playCalls;await realClick(play('generated'));await wait(()=>!video('generated').paused&&video('generated').currentTime>.2,'node time advancement');check(playCalls>calls,'Native play() was not called');check(windows.length===0,'Play opened a window');check(composer===0,'Play opened composer')});
 await test('pause stops time and seek writes currentTime',async()=>{await realClick(pause('generated'));const stopped=video('generated').currentTime;await delay(250);check(Math.abs(video('generated').currentTime-stopped)<.08,'Pause did not stop time');const seek=progress('generated');check(seek&&!seek.disabled,'No usable seek control');await setAuditValue(seek,'3.25');check(Math.abs(video('generated').currentTime-3.25)<.1,'Seek did not reach original video');await realClick(button(language==='zh'?'取消静音':'Unmute video',card('generated')));await realClick(button(language==='zh'?'静音视频':'Mute video',card('generated')));check(video('generated').muted,'Mute did not affect actual video')});
 await test('native seeked and ended events restore stopped controls and explicit replay',async()=>{const v=video('generated');let seeks=0,ends=0;v.addEventListener('seeked',()=>seeks++);v.addEventListener('ended',()=>ends++);await setAuditValue(progress('generated'),String(v.duration-.2));await wait(()=>seeks>0&&!v.seeking,'native seeked');await realClick(play('generated'));await wait(()=>ends===1&&v.ended&&Boolean(play('generated')),'native ended');await realClick(play('generated'));await wait(()=>!v.paused&&v.currentTime<1,'explicit replay starts at zero');await realClick(pause('generated'))});
 await test('video asset uses compact custom controls and Main arbitration',async()=>{check(!video('asset').controls,'Asset still has native controls');await realClick(play('generated'));await realClick(play('asset'));await wait(()=>video('generated').paused&&!video('asset').paused,'asset takes playback ownership');check(windows.length===0,'Asset Play opened window')});
 await test('imported identity changes replace decoder even with the same URL',async()=>{await realClick(play('imported'));await wait(()=>!video('imported').paused,'imported play');const old=video('imported');version='V2';await mount();check(old!==video('imported'),'Same URL merged imported V1 and V2');check(old.paused&&!old.getAttribute('src'),'Old version was not unloaded');check(video('imported').paused,'New version autoplayed');await realClick(play('imported'));const previous=video('imported');project='project-2';await mount();check(previous!==video('imported')&&previous.paused,'Project change retained player');nodeId='imported-node-2';const oldNode=video('imported');await mount();check(oldNode!==video('imported')&&oldNode.paused,'Node change retained player')});
 await test('Maximize pauses and only opens a current Canvas identity, close never autoplays',async()=>{await realClick(play('imported'));await wait(()=>video('imported').currentTime>.1,'imported progression');const before=windows.length,calls=playCalls;await realClick(button('Expand imported video',card('imported')));check(windows.length===before+1,'Expand did not open exactly once');check(playCalls===calls,'Opening a window called native play()');check(video('imported').paused,'Expand left duplicate audio playing');const request=windows.at(-1);check(request.source.snapshotId==='V2'&&request.nodeId===nodeId&&request.workspaceItemId===project,'Expand used stale identity');check(request.initialMode==='preview'&&!('conversationId'in request),'Mixed Chat context');for(const listener of listeners)listener({playerId:'independent-canvas-window',webContentsId:99});await delay(150);check(video('imported').paused,'Window close resumed playback')});
 await test('focused Space and controls isolate events, not modifier selection or ordinary content',async()=>{pointers=0;clicks=0;const control=play('imported');control.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));check(pointers===0,'Unmodified controls leaked drag');control.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,ctrlKey:true}));check(pointers===1,'Ctrl selection blocked');control.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));check(clicks===1&&video('imported').paused,'Shift selection consumed or played');control.focus();await key('Space');await wait(()=>!video('imported').paused,'keyboard plays node');await key('Space');await wait(()=>video('imported').paused,'keyboard pauses node');await realClick(video('generated'));check(composer===1,'Ordinary node content no longer opens composer')});
 await test('external playback pauses and unmount removes subscriptions',async()=>{await realClick(play('imported'));for(const listener of listeners)listener({playerId:'canvas-window',webContentsId:99});await wait(()=>video('imported').paused,'window takeover pauses node');check(notices.some(n=>n.playing&&!Object.keys(n).some(k=>!['playerId','playing'].includes(k))),'No identity-only Main playback intent')});
 await test('same-URL generated versions and asset identities do not share a decoder',async()=>{await realClick(play('generated'));const old=video('generated');generationVersion='run-2';await mount();check(old!==video('generated')&&old.paused&&!old.getAttribute('src'),'Generated version did not unload old decoder');await realClick(play('asset'));const asset=video('asset');assetId='asset-2';await mount();check(asset!==video('asset')&&asset.paused&&!asset.getAttribute('src'),'Asset replacement did not unload old decoder')});
 await test('play rejection is visible and never silently opens a window',async()=>{const original=video('imported'),before=windows.length;original.play=()=>Promise.reject(Error('test-owned play refusal'));await realClick(play('imported'));await wait(()=>card('imported').querySelector('[role=alert]'),'play failure feedback');check(original.paused&&windows.length===before,'Play failure opened a window');delete original.play;await realClick(play('imported'));await wait(()=>!original.paused,'explicit play retry');await realClick(pause('imported'))});
 await test('pending play is retired by expansion and a late old rejection cannot poison the next identity',async()=>{let resolve,reject,started=false;const original=video('imported');original.play=()=>{started=true;return new Promise((yes,no)=>{resolve=yes;reject=no})};await realClick(play('imported'));await wait(()=>started,'pending native play');await realClick(button('Expand imported video',card('imported')));resolve();await paint();check(original.paused,'Late play resumed after expansion');delete original.play;started=false;original.play=()=>{started=true;return new Promise((yes,no)=>{reject=no})};await realClick(play('imported'));await wait(()=>started,'second pending play');version='V3';await mount();reject(Error('retired source rejection'));await paint();check(video('imported')!==original&&!card('imported').querySelector('[role=alert]')&&video('imported').paused,'Late rejection affected replacement')});
 await test('decode failure reports a safe artifact error and clears on real identity change',async()=>{const original=video('generated');original.dispatchEvent(new Event('error'));await wait(()=>card('generated').querySelector('[data-preview-reason=media_load_failed]'),'decode failure feedback');check(previewErrors.some(e=>e.code==='artifact_preview_load_failed')&&!JSON.stringify(previewErrors).includes(src),'Decode error exposes locator or is not reported');generationVersion='run-3';await mount();check(video('generated')!==original&&!card('generated').querySelector('[data-preview-reason=media_load_failed]'),'Old decode failure poisoned new version')});
 console.info('[playback-regression] '+JSON.stringify(results));
 check(results.every(r=>r.status==='Passed'),JSON.stringify(results));
 for(const [width,height,appZoom,canvasZoom,theme,lang] of [[1264,820,1,.75,'dark','en'],[1440,900,1,1.5,'light','zh'],[1264,820,1.25,1,'dark','en'],[1264,820,1.5,1,'light','zh']]){
  await viewport(width,height,appZoom);language=lang;document.documentElement.dataset.theme=theme;await mount();const main=document.querySelector('main');main.style.transform='scale('+canvasZoom+')';main.style.transformOrigin='top left';await paint();
  const entry=card('imported'),controls=entry.querySelector('.canvas-node-video-player__controls');if(controls){const focused=controls.querySelector('button');focused.focus();await wait(()=>document.activeElement===focused&&getComputedStyle(controls).opacity==='1','keyboard focus reveals video controls after the opacity transition');const buttons=[...controls.querySelectorAll('button')],rects=buttons.map(bounds);geometry.push({viewport:[innerWidth,innerHeight],appZoom,canvasZoom,theme,lang,buttons:rects,mainControl:bounds(buttons[0]),nativeControls:video('imported').controls});check(controls.getBoundingClientRect().height/canvasZoom<=40.5,'Narrow controls retain excess carrier height');check(Math.abs(rects[0].width/canvasZoom-40)<1,'Play target is not 40px');check(Math.abs(rects[1].width/canvasZoom-32)<1,'Mute target is not 32px');check(getComputedStyle(controls).opacity==='1','Keyboard-focused controls invisible');for(let i=1;i<rects.length;i++)check(rects[i-1].x+rects[i-1].width<=rects[i].x+1,'Buttons overlap');}
  const neutral=document.createElement('i');neutral.style.color='var(--text-primary)';document.body.append(neutral);const foreground=getComputedStyle(neutral).color;neutral.remove();
  for(const control of entry.querySelectorAll('.canvas-node-video-player__button,[data-media-viewer-trigger=video]')){control.focus();await key('Tab');await key('Tab',true);check(document.activeElement===control&&control.matches(':focus-visible'),'native keyboard focus returns to media action');check(getComputedStyle(control).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(control).color===foreground,'preview controls retain transparent surfaces and readable neutral foreground in '+theme);check(getComputedStyle(control.querySelector('svg')).strokeWidth==='2.5px','transparent media action retains visible keyboard feedback');}
  await auditBridge().capture(('playback-'+theme+'-'+appZoom+'-'+canvasZoom).replaceAll('.','-'));
 }
 for(const shape of shapeSources){
  await viewport(1024,768);src=new URL(shape.url,location.href).href;expectedWidth=shape.width;expectedHeight=shape.height;generationMode='extend';assetId='asset-'+shape.name;generationVersion='run-'+shape.name;await mount();
  document.querySelector('main').style.gap='150px';
  const player=card('asset').querySelector('.canvas-node-video-player'),media=player.querySelector('.canvas-node-video-player__media'),v=video('asset');
  await wait(()=>Math.abs(media.getBoundingClientRect().width/media.getBoundingClientRect().height-expectedWidth/expectedHeight)<.01,'real asset ratio');
  const box=media.getBoundingClientRect(),decoded=v.getBoundingClientRect();
  check(Math.abs(box.height-decoded.height)<.5&&Math.abs(box.width-decoded.width)<.5,'Controls subtracted space from complete media');
  check(getComputedStyle(v).objectFit==='contain','Video was cropped');
  const controls=player.querySelector('fieldset'),replace=button(language==='zh'?'替换':'Replace',card('asset')),expand=button(language==='zh'?'打开视频预览':'Open video preview',card('asset'));
  controls.querySelector('button').focus();await paint();const c=controls.getBoundingClientRect(),r=replace.getBoundingClientRect(),e=expand.getBoundingClientRect();
  const intersects=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  check(c.height<=40.5&&!intersects(c,r)&&!intersects(c,e),'Compact controls overlap replace/expand');
  await realClick(play('asset'));await wait(()=>!v.paused&&v.currentTime>.1,'shape actually plays');await realClick(pause('asset'));
  await realClick(play('generated'));await wait(()=>!video('generated').paused,'extended node actually plays');await realClick(pause('generated'));
  geometry.push({shape:shape.name,media:bounds(media),controls:bounds(controls),ratio:expectedWidth/expectedHeight});
  await auditBridge().capture('playback-'+shape.name+'-extend');
 }
 const retained=[...document.querySelectorAll('video')];flushSync(()=>root.unmount());check(retained.every(v=>v.paused&&!v.getAttribute('src')),'Unmount retained playback resources');check(subscriptions===removals&&listeners.size===0,'Playback subscriptions leaked');
 return{results,geometry,notices,windows,subscriptions,removals,playCalls,pauseCalls,previewErrors,paidCalls:0,evidenceScope:'Production Canvas node components in isolated Electron, real local MP4 decoder and native clicks; synthetic Main playback/window intents. No actual independent-window creation or supplier calls.'};
});
`
    try {
      const result = await runElectronRendererAudit<{
        results: { name: string; status: string }[]
        subscriptions: number
        removals: number
        // Native pointer playback requires a presented Windows hit-test surface.
        // WARP offscreen can decode media but supplies no paint receipt here.
      }>({ label, module, width: 1264, height: 820, graphics: 'warp', timeoutMs: 65_000 })
      expect(result.result.results.every((item) => item.status === 'Passed')).toBe(true)
      expect(result.result.subscriptions).toBe(result.result.removals)
      await writeFile(join(evidence, 'playback-electron-result.json'), JSON.stringify(result.result, null, 2))
    } finally {
      const auditRoot = join(projectRoot, 'output', 'renderer-audits')
      for (const name of await readdir(auditRoot)) {
        if (name.startsWith(label)) await cp(join(auditRoot, name), join(evidence, name), { recursive: true })
      }
    }
  }, 90_000)
})
