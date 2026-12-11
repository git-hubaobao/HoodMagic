import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { bundledVideoTranscoder } from '../../../../main/videos/videoPreviewProxy'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.skipIf(process.platform !== 'win32')('samples real Windows Electron composited frames and decoded preview audio', async () => {
  const root = resolve('../../tmp')
  await mkdir(root, { recursive: true })
  const fixtures = await mkdtemp(join(root, 'sequence-monitor-av-'))
  const make = (name: string, args: string[]) => {
    const file = join(fixtures, name)
    execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', ...args, file], { windowsHide: true })
    // Same-origin fixtures let the test read canvas pixels and attach a WebAudio
    // analyser to the live decoder output without changing production CORS.
    return `/@fs/${file.replaceAll('\\', '/')}`
  }
  const video = (name: string, color: string, frequency: number) => make(name, [
    '-f', 'lavfi', '-i', `color=${color}:s=320x180:r=30:d=5`,
    '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:d=5`,
    '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', '-shortest',
  ])
  const urls = { red: video('red.mp4', 'red', 440), blue: video('blue.mp4', 'blue', 660),
    green: make('green.png', ['-f', 'lavfi', '-i', 'color=0x00ff00:s=80x80', '-frames:v', '1', '-threads', '1']),
    music: make('music.wav', ['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:d=10', '-c:a', 'pcm_s16le']) }
  const { result } = await runElectronRendererAudit<{
    frames: number[][][]; captionInk: number[]; mix: number[]; fullGain: number[]; muted: number[]; detached: number[]; afterSeek: number[]; clockSkewMs: number; gap: number[]; width: number; height: number
  }>({ label: 'sequence-monitor-av', width: 1280, height: 820, graphics: 'warp', timeoutMs: 48_000, module: `
import { createElement as h, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { SequenceMonitor } from '/src/renderer/src/features/videoEditing/SequenceMonitor.tsx';
import { auditBridge, assertAudit as check, auditButton, assertWithinViewport, nextPaint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
const urls = ${JSON.stringify(urls)};
const half = { top: 0, bottom: 0, left: 0, right: 0 };
const clip = (id, startMs, outMs, fields = {}) => ({ id, startMs, inMs: 0, outMs, muted: false,
  source: { nodeId: id, assetId: id, contentHash: 'a'.repeat(64), durationMs: id === 'music' ? 10000 : 5000 }, ...fields });
const film = { version: 2, id: 'film', revision: 1,
  settings: { width: 320, height: 180, frameRate: { numerator: 30, denominator: 1 } },
  tracks: [ { id:'v0', kind:'video', clips: [clip('red', 0, 5000), clip('blue', 5000, 5000)] },
    { id:'v1', kind:'video', clips: [clip('green', 1000, 1000, { muted: true, transform: { x: .3, y: -.25, scale: .25, rotation: 0, opacity: 1, crop: half } })] },
    { id:'a0', kind:'audio', clips: [clip('music', 0, 10000, {gain: .25})] },
    { id:'s0', kind:'subtitle', clips: [], cues: [{ id:'hello', text:'第一句中文字幕', startMs:2500, endMs:3500 },
        { id:'bye', text:'第二句中文字幕', startMs:5200, endMs:6000 }] } ] };
const sources = new Map(Object.entries(urls));
const mount = document.createElement('main');
mount.style.cssText = 'height:410px;width:100%;';
document.body.style.margin = '0';
document.body.append(mount);
const root = createRoot(mount), monitor = createRef();
let position = 0, active = false;
let current = film;
function render(source) { flushSync(() => root.render(h(SequenceMonitor, { ref: monitor, sequence: current, sources,
  language:'en', source, onPositionChange: ms => { position = ms }, onPlayingChange: value => { active = value } }))); }
render();
let context, analyser;
const bound = new WeakSet();
const voices = () => [...mount.querySelectorAll('span[hidden] audio, span[hidden] video')];
function wire() {
  if (!context) return;
  for (const voice of voices()) if (!bound.has(voice)) {
    // No replacement streams: route live, real browser decoders to one analyser.
    bound.add(voice); context.createMediaElementSource(voice).connect(analyser);
  }
}
const observer = new MutationObserver(wire);
observer.observe(mount, { childList:true, subtree:true });
const arm = document.createElement('button'); arm.textContent = 'Arm audio analyser'; document.body.append(arm);
arm.addEventListener('click', () => {
  context = new AudioContext(); analyser = context.createAnalyser(); analyser.fftSize = 8192; analyser.smoothingTimeConstant = 0;
  const output = context.createGain(); output.gain.value = .01; analyser.connect(output).connect(context.destination);
  void context.resume(); wire();
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const canvas = () => mount.querySelector('canvas');
const raster = () => canvas().getContext('2d');
const pixel = (x,y) => [...raster().getImageData(x,y,1,1).data].slice(0,3);
const red = (x, y) => { const p = pixel(x,y); return p[0] > 220 && p[1] < 24 && p[2] < 24 };
const green = (x, y) => { const p = pixel(x,y); return p[1] > 220 && p[0] < 24 && p[2] < 24 };
const blue = (x, y) => { const p = pixel(x,y); return p[2] > 220 && p[0] < 24 && p[1] < 24 };
const seek = async ms => { flushSync(() => monitor.current.seek(ms)); await nextPaint(); };
const measure = () => {
  const bins = new Float32Array(analyser.frequencyBinCount); analyser.getFloatFrequencyData(bins);
  return [440,880].map(hz => {
    const bin = Math.round(hz * analyser.fftSize / context.sampleRate);
    return Math.round(Math.max(-120, ...bins.slice(bin - 2, bin + 3)) * 10) / 10;
  });
};
const ink = () => {
  const d = raster().getImageData(32, 120, 256, 60).data;
  let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i]>180 && d[i+1]>180 && d[i+2]>180) n++;
  return n;
};
runRendererAudit(async () => {
  const box = arm.getBoundingClientRect(), x = box.x + box.width/2, y = box.y + box.height/2;
  await auditBridge().input({ type:'mouseDown', x,y,button:'left' });
  await auditBridge().input({ type:'mouseUp', x,y,button:'left' });
  await wait(() => context?.state === 'running', 'live WebAudio context');
  await wait(() => red(55,50), 'native initial red frame');
  assertWithinViewport(mount.querySelector('.sequence-monitor'), 'always-mounted monitor');
  check(!auditButton('Play preview', mount).disabled, 'preview enabled');
  const frames = [];
  for (const [ms, marker] of [[967, false], [1000, true], [1967, true], [2000, false]]) {
    await seek(ms);
    await wait(() => red(55,50) && (marker ? green(256,45) : red(256,45)), 'real pixels at ' + ms);
    frames.push([pixel(55,50), pixel(256,45)]);
  }
  await seek(2490); await wait(() => red(55,50) && ink() === 0, 'no early caption');
  await seek(2500); const firstInk = await wait(() => ink(), 'first Chinese caption painted');
  await seek(3500); await wait(() => ink() === 0, 'caption out point');
  await seek(5200); const secondInk = await wait(() => blue(55,50) && ink(), 'second Chinese caption over blue');
  await seek(700);
  flushSync(() => monitor.current.toggle());
  const firstVoice = await wait(() => active && voices().find(v => v.src.endsWith('red.mp4') && !v.paused), 'live original video');
  await wait(() => voices().some(a => a.src.endsWith('music.wav') && !a.paused), 'live music');
  await wait(() => position >= 1250 && green(256,45), 'B-roll while both voices play');
  const mix = measure();
  const musicVoice = voices().find(v => v.src.endsWith('music.wav'));
  const clockSkewMs = Math.round(Math.abs(firstVoice.currentTime - musicVoice.currentTime) * 10000) / 10;
  check(mix[0] > -55 && mix[1] > -65 && mix[0] - mix[1] > 8 && mix[0] - mix[1] < 16, 'two audible frequencies at policy gain: ' + mix);
  await wait(() => position >= 2130 && red(256,45), 'B-roll out point while playing');
  check(firstVoice === voices().find(v => v.src.endsWith('red.mp4')) && !firstVoice.paused, 'B-roll does not reset or pause narrator');
  await seek(5900);
  check(firstVoice.paused && firstVoice.muted, 'seek stops previous original synchronously');
  await sleep(260);
  const afterSeek = measure();
  check(afterSeek.every(db => db < -85), 'no residual tone after seek: ' + afterSeek);
  current = {...film, revision:2, tracks:film.tracks.map(t => t.id === 'a0' ? {...t, clips:t.clips.map(c => ({...c, gain:1}))} : t)};
  render(); await seek(1100); flushSync(() => monitor.current.toggle());
  await wait(() => position >= 1540, 'unattenuated loop');
  const fullGain = measure();
  check(fullGain[1] - mix[1] > 10 && fullGain[1] - mix[1] < 14, 'same WAV confirms quarter gain (12 dB): ' + [mix[1], fullGain[1]]);
  current = {...film, revision:3, tracks:film.tracks.map(t => t.id === 'a0' ? {...t, muted:true} : t)};
  render(); await seek(1100); flushSync(() => monitor.current.toggle());
  await wait(() => position >= 1540, 'progress after mute');
  const muted = measure();
  check(muted[0] > -55 && muted[1] < -75, 'muted 880 Hz does not mute 440 Hz: ' + muted);
  const defaultTracks = film.tracks.map(t => t.id === 'v0' ? {...t, clips:t.clips.map(c => c.id === 'red' ? {...c, muted:true, linkId:'pair'} : c)}
    : t.id === 'a0' ? {...t, muted:true} : t);
  current = {...film, revision:4, tracks:[...defaultTracks,
    {id:'a1', kind:'audio', clips:[clip('redDetach',0,5000,{audioOnly:true,linkId:'pair'})]}]};
  sources.set('redDetach', urls.red);
  render(); await seek(1100); flushSync(() => monitor.current.toggle());
  await wait(() => position >= 1540, 'detached audio');
  const detached = measure();
  check(Math.abs(detached[0] - muted[0]) < 3 && detached[1] < -75, 'detached original plays once, without doubled 440 Hz: ' + detached);
  render({ url: urls.green, kind:'image', name:'Green' });
  await wait(() => mount.querySelector('img')?.naturalWidth === 80, 'source preview without file/timeline mutation');
  const before = position; render();
  await nextPaint(); check(position === before, 'back to project restores cursor');
  current = {...film, revision:5, tracks:film.tracks.map(t => t.id === 'v0' ? {...t, clips:[clip('red',0,2000), clip('red-tail',3000,5000,{inMs:3000}), t.clips[1]]} : t)};
  sources.set('red-tail', urls.red); render();
  await seek(2034);
  const gap = await wait(() => pixel(55,50).every(channel => channel === 0) && pixel(55,50), 'true black frame inside a picture gap');
  await seek(3000); await wait(() => red(55,50), 'right side of the black gap');
  flushSync(() => root.unmount()); observer.disconnect(); await context.close();
  return { frames, captionInk:[firstInk, secondInk], mix, fullGain, muted, detached, afterSeek, clockSkewMs, gap, width:innerWidth, height:innerHeight };
});` })
  expect(result.frames).toHaveLength(4)
  expect(result.captionInk.every(count => count > 40)).toBe(true)
  expect(result.width).toBe(1280)
  expect(result.height).toBe(820)
}, 60_000)
