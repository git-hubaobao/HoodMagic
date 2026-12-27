import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Keep React Flow's hook, DOM lookup, microtask and RAF intact. Its public
// useUpdateNodeInternals passes triggerFitView:false; the shared observer does not.
const fixture = `
import { createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ReactFlow, ReactFlowProvider, useStoreApi } from '@xyflow/react'
import { NodeInternalsBatcherProvider, useMediaNodeInternals } from '/src/renderer/src/components/workflow/nodeInternalsBatcher.ts'
import { assertAudit as check, nextPaint, waitForAudit as wait, runRendererAudit } from '/src/test-support/rendererAuditClient.ts'

const host = document.body.appendChild(document.createElement('main'))
host.className = 'canvas-workbench'
host.style.cssText = 'position:fixed;inset:0'
const root = createRoot(host)
let store
function CaptureStore() { store = useStoreApi(); return null }
const render = child => flushSync(() => root.render(h(StrictMode, null,
  h(ReactFlowProvider, null, h(CaptureStore), h(NodeInternalsBatcherProvider, null, child)))))
const explicit = [], observed = []
function traceMeasurements() {
  render(null)
  const update = store.getState().updateNodeInternals
  store.setState({ domNode: host, updateNodeInternals(updates, options) {
    const ids = [...updates.keys()].sort()
    if (options?.triggerFitView === false) explicit.push(ids)
    else observed.push(...ids)
    return update(updates, options)
  } })
}
async function batches() {
  await nextPaint()
  return explicit.splice(0)
}
`

it('runs the media hook through StrictMode, ID reuse, pending cleanup and the no-observer fallback', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'media-internals-hook', timeoutMs: 25_000,
    module: fixture + `
function Probe({ id, width, height }) {
  useMediaNodeInternals(id, width, height)
  return h('div', { className: 'react-flow__node', 'data-id': id, style: { width, height } })
}
// Key by slot, not ID: changing the ID must reset the same hook instance.
const show = (...items) => render(items.map(([id, width, height], key) =>
  h(Probe, { key, id, width, height })))
runRendererAudit(async () => {
  traceMeasurements()
  const observer = window.ResizeObserver
  try {
    show(['first', 100, 80])
    const mount = await batches()
    show(['first', 120, 80])
    const widthOnly = await batches()
    // Two synchronous commits before the batcher's microtask can run.
    show(['first', 140, 80])
    show(['replacement', 120, 80])
    const replaced = await batches()
    show(['replacement', 120, 90])
    const heightOnly = await batches()
    show(['replacement', 120, -1])
    show(['replacement', 0, 90])
    const invalid = await batches()
    show(['replacement', 120, 90])
    const restored = await batches()
    show(['replacement', 140, 90])
    show()
    const cancelled = await batches()
    window.ResizeObserver = undefined
    show(['a', 100, 80], ['b', 100, 80], ['empty', 100, 0])
    const fallback = await batches()
    show(['a', 100, 80], ['b', 100, 80])
    const unchanged = await batches()
    show(['a', 110, 80], ['b', 100, 90])
    show(['a', 110, 80])
    const survivor = await batches()
    return { mount, widthOnly, replaced, heightOnly, invalid, restored, cancelled, fallback, unchanged, survivor }
  } finally {
    window.ResizeObserver = observer
    root.unmount()
  }
})`,
  })
  expect(result).toEqual({
    mount: [], widthOnly: [['first']], replaced: [], heightOnly: [['replacement']], invalid: [], restored: [['replacement']],
    cancelled: [], fallback: [['a', 'b']], unchanged: [], survivor: [['a']],
  })
}, 35_000)

