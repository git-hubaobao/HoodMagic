import { createPrimaryWorkflow, reduceCanvasOperations } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { createHistory } from '../../../workflow/history'
import { useCanvasGraphChangeActions } from './useCanvasGraphChangeActions'

describe('useCanvasGraphChangeActions', () => {
  it('keeps ordinary node selection local to the graph without opening node details', () => {
    const workflow = createPrimaryWorkflow('selection-without-details', '2026-08-03T00:00:00.000Z')
    const selectedNode = workflow.nodes[0]
    if (!selectedNode) throw new Error('primary workflow must contain a selectable node')
    const applyNodeTransition = vi.fn()
    const setSelectedEdgeIds = vi.fn()
    let handleNodesChange: ReturnType<typeof useCanvasGraphChangeActions>['handleNodesChange'] | undefined

    const Harness = () => {
      handleNodesChange = useCanvasGraphChangeActions({
        applyNodeTransition,
        cancelPointer: vi.fn(),
        commitDocument: vi.fn(),
        historyRef: { current: createHistory(workflow) },
        nodeControllerRef: { current: createCanvasNodeController(workflow.nodes) },
        persistenceRef: { current: { acknowledgedRevision: workflow.revision, status: 'idle' } },
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set(['edge-selected']) },
        selectionGestureActiveRef: { current: false },
        setSelectedEdgeIds,
      }).handleNodesChange
      return createElement('output')
    }

    renderToStaticMarkup(createElement(Harness))
    handleNodesChange?.([{ id: selectedNode.id, selected: true, type: 'select' }])

    expect(applyNodeTransition).toHaveBeenCalledOnce()
    expect(setSelectedEdgeIds).toHaveBeenCalledExactlyOnceWith(new Set())
  })

  it('removes singleton group membership and metadata in the same Canvas command as node deletion', () => {
    const base = createPrimaryWorkflow('delete-group-member', '2026-08-03T00:00:00.000Z')
    const workflow = {
      ...base,
      nodes: base.nodes.map((node) => ({ ...node, groupId: 'group-opening' })),
      groups: [{ id: 'group-opening', name: '开场镜头' }],
    }
    const historyRef = { current: createHistory(workflow) }
    const commitDocument = vi.fn()
    let handleNodesChange: ReturnType<typeof useCanvasGraphChangeActions>['handleNodesChange'] | undefined

    const Harness = () => {
      handleNodesChange = useCanvasGraphChangeActions({
        applyNodeTransition: vi.fn(),
        cancelPointer: vi.fn(),
        commitDocument,
        historyRef,
        nodeControllerRef: { current: createCanvasNodeController(workflow.nodes) },
        persistenceRef: { current: { acknowledgedRevision: workflow.revision, status: 'idle' } },
        selectCanvasNodes: vi.fn(),
        selectedEdgeIdsRef: { current: new Set() },
        selectionGestureActiveRef: { current: false },
        setSelectedEdgeIds: vi.fn(),
      }).handleNodesChange
      return createElement('output')
    }

    renderToStaticMarkup(createElement(Harness))
    handleNodesChange?.([{ id: 'prompt-1', type: 'remove' }])

    const [next, operations] = commitDocument.mock.calls[0] ?? []
    expect(next.nodes).toHaveLength(1)
    expect(next.nodes[0]).not.toHaveProperty('groupId')
    expect(next.groups).toEqual([])
    expect(operations).toEqual([
      { type: 'remove_nodes', nodeIds: ['prompt-1'] },
      expect.objectContaining({ type: 'replace_nodes' }),
      { type: 'replace_groups', groups: [] },
    ])
    expect(reduceCanvasOperations(workflow, operations).workflow).toEqual(next)
  })
})
