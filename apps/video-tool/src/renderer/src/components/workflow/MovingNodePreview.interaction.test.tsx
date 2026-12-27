import { beforeAll, describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Use the registered editors and the stage's real onMove/onMoveEnd. In particular,
// do not inject width/height or set the motion context directly: React Flow must
// first measure the editors, cull them, and supply the measurements on re-entry.
const scenario = `
import { createElement as h, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '@xyflow/react/dist/style.css'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/canvas.css'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { CanvasFlowStage } from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx'
import { canvasNodeTypes } from '/src/renderer/src/components/workflow/CanvasNodeTypes.ts'
import { WorkflowNodeActionsProvider } from '/src/renderer/src/components/workflow/workflowNodeActions.tsx'
import { toFlowNodes, toFlowEdges } from '/src/renderer/src/workflow/workflowAdapter.ts'
import { assertAudit as check, nextPaint, waitForAudit as wait, runRendererAudit } from '/src/test-support/rendererAuditClient.ts'

const base = createPrimaryWorkflow('motion')
const video = base.nodes.find(n => n.type === 'video_generation').data
const prompt = text => ({ label: 'Prompt', text })
const image = { label: 'Image', size: '1024x1536', prompt: 'Portrait', count: 1, quality: 'auto', outputFormat: 'png' }
const node = (id, type, x, y, data) => ({ id, type, position: { x, y }, data })
const nodes = [
  node('live', 'prompt', 100, 80, prompt('edit this draft')),
  node('prompt', 'prompt', 1300, 80, prompt('New prompt')),
  node('text', 'text_generation', 1700, 80, { label: 'Text', documentText: 'Document draft', generationPrompt: 'Instructions', modelConfigId: 'test' }),
  node('image', 'image_generation', 1300, 500, image),
  node('video', 'video_generation', 1700, 500, { ...video, prompt: 'Landscape' }),
  node('selected', 'prompt', 1300, 950, prompt('Selected')),
  node('running', 'image_generation', 1700, 950, image),
]
const edges = [{ id: 'wire', sourceNodeId: 'prompt', targetNodeId: 'video', sourceHandle: 'text', targetHandle: 'prompt', order: 0 }]
const actions = {
  workflow: { ...base, nodes, edges }, language: 'en', mutationsDisabled: false,
  runsByNodeId: new Map(), runningNodeIds: new Set(['running']), modifiedNodeIds: new Set(),
  getMentionCandidates: () => [], hasMentionConsumers: () => false, getRunDisabledReason: () => undefined,
  onPromptChange() {}, onPromptMentionSelect: () => false, onRunNode() { throw Error('Unexpected generation') },
}
const host = document.body.appendChild(document.createElement('main'))
host.className = 'canvas-workbench'
host.style.cssText = 'position:fixed;inset:0;display:grid;grid-template:100% / 100%'
const root = createRoot(host)
const overview = { x: 0, y: 0, zoom: 0.4 }
const drafts = ['prompt', 'text', 'image', 'video']
const revealed = [...drafts, 'selected', 'running']
const card = id => host.querySelector('.react-flow__node[data-id="' + id + '"] article.workflow-node')
const editor = () => card('live')?.querySelector('.prompt-mention-editor-surface')
const previewIds = () => [...host.querySelectorAll('.workflow-motion-preview')].map(el => el.closest('.react-flow__node').dataset.id).sort()
const wire = () => host.querySelector('.react-flow__edge[data-id="wire"] .react-flow__edge-path')
// Compare world-space endpoints, not SVG serialization or screen coordinates.
const point = (x, y) => [x, y].map(n => Math.round(n * 10) / 10)
function connection() {
  const path = wire()
  const start = path.getPointAtLength(0), end = path.getPointAtLength(path.getTotalLength())
  const anchor = (id, side) => {
    const el = card(id)
    const box = el.getBoundingClientRect()
    const handle = el.querySelector('.react-flow__handle-' + side).getBoundingClientRect()
    const { x, y } = flow.getNode(id).position
    return point(x + (handle[side] - box.left) / flow.getZoom(), y + ((handle.top + handle.bottom) / 2 - box.top) / flow.getZoom())
  }
  return { line: [point(start.x, start.y), point(end.x, end.y)], ports: [anchor('prompt', 'right'), anchor('video', 'left')] }
}
let flow, moving = false
function geometry(id) {
  const el = card(id)
  const ports = [...el.querySelectorAll('.react-flow__handle')].map(handle => ({
    owner: handle.dataset.nodeid, id: handle.dataset.handleid, side: handle.dataset.handlepos,
    direction: handle.classList.contains('source') ? 'source' : 'target', label: handle.getAttribute('aria-label'),
  }))
  return { id, width: el.offsetWidth, height: el.offsetHeight, ports }
}
runRendererAudit(async () => {
  try {
    root.render(h(WorkflowNodeActionsProvider, { value: actions }, h(CanvasFlowStage, {
      stageRef: createRef(), stageAriaLabel: 'Motion test', spacePanActive: false, stageOnKeyDown() {},
      nodeTypes: canvasNodeTypes, defaultNodes: toFlowNodes(nodes).map(n => ({ ...n, selected: n.id === 'selected' })),
      defaultEdges: toFlowEdges(edges), onlyRenderVisibleElements: true, minZoom: overview.zoom,
      defaultViewport: overview, autoPanOnNodeFocus: false, onInit: api => { flow = api },
      onMove: () => { moving = true }, onMoveEnd: () => { moving = false },
    })))
    await wait(() => flow && wire() && nodes.every(n => card(n.id) && flow.getNode(n.id)?.measured?.height), 'measured full editors and edge')
    check(!previewIds().length, 'small zoom alone must not defer editors')
    await nextPaint()
    const before = drafts.map(geometry)
    const initialWire = connection()
    await flow.setViewport({ x: 0, y: 0, zoom: 1 })
    await wait(() => !moving && editor() && revealed.every(id => !card(id)), 'offscreen nodes culled')
    await nextPaint()
    const live = editor()
    live.focus({ preventScroll: true })
    const selection = window.getSelection()
    selection.setBaseAndExtent(live.firstChild, 5, live.firstChild, 9)
    const intact = () => editor() === live && document.activeElement === live && selection.toString() === 'this'
    check(intact(), 'expected a focused, editable selection before zoom')

    // A wheel gesture keeps the real move open until React Flow emits moveEnd.
    // Sample the new DOM in the same turn, not after an arbitrary sleep.
    const pane = host.querySelector('.react-flow__pane')
    flushSync(() => pane.dispatchEvent(new WheelEvent('wheel', {
      view: window, bubbles: true, cancelable: true, clientX: 1, clientY: 1, deltaY: 1000,
    })))
    await wait(() => moving && flow.getZoom() < 0.55 && revealed.every(card), 'overview gesture with newly visible cards')
    const selected = card('selected'), running = card('running')
    const during = {
      intact: intact(), previews: previewIds(), geometry: drafts.map(geometry), wire: connection(),
      contents: drafts.map(id => card(id).querySelector(':scope > span')?.textContent),
      selected: selected.dataset.selected === 'true' && !!selected.querySelector('[contenteditable=true]'),
      running: running.matches('.workflow-node-image-generator'),
    }
    await wait(() => !moving && !previewIds().length, 'moveEnd restores all real editors')
    await nextPaint()
    const after = {
      intact: intact(), geometry: drafts.map(geometry), wire: connection(),
      editors: drafts.map(id => card(id).className),
      selectedPreserved: selected === card('selected'), runningPreserved: running === card('running'),
    }
    return { before, initialWire, during, after }
  } finally { root.unmount() }
})`

type Connection = { line: number[][]; ports: number[][] }
type Audit = {
  before: Array<{ id: string; width: number; height: number; ports: unknown[] }>
  initialWire: Connection
  during: { intact: boolean; previews: string[]; geometry: Audit['before']; wire: Connection; contents: string[]; selected: boolean; running: boolean }
  after: { intact: boolean; geometry: Audit['before']; wire: Connection; editors: string[]; selectedPreserved: boolean; runningPreserved: boolean }
}

describe('MovingNodePreview in a virtualized CanvasFlowStage', () => {
  let audit: Audit
  beforeAll(async () => {
    const { result } = await runElectronRendererAudit<Audit>({
      label: 'moving-node-preview', graphics: 'software', width: 1120, height: 760, timeoutMs: 35_000, module: scenario,
    })
    audit = result
  }, 45_000)

  it('keeps the already mounted prompt editor, focus and text range throughout zoom', () => {
    expect(audit.during.intact).toBe(true)
    expect(audit.after.intact).toBe(true)
  })

  it('uses the measured sizes and real source/target ports for newly revealed drafts', () => {
    expect(audit.during.previews).toEqual(['image', 'prompt', 'text', 'video'])
    expect(audit.during.contents).toEqual(['New prompt', 'Document draft', 'Portrait', 'Landscape'])
    for (const { id, width, height, ports } of audit.before) {
      expect(width).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
      expect(ports).toEqual([
        expect.objectContaining({ owner: id, id: 'context-in', direction: 'target', side: 'left' }),
        expect.objectContaining({ owner: id, id: 'reference-out', direction: 'source', side: 'right' }),
      ])
    }
    expect(audit.during.geometry).toEqual(audit.before)
  })

  it('restores all four full editors with their original geometry and port identities at move end', () => {
    expect(audit.after.editors).toEqual(['prompt', 'text-generator', 'image-generator', 'video-generator'].map(kind =>
      expect.stringContaining('workflow-node-' + kind)))
    expect(audit.after.geometry).toEqual(audit.before)
  })

  it('keeps edge endpoints aligned to the same port positions during and after zoom', () => {
    expect(audit.initialWire.line).toEqual(audit.initialWire.ports)
    expect.soft(audit.during.wire.ports, 'preview port positions').toEqual(audit.initialWire.ports)
    expect.soft(audit.during.wire.line, 'preview edge').toEqual(audit.initialWire.line)
    expect.soft(audit.after.wire.ports, 'editor port positions').toEqual(audit.initialWire.ports)
    expect.soft(audit.after.wire.line, 'restored edge').toEqual(audit.after.wire.ports)
  })

  it('shows full editors immediately for selected and running nodes', () => {
    expect(audit.during.selected).toBe(true)
    expect(audit.during.running).toBe(true)
  })

  it('does not remount full editors already shown during the gesture when it settles', () => {
    expect(audit.after.selectedPreserved).toBe(true)
    expect(audit.after.runningPreserved).toBe(true)
  })
})