it('observes real asset, image and video cards on mount and batches only changed or restored geometry', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'media-internals-cards', width: 1200, height: 760, timeoutMs: 30_000,
    module: fixture + `
import '@xyflow/react/dist/style.css'
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/canvas.css'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { WorkflowNodeActionsProvider } from '/src/renderer/src/components/workflow/workflowNodeActions.tsx'
import { ImageAssetWorkflowNode } from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx'
import { ImageGenerationWorkflowNode } from '/src/renderer/src/components/workflow/ImageGenerationWorkflowNode.tsx'
import { VideoGenerationWorkflowNode } from '/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx'

const nodeTypes = { image_asset: ImageAssetWorkflowNode, image_generation: ImageGenerationWorkflowNode, video_generation: VideoGenerationWorkflowNode }
const base = createPrimaryWorkflow('test')
const nodes = [
  { id: 'asset', type: 'image_asset', position: { x: 40, y: 80 }, data: {
    assetId: 'missing', assetUrl: 'hoodmagic-project://missing/missing', name: 'Asset', namespace: 'hoodmagic', status: 'Unknown', width: 300, height: 300 } },
  { id: 'image', type: 'image_generation', position: { x: 400, y: 80 }, data: {
    label: 'Image', size: '1024x1024', prompt: '', count: 1, quality: 'auto', outputFormat: 'png' } },
  { ...base.nodes.find(n => n.type === 'video_generation'), id: 'video', position: { x: 760, y: 80 } },
]
const actions = {
  language: 'en', runsByNodeId: new Map(), runningNodeIds: new Set(), modifiedNodeIds: new Set(),
  getMentionCandidates: () => [], hasMentionConsumers: () => false, getRunDisabledReason: () => undefined,
  mutationsDisabled: false, onRunNode: () => { throw Error('unexpected generation') },
}
let flow
function display(current) {
  render(h(WorkflowNodeActionsProvider, { value: { ...actions, workflow: { ...base, nodes: current, edges: [] } } },
    h(ReactFlow, { nodes: current, nodeTypes, onlyRenderVisibleElements: true, onInit: api => { flow = api } })))
}
const card = id => host.querySelector('.react-flow__node[data-id="' + id + '"] article')
const measured = () => nodes.every(({ id }) => {
  const element = card(id)?.closest('.react-flow__node')
  const size = store.getState().nodeLookup.get(id)?.measured
  return element && element.offsetWidth > 0 && element.offsetHeight > 0 &&
    size?.width === element.offsetWidth && size.height === element.offsetHeight
})
const sizes = () => nodes.map(({id}) => [card(id).offsetWidth, card(id).offsetHeight])
runRendererAudit(async () => {
  traceMeasurements()
  try {
    display(nodes)
    await wait(() => flow && measured() && nodes.every(n => observed.includes(n.id)), 'three observed card dimensions')
    const mount = await batches()
    const initial = sizes()
    const firstAsset = card('asset')
    await flow.setViewport({ x: -3000, y: 0, zoom: 1.5 })
    await wait(() => nodes.every(n => !card(n.id)), 'offscreen cards unmounted')
    observed.length = 0
    await flow.setViewport({ x: 0, y: 0, zoom: 1 })
    await wait(() => measured() && nodes.every(n => observed.includes(n.id)), 'shared observer on remount')
    check(firstAsset !== card('asset'), 'viewport return must mount new DOM')
    const remount = await batches()
    const sameRatio = [{ width: 600, height: 600 }, { size: '1536x1536' }, { ratio: '16:9' }]
    display(nodes.map((node, i) => ({ ...node, selected: true, data: { ...node.data, ...sameRatio[i] } })))
    await wait(() => nodes.every(n => card(n.id)?.dataset.selected === 'true'), 'selection rerender')
    const unchanged = await batches()
    const changes = [{ width: 600 }, { size: '1024x1536' }, { ratio: '9:16' }]
    const resized = nodes.map((node, i) => ({ ...node, data: { ...node.data, ...changes[i] } }))
    display(resized)
    const changed = await batches()
    await wait(measured, 'resized cards measured by React Flow')
    const next = sizes()
    check(next.every((size, i) => size.some((v, axis) => v !== initial[i][axis])), 'every real card resized: ' + JSON.stringify({initial,next}))
    display([nodes[0], resized[1], resized[2]])
    const onlyAsset = await batches()
    display(nodes)
    const restored = await batches()
    await wait(measured, 'restored geometry')
    check(JSON.stringify(sizes()) === JSON.stringify(initial), 'original dimensions restored')
    return { mount, remount, unchanged, changed, onlyAsset, restored, initial, next }
  } finally { root.unmount() }
})`,
  })
  expect(result).toMatchObject({
    mount: [], remount: [], unchanged: [], changed: [['asset', 'image', 'video']],
    onlyAsset: [['asset']], restored: [['image', 'video']],
  })
}, 40_000)
