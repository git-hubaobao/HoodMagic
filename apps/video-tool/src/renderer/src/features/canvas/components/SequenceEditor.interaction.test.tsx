import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('edits the second source on the same Canvas, saves native patches, and reopens the acknowledged sequence', async () => {
  const { result } = await runElectronRendererAudit<{ operations: string[]; revisions: number[]; duration: number; explicitRenders: number }>({
    label: 'canvas-native-timeline', width: 800, height: 560, graphics: 'warp',
    module: `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import { createElement as h, useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Handle, Position, applyNodeChanges } from '@xyflow/react';
import { reduceCanvasOperations } from '@hoodmagic/video-core';
import { CanvasSequenceHost } from '/src/renderer/src/features/canvas/components/CanvasSequenceHost.tsx';
import { CanvasFlowStage } from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx';
import { canvasNodeTypes } from '/src/renderer/src/components/workflow/CanvasNodeTypes.ts';
import { openingWorkflow } from '/src/renderer/src/features/canvas/application/sequenceEditorFixture.ts';
import { useCanvasDocumentEditing } from '/src/renderer/src/features/canvas/hooks/useCanvasDocumentEditing.ts';
import { useCanvasDocumentPersistence } from '/src/renderer/src/features/canvas/hooks/useCanvasDocumentPersistence.ts';
import { createCanvasNodeController } from '/src/renderer/src/workflow/canvasNodeController.ts';
import { WorkflowSelectionAutosaveGate } from '/src/renderer/src/workflow/canvasLegacyAutosave.ts';
import { acknowledgeCanvasHistory, createHistory } from '/src/renderer/src/workflow/history.ts';
import { reconcileFlowNodes, toFlowNodes, toFlowEdges } from '/src/renderer/src/workflow/workflowAdapter.ts';
import { assertAudit as check, auditBridge as bridge, auditButton as button, assertWithinViewport, clickAudit, nextPaint as paint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

const commands = [], noop = () => {};
const starts = [], reads = [], cancels = [];
let saved = openingWorkflow();
let rendered;
const contentId = 'c'.repeat(64) + '.mp4';
const api = {
  applyCanvasCommand: async command => {
    check(command.expectedGraphRevision === saved.revision, 'stale graph command');
    check(command.operations.length === 1 && command.operations[0].type === 'sequence_patch', 'expected a native patch only');
    const reduction = reduceCanvasOperations(saved, command.operations);
    const receipt = { commandId: command.commandId, graphRevision: saved.revision + 1, changedNodeIds: reduction.changedNodeIds, changedEdgeIds: reduction.changedEdgeIds, appliedAt: saved.updatedAt };
    commands.push(command);
    saved = { ...reduction.workflow, revision: receipt.graphRevision, appliedCanvasCommands: [...(saved.appliedCanvasCommands ?? []), receipt] };
    return { ok: true, result: { ...receipt, workflow: saved, nodeIdentityAssignments: [], duplicate: false } };
  },
  getWorkflowForCanvasItem: async () => structuredClone(saved),
  startCanvasLocalMedia: async request => {
    starts.push(request);
    const node = saved.nodes.find(node => node.id === request.nodeId);
    check(request.expectedGraphRevision === saved.revision && request.action.expectedSequenceRevision === node.data.sequence.revision,
      'render must freeze the acknowledged revisions');
    check(request.action.kind === 'render_sequence' && request.action.width === 1280 && request.action.frameRate.numerator === 30, 'render spec');
    rendered = { workflowId: request.workflowId, operationId: request.operationId, nodeId: request.nodeId,
      sequenceRevision: request.action.expectedSequenceRevision, state: 'running', current: true };
    if (starts.length === 1) throw Error('Simulated lost start acknowledgement');
    return rendered;
  },
  getCanvasLocalMedia: async identity => {
    reads.push(identity);
    check(identity.operationId === rendered.operationId && identity.workflowId === saved.id, 'read uses the active original ID');
    if (starts.length === 1 && reads.length > 1) {
      rendered = { ...rendered, state: 'succeeded', current: false, artifacts: [{ role: 'video', contentId, previewUrl: 'hoodmagic-media://workbench/' + contentId }] };
    }
    return rendered;
  },
  cancelCanvasLocalMedia: async identity => {
    cancels.push(identity);
    check(identity.operationId === rendered.operationId && identity.workflowId === saved.id, 'cancel the original operation');
    rendered = { ...rendered, state: 'cancelled' };
  },
};
const nodeTypes = { edit_sequence: canvasNodeTypes.edit_sequence, video_asset: () => h('div', { style: { width: 100, height: 40 } }, h(Handle, { id: 'reference-out', type: 'source', position: Position.Right })) };
function Surface({initial}) {
  const [history, setHistory] = useState(() => createHistory(initial));
  const [flowNodes, setFlowNodes] = useState(() => toFlowNodes(initial.nodes));
  const historyRef = useRef(history), mountedRef = useRef(true), stageRef = useRef(null), saveTimerRef = useRef(undefined), selectionPromiseRef = useRef(undefined), selectionAutosaveGateRef = useRef(new WorkflowSelectionAutosaveGate());
  const [persistence, setPersistence] = useState({ status: 'idle', acknowledgedRevision: initial.revision });
  const persistenceRef = useRef(persistence), nodeControllerRef = useRef(createCanvasNodeController(initial.nodes));
  const replaceHistory = useCallback(next => { historyRef.current = next; setHistory(next); setFlowNodes(previous => reconcileFlowNodes(previous, next.present.nodes)); }, []);
  const onCanvasAcknowledged = useCallback(ack => replaceHistory(acknowledgeCanvasHistory(historyRef.current, ack.workflow, ack.nodeIdentityAssignments)), [replaceHistory]);
  const persistenceActions = useCanvasDocumentPersistence({ api, initialWorkflow: initial, historyRef, mountedRef, setPersistence, persistenceRef, saveTimerRef, selectionPromiseRef, selectionAutosaveGateRef, onCanvasAcknowledged });
  const documentView = useCanvasDocumentEditing({ cancelPointer: noop, reconcileNodeController: noop, reconcileSelection: noop, historyRef, nodeControllerRef, persistenceRef, reportHistoryIdentityConflict: persistenceActions.reportHistoryIdentityConflict, replaceHistory, scheduleAutosave: persistenceActions.scheduleAutosave });
  const foundation = { historyRef, language: 'en', canvasElementRef: stageRef, persistence, persistenceRef, persistenceActions };
  return h('section', { className: 'canvas-workbench', style: { height: '100vh' } }, h(CanvasSequenceHost, { workflow: history.present, history, foundation, documentView, mediaApi: api, disabled: false },
    h(CanvasFlowStage, { stageRef, stageAriaLabel: 'Canvas', stageOnKeyDown: noop, spacePanActive: false, nodes: flowNodes, onNodesChange: changes => setFlowNodes(previous => applyNodeChanges(changes, previous)), edges: toFlowEdges(history.present.edges), nodeTypes })));
}
const mount = document.createElement('main'); document.body.append(mount);
let root = createRoot(mount);
flushSync(() => root.render(h(Surface, { initial: saved })));
const key = (name, options = {}) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options }));
const slider = side => document.querySelector('[data-trim=' + side + ']');
const dock = () => document.querySelector('.canvas-sequence-editor');
const end = () => saved.nodes.find(node => node.type === 'edit_sequence').data.sequence.tracks[0].clips[1].outMs;
const down = async (target) => {
  const rect = target.getBoundingClientRect();
  const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2);
  check(document.elementFromPoint(x, y)?.closest('[data-trim]') === target, 'trim handle must be visible and hit-testable');
  await bridge().input({ type: 'mouseMove', x, y });
  await bridge().input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  return {x, y};
};

runRendererAudit(async () => {
  const body = await wait(() => document.querySelector('.canvas-sequence-node__body'), 'native timeline node');
  await wait(() => document.querySelectorAll('.react-flow__edge-path').length === 2, 'two native source edges');
  body.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  await wait(dock, 'same Canvas timeline');
  check(document.activeElement.getAttribute('aria-label') === 'Camera two, 2 s', 'focus the second clip on open');
  check(slider('out').getAttribute('aria-valuenow') === '5000', 'initial source out is 5s');
  check(button('Mute source audio').getAttribute('aria-pressed') === 'false', 'source audio is kept');
  assertWithinViewport(dock(), 'dark timeline');
  await bridge().capture('timeline-dark');
  const {x, y} = await down(slider('out'));
  await bridge().input({ type: 'mouseMove', x: x - 40, y, modifiers: ['leftButtonDown'] });
  await wait(() => Number(slider('out').getAttribute('aria-valuenow')) < 5000, 'local drag preview');
  check(commands.length === 0 && end() === 5000, 'drag preview is not a write');
  await bridge().input({ type: 'mouseUp', x: x - 40, y, button: 'left', clickCount: 1 });
  await wait(() => commands.length === 1 && slider('out').getAttribute('aria-disabled') === 'false', 'one acknowledged trim');
  check(end() < 5000, 'trim applied to original native node');
  const trimmed = end();
  key('z', { ctrlKey: true });
  await wait(() => commands.length === 2 && end() === 5000 && !button('Redo timeline edit').disabled, 'local keyboard undo');
  key('z', { ctrlKey: true, shiftKey: true });
  await wait(() => commands.length === 3 && end() === trimmed && !button('Undo timeline edit').disabled, 'local keyboard redo');
  const gesture = await down(slider('out'));
  await bridge().input({ type: 'mouseMove', x: gesture.x - 25, y: gesture.y, modifiers: ['leftButtonDown'] });
  await wait(() => Number(slider('out').getAttribute('aria-valuenow')) < trimmed, 'second local preview');
  key('Escape');
  await bridge().input({ type: 'mouseUp', x: gesture.x - 25, y: gesture.y, button: 'left', clickCount: 1 });
  await paint();
  check(commands.length === 3 && Number(slider('out').getAttribute('aria-valuenow')) === trimmed, 'Escape discards the drag without closing');
  await clickAudit(button('Undo timeline edit'));
  await wait(() => commands.length === 4 && end() === 5000 && !button('Redo timeline edit').disabled, 'five-second duration restored');
  check(document.activeElement.getAttribute('aria-label') === 'Camera two, 2 s', 'click undo keeps focus in the timeline');
  slider('in').focus();
  key('ArrowRight');
  await wait(() => commands.length === 5 && slider('in').getAttribute('aria-valuenow') === '2100' && !button('Undo timeline edit').disabled, 'keyboard trim');
  check(commands[4].operations[0].edits[0].startMs === 2100, 'left trim keeps right edge fixed');
  key('z', { ctrlKey: true });
  await wait(() => commands.length === 6 && !button('Redo timeline edit').disabled, 'undo keyboard trim');
  await clickAudit(button('Mute source audio'));
  await wait(() => commands.length === 7 && button('Mute source audio').getAttribute('aria-pressed') === 'true' && !button('Undo timeline edit').disabled, 'mute through native patch');
  await clickAudit(button('Undo timeline edit'));
  await wait(() => commands.length === 8 && button('Mute source audio').getAttribute('aria-pressed') === 'false' && slider('in').getAttribute('aria-disabled') === 'false', 'restore source audio');
  slider('in').focus();
  key('Escape');
  await wait(() => !dock(), 'closed timeline');
  check(document.activeElement === button('Open timeline: Opening'), 'closing returns focus to opener');

  flushSync(() => root.unmount());
  const reloaded = await api.getWorkflowForCanvasItem();
  root = createRoot(mount);
  flushSync(() => root.render(h(Surface, { initial: reloaded })));
  await wait(() => document.querySelector('[aria-label="Open timeline: Opening"]'), 'reopened canvas');
  await clickAudit(button('Open timeline: Opening'));
  document.documentElement.dataset.theme = 'light';
  await bridge().viewport({ width: 430, height: 400, zoom: 1.25 });
  await paint();
  assertWithinViewport(dock(), 'narrow light timeline');
  assertWithinViewport(button('Close timeline'), 'narrow close button');
  await bridge().capture('timeline-light-narrow');
  const sequence = reloaded.nodes.find(node => node.type === 'edit_sequence').data.sequence;
  const original = openingWorkflow().nodes.find(node => node.type === 'edit_sequence').data.sequence;
  check(sequence.id === original.id && JSON.stringify(sequence.tracks) === JSON.stringify(original.tracks), 'source identity, audio, halves and placement survive a clean renderer mount');
  check(reloaded.edges.length === 2 && button('Undo timeline edit').disabled, 'saved edges reopen without reviving past renderer history');
  check(starts.length === 0 && reads.length === 0 && cancels.length === 0, 'P0 editing and reopening do not touch media execution');

  await clickAudit(button('Render locally'));
  await wait(() => dock().textContent.includes('Render status unknown'), 'lost acknowledgement status');
  check(starts.length === 1 && button('Render locally').disabled, 'uncertain dispatch is not repeated');
  const renderId = starts[0].operationId;
  await clickAudit(button('Close timeline'));
  await clickAudit(button('Open timeline: Opening'));
  await wait(() => reads.length >= 2 && dock().textContent.includes('(not current)'), 'poll original receipt and label older render');
  check(starts.length === 1 && reads.every(read => read.operationId === renderId), 'reopening only queries the original render');
  check(dock().querySelector('video')?.getAttribute('src') === 'hoodmagic-media://workbench/' + contentId, 'preview uses the managed result locator');
  await clickAudit(button('Render locally'));
  await wait(() => dock().textContent.includes('Rendering locally') && !button('Cancel render').disabled, 'running explicit render');
  await clickAudit(button('Cancel render'));
  await wait(() => dock().textContent.includes('Render cancelled'), 'confirm cancellation by reading the receipt');
  check(cancels.length === 1 && starts[1].operationId !== renderId, 'second operation has its own identity');
  return { operations: commands.map(c => c.operations[0].type), revisions: commands.map(c => c.operations[0].expectedSequenceRevision), duration: end(), explicitRenders: starts.length };
});
`,
  })
  expect(result).toEqual({ operations: Array(8).fill('sequence_patch'), revisions: [1, 2, 3, 4, 5, 6, 7, 8], duration: 5000, explicitRenders: 2 })
}, 90_000)
