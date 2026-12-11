import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { bundledVideoTranscoder } from '../../../../../main/videos/videoPreviewProxy'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('plays approved local video, still and independent audio with trims, mute and zero graph writes', async () => {
  const temporaryRoot = resolve('../../tmp')
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'canvas-sequence-playback-'))
  const files = await Promise.all(['red', 'blue'].map(async (color, index) => {
    const filePath = join(directory, `${color}.mp4`)
    const width = index === 0 ? 96 : 128
    execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=${color}:s=${width}x64:r=30:d=3`,
      '-f', 'lavfi', '-i', `sine=frequency=${440 + index * 220}:sample_rate=48000:duration=3`,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', '-shortest', filePath], { windowsHide: true })
    return { filePath, mimeType: 'video/mp4', hash: createHash('sha256').update(await readFile(filePath)).digest('hex') }
  }))
  const stillPath = join(directory, 'green.png')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=green:s=80x48',
    '-frames:v', '1', '-threads', '1', stillPath], { windowsHide: true })
  const audioPath = join(directory, 'tone.wav')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=990:sample_rate=48000:duration=4',
    '-c:a', 'pcm_s16le', audioPath], { windowsHide: true })
  const audioHash = createHash('sha256').update(await readFile(audioPath)).digest('hex')
  const audioUrl = `hoodmagic-media://workbench/${audioHash}.wav`
  const stillHash = createHash('sha256').update(await readFile(stillPath)).digest('hex')
  const stillUrl = `hoodmagic-image://workbench/${stillHash}.png`
  const urls = ['hoodmagic-media://artifact/media-one', 'hoodmagic-media://artifact/media-two']
  const { result } = await runElectronRendererAudit<{
    writes: number; firstFrameMs: number; secondFrameMs: number; cutOverrunMs: number; stillLoadMs: number; stillHoldMs: number; audioStartSeconds: number; audioVideoDriftMs: number;
    pictureFrames: { total: number; dropped: number }[]
  }>({
    label: 'canvas-sequence-playback', width: 800, height: 560, graphics: 'warp', timeoutMs: 45_000,
    mediaFixtures: { ...Object.fromEntries(urls.map((url, index) => [url, files[index]!])),
      [stillUrl]: { filePath: stillPath, mimeType: 'image/png' }, [audioUrl]: { filePath: audioPath, mimeType: 'audio/wav' } },
    module: `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import { createElement as h, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasSequenceHost } from '/src/renderer/src/features/canvas/components/CanvasSequenceHost.tsx';
import { CanvasFlowStage } from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import { canvasNodeTypes } from '/src/renderer/src/components/workflow/CanvasNodeTypes.ts';
import { toFlowNodes, toFlowEdges } from '/src/renderer/src/workflow/workflowAdapter.ts';
import { createHistory } from '/src/renderer/src/workflow/history.ts';
import { openingWorkflow } from '/src/renderer/src/features/canvas/application/sequenceEditorFixture.ts';
import { assertAudit as check, assertWithinViewport, auditButton as button, clickAudit as click, nextPaint as paint,
  runRendererAudit, setAuditValue as setValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

const urls = ${JSON.stringify(urls)}, hashes = ${JSON.stringify(files.map(file => file.hash))};
const stillUrl = ${JSON.stringify(stillUrl)};
const still = { id: 'still-clip', startMs: 700, inMs: 500, outMs: 950, muted: true,
  source: { nodeId: 'picture-node', assetId: 'picture-asset', contentHash: ${JSON.stringify(stillHash)}, durationMs: 86400000 } };
const audioUrl = ${JSON.stringify(audioUrl)};
const tone = { nodeId: 'sound-node', assetId: 'tone-asset', contentHash: ${JSON.stringify(audioHash)}, durationMs: 4000 };
const cues = [
  { id: 'tone-mix', startMs: 30, inMs: 600, outMs: 960, muted: false, source: tone },
  { id: 'tone-muted', startMs: 450, inMs: 2000, outMs: 2250, muted: true, source: tone },
  { id: 'tone-under-still', startMs: 700, inMs: 1250, outMs: 2250, muted: false, source: tone },
];
const overlap = { id: 'tone-overlap', startMs: 30, inMs: 1000, outMs: 1360, muted: false, source: tone };
const base = openingWorkflow();
const sequenceNode = base.nodes.find(node => node.type === 'edit_sequence');
const [first, second] = sequenceNode.data.sequence.tracks[0].clips.map((clip, index) => ({ ...clip,
  source: { ...clip.source, contentHash: hashes[index], durationMs: 3000 },
}));
const sequence = { ...sequenceNode.data.sequence, tracks: [
  { id: 'picture', kind: 'video', clips: [
    { ...first, inMs: 500, outMs: 950 }, still, { ...second, startMs: 1150, inMs: 2000, outMs: 2550, muted: true },
  ] },
  { id: 'sound', kind: 'audio', clips: cues },
  { id: 'second-sound', kind: 'audio', clips: [overlap] },
  { id: 'captions', kind: 'subtitle', clips: [], cues: [{ id: 'cue', text: 'Second shot', startMs: 1150, endMs: 1550 }] },
] };
const workflow = { ...base, nodes: base.nodes.map((node, index) => node.type === 'video_asset'
  ? { ...node, data: { ...node.data, assetUrl: urls[index] } } : { ...node, data: { ...node.data, sequence } }),
};
// Mirror production listAssets: the UI sees a URL and asset ID but not the original's hash.
const assets = [first, second].map(({ source }, index) => ({
  id: source.assetId, assetType: 'Video', sourceType: 'local_file', status: 'Active', assetUrl: urls[index], name: source.assetId,
}));
const approved = [...[first, second].map((clip, index) => ({ clipId: clip.id, url: urls[index] })), { clipId: still.id, url: stillUrl }, ...[...cues, overlap].map(clip => ({ clipId: clip.id, url: audioUrl }))];
const requests = [];
const api = { getCanvasSequencePlayback: request => new Promise(resolve => requests.push({ request, resolve })) };
let writes = 0;
const write = () => { writes += 1; throw Error('Preview attempted a graph write'); };
const noop = () => {};
const nodeTypes = { edit_sequence: canvasNodeTypes.edit_sequence, video_asset: () => h('div') };
let updateRevision;
function Surface() {
  const stageRef = useRef(null);
  const [revision, setRevision] = useState(workflow.revision);
  updateRevision = value => flushSync(() => setRevision(value));
  const current = { ...workflow, revision, nodes: revision === workflow.revision + 3 ? workflow.nodes.map(node => node.type !== 'edit_sequence' ? node : {
    ...node, data: { ...node.data, sequence: { ...sequence, revision: sequence.revision + 1, tracks: [{ id: 'solo', kind: 'audio', clips: [cues[2]] }] } },
  }) : workflow.nodes };
  const history = createHistory(current);
  const persistence = { status: 'idle', acknowledgedRevision: revision };
  const foundation = { historyRef: { current: history }, canvasElementRef: stageRef, assetsRef: { current: assets },
    persistence, persistenceRef: { current: persistence }, persistenceActions: { autosave: { flush: write } }, language: 'en' };
  return h('section', { className: 'canvas-workbench', style: { height: '100vh' } },
    h(CanvasSequenceHost, { workflow: current, history, foundation, documentView: { commitDocument: write }, mediaApi: api, disabled: false },
      h(CanvasFlowStage, { stageRef, stageAriaLabel: 'Canvas', stageOnKeyDown: noop, spacePanActive: false,
        nodes: toFlowNodes(workflow.nodes), edges: toFlowEdges([]), nodeTypes })));
}
const mount = document.createElement('main'); document.body.append(mount);
flushSync(() => createRoot(mount).render(h(Surface)));
const monitor = () => document.querySelector('.canvas-sequence-playback__monitor');
const video = () => monitor()?.querySelector('video');
const audio = () => document.querySelector('.canvas-sequence-playback audio');
const stillFrame = () => monitor()?.querySelector('[role=img]');
const playhead = () => document.querySelector('.canvas-sequence-editor__scrub input');
const seek = value => setValue(playhead(), String(value));
const quality = element => { const q = element.getVideoPlaybackQuality(); return { total: q.totalVideoFrames, dropped: q.droppedVideoFrames }; };
const frames = new Map();
const stillMounts = new WeakMap();
const observer = new MutationObserver(() => {
  const stillCanvas = stillFrame();
  if (stillCanvas && !stillMounts.has(stillCanvas)) stillMounts.set(stillCanvas, performance.now());
  const element = video();
  if (!element || frames.has(element)) return;
  const observed = { mountedAt: performance.now(), first: undefined };
  frames.set(element, observed);
  element.requestVideoFrameCallback((at, metadata) => { observed.first = { at, mediaTime: metadata.mediaTime }; });
});
observer.observe(mount, { childList: true, subtree: true });

runRendererAudit(async () => {
  const node = await wait(() => document.querySelector('.canvas-sequence-node__body'), 'native timeline node');
  const open = () => flushSync(() => node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true })));
  check(requests.length === 0, 'no preview resolution outside the timeline editor');
  open();
  const pending = await wait(() => requests[0], 'saved sequence playback request');
  check(playhead().valueAsNumber === 700, 'second clip starts selected');
  check(!monitor() && button('Play preview').disabled, 'no playback before Main approves a source');
  check(Object.keys(pending.request).sort().join(',') === 'expectedGraphRevision,expectedSequenceRevision,sequenceNodeId,workflowId' &&
    pending.request.workflowId === workflow.id && pending.request.sequenceNodeId === sequenceNode.id &&
    pending.request.expectedGraphRevision === workflow.revision && pending.request.expectedSequenceRevision === sequence.revision,
    'preview request pins only the saved workflow, target and revisions');
  pending.resolve({ sources: approved });
  await wait(() => !button('Play preview').disabled, 'approved local sources');
  check(!monitor(), 'no video element before an explicit Play');
  await seek(0);
  const requestedAt = performance.now();
  await click(button('Play preview'));
  const left = await wait(() => video()?.src === urls[0] && video(), 'first local video');
  const firstFrame = await wait(() => frames.get(left)?.first, 'first decoded frame');
  check(Math.abs(firstFrame.mediaTime - .5) < .045 && left.videoWidth === 96 && !left.muted, 'first video starts at its source trim, with original audio');
  const mixed = await wait(() => audio()?.readyState >= 2 && !audio().paused && audio().currentTime >= .6 && audio(), 'independent WAV decodes and plays alongside video');
  check(mixed.currentSrc === audioUrl && !mixed.muted && !left.muted && !left.paused, 'independent audio does not replace video source audio');
  const secondVoice = await wait(() => [...document.querySelectorAll('.canvas-sequence-playback audio')].find(voice =>
    voice !== mixed && voice.readyState >= 2 && !voice.paused && voice.currentTime >= 1), 'both overlapping independent WAV voices decode and play');
  const audioStartSeconds = mixed.currentTime;
  const audioVideoDriftMs = Math.abs((mixed.currentTime - .6 + .03) - (left.currentTime - .5)) * 1000;
  check(audioStartSeconds < .96 && audioVideoDriftMs < 125, 'independent audio follows the millisecond playhead and source offset: ' + audioVideoDriftMs);
  await wait(() => monitor()?.querySelector('[role=status]')?.textContent === 'Gap', 'black gap between clips');
  check(!audio() && mixed.paused && secondVoice.paused, 'out-point stops both independent voices and a muted clip does not play');
  check(!video() && !stillFrame() && left.paused, 'gap stops original audio and clears the monitor');
  const cutOverrunMs = (left.currentTime - .95) * 1000;
  check(cutOverrunMs >= -5 && cutOverrunMs < 100, 'preview stops near the source out-point: ' + cutOverrunMs);
  const frame = await wait(stillFrame, 'still clip canvas');
  const stillMountedAt = await wait(() => stillMounts.get(frame), 'still mount observation');
  await wait(() => frame.width > 0 && getComputedStyle(frame).visibility === 'visible', 'decoded local still');
  const stillVisibleAt = performance.now();
  check(frame.width === 80 && frame.height === 48 && !video(), 'native image dimensions and no playing video during still hold');
  const stillAudio = await wait(() => audio()?.readyState >= 2 && !audio().paused && audio().currentTime >= 1.25 && audio(), 'independent audio with a still picture');
  check(stillAudio.currentTime < 1.7, 'still segment uses the audio clip source offset');
  await wait(() => playhead().valueAsNumber >= 860 && stillFrame() === frame, 'playhead advances while the same still is held');
  const right = await wait(() => video()?.src === urls[1] && video(), 'second local video');
  const stillHoldMs = performance.now() - stillVisibleAt;
  check(!stillFrame() && stillHoldMs >= 330 && stillHoldMs < 800, 'static frame lasts approximately its 450 ms duration: ' + stillHoldMs);
  const secondFrame = await wait(() => frames.get(right)?.first, 'decoded second clip');
  assertWithinViewport(monitor(), 'timeline video monitor');
  check(Math.abs(secondFrame.mediaTime - 2) < .045 && right.videoWidth === 128 && right.muted, 'second video starts at its own source trim and stays muted');
  check(monitor().querySelector('.canvas-sequence-playback__captions')?.textContent === 'Second shot', 'subtitle follows the playhead');
  await click(button('Pause preview'));
  const pausedAt = playhead().valueAsNumber;
  await paint();
  check(right.paused && stillAudio.paused && !audio() && playhead().valueAsNumber === pausedAt, 'pause freezes the playhead and both media elements');
  const pictureFrames = [quality(left), quality(right)];
  await seek(550);
  check(!video() && !audio() && playhead().valueAsNumber === 550 && monitor().textContent === 'Gap', 'scrubbing into gap keeps playback paused');
  await seek(880);
  const scrubbedStill = await wait(() => stillFrame()?.width > 0 && stillFrame(), 'still frame while paused');
  await paint();
  check(!audio() && stillFrame() === scrubbedStill && playhead().valueAsNumber === 880 && !video(), 'scrubbing to a still leaves the frame paused');
  await seek(1350);
  const preview = await wait(() => video()?.readyState >= 2 && !video().seeking && video(), 'paused scrub frame');
  check(preview.paused && Math.abs(preview.currentTime - 2.2) < .04, 'paused scrubbing seeks source relative to the clip');
  await click(button('Play preview'));
  const resumedAudio = await wait(() => !preview.paused && audio()?.currentTime >= 1.9 && !audio().paused && audio(), 'resume seeks the audio relative to the playhead');
  updateRevision(workflow.revision + 1);
  check(preview.paused && resumedAudio.paused && !audio() && !video() && monitor().textContent.includes('original unavailable'), 'graph change stops the old approved source immediately');
  const superseded = await wait(() => requests[1], 'replacement request for the new graph');
  check(superseded.request.expectedGraphRevision === workflow.revision + 1, 'new graph is pinned');
  updateRevision(workflow.revision + 2);
  const current = await wait(() => requests[2], 'request after second graph change');
  superseded.resolve({ sources: approved });
  await paint();
  check(!video() && button('Play preview').disabled, 'late approval cannot restore invalidated media');
  current.resolve({ sources: approved });
  await wait(() => !button('Play preview').disabled, 'current approval');
  await seek(1210);
  await click(button('Play preview'));
  const closing = await wait(() => video() && !video().paused && video(), 'playback before close');
  await click(button('Close timeline'));
  check(closing.paused && !monitor() && !playhead(), 'closing stops the underlying media');
  open();
  const closed = await wait(() => requests[3], 'read on reopening');
  await click(button('Close timeline'));
  closed.resolve({ sources: approved });
  await paint();
  open();
  const reopened = await wait(() => requests[4], 'fresh read after stale closed response');
  check(!monitor() && button('Play preview').disabled, 'closing discards the pending approval even if reopening the same revision');
  reopened.resolve({ sources: [] });
  await paint();
  check(button('Play preview').disabled, 'an empty approval does not fall back to the projected URLs');
  await click(button('Close timeline'));
  open();
  const policyRequest = await wait(() => requests[5], 'read for denied audio case');
  policyRequest.resolve({ sources: approved });
  await wait(() => !button('Play preview').disabled, 'sources for denied audio case');
  const realPlay = HTMLMediaElement.prototype.play;
  try {
    HTMLMediaElement.prototype.play = function () {
      return this instanceof HTMLAudioElement ? Promise.reject(new DOMException('Test media policy', 'NotAllowedError')) : realPlay.call(this);
    };
    await seek(0);
    await click(button('Play preview'));
    const warning = await wait(() => document.querySelector('.canvas-sequence-playback__actions [role=status]')?.textContent, 'audio policy warning');
    check(warning.includes('Browser blocked separate audio') && video()?.src === urls[0] && !video().paused && !video().muted,
      'audio policy denial is visible and does not suppress the original video or its audio');
  } finally { HTMLMediaElement.prototype.play = realPlay; }
  await click(button('Close timeline'));
  updateRevision(workflow.revision + 3);
  open();
  const solo = await wait(() => requests[6], 'audio-only sequence approval');
  solo.resolve({ sources: [{ clipId: cues[2].id, url: audioUrl }] });
  await wait(() => !button('Play preview').disabled, 'play enabled without a picture track');
  await seek(900);
  await click(button('Play preview'));
  const sound = await wait(() => audio()?.currentTime >= 1.45 && !audio().paused && audio(), 'real audio in the picture-less sequence');
  check(!video() && monitor().textContent.includes('Audio only') && sound.currentTime < 1.7, 'audio-only playback starts at the scrubbed offset');
  await wait(() => playhead().valueAsNumber === 1700, 'audio-only sequence end');
  check(sound.paused && !audio(), 'audio stops at the exact timeline end');
  await click(button('Close timeline'));
  observer.disconnect();
  check(writes === 0, 'all preview interactions are view-only');
  return { writes, firstFrameMs: firstFrame.at - requestedAt, secondFrameMs: secondFrame.at - frames.get(right).mountedAt,
    cutOverrunMs, stillLoadMs: stillVisibleAt - stillMountedAt, stillHoldMs, audioStartSeconds, audioVideoDriftMs, pictureFrames };
});`,
  })
  expect(result.writes).toBe(0)
  expect(result.pictureFrames.every(quality => quality.total > 0)).toBe(true)
}, 60_000)
