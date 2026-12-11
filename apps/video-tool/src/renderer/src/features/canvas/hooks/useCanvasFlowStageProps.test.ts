import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { SelectionMode } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'

import {
  type CanvasNodeTransition,
  createCanvasNodeController,
  transitionCanvasNodes,
} from '../../../workflow/canvasNodeController'
import { createHistory } from '../../../workflow/history'
import { createCanvasFlowStageEventProps } from './createCanvasFlowStageEventProps'
import { useCanvasFlowStageProps } from './useCanvasFlowStageProps'

const createOptions = (
  mutationsDisabled: boolean,
  transitions?: CanvasNodeTransition[],
): Parameters<typeof useCanvasFlowStageProps>[0] => {
  const workflow = createPrimaryWorkflow('flow-stage-props', '2026-07-29T00:00:00.000Z')
  return {
    applyNodeTransition: vi.fn((transition: CanvasNodeTransition) => transitions?.push(transition)),
    cancelPointer: vi.fn(),
    canvasElementRef: { current: null },
    closeCanvasMenu: vi.fn(),
    closeNodeComposer: vi.fn(),
    closeMultiSelectionToolbar: vi.fn(),
    closeReferencePicker: vi.fn(),
    connectionCapabilities: { imageModels: [], videoModels: [] },
    flowEdges: [],
    flowNodes: [],
    graphAriaLabel: 'Canvas graph',
    handleConnect: vi.fn(),
    handleConnectEnd: vi.fn(),
    handleConnectStart: vi.fn(),
    handleDragOver: vi.fn(),
    handleDrop: vi.fn(),
    handleEdgesChange: vi.fn(),
    handleMoveEnd: vi.fn(),
    handleNodesChange: vi.fn(),
    historyRef: { current: createHistory(workflow) },
    initialViewport: workflow.viewport,
    mutationsDisabled,
    nodeControllerRef: { current: createCanvasNodeController(workflow.nodes) },
    nodeTypes: {},
    persistenceRef: {
      current: {
        status: mutationsDisabled ? 'conflict' : 'idle',
        acknowledgedRevision: workflow.revision,
      },
    },
    selectCanvasNodes: vi.fn(),
    selectedEdgeIdsRef: { current: new Set<string>() },
    selectionGestureActiveRef: { current: false },
    selectionToolbarGenerationRef: { current: 0 },
    setMultiSelectionToolbar: vi.fn(),
    setPortCreateMenu: vi.fn(),
    setSelectedEdgeIds: vi.fn(),
    setSelectionGestureActive: vi.fn(),
    showCanvasMenu: vi.fn(),
    spacePanActive: false,
    stageAriaLabel: 'Canvas workspace',
    stageOnKeyDown: vi.fn(),
    theme: 'dark',
  }
}

