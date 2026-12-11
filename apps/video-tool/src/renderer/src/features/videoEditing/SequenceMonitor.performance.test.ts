import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { cpus } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { bundledVideoTranscoder } from '../../../../main/videos/videoPreviewProxy'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.skipIf(process.platform !== 'win32' || !process.env.HOODMAGIC_BENCH_EDITING)('records isolated 1080p30 playback and seek performance on a 10 minute, 100 item sequence', async () => {
  const parent = resolve('../../tmp')
  await mkdir(parent, { recursive: true })
  const dir = await mkdtemp(join(parent, 'edit-benchmark-'))
  const ffmpeg = (name: string, args: string[]) => {
    const file = join(dir, name)
    execFileSync(bundledVideoTranscoder(), ['-nostdin','-v','error',...args,file], {windowsHide:true})
    return `/@fs/${file.replaceAll('\\','/')}`
  }
  const main = ffmpeg('main.mp4',['-f','lavfi','-i','color=red:s=1920x1080:r=30:d=15','-f','lavfi','-i','color=blue:s=1920x1080:r=30:d=15',
    '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264','-preset','ultrafast','-threads','3','-g','30','-pix_fmt','yuv420p','-movflags','+faststart'])
  const layer = ffmpeg('overlay.mp4',['-f','lavfi','-i','color=0x00ff00:s=1920x1080:r=30:d=30','-c:v','libx264','-preset','ultrafast',
    '-threads','3','-g','30','-pix_fmt','yuv420p','-movflags','+faststart'])
  const inputs = [main,layer,...[440,660,880].map(hz=>ffmpeg(`${hz}.wav`,['-f','lavfi','-i',`sine=frequency=${hz}:sample_rate=48000:d=30`]))]
  const { result } = await runElectronRendererAudit<{ coldMs: number; warmP95Ms: number; dropped: number; decoded: number; playbackMs: number; endSkewMs: number }>({
    label:'editing-1080p30-benchmark',width:1280,height:820,graphics:'warp',timeoutMs:105_000,module:`
import { createSequencePreviewEngine } from '/src/renderer/src/features/videoEditing/sequencePreviewEngine.ts';
import { assertAudit, runRendererAudit, waitForAudit } from '/src/test-support/rendererAuditClient.ts';
const urls = ${JSON.stringify(inputs)};
const sources = new Map();
const tracks = urls.map((url,i)=>({id:'track'+i,kind:i<2?'video':'audio', clips:Array.from({length:20},(_,j)=>{
  const id=i+'-'+j; sources.set(id,url);
  return {id,startMs:j*30000,inMs:0,outMs:30000,muted:i<2,gain:.2,
    ...(i===1?{transform:{x:.30,y:-.28,scale:.22,rotation:0,opacity:1,crop:{left:0,right:0,top:0,bottom:0}}}:{}),
    source:{nodeId:'source'+i,assetId:'source'+i,contentHash:String(i).repeat(64),durationMs:30000}};
})}));
const sequence={id:'bench',revision:1,version:2,settings:{width:1920,height:1080,frameRate:{numerator:30,denominator:1}},tracks};
const surface=document.createElement('canvas');surface.style.width='960px';
const host=document.createElement('div');host.hidden=true;document.body.append(surface,host);
let snapshot;
const current=()=>performance.now();
const engine=createSequencePreviewEngine({sequence,sources,canvas:surface,host,position:0,volume:.2,publish:v=>{snapshot=v;}});
const c=surface.getContext('2d');
const color=(x=960,y=540)=>c.getImageData(x,y,1,1).data;
const ready=upper=>{
  const p=color(), corner=color(1500,240);
  return !snapshot?.loading && p[upper?2:0]>200 && corner[1]>200;
};
const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
runRendererAudit(async()=>{
  const startup=current();await waitForAudit(()=>ready(false),'cold main and overlay',15000);const coldMs=current()-startup;
  const warm=[];for(let i=0;i<20;i++){
    const start=current();engine.seek(i%2===0?18000:5000);await waitForAudit(()=>ready(i%2===0),'warm drag to fresh composed frame');warm.push(current()-start);
  }
  engine.seek(2500);await waitForAudit(()=>ready(false),'60 second playback prewarm');
  const quality=new Map();let endSkewMs=0, frames=0, blackFrames=0;
  const play=current();engine.toggle();await waitForAudit(()=>snapshot?.playing && !snapshot?.loading,'clock running');
  const end=play+60000;
  while(current()<end){
    await raf();
    for(const v of host.querySelectorAll('video')) {const q=v.getVideoPlaybackQuality();quality.set(v,[q.totalVideoFrames,q.droppedVideoFrames]);}
    frames++;
    // Read pixels only every 16 rAFs; continuous getImageData would force GPU readback for every frame.
    if(frames%16===0 && !color().some((v,i)=>i<3&&v>20))blackFrames++;
  }
  const playingVideo=[...host.querySelectorAll('video')].find(e=>!e.paused);
  const runningAudio=[...host.querySelectorAll('audio')].filter(e=>!e.paused&&!e.muted);
  assertAudit(playingVideo&&runningAudio.length===3,'playing real picture and three native non-muted audio sources');
  endSkewMs=Math.max(...runningAudio.map(a=>Math.abs(a.currentTime-playingVideo.currentTime)*1000));
  const playbackMs=current()-play, position=engine.readPosition();engine.pause();engine.dispose();
  warm.sort((a,b)=>a-b);
  const decoded=[...quality.values()].reduce((sum,[frames])=>sum+frames,0), dropped=[...quality.values()].reduce((sum,[,frames])=>sum+frames,0);
  return { workload:{durationMs:600000,items:100,pictureLayers:2,audioSources:3,width:1920,height:1080,fps:30},
    cpuModel:${JSON.stringify(cpus()[0]?.model ?? 'unknown')},logicalCpuCount:${cpus().length},runtimeGraphics:'Electron test-owned ANGLE D3D11 WARP',
    coldMs,warmP95Ms:warm[Math.ceil(warm.length*.95)-1],warm,decoded,dropped,dropFraction:dropped/decoded,blackSamples:blackFrames,
    playbackMs,position,compositorCallbacks:frames,endSkewMs};
});
` })
  // Performance targets are recorded rather than confused with functional correctness.
  expect(result.playbackMs).toBeGreaterThanOrEqual(60_000)
  expect(result.decoded).toBeGreaterThan(1_500)
  expect(result.warmP95Ms).toBeGreaterThan(0)
},120_000)
