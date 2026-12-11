import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))

describe('Chat video messages inside the complete Electron App', () => {
  it('plays and controls actual local MP4s inline, preserves exact window identities and fits representative viewports', async () => {
    const parent = join(projectRoot, 'tmp', 'ui-optimization')
    await mkdir(parent, { recursive: true })
    const directory = await mkdtemp(join(parent, 'video-density-'))
    const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
    const sizes = ['360x640', '640x360', '320x320']
    const sources = sizes.map((size, index) => {
      const path = join(directory, `video-${index}.mp4`)
      const output = spawnSync(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=c=steelblue:s=${size}:r=12`,
          '-t',
          '10',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          path,
        ],
        { windowsHide: true },
      )
      if (output.status !== 0) throw new Error(`Local fixture video failed: ${output.stderr.toString()}`)
      return `/@fs/${path.replaceAll('\\', '/')}`
    })
    const module = `
import {createElement as h,StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';
import {fixtureApi,fixtureSession,fixtureSettings} from '/src/renderer/src/uiOptimizationFixtures.ts';
import {realClick,viewport,bounds,key,reveal} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,nextPaint as paint} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
const sources=${JSON.stringify(sources)},downloads=[],windows=[],playback=[],listeners=new Set(),geometry=[],history=[];
let currentPhase='module ready';
const phase=label=>{currentPhase=label;console.warn('[chat-video-fullapp] '+label)};
const runVideoAudit=operation=>{
 void operation().then(result=>auditBridge().report({ok:true,result})).catch(async error=>{
  const diagnostics={phase:currentPhase,videos:[...document.querySelectorAll('video')].map(video=>({readyState:video.readyState,width:video.videoWidth,height:video.videoHeight,paused:video.paused,time:video.currentTime,error:video.error?.code}))};
  const detail=String(error instanceof Error?error.stack:error)+'\\n'+JSON.stringify(diagnostics);
  console.error('[chat-video-fullapp] '+detail);
  // Keep the original failure even if a compositor/rAF-bound capture stalls.
  // This guard is local to this audit; the shared runner and test deadline are unchanged.
  let timer;try{await Promise.race([auditBridge().capture('failure').catch(()=>{}),new Promise(resolve=>{timer=setTimeout(resolve,1500)})])}finally{clearTimeout(timer)}
  await auditBridge().report({ok:false,error:detail});
 });
};
phase('module ready');
let subscribed=0,unsubscribed=0,holdWindow=false,releaseWindow,holdRegenerate=false,releaseRegenerate,regenerateCount=0;
const tasks=sources.map((url,index)=>({id:'ui-video-'+index,conversationId:'ui-chat',provider:'hoodmagic',status:'succeeded',model:'fixture-video',upstreamModel:'Video model',prompt:'Small video prompt '+(index+1),request:{provider:'hoodmagic',model:'Video model',prompt:'Small video prompt '+(index+1),mode:'text_only',content:[],resolution:'720p',ratio:['16:9','16:9','1:1'][index],duration:10,generateAudio:false},videoUrl:new URL(url,location.href).href,localFileUrl:new URL(url,location.href).href,localSaveStatus:'succeeded',createdAt:'2026-10-04T10:0'+index+':00.000Z',updatedAt:'2026-10-04T10:00:00.000Z'}));
fixtureSession.workspaceItems.find(item=>item.id==='ui-chat').generationMode='video';
const emit=event=>{for(const callback of listeners)callback(event);};
const api=new Proxy(fixtureApi,{get(target,name){
 if(name==='listChatTimeline')return async query=>({workspaceItemId:query.workspaceItemId,items:tasks.filter(task=>task.conversationId===query.workspaceItemId).map(task=>({kind:'video',id:task.id,createdAt:task.createdAt})),total:tasks.length,hasMore:false});
 if(name==='listVideoTasks')return async()=>structuredClone(tasks);
 if(name==='listImageTasks'||name==='listImageArtifacts')return async()=>[];
 if(name==='downloadVideo')return async id=>{downloads.push(id);return{filePath:'test-owned-video.mp4'};};
 if(name==='openChatMediaWindow')return async intent=>{windows.push(structuredClone(intent));emit({playerId:'independent-window',webContentsId:99});if(holdWindow)await new Promise(resolve=>releaseWindow=resolve);return{sessionId:'test-session'};};
 if(name==='notifyChatMediaPlayback')return async event=>{playback.push({...event});if(event.playing)emit({playerId:event.playerId,webContentsId:1});};
 if(name==='onChatMediaPlayback')return callback=>{subscribed++;listeners.add(callback);return()=>{unsubscribed++;listeners.delete(callback);};};
 if(name==='regenerateVideoTask')return async()=>{regenerateCount++;if(holdRegenerate)await new Promise(resolve=>releaseRegenerate=resolve);return structuredClone(tasks[0]);};
 return target[name];
}});
Object.assign(window,{videoTool:api});window.addEventListener('hoodmagic:open-task-history',event=>history.push(event.detail));
const host=document.createElement('div');host.id='root';document.body.append(host);const root=createRoot(host);
const mount=async(language,theme,instance)=>{phase(instance+': mount');fixtureSettings.interfaceLanguage=language;fixtureSettings.appearanceTheme=theme;flushSync(()=>root.render(h(StrictMode,null,h(App,{key:instance}))));await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'complete App');phase(instance+': timeline');await wait(()=>document.querySelectorAll('[data-compact-message=video]').length===3,'three video messages');phase(instance+': decode');await wait(()=>[...document.querySelectorAll('[data-compact-message=video] video')].every(video=>video.readyState>=1&&video.videoWidth>0),'actual decoded MP4s');await paint();phase(instance+': mounted');};
const media=(index)=>document.querySelectorAll('[data-compact-message=video]')[index];
const show=async(element)=>{await reveal(visible('.dream-message-area'),element);element.focus();await paint();};
const controlLayout=card=>{
 const player=card.querySelector('.chat-inline-video'),mediaBox=player.querySelector('.chat-inline-video__media').getBoundingClientRect(),controlBox=player.querySelector('.chat-inline-video__controls').getBoundingClientRect(),rows=[...player.querySelectorAll('.chat-inline-video__control-row')];
 check(rows.length===2,'Inline video does not have exactly two control rows');
 const transport=[...rows[0].children],seek=[...rows[1].children],row=rows[0].getBoundingClientRect();
 check(transport.map(el=>el.tagName).join(',')==='BUTTON,SPAN,BUTTON,BUTTON','Play/time/preview/volume do not share the first row');
 check(seek.length===1&&seek[0].matches('input.chat-inline-video__progress'),'The second row contains controls other than progress');
 const rects=transport.map(el=>el.getBoundingClientRect());
 for(let index=0;index<rects.length;index++){const rect=rects[index];check(rect.left>=row.left-1&&rect.right<=row.right+1,'Transport overflowed its own media width');if(index)check(rects[index-1].right<=rect.left+1,'Transport controls overlap');}
 check(Math.max(...[0,2,3].map(index=>rects[index].top))-Math.min(...[0,2,3].map(index=>rects[index].top))<=1,'Volume wrapped onto a third row');
 check(rows[1].getBoundingClientRect().top>=row.bottom-1,'Progress overlaps transport');
 check(Math.abs(controlBox.width-mediaBox.width)<=1,'Controls widened the portrait media');
 check(transport[1].title.includes(' / '),'Full playback time is not available when compact text overflows');
 return{rows:rows.length,width:controlBox.width,mediaWidth:mediaBox.width};
};
runVideoAudit(async()=>{
 await mount('zh','dark','initial');check([...document.querySelectorAll('video')].every(video=>video.paused),'Videos autoplayed');
 phase('initial: playback');
 const first=media(0),video=first.querySelector('video');await show(button('播放视频',first));await realClick(button('播放视频',first));await wait(()=>!video.paused&&video.currentTime>0,'inline portrait playback');
 phase('initial: seek');
 const progress=first.querySelector('input[aria-label="视频播放进度"]');await show(progress);await realClick(progress);await wait(()=>video.currentTime>4,'real progress seek');
 phase('initial: volume');
 await realClick(button('视频音量',first));const volume=await wait(()=>visible('.chat-inline-video__volume'),'volume popup');await realClick(volume.querySelector('input'));await wait(()=>video.volume>.35&&video.volume<.65,'actual volume change');await realClick(button('静音视频',volume));check(video.muted,'Mute does not affect original video');await key('Escape');
 phase('initial: capture playback');
 await auditBridge().capture('portrait-inline-playing');
 phase('initial: playback exclusivity');
 await show(button('播放视频',media(1)));await realClick(button('播放视频',media(1)));await wait(()=>!media(1).querySelector('video').paused&&video.paused,'same-window playback exclusivity');
 emit({playerId:'different-desktop-window',webContentsId:99});await wait(()=>[...document.querySelectorAll('video')].every(video=>video.paused),'cross-window playback pause');
 phase('initial: preview identity and duplicate guard');
 await show(button('打开预览',first));await realClick(button('打开预览',first));check(windows.length===1&&windows[0].workspaceItemId==='ui-chat'&&windows[0].source.taskId==='ui-video-0'&&windows[0].initialMode==='preview','Preview source identity changed');check(!document.querySelector('.media-viewer'),'Chat still opens a main-window modal');
 holdWindow=true;await show(button('打开预览',first));await realClick(button('打开预览',first));await realClick(button('打开预览',first));check(windows.length===2,'Duplicate open intent not guarded');releaseWindow();holdWindow=false;await paint();
 phase('initial: result menu and edit identity');
 await show(button('视频更多操作',first));await realClick(button('视频更多操作',first));const resultMenu=await wait(()=>visible('[role=menu][aria-label="视频更多操作"]'),'video result menu');check([...resultMenu.querySelectorAll('[role=menuitem]')].map(item=>item.textContent.trim()).join('|')==='编辑视频|延长视频|添加到画板','Video result menu lost or reordered an action');check(!resultMenu.textContent.includes('复制链接'),'Removed copy-link action is still visible');await auditBridge().capture('video-result-menu');await realClick(button('编辑视频',resultMenu));check(windows.at(-1).workspaceItemId==='ui-chat'&&windows.at(-1).source.kind==='video_task'&&windows.at(-1).initialMode==='edit'&&windows.at(-1).source.taskId==='ui-video-0','Edit source identity changed');
 phase('initial: download identity');
 await show(first.querySelector('.generation-media-download'));await realClick(first.querySelector('.generation-media-download'));check(downloads.join(',')==='ui-video-0','Download lost original task identity');
 phase('initial: duplicate regeneration');
 holdRegenerate=true;const regenerate=button('再次生成',first);await show(regenerate);regenerate.click();regenerate.click();await paint();check(regenerateCount===1&&regenerate.disabled,'Duplicate generation not guarded');releaseRegenerate();holdRegenerate=false;await wait(()=>!regenerate.disabled,'generation settles');
 // Matrix uses actual App mounts, including both languages, themes and real input hit tests.
 let instance=0;
 for(const [width,height,zoom,language,theme] of [[1264,781,1,'zh','dark'],[1536,864,1,'en','light'],[1920,1080,1,'en','dark'],[1264,781,1.25,'zh','dark'],[1264,781,1.5,'en','light']]){
  phase('matrix '+(instance+1)+': viewport');
  await viewport(width,height,zoom);await mount(language,theme,'matrix-'+(++instance));const cards=[0,1,2].map(media),column=visible('.dream-results'),composer=visible('.dream-composer-card');check(Math.abs(column.getBoundingClientRect().left-composer.getBoundingClientRect().left)<=2,'Message/composer column misaligned');
  const dateGroup=document.querySelector('.generation-date-group');check(dateGroup,'Actual App has no date group');const dateHeading=dateGroup.querySelector('.generation-date-group__heading'),dateEntries=dateGroup.querySelector('.generation-date-group__entries');check(dateHeading&&dateEntries,'Actual date heading or entries are missing');const dateStyle=getComputedStyle(dateHeading),dateDensity={groupGap:getComputedStyle(dateGroup).rowGap,entryGap:getComputedStyle(dateEntries).rowGap,fontSize:dateStyle.fontSize,lineHeight:dateStyle.lineHeight,fontWeight:dateStyle.fontWeight,letterSpacing:dateStyle.letterSpacing};check(dateDensity.groupGap==='12px'&&dateDensity.entryGap==='24px'&&dateDensity.fontSize==='13px'&&dateDensity.lineHeight==='20px'&&dateDensity.fontWeight==='500'&&dateDensity.letterSpacing==='normal','Old global CSS overrides date density: '+JSON.stringify(dateDensity));
  const dimensions=cards.map(card=>{const v=card.querySelector('video'),m=card.querySelector('.chat-inline-video__media'),r=m.getBoundingClientRect(),i=v.getBoundingClientRect();check(Math.abs(r.width/r.height-v.videoWidth/v.videoHeight)<.005,'Requested ratio replaced actual video geometry');check(Math.abs(r.width-i.width)+Math.abs(r.height-i.height)<1,'Empty horizontal video backing frame');check(card.querySelector('header').getBoundingClientRect().bottom<=r.top+1,'Header overlays video');check(Math.abs(r.left-card.getBoundingClientRect().left)<=1,'Video forced to center');check(!card.querySelector('details,time,.generation-artifact-actions'),'Redundant result information');return[Number(r.width.toFixed(2)),Number(r.height.toFixed(2)),v.videoWidth,v.videoHeight];});
  phase('matrix '+instance+': controls');const portrait=cards[0],play=button(language==='zh'?'播放视频':'Play video',portrait);await show(play);await realClick(play);await wait(()=>!portrait.querySelector('video').paused,'matrix playback');
  const seek=portrait.querySelector('input[type=range]');await show(seek);await realClick(seek);await realClick(button(language==='zh'?'视频音量':'Video volume',portrait));await wait(()=>visible('.chat-inline-video__volume'),'matrix volume controls');await key('Escape');
  const preview=button(language==='zh'?'打开预览':'Open preview',portrait);await realClick(preview);check(portrait.querySelector('video').paused,'Opening preview left inline playback active');await show(portrait.querySelector('.generation-media-download'));await realClick(portrait.querySelector('.generation-media-download'));
  const controls=cards.map(controlLayout);geometry.push({width,height,zoom,language,theme,dateDensity,dimensions,controls,alignment:Math.abs(column.getBoundingClientRect().left-composer.getBoundingClientRect().left),subscriptions:listeners.size});check(listeners.size===3,'Renderer playback subscriptions leaked on remount');check(document.documentElement.scrollWidth<=innerWidth+1,'Whole-page horizontal overflow');phase('matrix '+instance+': capture');await auditBridge().capture('video-'+width+'-'+String(zoom).replace('.','-')+'-'+language+'-'+theme);
 }
 phase('cleanup');
 flushSync(()=>root.unmount());await paint();check(listeners.size===0&&subscribed===unsubscribed,'Playback subscriptions retained after close');
 return{geometry,downloads,windows,playback,regenerateCount,subscribed,unsubscribed,providerCalls:0,media:'real local test-generated MP4; synthetic tasks and Main bridge intents, not supplier calls or independent-window integration'};
});
`
    const { result } = await runElectronRendererAudit<{
      geometry: Array<{
        dimensions: number[][]
        controls: Array<{ rows: number; width: number; mediaWidth: number }>
        alignment: number
        subscriptions: number
        dateDensity: Record<string, string>
      }>
      downloads: string[]
      windows: Array<{ workspaceItemId: string; source: { kind: string; taskId: string }; initialMode: string }>
      regenerateCount: number
      subscribed: number
      unsubscribed: number
    }>({
      label: 'chat-video-three-fullapp',
      module,
      // This 2D media audit must stay offscreen (show:false), including while
      // another agent owns the production window. WARP calls showInactive().
      graphics: 'software',
      evidenceDirectory: 'ui-optimization',
      width: 1264,
      height: 781,
      timeoutMs: 100_000,
    })
    expect(result.geometry).toHaveLength(5)
    for (const scenario of result.geometry) {
      expect(scenario.alignment).toBeLessThanOrEqual(2)
      expect(scenario.dateDensity).toEqual({
        groupGap: '12px',
        entryGap: '24px',
        fontSize: '13px',
        lineHeight: '20px',
        fontWeight: '500',
        letterSpacing: 'normal',
      })
      expect(scenario.dimensions[0]).toEqual([180, 320, 360, 640])
      expect(scenario.dimensions[1]).toEqual([480, 270, 640, 360])
      expect(scenario.dimensions[2]).toEqual([288, 288, 320, 320])
      expect(scenario.controls).toHaveLength(3)
      for (const controls of scenario.controls) {
        expect(controls.rows).toBe(2)
        expect(Math.abs(controls.width - controls.mediaWidth)).toBeLessThanOrEqual(1)
      }
      expect(scenario.subscriptions).toBe(3)
    }
    expect(result.downloads).toEqual(Array(6).fill('ui-video-0'))
    expect(result.windows[0]).toEqual({
      workspaceItemId: 'ui-chat',
      source: { kind: 'video_task', taskId: 'ui-video-0' },
      initialMode: 'preview',
    })
    expect(result.windows[2]).toEqual({
      workspaceItemId: 'ui-chat',
      source: { kind: 'video_task', taskId: 'ui-video-0' },
      initialMode: 'edit',
    })
    expect(result.regenerateCount).toBe(1)
    expect(result.subscribed).toBe(result.unsubscribed)
  }, 120_000)
})