describe('useCanvasFlowStageProps', () => {
  it('selects only the marked member content after a whole group selection, without dismissing its editor', () => {
    class ContentTarget {
      closest(selector: string) {
        return selector.includes('[data-canvas-node-interaction-region="content"]') ? this : null
      }
    }
    vi.stubGlobal('Element', ContentTarget)
    try {
      const options = createOptions(false)
      const base = options.historyRef.current.present
      const workflow = { ...base, nodes: base.nodes.map((node) => ({ ...node, groupId: 'group' })) }
      options.historyRef.current = createHistory(workflow)
      const props = createCanvasFlowStageEventProps(options)
      props.onNodeClick?.(
        { target: new ContentTarget(), clientX: 240, clientY: 180, stopPropagation: vi.fn() } as never,
        { id: 'video-1' } as never,
      )
      expect(options.selectCanvasNodes).toHaveBeenCalledExactlyOnceWith(['video-1'], 'video-1')
      expect(options.closeNodeComposer).not.toHaveBeenCalled()
      expect(options.setMultiSelectionToolbar).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not expand a marquee that selects only one member of an existing group', () => {
    let finish: FrameRequestCallback | undefined
    vi.stubGlobal('window', {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        finish = callback
      },
    })
    try {
      const options = createOptions(false)
      const base = options.historyRef.current.present
      const workflow = { ...base, nodes: base.nodes.map((node) => ({ ...node, groupId: 'group' })) }
      options.historyRef.current = createHistory(workflow)
      options.nodeControllerRef.current = createCanvasNodeController(workflow.nodes, 'video-1')
      const props = createCanvasFlowStageEventProps(options)
      props.onSelectionEnd?.({ clientX: 100, clientY: 100 } as never)
      finish?.(0)
      expect(options.selectCanvasNodes).toHaveBeenCalledExactlyOnceWith(['video-1'], 'video-1')
      expect(options.setMultiSelectionToolbar).toHaveBeenCalledWith(undefined)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses primary-drag marquee selection with middle-button and Space-drag panning', () => {
    const props = useCanvasFlowStageProps(createOptions(false))

    expect(props.selectionOnDrag).toBe(true)
    expect(props.selectionKeyCode).toBe('Shift')
    expect(props.selectionMode).toBe(SelectionMode.Partial)
    expect(props.multiSelectionKeyCode).toEqual(['Control', 'Meta', 'Shift'])
    expect(props.panOnDrag).toEqual([1])
    expect(props.panOnScroll).toBe(false)
    expect(props.minZoom).toBe(0.25)
    expect(props.maxZoom).toBe(2)
    expect(props.zoomOnScroll).toBe(true)
    expect(props.zoomOnDoubleClick).toBe(false)
    expect(props.nodesDraggable).toBe(true)
    expect(props.nodesConnectable).toBe(true)
    expect(props.onlyRenderVisibleElements).toBe(true)
  })

  it('leaves deletion to the stage command owner and disables graph mutation during conflict', () => {
    const props = useCanvasFlowStageProps(createOptions(true))

    expect(props.deleteKeyCode).toBeNull()
    expect(props.nodesDraggable).toBe(false)
    expect(props.nodesConnectable).toBe(false)
    expect(props.selectionOnDrag).toBe(true)
  })

  it('dismisses the selection toolbar for ordinary viewport movement', () => {
    const options = createOptions(false)
    const props = useCanvasFlowStageProps(options)
    props.onMoveStart?.(null, {} as never)
    expect(options.closeMultiSelectionToolbar).toHaveBeenCalledOnce()
  })

  it('dismisses the active Composer as non-persistent view state for pan, drag, and pane navigation', () => {
    const options = createOptions(false)
    const props = useCanvasFlowStageProps(options)
    const revision = options.historyRef.current.present.revision

    props.onMoveStart?.({} as never, {} as never)
    props.onNodeDragStart?.({} as never, {} as never, [] as never)
    props.onPaneClick?.({} as never)

    expect(options.closeNodeComposer).toHaveBeenCalledTimes(3)
    expect(options.closeNodeComposer).toHaveBeenNthCalledWith(1, { restoreFocus: false })
    expect(options.closeNodeComposer).toHaveBeenNthCalledWith(2, { restoreFocus: false })
    expect(options.closeNodeComposer).toHaveBeenNthCalledWith(3, { restoreFocus: false })
    expect(options.historyRef.current.present.revision).toBe(revision)
  })

  it('routes ordinary multi-selection drag through one shared pointer transaction', () => {
    const transitions: CanvasNodeTransition[] = []
    const options = createOptions(false, transitions)
    const selected = transitionCanvasNodes(options.nodeControllerRef.current, options.historyRef.current, {
      type: 'select',
      nodeIds: ['prompt-1', 'video-1'],
      primarySelectedNodeId: 'prompt-1',
    })
    options.nodeControllerRef.current = selected.controller
    const props = useCanvasFlowStageProps(options)

    props.onSelectionDragStart?.({ isPrimary: true } as never, [] as never)
    const started = transitions[0]
    if (!started) throw new Error('Expected the selection drag to start a pointer transaction.')
    options.nodeControllerRef.current = started.controller
    const moving = transitionCanvasNodes(options.nodeControllerRef.current, options.historyRef.current, {
      type: 'changes',
      mutationsDisabled: false,
      changes: [
        { type: 'position', id: 'prompt-1', position: { x: 140, y: 160 }, dragging: true },
        { type: 'position', id: 'video-1', position: { x: 500, y: 160 }, dragging: true },
      ],
    })
    options.nodeControllerRef.current = moving.controller
    props.onSelectionDragStop?.(
      {} as never,
      moving.controller.flowNodes.filter((node) => node.id === 'prompt-1' || node.id === 'video-1') as never,
    )
    const stopped = transitions[1]
    if (!stopped) throw new Error('Expected the selection drag to stop its pointer transaction.')

    expect(options.applyNodeTransition).toHaveBeenCalledTimes(2)
    expect(stopped.history.past).toHaveLength(1)
    expect(stopped.history.pastOperations[0]?.forward).toEqual([
      {
        type: 'move_nodes',
        positions: {
          'prompt-1': { x: 140, y: 160 },
          'video-1': { x: 500, y: 160 },
        },
      },
    ])
  })

  it('opens the shared batch toolbar when an ordinary multi-node click selection becomes actionable', () => {
    const options = createOptions(false)
    const selected = transitionCanvasNodes(options.nodeControllerRef.current, options.historyRef.current, {
      type: 'select',
      nodeIds: ['prompt-1', 'video-1'],
      primarySelectedNodeId: 'video-1',
    })
    options.nodeControllerRef.current = selected.controller
    const props = useCanvasFlowStageProps(options)

    props.onNodeClick?.({ clientX: 240, clientY: 180, stopPropagation: vi.fn() } as never, { id: 'video-1' } as never)

    expect(options.setMultiSelectionToolbar).toHaveBeenCalledWith(
      expect.objectContaining({ canGroup: true, canUngroup: false, nodeCount: 2 }),
    )
  })

  it('opens the batch toolbar when a control-click selection reaches the controller after the click event', async () => {
    const options = createOptions(false)
    const props = useCanvasFlowStageProps(options)

    props.onNodeClick?.({ clientX: 240, clientY: 180, stopPropagation: vi.fn() } as never, { id: 'video-1' } as never)
    expect(options.setMultiSelectionToolbar).not.toHaveBeenCalled()

    const selected = transitionCanvasNodes(options.nodeControllerRef.current, options.historyRef.current, {
      type: 'select',
      nodeIds: ['prompt-1', 'video-1'],
      primarySelectedNodeId: 'video-1',
    })
    options.nodeControllerRef.current = selected.controller
    await new Promise<void>((resolve) => setTimeout(resolve, 0))

    expect(options.setMultiSelectionToolbar).toHaveBeenCalledWith(
      expect.objectContaining({ canGroup: true, canUngroup: false, nodeCount: 2 }),
    )
  })

  it('does not force a group selection or dismiss the Composer from a member content click', () => {
    const options = createOptions(false)
    const workflow = options.historyRef.current.present
    const groupId = 'group-member-click'
    options.historyRef.current = createHistory({
      ...workflow,
      nodes: workflow.nodes.map((node) => ({ ...node, groupId })),
    })
    const props = useCanvasFlowStageProps(options)
    const stopPropagation = vi.fn()

    props.onNodeClick?.(
      { clientX: 240, clientY: 180, stopPropagation } as never,
      { id: options.historyRef.current.present.nodes[0]?.id } as never,
    )

    expect(stopPropagation).not.toHaveBeenCalled()
    expect(options.selectCanvasNodes).not.toHaveBeenCalled()
    expect(options.closeNodeComposer).not.toHaveBeenCalled()
    expect(options.setSelectedEdgeIds).not.toHaveBeenCalled()
    expect(options.setMultiSelectionToolbar).not.toHaveBeenCalled()
  })
})
