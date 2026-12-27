import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { WorkflowNodeActions } from './workflowNodeActions'
import { createWorkflowNodeActionsStore } from './workflowNodeActionsStore'

it('refreshes fixed video source consumers when the source artifact view arrives', () => {
  const graph = {...workflow, nodes:[{id:'source',type:'video_generation',data:{}},{id:'editor',type:'video_generation',data:{primarySourceNodeId:'source'}}],edges:[]} as unknown as WorkflowDocument
  const initial = actions({workflow:graph,videoGenerationViews:new Map()})
  const store = createWorkflowNodeActionsStore(initial)
  const listener = vi.fn()
  store.getSnapshot('editor')
  store.subscribe('editor',listener)
  const view = {runtimeV2Enabled:true,runs:[],artifacts:[]} as const
  store.update({...initial,videoGenerationViews:new Map([['source',view]])})
  expect(listener).toHaveBeenCalledTimes(1)
  expect(store.getSnapshot('editor').videoGenerationViews?.get('source')).toBe(view)
})

const workflow = Object.freeze({
  id: 'workflow-runtime-store',
  nodes: Object.freeze([]),
  edges: Object.freeze([]),
}) as unknown as WorkflowDocument

const getMentionCandidates = (): readonly [] => []
const hasMentionConsumers = (): boolean => false
const onPromptChange = (): void => undefined
const onPromptMentionSelect = (): boolean => false
const onRunNode = (): void => undefined
const getRunDisabledReason = (): undefined => undefined

const actions = (overrides: Partial<WorkflowNodeActions> = {}): WorkflowNodeActions => ({
  language: 'en',
  workflow,
  mutationsDisabled: false,
  runsByNodeId: new Map(),
  runningNodeIds: new Set(),
  modifiedNodeIds: new Set(),
  getMentionCandidates,
  hasMentionConsumers,
  onPromptChange,
  onPromptMentionSelect,
  onRunNode,
  getRunDisabledReason,
  ...overrides,
})

const largeWorkflow = (
  edges: WorkflowDocument['edges'] = Array.from({ length: 700 }, (_, index) => ({
    id: `edge-${index}`,
    sourceNodeId: `node-${index % 100}`,
    sourceHandle: 'text' as const,
    targetNodeId: `node-${100 + (index % 350)}`,
    targetHandle: 'prompt' as const,
    order: Math.floor(index / 350),
  })),
): WorkflowDocument =>
  ({
    id: 'workflow-runtime-store-large',
    projectId: 'project-runtime-store-large',
    name: 'Runtime store benchmark',
    version: 1,
    revision: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: Array.from({ length: 500 }, (_, index) => ({
      id: `node-${index}`,
      type: 'prompt' as const,
      position: { x: (index % 25) * 240, y: Math.floor(index / 25) * 160 },
      data: { label: `Prompt ${index}`, text: `Prompt ${index}` },
    })),
    edges,
    createdAt: '2026-07-29T00:00:00.000Z',
    updatedAt: '2026-07-29T00:00:00.000Z',
  }) as WorkflowDocument

const observedEdgeIterations = (
  edges: WorkflowDocument['edges'],
): Readonly<{ edges: WorkflowDocument['edges']; count: () => number; reset: () => void }> => {
  let iterations = 0
  const observed = [...edges]
  Object.defineProperty(observed, Symbol.iterator, {
    configurable: true,
    value: function iterator() {
      iterations += 1
      return Array.prototype[Symbol.iterator].call(this) as ArrayIterator<WorkflowDocument['edges'][number]>
    },
  })
  return {
    edges: observed,
    count: () => iterations,
    reset: () => {
      iterations = 0
    },
  }
}

