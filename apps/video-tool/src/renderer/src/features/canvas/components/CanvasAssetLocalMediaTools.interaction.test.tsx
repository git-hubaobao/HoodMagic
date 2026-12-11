import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { bundledVideoTranscoder } from '../../../../../main/videos/videoPreviewProxy'
import { managedContentPreviewUrl } from '../../../../../shared/workbench/managedContentLocator'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('processes selected Canvas assets explicitly and reads, cancels and previews only the original operation', async () => {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const fixtureDir = await mkdtemp(join(tmp, 'canvas-local-media-preview-'))
  const videoPath = join(fixtureDir, 'silent.mp4')
  const imagePath = join(fixtureDir, 'frame.png')
  const audioPath = join(fixtureDir, 'audio.wav')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x48:r=24:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath], { windowsHide: true })
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:a', 'pcm_s16le', audioPath], { windowsHide: true })
  await writeFile(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWNQ6bv9HwAE9AKN7xCUOQAAAABJRU5ErkJggg==', 'base64'))
  const fixture = async (filePath: string, extension: string, mimeType: string, role: string) => {
    const contentId = createHash('sha256').update(await readFile(filePath)).digest('hex') + extension
    return { filePath, mimeType, artifact: { role, contentId, previewUrl: managedContentPreviewUrl(contentId) } }
  }
  const image = await fixture(imagePath, '.png', 'image/png', 'image')
  const video = await fixture(videoPath, '.mp4', 'video/mp4', 'video')
  const audio = await fixture(audioPath, '.wav', 'audio/wav', 'audio')
  const { result } = await runElectronRendererAudit<{ starts: number; cancels: number; decoded: number[] }>({
    label: 'canvas-asset-local-media', width: 820, height: 600, graphics: 'warp',
    mediaFixtures: {
      [image.artifact.previewUrl]: image,
      [video.artifact.previewUrl]: video,
      [audio.artifact.previewUrl]: audio,
      'hoodmagic-image://artifact/photo': image,
      'hoodmagic-media://artifact/camera': video,
    },
    module: `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import { createElement as h, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core';
import { CanvasStageOverlays } from '/src/renderer/src/features/canvas/components/CanvasStageOverlays.tsx';
import { canvasNodeTypes } from '/src/renderer/src/components/workflow/CanvasNodeTypes.ts';
import { toFlowNodes } from '/src/renderer/src/workflow/workflowAdapter.ts';
import { CanvasFlowStage } from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import { CanvasWorkflowNodeActionsProvider } from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import { assertAudit as check, assertWithinViewport, auditButton as button, clickAudit as click, escapeAudit as escape, nextPaint as paint,
  runRendererAudit, setAuditValue as setValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

const videoArtifact = ${JSON.stringify(video.artifact)}, imageArtifact = ${JSON.stringify(image.artifact)}, audioArtifact = ${JSON.stringify(audio.artifact)};
const asset = (id, type, scheme) => ({ id, type, position: { x: id === 'photo' ? 470 : 170, y: 170 }, data: {
  name: id, assetId: id, assetUrl: scheme + '://artifact/' + id, namespace: 'hoodmagic', status: 'Active', width: 640, height: 480,
} });
const image = asset('photo', 'image_asset', 'hoodmagic-image');
const video = asset('camera', 'video_asset', 'hoodmagic-media');
const missing = { ...image, id: 'missing', data: { ...image.data, assetUrl: 'hoodmagic-project://missing/photo' } };
const workflow = { ...createCanvasPrimaryWorkflow('repository-owner'), revision: 7, nodes: [image, video, missing], edges: [] };
const starts = [], reads = [], cancels = [], jobs = new Map();
const noop = () => {};
let saved = { ...workflow, revision: 6 }, revealLastFrame = false, sourceHasAudio = false;
const api = {
  getWorkflowForCanvasItem: async id => { check(id === 'workspace-item', 'uses Canvas item ID instead of repository owner'); return saved },
  startCanvasLocalMedia: async request => {
    starts.push(request);
    const { workflowId, nodeId, operationId, action } = request;
    check(workflowId === workflow.id && request.expectedGraphRevision === 7, 'pinned saved graph revision');
    check(Object.keys(request).sort().join(',') === 'action,expectedGraphRevision,nodeId,operationId,workflowId', 'dispatch contains only public identity and parameters');
    const base = { workflowId, nodeId, operationId };
    const receipt = { ...base, state: 'succeeded', artifacts: [imageArtifact] };
    if (action.kind === 'extract_frame' && action.frame.mode === 'first') {
      jobs.set(operationId, receipt);
      return { ...base, state: 'running' };
    }
    if (action.kind === 'extract_frame' && action.frame.mode === 'last') {
      jobs.set(operationId, { ...receipt, timestampMs: 958 });
      throw Error('Acknowledgement lost');
    }
    if (action.kind === 'extract_frame' && action.frame.mode === 'at') {
      jobs.set(operationId, { ...base, state: 'running' });
      return jobs.get(operationId);
    }
    if (action.kind === 'separate_av') {
      const result = sourceHasAudio ? { ...receipt, audioStatus: 'extracted', artifacts: [videoArtifact, audioArtifact] }
        : { ...receipt, audioStatus: 'no_track', artifacts: [videoArtifact, { ...imageArtifact, role: 'audio' }] };
      jobs.set(operationId, result);
      return result;
    }
    jobs.set(operationId, receipt);
    return receipt;
  },
  getCanvasLocalMedia: async identity => {
    reads.push(identity);
    const start = starts.find(item => item.operationId === identity.operationId);
    check(start && identity.workflowId === start.workflowId, 'reads the exact original operation');
    const receipt = jobs.get(identity.operationId);
    if (start.action.frame?.mode === 'last' && !revealLastFrame) return { ...receipt, nodeId: 'someone-else' };
    return receipt;
  },
  cancelCanvasLocalMedia: async identity => {
    cancels.push(identity);
    const receipt = jobs.get(identity.operationId);
    check(receipt && identity.workflowId === receipt.workflowId, 'cancels the exact original operation');
    jobs.set(identity.operationId, { ...receipt, state: 'cancelled' });
  },
};
window.videoTool = api;
let select;
function Harness() {
  const stageRef = useRef(null);
  const [selection, setSelection] = useState({ id: video.id, count: 1 });
  select = (id, count = 1) => flushSync(() => setSelection({ id, count }));
  const actions = { language: 'en', workflow, mutationsDisabled: false, runsByNodeId: new Map(), runningNodeIds: new Set(),
    modifiedNodeIds: new Set(), getMentionCandidates: () => [], hasMentionConsumers: () => false, onPromptChange: noop,
    onPromptMentionSelect: () => false, getRunDisabledReason: () => undefined, onRunNode: () => { throw Error('Unexpected generation') } };
  return h(CanvasWorkflowNodeActionsProvider, { value: { workflow: actions, audio: { views: new Map(), modelOptions: [], enabled: true } } },
    h('section', { className: 'canvas-workbench', 'data-workspace-id': 'workspace-item', style: { height: '100vh' } },
      h(CanvasFlowStage, { stageRef, stageAriaLabel: 'Canvas', stageOnKeyDown: noop, spacePanActive: false,
        nodes: toFlowNodes(workflow.nodes).map(node => ({ ...node, selected: node.id === selection.id })), edges: [], nodeTypes: canvasNodeTypes },
        h(CanvasStageOverlays, { nodeTopTools: { workflow, stageRef, selectedNodeId: selection.id,
          selectedNodeCount: selection.count, selectionGestureActive: false } }))));
}
const mount = document.createElement('main'); document.body.append(mount);
const root = createRoot(mount); flushSync(() => root.render(h(Harness)));
const dialog = () => document.querySelector('[role=dialog]');
const status = text => wait(() => dialog()?.querySelector('[role=status]')?.textContent === text, text);
const field = name => dialog().querySelector('[name=' + name + ']');
const choose = value => setValue(dialog().querySelector('[aria-haspopup=listbox]'), value);
const process = () => click(button('Process locally'));
const exact = (actual, expected) => check(JSON.stringify(actual) === JSON.stringify(expected), 'parameters ' + JSON.stringify(actual));

runRendererAudit(async () => {
  const trigger = await wait(() => {
    const el = document.querySelector('.canvas-asset-local-media-trigger');
    return el && getComputedStyle(el).visibility === 'visible' && el;
  }, 'anchored selected video toolbar');
  assertWithinViewport(trigger, 'local media toolbar');
  await click(trigger);
  await wait(dialog, 'local media dialog');
  check(starts.length === 0, 'opening tools does not dispatch');
  await process();
  await wait(() => dialog().querySelector('[role=alert]')?.textContent.includes('Canvas to save'), 'saved revision guard');
  check(starts.length === 0, 'stale graph is never dispatched');
  saved = { ...workflow, nodes: [image, { ...video, data: { ...video.data, assetId: 'replacement', assetUrl: 'hoodmagic-media://artifact/replacement' } }, missing] };
  await process();
  await wait(() => dialog().querySelector('[role=alert]')?.textContent.includes('Canvas to save'), 'saved source binding guard');
  check(starts.length === 0, 'different saved source is never dispatched');
  saved = workflow;
  await process();
  await status('Processing complete');
  exact(starts[0].action, { kind: 'extract_frame', frame: { mode: 'first' } });
  const imagePreview = await wait(() => { const el = dialog().querySelector('img'); return el?.naturalWidth && el }, 'controlled image decoded');
  check(imagePreview.src === imageArtifact.previewUrl, 'image uses the managed locator');
  check(reads.some(value => value.operationId === starts[0].operationId), 'running receipt polled');

  await choose('last');
  await process();
  await status('Operation status unknown');
  check(button('Process locally').disabled && !dialog().querySelector('img'), 'unknown receipt cannot trigger resend or display foreign results');
  check(reads.filter(value => value.operationId === starts[1].operationId).length === 1, 'lost acknowledgement read same ID once');
  revealLastFrame = true;
  await click(button('Check original operation'));
  await status('Processing complete');
  exact(starts[1].action, { kind: 'extract_frame', frame: { mode: 'last' } });
  check(starts.length === 2 && dialog().textContent.includes('958 ms'), 'read-back does not dispatch again');

  await choose('at');
  await setValue(field('atMs'), '-10');
  check(button('Process locally').disabled, 'invalid timestamp disables submission');
  await setValue(field('atMs'), '450');
  await process();
  await status('Processing locally…');
  exact(starts[2].action, { kind: 'extract_frame', frame: { mode: 'at', atMs: 450 } });
  await click(button('Cancel operation'));
  await status('Operation cancelled');
  exact(cancels, [{ workflowId: workflow.id, operationId: starts[2].operationId }]);

  await choose('separate');
  await process();
  await status('Processing complete');
  exact(starts[3].action, { kind: 'separate_av' });
  const videoPreview = await wait(() => { const el = dialog().querySelector('video'); return el?.videoWidth && el }, 'controlled video decoded');
  check(dialog().textContent.includes('Source has no audio track.') && !dialog().querySelector('audio'), 'no-audio result still previews silent video');
  check(videoPreview.currentSrc === videoArtifact.previewUrl, 'video uses the managed locator');
  await escape();
  check(!dialog() && document.activeElement === trigger, 'Escape closes and restores focus');
  await click(trigger);
  await status('Processing complete');
  check(starts.length === 4, 'reopening uses original operation');
  sourceHasAudio = true;
  await process();
  await status('Processing complete');
  exact(starts[4].action, { kind: 'separate_av' });
  const audioPreview = await wait(() => dialog().querySelector('audio'), 'separate audio preview');
  audioPreview.load();
  await wait(() => audioPreview.duration === 1, 'controlled audio decoded');
  check(audioPreview.controls && audioPreview.currentSrc === audioArtifact.previewUrl, 'audio has managed playback controls');
  await escape();

  select('missing'); await paint();
  check(!document.querySelector('.canvas-asset-local-media-trigger'), 'missing original tools hidden');
  select('photo', 2); await paint();
  check(!document.querySelector('.canvas-asset-local-media-trigger'), 'multi-selection tools hidden');
  select('photo'); await paint();
  await click(button('Local media'));
  check(!dialog().querySelector('[aria-haspopup=listbox]'), 'image offers crop and resize only');
  await setValue(field('width'), '321');
  await setValue(field('height'), '241');
  await click(dialog().querySelector('input[type=checkbox]'));
  await setValue(field('x'), '10');
  check(button('Process locally').disabled, 'out of bounds crop disabled');
  await setValue(field('y'), '20');
  await setValue(field('cropWidth'), '600');
  await setValue(field('cropHeight'), '440');
  await process();
  await status('Processing complete');
  check(starts[5].nodeId === image.id, 'dispatch bound to selected image');
  exact(starts[5].action, { kind: 'crop_resize', width: 321, height: 241, crop: { x: 10, y: 20, width: 600, height: 440 } });
  return { starts: starts.length, cancels: cancels.length, decoded: [imagePreview.naturalWidth, videoPreview.videoWidth, audioPreview.duration] };
});
`,
  })
  expect(result).toEqual({ starts: 6, cancels: 1, decoded: [1, 64, 1] })
}, 65000)
