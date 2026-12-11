import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('restores the exact remounted timeline after the leave barrier releases focus and keeps connected appends revision scoped', async () => {
  const { result } = await runElectronRendererAudit<{ selected: string[]; calls: number }>({
    label: 'canvas-edit-project-return', width: 1024, height: 768, graphics: 'warp',
    module: `
import '@xyflow/react/dist/style.css';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/canvas/components/canvas-sequence.css';
import { createElement as h, useCallback, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ReactFlow, ReactFlowProvider, useNodesState, useReactFlow } from '@xyflow/react';
import { SequenceNode, SequenceNodeContext } from '/src/renderer/src/features/canvas/components/SequenceNode.tsx';
import { useCanvasEditProjectReturn } from '/src/renderer/src/features/canvas/hooks/useCanvasEditProjectReturn.ts';
import { VideoEditingNavigation } from '/src/renderer/src/features/videoEditing/VideoEditingNavigation.ts';
import { ConnectedEditProjectSources } from '/src/renderer/src/features/videoEditing/ConnectedEditProjectSources.tsx';
import { navigateWorkspace } from '/src/renderer/src/app/workspaceNavigation.ts';
import { workspaceLeaveBarrier } from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import { filmWorkflow } from '/src/renderer/src/workflow/canvasAvTestFixture.ts';
import { assertAudit as check, assertWithinViewport, auditButton as button, clickAudit as click, setAuditValue as select,
  runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';

const workflowId = filmWorkflow.id, workflowOwnerId = filmWorkflow.projectId, projectId = 'linked-edit-project';
const manual = { id: 'manual', sourceNodeId: 'source', sourceHandle: 'video', targetNodeId: 'cut', targetHandle: 'sequenceMedia', order: 0 };
const linked = { ...filmWorkflow, nodes: filmWorkflow.nodes.map(node => node.type === 'edit_sequence' ?
  { ...node, data: { ...node.data, editProjectId: projectId } } : node), edges: [...filmWorkflow.edges, manual] };
const cut = linked.nodes.find(node => node.id === 'cut');
const canvas = { workflowId, workflowOwnerId, nodeId: 'cut', legacySequenceRevision: 0 };
const target = { source: 'canvas', ...canvas, editProjectId: projectId, workspaceItemId: 'original-canvas' };
const flowTypes = { edit_sequence: SequenceNode };
const selected = [], returned = [], calls = [];
let current, failRead = false, pendingRead;
const listeners = new Set();
const reader = {
  subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
  read: async link => {
    check(link.workflowOwnerId === workflowOwnerId && link.workflowId === workflowId && link.nodeId === cut.id, 'exact reader identity');
    if (failRead) throw Error('Canvas bridge offline');
    if (pendingRead) return pendingRead;
    return current;
  },
};
const publish = workflow => flushSync(() => { for (const listener of listeners) listener({ type: 'document_updated', workflow }) });
const append = async source => {
  calls.push(source);
  throw Error('The source was disconnected before the write');
};
const open = () => {};
const context = { open, canAdoptLegacy: true, onError: error => { throw Error(error) }, api: {
  getEditProject: async id => ({ id, revision: 0, sequence: cut.data.sequence }), onEditProjectChanged: () => () => {},
} };
const finish = found => returned.push(found);
function Canvas({ graph }) {
  const canvasElementRef = useRef(null), reactFlow = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState([
    {...cut, id: 'lookalike', position: {x: 30, y: 30}, selected: true}, {...cut, position: {x: 1600, y: 200}},
  ]);
  const selectCanvasNodes = useCallback((ids, primary) => {
    selected.push(...ids); setNodes(nodes => nodes.map(node => ({ ...node, selected: node.id === primary })));
  }, [setNodes]);
  useCanvasEditProjectReturn({ itemId: target.workspaceItemId, editProjectReturn: returned.length ? undefined : target, onEditProjectReturn: finish },
    { history: { present: graph }, canvasElementRef, reactFlow, selectCanvasNodes });
  return h('div', { ref: canvasElementRef, style: {height: 540} },
    h(VideoEditingNavigation.Provider, { value: context }, h(SequenceNodeContext.Provider, { value: { language: 'en', workflow: graph, open } },
      h(ReactFlow, { nodeTypes: flowTypes, nodes, onNodesChange }))));
}
const root = createRoot(document.body.appendChild(document.createElement('div')));
const Mount = ({ children }) => h('div', { className: 'view-stage', style: { height: 650 } }, children);
const render = children => flushSync(() => root.render(h(Mount, null, children)));
const available = text => [...document.querySelectorAll('button')].some(node => node.textContent.trim() === text);
runRendererAudit(async () => {
  render(h('button', null, 'Current editor'));
  let permit;
  const unregister = workspaceLeaveBarrier.register({ id: 'editor-save', prepare: () => new Promise(resolve => { permit = resolve }) });
  const destination = navigateWorkspace(() => render(h(ReactFlowProvider, null, h(Canvas, { graph: linked }))));
  await wait(() => permit, 'save barrier entered');
  check(document.querySelector('.view-stage').inert && !selected.length, 'Canvas selection cannot run before saves settle');
  permit(); await destination; unregister();
  await wait(() => returned.length && document.activeElement?.matches('[data-canvas-edit-project-opener]') &&
    document.activeElement.closest('.react-flow__node').dataset.id === 'cut', 'exact returned timeline opener focused');
  assertWithinViewport(document.activeElement, 'returned opener is on screen');
  check(returned[0] === true && document.querySelector('.react-flow__node.selected').dataset.id === 'cut', 'select exact node, not same-name sibling');
  returned.length = 0;
  render(null);
  render(h(ReactFlowProvider, null, h(Canvas, { graph: { ...linked, nodes: [] } })));
  await wait(() => returned[0] === false, 'remount reports the deleted target');

  let resolveRead;
  pendingRead = new Promise(resolve => { resolveRead = resolve });
  const connections = () => h(ConnectedEditProjectSources, { canvas, projectId, reader, language: 'en', disabled: false, append });
  render(connections());
  await wait(() => document.body.innerText.includes('Reading Canvas connections'), 'initial loading');
  publish({ ...linked, revision: 8, edges: filmWorkflow.edges });
  resolveRead(linked); pendingRead = undefined;
  await wait(() => document.body.innerText.includes('No media is connected'), 'no connections, not stale read');
  check(!available('Append to end of track'), 'stale connected asset not offered');
  publish({ ...linked, revision: 9, nodes: linked.nodes.map(node => node.id === 'source' ?
    { ...node, data: { ...node.data, placeholder: true } } : node) });
  await wait(() => document.body.innerText.includes('The connected sources are unavailable'), 'placeholder state separate from no connections');
  publish({ ...linked, revision: 10 });
  await select(button('Choose connected Canvas media'), 'source');
  current = { ...linked, revision: 11, edges: filmWorkflow.edges };
  await click(button('Append to end of track'));
  await wait(() => document.body.innerText.includes('No media is connected') && document.body.innerText.includes('was disconnected'), 're-read after reject; preserve write feedback');
  check(calls.length === 1 && calls[0].sourceNodeId === 'source' && calls[0].expectedGraphRevision === 10 &&
    calls[0].workflowId === workflowId && !available('Append to end of track'), 'one append with the observed graph revision, no retarget or replay');
  render(null); failRead = true; render(connections());
  await wait(() => document.body.innerText.includes('Could not read Canvas connections'), 'read error distinct from empty');
  failRead = false; current = undefined;
  await click(button('Reload Canvas connections'));
  await wait(() => document.body.innerText.includes('linked Canvas or timeline node is unavailable'), 'missing graph distinct from read error');
  return { selected, calls: calls.length };
});
`,
  })
  expect(result.selected).toContain('cut')
  expect(result.calls).toBe(1)
}, 55_000)
