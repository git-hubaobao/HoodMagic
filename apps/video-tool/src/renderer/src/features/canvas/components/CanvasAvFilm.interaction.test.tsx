import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { bundledVideoTranscoder } from '../../../../../main/videos/videoPreviewProxy'
import { managedContentPreviewUrl } from '../../../../../shared/workbench/managedContentLocator'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('restores a human film on cold open, previews Agent history read-only and exports by receipt identity', async () => {
  const tmp = resolve('../../tmp')
  await mkdir(tmp, { recursive: true })
  const directory = await mkdtemp(join(tmp, 'canvas-av-film-media-'))
  const filePath = join(directory, 'film.mp4')
  execFileSync(bundledVideoTranscoder(), ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=64x36:r=24:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', filePath], { windowsHide: true })
  const contentId = createHash('sha256').update(await readFile(filePath)).digest('hex') + '.mp4'
  const previewUrl = managedContentPreviewUrl(contentId)
  const { result } = await runElectronRendererAudit<{ starts: number; exports: number; lists: number }>({
    label: 'canvas-av-film', width: 1120, height: 900, graphics: 'warp',
    mediaFixtures: { [previewUrl]: { filePath, mimeType: 'video/mp4' } },
    module: `
import '@xyflow/react/dist/style.css';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/canvas/components/canvas-sequence.css';
import { createElement as h, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useNodesState } from '@xyflow/react';
import { CanvasFlowStage } from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import { filmWorkflow } from '/src/renderer/src/workflow/canvasAvTestFixture.ts';
import { toFlowNodes, toFlowEdges } from '/src/renderer/src/workflow/workflowAdapter.ts';
import { LocalMediaRecipeContext, LocalMediaRecipeNode } from '/src/renderer/src/features/canvas/components/LocalMediaRecipeNode.tsx';
import { SequenceNodeContext, SequenceNode } from '/src/renderer/src/features/canvas/components/SequenceNode.tsx';
import { auditBridge, assertAudit as check, assertWithinViewport, auditButton as button, clickAudit as click, nextPaint as paint,
  runRendererAudit, setAuditValue as setValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

const workflow = filmWorkflow;
const starts = [], exports = [], lists = [], reads = [], updates = [];
const artifact = { role: 'video', contentId: ${JSON.stringify(contentId)}, previewUrl: ${JSON.stringify(previewUrl)} };
const human = { workflowId: workflow.id, nodeId: 'film', operationId: 'original-human', name: 'Human original',
  workflowRun: true, ownedByHuman: true, state: 'unknown', errorCode: 'workflow_av_receipt_pending' };
const agent = { workflowId: workflow.id, nodeId: 'film', operationId: 'agent-film', name: 'Agent cut',
  workflowRun: true, current: false, state: 'succeeded', artifacts: [artifact] };
const historical = { ...agent, operationId: 'historical-film', name: 'Previous cut' };
let settle = false;
let exportDisposition = 'cancel';
const api = {
  getWorkflowForCanvasItem: async () => workflow,
  listCanvasAvFilms: async identity => { lists.push(identity); return [agent, human, historical]; },
  getCanvasLocalMedia: async identity => {
    reads.push(identity);
    check(identity.workflowId === workflow.id && identity.operationId === human.operationId, 'only original human identity is re-read');
    return settle ? { ...human, state: 'succeeded', errorCode: undefined, artifacts: [artifact] } : human;
  },
  startCanvasLocalMedia: async request => {
    starts.push(request);
    return { ...request, workflowRun: true, state: 'failed', errorCode: 'workflow_av_no_audio_track', name: request.action.name };
  },
  cancelCanvasLocalMedia: async () => { throw new Error('unexpected cancel'); },
  exportCanvasAvFilm: async request => {
    exports.push(request);
    if (exportDisposition === 'fail') throw new Error('unavailable');
    return { cancelled: exportDisposition === 'cancel' };
  },
};
const graph = { ...workflow, nodes: workflow.nodes.filter(node => node.id !== 'source'), edges: workflow.edges.filter(edge => edge.sourceNodeId !== 'source') };
const container = document.createElement('div');
container.className = 'canvas-workbench';
container.style.cssText = 'width:100vw;height:100vh';
document.body.appendChild(container);
const root = createRoot(container);
const nodeTypes = { edit_sequence: SequenceNode, local_media_recipe: LocalMediaRecipeNode };
const props = { api, workflow, itemId: 'item', language: 'en', disabled: false, updateRecipe: (...args) => { updates.push(args); return true; } };
function Harness() {
  const stageRef = useRef(null);
  const [nodes, , onNodesChange] = useNodesState(toFlowNodes(graph.nodes));
  return h(LocalMediaRecipeContext.Provider, { value: props },
    h(SequenceNodeContext.Provider, { value: { language: 'en', workflow, open: () => {} } },
      h(CanvasFlowStage, { nodes, stageRef, stageAriaLabel: 'Canvas', stageOnKeyDown: () => {}, spacePanActive: false, onNodesChange, edges: toFlowEdges(graph.edges), nodeTypes, defaultViewport: { x: 22, y: 30, zoom: 1 } })));
}
const render = () => root.render(h(Harness));
const part = id => container.querySelector('.react-flow__node[data-id="' + id + '"]');
const within = (scope, text) => {
  const found = [...scope.querySelectorAll('button')].find(button => button.textContent.trim() === text);
  check(found, 'button in scope: ' + text);
  return found;
};
runRendererAudit(async () => {
  flushSync(render);
  await wait(() => part('cut')?.textContent.includes('Audio · Split source'), 'timeline names both routed sources');
  check(part('cut').querySelector('[data-handleid=sequencePicture]') && part('cut').querySelector('[data-handleid=sequenceAudio]'), 'timeline renders separate handles');
  check(part('split').querySelector('[data-handleid=silentVideo]') && part('split').querySelector('[data-handleid=separatedAudio]'), 'separation renders separate handles');
  assertWithinViewport(part('film'), 'film output card');
  check(part('film').textContent.includes('Film output'), 'linked render is designated Film output');
  check(lists.length === 0, 'collapsed cards do not list');
  await click(within(part('film'), 'Jobs'));
  await wait(() => reads.length && part('film').textContent.includes('waiting for a receipt'), 'cold open restores only the human receipt');
  check(within(part('film'), 'Render film').disabled, 'pending receipt blocks a duplicate render');
  check(lists.length === 1 && starts.length === 0 && reads.every(item => item.operationId === human.operationId), 'read-back does not list repeatedly or dispatch');
  const history = part('film').querySelector('[aria-label="Film history"]');
  await wait(() => history.querySelector('video')?.videoWidth === 64, 'latest Agent film loads managed preview metadata');
  check(history.textContent.includes('earlier inputs or revision'), 'stale Agent output is identified');
  await click(within(history, 'Export film'));
  check(!history.querySelector('[role=alert]'), 'cancelled file dialog is neutral');
  exportDisposition = 'fail';
  await click(within(history, 'Previous cut · Read-only'));
  await click(within(history, 'Export film'));
  await wait(() => history.textContent.includes('Could not export this film'), 'export has a recoverable error');
  check(exports[0].operationId === agent.operationId && exports[1].operationId === historical.operationId && exports.every(r => r.workflowId === workflow.id && r.nodeId === 'film'), 'export sends precisely the two selected receipts');
  settle = true;
  await wait(() => part('film').textContent.includes('Human original · Film ready'), 'same-identity poll settles human film');
  exportDisposition = 'success';
  await click(within(part('film').querySelector('.canvas-av-result'), 'Export film'));
  await wait(() => part('film').textContent.includes('Film exported.'), 'human result exports too');
  check(exports[2].operationId === human.operationId, 'human export retains original identity');
  check(lists.length === 1, 'polling the receipt did not poll history');
  await click(within(history, 'Refresh films'));
  await wait(() => lists.length === 2, 'history refresh is explicit');
  await paint();
  await auditBridge().capture('film-result-and-history');
  await setValue(part('film').querySelector('input[type=text]'), '  Second film  ');
  await click(within(part('film'), 'Render film'));
  await wait(() => part('film').textContent.includes('produced no audio track'), 'specific run blocker is shown');
  check(starts.length === 1 && starts[0].nodeId === 'film' && starts[0].expectedGraphRevision === 7 &&
    starts[0].action.kind === 'run_recipe' && starts[0].action.name === 'Second film', 'only film dispatch receives optional name');
  await click(within(part('film'), 'Jobs'));
  await click(within(part('split'), 'Jobs'));
  await click(within(part('split'), 'Settings'));
  const track = document.querySelector('dialog input[type=number], [role=dialog] input[type=number]');
  check(track && track.value === '1', 'audio track defaults to 1 in UI');
  await setValue(track, '2');
  await click(button('Save recipe'));
  await wait(() => updates.length === 1, 'settings are persisted through workflow update');
  check(updates[0][0] === 'split' && updates[0][2].audioStreamIndex === 1, 'track 2 maps to audio stream index 1');
  return { starts: starts.length, exports: exports.length, lists: lists.length };
});
`,
  })
  expect(result).toEqual({ starts: 1, exports: 3, lists: 2 })
}, 65_000)
