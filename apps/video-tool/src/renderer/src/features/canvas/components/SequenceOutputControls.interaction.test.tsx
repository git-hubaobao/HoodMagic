import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('inserts named picture and audio, adopts a newer pair, and inserts an explicit paired source range', async () => {
  const { result } = await runElectronRendererAudit<{ reads: number; edits: unknown[] }>({
    label: 'sequence-named-output', width: 850, height: 650, graphics: 'warp',
    module: `
import '/src/renderer/src/styles/renderer.css';
import { createElement as h, useCallback, useContext, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { reduceCanvasOperations, sanitizeEditSequenceOutputIntent } from '@hoodmagic/video-core';
import { filmWorkflow as initial } from '/src/renderer/src/workflow/canvasAvTestFixture.ts';
import { CanvasSequenceHost } from '/src/renderer/src/features/canvas/components/CanvasSequenceHost.tsx';
import { SequenceNodeContext } from '/src/renderer/src/features/canvas/components/SequenceNode.tsx';
import { useCanvasDocumentPersistence } from '/src/renderer/src/features/canvas/hooks/useCanvasDocumentPersistence.ts';
import { WorkflowSelectionAutosaveGate } from '/src/renderer/src/workflow/canvasLegacyAutosave.ts';
import { createHistory, acknowledgeCanvasHistory } from '/src/renderer/src/workflow/history.ts';
import { assertAudit as check, auditButton as button, clickAudit, runRendererAudit, setAuditValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

let saved = initial, operationId = 'first-run', current = false, reads = 0;
const edits = [];
const getSequence = () => saved.nodes.find(node => node.id === 'cut').data.sequence;
const facts = (port, op) => {
  const contentHash = (op === 'first-run' ? 'a' : 'b').repeat(64);
  return { nodeId: 'split', assetId: contentHash + (port === 'silentVideo' ? '.mp4' : '.wav'), contentHash,
    durationMs: op === 'first-run' ? (port === 'silentVideo' ? 2000 : 2600) : (port === 'silentVideo' ? 6000 : 5400), output: { port, operationId: op } };
};
const api = {
  startCanvasLocalMedia: async () => { throw Error('Unexpected render request'); },
  getCanvasLocalMedia: async () => undefined,
  cancelCanvasLocalMedia: async () => {},
  getCanvasSequenceOutput: async req => {
    check(req.workflowId === saved.id && req.nodeId === 'split', 'lookup is scoped to the routed recipe');
    reads++;
    return { workflowId: req.workflowId, nodeId: req.nodeId, operationId, state: 'succeeded', current,
      artifacts: ['silentVideo', 'separatedAudio'].map(port => {
        const source = facts(port, operationId);
        return { role: port === 'silentVideo' ? 'video' : 'audio', contentId: source.assetId,
          previewUrl: 'hoodmagic-media://workbench/' + source.assetId, durationMs: source.durationMs };
      }) };
  },
  applyCanvasCommand: async envelope => {
    const [operation] = envelope.operations, [intent] = sanitizeEditSequenceOutputIntent(operation.edits);
    check(envelope.expectedGraphRevision === saved.revision && envelope.operations.length === 1, 'one native command at the acknowledged revision');
    const clipChanges = 'outputInsert' in intent ? intent.outputInsert.map(item => ({ trackId: item.trackId,
      trackKind: item.port === 'silentVideo' ? 'video' : 'audio', insertClip: { id: item.clipId, source: facts(item.port, item.operationId),
        startMs: item.startMs, inMs: item.inMs, outMs: item.outMs, muted: item.port === 'silentVideo' } }))
      : intent.outputAdopt.map(item => ({ clipId: item.clipId,
        source: facts(getSequence().tracks.flatMap(track => track.clips).find(clip => clip.id === item.clipId).source.output.port, item.operationId) }));
    edits.push(intent);
    const result = reduceCanvasOperations(saved, [{ ...operation, edits: [{ clipChanges }] }]);
    const receipt = { commandId: envelope.commandId, graphRevision: saved.revision + 1,
      changedNodeIds: result.changedNodeIds, changedEdgeIds: result.changedEdgeIds, appliedAt: saved.updatedAt };
    saved = { ...result.workflow, revision: receipt.graphRevision, appliedCanvasCommands: [...(saved.appliedCanvasCommands ?? []), receipt] };
    return { ok: true, result: { ...receipt, workflow: saved, nodeIdentityAssignments: [], duplicate: false } };
  },
};
function Opener() {
  const context = useContext(SequenceNodeContext);
  return h('button', { id: 'open-cut', onClick: event => context.open('cut', event.currentTarget) }, 'Open cut');
}
function Surface() {
  const [history, setHistory] = useState(() => createHistory(initial));
  const historyRef = useRef(history), mountedRef = useRef(true), canvasElementRef = useRef(null), saveTimerRef = useRef(),
    selectionPromiseRef = useRef(), selectionAutosaveGateRef = useRef(new WorkflowSelectionAutosaveGate());
  const [persistence, setPersistence] = useState({ status: 'idle', acknowledgedRevision: initial.revision });
  const persistenceRef = useRef(persistence);
  const onCanvasAcknowledged = useCallback(ack => {
    historyRef.current = acknowledgeCanvasHistory(historyRef.current, ack.workflow, ack.nodeIdentityAssignments, ack.sequenceOutputPatch);
    setHistory(historyRef.current);
  }, []);
  const persistenceActions = useCanvasDocumentPersistence({ api, initialWorkflow: initial, historyRef, mountedRef,
    setPersistence, persistenceRef, saveTimerRef, selectionPromiseRef, selectionAutosaveGateRef, onCanvasAcknowledged });
  const foundation = { historyRef, language: 'en', canvasElementRef, persistence, persistenceRef, persistenceActions };
  return h('main', { ref: canvasElementRef, className: 'canvas-workbench', style: { height: '100vh' } },
    h(CanvasSequenceHost, { workflow: history.present, history, foundation, documentView: {}, mediaApi: api, disabled: false }, h(Opener)));
}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(Surface));
const byId = name => document.querySelector('[data-testid="sequence-output-' + name + '"]');
const dock = () => document.querySelector('.canvas-sequence-editor');
const hasText = text => dock()?.textContent.includes(text);
runRendererAudit(async () => {
  await clickAudit(await wait(() => document.querySelector('#open-cut'), 'timeline opener'));
  await wait(() => hasText('latest run is stale'), 'stale receipt displayed');
  check(byId('source').value === 'split' && byId('insert').disabled, 'a stale recipe cannot be inserted');
  check(![...dock().querySelectorAll('button')].some(item => item.textContent.includes('Render locally')),
    'empty routed timeline uses Film mode');
  current = true;
  await clickAudit(button('Refresh output'));
  await wait(() => !byId('insert').disabled, 'current picture becomes ready');
  await clickAudit(byId('insert'));
  await wait(() => getSequence().revision === 1 && !byId('port').disabled, 'inserted picture acknowledged');
  await setAuditValue(byId('port'), 'separatedAudio');
  await setAuditValue(byId('out-ms'), '2000');
  await wait(() => !byId('insert').disabled, 'audio option becomes ready');
  await clickAudit(byId('insert'));
  await wait(() => getSequence().revision === 2 && !byId('port').disabled, 'inserted audio acknowledged');
  check(byId('adopt').disabled, 'the selected clip already uses the current output');
  operationId = 'second-run';
  await clickAudit(button('Refresh output'));
  await wait(() => !byId('adopt').disabled, 'newer proven run can be adopted');
  const pair = dock().querySelector('input[type=checkbox]:not([data-testid])');
  check(pair, 'matching clip selection is available');
  await clickAudit(pair);
  await clickAudit(byId('adopt'));
  await wait(() => getSequence().revision === 3 && !button('Undo timeline edit').disabled, 'pair saved with undo history');
  check(getSequence().tracks.flatMap(track => track.clips).every(clip => clip.source.output.operationId === 'second-run'), 'pair is stored with exact run ID');
  await clickAudit(byId('insert-pair'));
  await setAuditValue(byId('in-ms'), '2000');
  await setAuditValue(byId('out-ms'), '5000');
  check(byId('insert').disabled, 'pair cannot overlap existing picture');
  await setAuditValue(dock().querySelector('input[type=range]'), '2000');
  await wait(() => !byId('insert').disabled, 'pair fits at playhead 2000');
  await setAuditValue(byId('out-ms'), '5500');
  check(byId('insert').disabled, 'range must fit the shorter audio artifact too');
  await setAuditValue(byId('out-ms'), '5000');
  await clickAudit(byId('insert'));
  await wait(() => getSequence().revision === 4 && !button('Undo timeline edit').disabled, 'pair saved in one revision');
  check(!button('Render locally').disabled, 'a populated timeline with frozen inputs can render locally');
  return { reads, edits: edits.map(edit => 'outputInsert' in edit
    ? edit.outputInsert.map(({ port, startMs, inMs, outMs }) => [port, startMs, inMs, outMs])
    : edit.outputAdopt.map(item => item.operationId)) };
});
`,
  })
  expect(result.reads).toBeGreaterThanOrEqual(4)
  expect(result.edits).toEqual([
    [['silentVideo', 0, 0, 2000]],
    [['separatedAudio', 0, 0, 2000]],
    ['second-run', 'second-run'],
    [['silentVideo', 2000, 2000, 5000], ['separatedAudio', 2000, 2000, 5000]],
  ])
}, 90_000)