describe('WorkflowNodeActionsStore', () => {
  it('projects once per provider snapshot even for multiple consumers and refreshes offscreen reads', () => {
    const initial = actions({ workflow: largeWorkflow() })
    const reads = vi.spyOn(initial.runsByNodeId, 'get')
    const store = createWorkflowNodeActionsStore(initial)
    const first = store.getSnapshot('node-100')
    const cost = reads.mock.calls.length
    expect(cost).toBeGreaterThan(0)
    for (let i = 0; i < 20; i++) expect(store.getSnapshot('node-100')).toBe(first)
    expect(reads).toHaveBeenCalledTimes(cost)
    store.update({ ...initial, modifiedNodeIds: new Set(['node-100']) })
    const updated = store.getSnapshot('node-100')
    expect(updated).not.toBe(first)
    expect(updated.modifiedNodeIds.has('node-100')).toBe(true)
    expect(store.getSnapshot('node-100')).toBe(updated)
  })

  it('notifies only the node whose normalized runtime projection changed', () => {
    const initial = actions()
    const store = createWorkflowNodeActionsStore(initial)
    const nodeAListener = vi.fn()
    const nodeBListener = vi.fn()
    const nodeABefore = store.getSnapshot('node-a')
    const nodeBBefore = store.getSnapshot('node-b')
    const unsubscribeA = store.subscribe('node-a', nodeAListener)
    const unsubscribeB = store.subscribe('node-b', nodeBListener)
    const nodeARuns = Object.freeze([Object.freeze({ id: 'run-a' })]) as unknown as readonly WorkflowNodeRun[]

    store.update(
      actions({
        runsByNodeId: new Map([['node-a', nodeARuns]]),
        runningNodeIds: new Set(['node-a']),
      }),
    )

    expect(nodeAListener).toHaveBeenCalledTimes(1)
    expect(nodeBListener).not.toHaveBeenCalled()
    expect(store.getSnapshot('node-a')).not.toBe(nodeABefore)
    expect(store.getSnapshot('node-a').runsByNodeId.get('node-a')).toBe(nodeARuns)
    expect(store.getSnapshot('node-b')).toBe(nodeBBefore)
    unsubscribeA()
    unsubscribeB()
  })

  it('reuses node snapshots when a parent recreates equivalent aggregate collections', () => {
    const initial = actions()
    const store = createWorkflowNodeActionsStore(initial)
    const listener = vi.fn()
    const before = store.getSnapshot('node-a')
    const unsubscribe = store.subscribe('node-a', listener)

    store.update(
      actions({
        runsByNodeId: new Map(),
        runningNodeIds: new Set(),
        modifiedNodeIds: new Set(),
      }),
    )

    expect(store.getSnapshot('node-a')).toBe(before)
    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('projects detach activity only to the affected node', () => {
    const store = createWorkflowNodeActionsStore(actions({ detachingAssetNodeIds: new Set() }))
    const nodeAListener = vi.fn()
    const nodeBListener = vi.fn()
    store.getSnapshot('node-a')
    store.getSnapshot('node-b')
    store.subscribe('node-a', nodeAListener)
    store.subscribe('node-b', nodeBListener)

    store.update(actions({ detachingAssetNodeIds: new Set(['node-a']) }))

    expect(nodeAListener).toHaveBeenCalledOnce()
    expect(nodeBListener).not.toHaveBeenCalled()
    expect(store.getSnapshot('node-a').detachingAssetNodeIds).toEqual(new Set(['node-a']))
    expect(store.getSnapshot('node-b').detachingAssetNodeIds).toEqual(new Set())
  })

  it('projects image editor ownership to the affected node only', () => {
    const store = createWorkflowNodeActionsStore(actions())
    const nodeAListener = vi.fn()
    const nodeBListener = vi.fn()
    store.getSnapshot('node-a')
    store.getSnapshot('node-b')
    store.subscribe('node-a', nodeAListener)
    store.subscribe('node-b', nodeBListener)

    store.update(actions({ editingImageNodeId: 'node-a' }))

    expect(nodeAListener).toHaveBeenCalledTimes(1)
    expect(nodeBListener).not.toHaveBeenCalled()
    expect(store.getSnapshot('node-a').editingImageNodeId).toBe('node-a')
    expect(store.getSnapshot('node-b').editingImageNodeId).toBeUndefined()
  })

  it('dispatches through the latest callbacks without invalidating equivalent node snapshots', () => {
    const firstRun = vi.fn()
    const nextRun = vi.fn()
    const store = createWorkflowNodeActionsStore(
      actions({
        onRunNode: firstRun,
        providerOptions: [{ id: 'provider-1', name: 'Provider' }],
      }),
    )
    const listener = vi.fn()
    const before = store.getSnapshot('node-a')
    store.subscribe('node-a', listener)

    store.update(
      actions({
        onRunNode: nextRun,
        providerOptions: [{ id: 'provider-1', name: 'Provider' }],
      }),
    )
    store.getSnapshot('node-a').onRunNode('node-a')

    expect(firstRun).not.toHaveBeenCalled()
    expect(nextRun).toHaveBeenCalledWith('node-a')
    expect(store.getSnapshot('node-a')).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })

  it('keeps a real 500-node/700-edge runtime update scoped without rescanning the graph', () => {
    const observed = observedEdgeIterations(largeWorkflow().edges)
    const populatedWorkflow = largeWorkflow(observed.edges)
    const runObjects = Array.from({ length: 500 }, (_, index) =>
      Object.freeze({ id: `run-${index}` }),
    ) as unknown as readonly WorkflowNodeRun[]
    const initialRuns = new Map(runObjects.map((run, index) => [`node-${index}`, Object.freeze([run])] as const))
    const store = createWorkflowNodeActionsStore(actions({ workflow: populatedWorkflow, runsByNodeId: initialRuns }))
    const listeners = Array.from({ length: 500 }, () => vi.fn())
    listeners.forEach((listener, index) => {
      const nodeId = `node-${index}`
      store.getSnapshot(nodeId)
      store.subscribe(nodeId, listener)
    })
    observed.reset()
    const changedRuns = Object.freeze([Object.freeze({ id: 'run-317' })]) as unknown as readonly WorkflowNodeRun[]
    const regroupedRuns = new Map(runObjects.map((run, index) => [`node-${index}`, Object.freeze([run])] as const))
    regroupedRuns.set('node-317', changedRuns)

    store.update(
      actions({
        workflow: populatedWorkflow,
        runsByNodeId: regroupedRuns,
        runningNodeIds: new Set(['node-317']),
      }),
    )

    expect(listeners[317]).toHaveBeenCalledTimes(1)
    expect(listeners.reduce((total, listener) => total + listener.mock.calls.length, 0)).toBe(1)
    expect(observed.count()).toBe(0)
  })

  it('reindexes a 500-node/700-edge graph once and skips unrelated node subscribers', () => {
    const observed = observedEdgeIterations(largeWorkflow().edges)
    const initialWorkflow = largeWorkflow(observed.edges)
    const store = createWorkflowNodeActionsStore(actions({ workflow: initialWorkflow }))
    const listeners = Array.from({ length: 500 }, () => vi.fn())
    listeners.forEach((listener, index) => {
      const nodeId = `node-${index}`
      store.getSnapshot(nodeId)
      store.subscribe(nodeId, listener)
    })
    observed.reset()
    const changedNode = initialWorkflow.nodes[499]
    if (!changedNode || changedNode.type !== 'prompt') {
      throw new Error('Expected the large graph fixture to contain prompt nodes.')
    }
    const nextWorkflow: WorkflowDocument = {
      ...initialWorkflow,
      revision: initialWorkflow.revision + 1,
      updatedAt: '2026-07-29T00:01:00.000Z',
      nodes: initialWorkflow.nodes.map((node) =>
        node.id === changedNode.id ? { ...changedNode, data: { ...changedNode.data, label: 'Changed prompt' } } : node,
      ),
    }

    store.update(actions({ workflow: nextWorkflow }))

    expect(listeners[499]).toHaveBeenCalledOnce()
    expect(listeners.reduce((total, listener) => total + listener.mock.calls.length, 0)).toBe(1)
    expect(observed.count()).toBe(1)
  })
})

it('projects a fixed result input owner and refreshes the dependent composer when that owner view changes', () => {
  const document = {
    ...largeWorkflow([]),
    nodes: [
      {
        id: 'owner',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Owner',
          providerProfileId: '',
          modelConfigId: '',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
      {
        id: 'fixed',
        type: 'image_result',
        position: { x: 0, y: 0 },
        data: {
          name: 'Fixed A',
          binding: { mode: 'pinned', sourceNodeId: 'owner', runId: 'run-A', artifactId: 'artifact-A' },
        },
      },
      { id: 'target', type: 'video_generation', position: { x: 0, y: 0 }, data: { label: 'Target' } },
      { id: 'unrelated', type: 'prompt', position: { x: 0, y: 0 }, data: { text: '' } },
    ],
    edges: [
      {
        id: 'fixed-edge',
        sourceNodeId: 'fixed',
        sourceHandle: 'image',
        targetNodeId: 'target',
        targetHandle: 'referenceImages',
        order: 0,
      },
    ],
  } as WorkflowDocument
  const firstView = { runtimeV2Enabled: true, runs: [], artifacts: [] }
  const first = actions({ workflow: document, imageGenerationViews: new Map([['owner', firstView]]) })
  const store = createWorkflowNodeActionsStore(first)
  const targetListener = vi.fn(),
    unrelatedListener = vi.fn()
  store.subscribe('target', targetListener)
  store.subscribe('unrelated', unrelatedListener)
  expect(store.getSnapshot('target').imageGenerationViews?.get('owner')).toBe(firstView)
  expect(store.getSnapshot('target').workflow.nodes.map((node) => node.id)).toEqual(['target', 'fixed', 'owner'])
  const nextView = { ...firstView, stale: true }
  store.update(actions({ workflow: document, imageGenerationViews: new Map([['owner', nextView]]) }))
  expect(targetListener).toHaveBeenCalledTimes(1)
  expect(unrelatedListener).not.toHaveBeenCalled()
  expect(store.getSnapshot('target').imageGenerationViews?.get('owner')).toBe(nextView)
  expect(store.getSnapshot('target').workflow.nodes.find((node) => node.id === 'fixed')?.data).toEqual(
    document.nodes[1]?.data,
  )
})
