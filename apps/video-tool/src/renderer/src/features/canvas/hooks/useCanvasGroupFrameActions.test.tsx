import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { createCanvasNodeController, transitionCanvasNodes } from '../../../workflow/canvasNodeController'
import { createHistory, redoHistory, undoHistory, type WorkflowHistory } from '../../../workflow/history'
import { isAdditionalCanvasGroupPointer } from './canvasGroupFramePointerContracts'
import { useCanvasGroupFrameActions } from './useCanvasGroupFrameActions'

type GroupActionsOptions = Parameters<typeof useCanvasGroupFrameActions>[0]

const groupedWorkflow = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('group-frame-actions', '2026-08-24T00:00:00.000Z')
  const video = workflow.nodes.find((node) => node.id === 'video-1')
  if (!video) throw new Error('Expected the primary workflow video node.')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes.map((node) => ({ ...node, groupId: 'portrait' })),
      { ...structuredClone(video), id: 'video-outside', position: { x: 920, y: 480 } },
    ],
  }
}

const pointer = (pointerId: number, clientX: number, clientY: number, isPrimary = true): PointerEvent =>
  ({ clientX, clientY, isPrimary, pointerId }) as PointerEvent

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (!result) throw new Error('Expected group-frame action hook to render.')
  return result
}

const createHarness = (mutationsDisabled = false) => {
  const workflow = groupedWorkflow()
  const historyRef: { current: WorkflowHistory } = { current: createHistory(workflow) }
  const nodeControllerRef = { current: createCanvasNodeController(workflow.nodes) }
  const applyNodeTransition = vi.fn((transition: ReturnType<typeof transitionCanvasNodes>) => {
    historyRef.current = transition.history
    nodeControllerRef.current = transition.controller
  })
  const selectCanvasNodes = vi.fn((ids: readonly string[], primaryId?: string) => {
    const transition = transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
      type: 'select',
      nodeIds: ids,
      ...(primaryId ? { primarySelectedNodeId: primaryId } : {}),
    })
    nodeControllerRef.current = transition.controller
  })
  const setMultiSelectionToolbar = vi.fn()
  const options: GroupActionsOptions = {
    applyNodeTransition,
    closeNodeComposer: vi.fn(),
    historyRef,
    mutationsDisabled,
    nodeControllerRef,
    selectCanvasNodes,
    selectedEdgeIdsRef: { current: new Set(['edge-prompt-1-video-1']) },
    setMultiSelectionToolbar,
    setSelectedEdgeIds: vi.fn(),
    workflowRevision: workflow.revision,
  }
  return {
    actions: mountHook(() => useCanvasGroupFrameActions(options)),
    applyNodeTransition,
    historyRef,
    nodeControllerRef,
    options,
    selectCanvasNodes,
    setMultiSelectionToolbar,
    workflow,
  }
}

const positions = (workflow: WorkflowDocument) =>
  Object.fromEntries(workflow.nodes.map((node) => [node.id, node.position]))

describe('useCanvasGroupFrameActions', () => {
  it('includes the final pointerup coordinate in one transaction when the final move was not delivered', () => {
    const { actions, historyRef, workflow } = createHarness()
    actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(7, 320, 240), 1, { x: 460, y: 180 })
    actions.stopGroupPointer(pointer(7, 360, 270))
    expect(historyRef.current.past).toHaveLength(1)
    for (const node of workflow.nodes.filter((node) => node.groupId === 'portrait')) {
      expect(historyRef.current.present.nodes.find((candidate) => candidate.id === node.id)?.position).toEqual({
        x: node.position.x + 40,
        y: node.position.y + 30,
      })
    }
  })

  it.each([
    [0.5, { x: 160, y: -80 }],
    [1, { x: 80, y: -40 }],
    [2, { x: 40, y: -20 }],
  ])('moves every group member by one flow delta at %sx zoom and commits once', (zoom, expectedDelta) => {
    const { actions, historyRef, nodeControllerRef, selectCanvasNodes, setMultiSelectionToolbar, workflow } =
      createHarness()
    const memberIds = ['prompt-1', 'video-1']
    const before = positions(workflow)
    const initialPrompt = before['prompt-1']
    const initialVideo = before['video-1']
    const initialOutside = before['video-outside']
    if (!initialPrompt || !initialVideo || !initialOutside)
      throw new Error('Expected initial group and outside positions.')

    expect(actions.startGroupPointer('portrait', memberIds, pointer(7, 320, 240), zoom, { x: 460, y: 180 })).toBe(true)
    actions.moveGroupPointer(pointer(7, 400, 200))

    const live = new Map(nodeControllerRef.current.flowNodes.map((node) => [node.id, node.position]))
    const movedPrompt = live.get('prompt-1')
    const movedVideo = live.get('video-1')
    if (!movedPrompt || !movedVideo) throw new Error('Expected both group members to move.')
    expect(live.get('prompt-1')).toEqual({
      x: initialPrompt.x + expectedDelta.x,
      y: initialPrompt.y + expectedDelta.y,
    })
    expect(live.get('video-1')).toEqual({
      x: initialVideo.x + expectedDelta.x,
      y: initialVideo.y + expectedDelta.y,
    })
    expect(live.get('video-outside')).toEqual(initialOutside)
    expect(movedVideo.x - movedPrompt.x).toBe(initialVideo.x - initialPrompt.x)

    actions.stopGroupPointer(pointer(7, 400, 200))

    expect(actions.consumeGroupPointerClick('portrait')).toBe(true)
    expect(actions.consumeGroupPointerClick('portrait')).toBe(false)
    expect(selectCanvasNodes).toHaveBeenCalledExactlyOnceWith(memberIds, 'prompt-1')
    expect(historyRef.current.past).toHaveLength(1)
    expect(historyRef.current.pastOperations[0]?.forward).toEqual([
      {
        type: 'move_nodes',
        positions: {
          'prompt-1': { x: initialPrompt.x + expectedDelta.x, y: initialPrompt.y + expectedDelta.y },
          'video-1': { x: initialVideo.x + expectedDelta.x, y: initialVideo.y + expectedDelta.y },
        },
      },
    ])
    expect(positions(historyRef.current.present)['video-outside']).toEqual(initialOutside)
    expect(positions(undoHistory(historyRef.current).present)).toEqual(before)
    expect(positions(redoHistory(undoHistory(historyRef.current)).present)['prompt-1']).toEqual({
      x: initialPrompt.x + expectedDelta.x,
      y: initialPrompt.y + expectedDelta.y,
    })
    expect(setMultiSelectionToolbar).toHaveBeenLastCalledWith(
      expect.objectContaining({ clientPoint: { x: 540, y: 140 }, selectionGroupId: 'portrait' }),
    )
  })

  it('cancels an active group transaction back to authoritative positions without creating history', () => {
    const { actions, historyRef, nodeControllerRef, workflow } = createHarness()
    const before = positions(workflow)

    actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(9, 100, 100), 1, { x: 300, y: 100 })
    actions.moveGroupPointer(pointer(9, 190, 140))
    expect(nodeControllerRef.current.flowNodes.find((node) => node.id === 'prompt-1')?.position).not.toEqual(
      before['prompt-1'],
    )

    actions.cancelGroupPointer()
    actions.stopGroupPointer(pointer(9, 190, 140))

    expect(historyRef.current.past).toEqual([])
    expect(nodeControllerRef.current.flowNodes.map((node) => ({ id: node.id, position: node.position }))).toEqual(
      workflow.nodes.map((node) => ({ id: node.id, position: node.position })),
    )
  })

  it('does not start a disabled transaction and cancels an active transaction for non-primary input', () => {
    const disabled = createHarness(true)
    expect(
      disabled.actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(3, 20, 20), 1, { x: 20, y: 20 }),
    ).toBe(false)
    expect(disabled.applyNodeTransition).not.toHaveBeenCalled()

    const enabled = createHarness()
    enabled.actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(4, 20, 20), 1, { x: 20, y: 20 })
    enabled.actions.moveGroupPointer(pointer(4, 80, 60))
    expect(
      enabled.actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(5, 80, 60, false), 1, {
        x: 20,
        y: 20,
      }),
    ).toBe(false)
    expect(enabled.historyRef.current.past).toEqual([])
    expect(enabled.nodeControllerRef.current.flowNodes.map((node) => node.position)).toEqual(
      enabled.workflow.nodes.map((node) => node.position),
    )
  })

  it('commits one keyboard move_nodes transaction for the whole group', () => {
    const { actions, historyRef, workflow } = createHarness()
    const before = positions(workflow)
    const initialPrompt = before['prompt-1']
    const initialVideo = before['video-1']
    const initialOutside = before['video-outside']
    if (!initialPrompt || !initialVideo || !initialOutside)
      throw new Error('Expected initial group and outside positions.')

    actions.moveGroupByKeyboard('portrait', ['prompt-1', 'video-1'], { x: 10, y: -1 })

    expect(historyRef.current.past).toHaveLength(1)
    expect(historyRef.current.pastOperations[0]?.forward).toEqual([
      {
        type: 'move_nodes',
        positions: {
          'prompt-1': { x: initialPrompt.x + 10, y: initialPrompt.y - 1 },
          'video-1': { x: initialVideo.x + 10, y: initialVideo.y - 1 },
        },
      },
    ])
    expect(positions(historyRef.current.present)['video-outside']).toEqual(initialOutside)
    expect(positions(undoHistory(historyRef.current).present)).toEqual(before)
    expect(positions(redoHistory(undoHistory(historyRef.current)).present)['video-1']).toEqual({
      x: initialVideo.x + 10,
      y: initialVideo.y - 1,
    })
  })

  it('settles a no-move group click before the first keyboard movement', () => {
    const { actions, historyRef, nodeControllerRef, workflow } = createHarness()
    const before = positions(workflow)
    const prompt = before['prompt-1']
    const video = before['video-1']
    if (!prompt || !video) throw new Error('Expected group member positions.')

    expect(
      actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(12, 360, 220), 1, { x: 360, y: 180 }),
    ).toBe(true)
    actions.stopGroupPointer(pointer(12, 360, 220))

    expect(nodeControllerRef.current.pointer).toEqual({ phase: 'idle' })
    expect(historyRef.current.past).toEqual([])

    actions.moveGroupByKeyboard('portrait', ['prompt-1', 'video-1'], { x: 1, y: 0 })

    expect(historyRef.current.past).toHaveLength(1)
    expect(historyRef.current.pastOperations[0]?.forward).toEqual([
      {
        type: 'move_nodes',
        positions: {
          'prompt-1': { x: prompt.x + 1, y: prompt.y },
          'video-1': { x: video.x + 1, y: video.y },
        },
      },
    ])
  })

  it('settles every custom group cancellation to idle after restoring authoritative positions', () => {
    const { actions, historyRef, nodeControllerRef, workflow } = createHarness()

    actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(13, 100, 100), 1, { x: 300, y: 100 })
    actions.moveGroupPointer(pointer(13, 190, 140))
    actions.cancelGroupPointer()

    expect(historyRef.current.past).toEqual([])
    expect(nodeControllerRef.current.pointer).toEqual({ phase: 'idle' })
    expect(nodeControllerRef.current.flowNodes.map((node) => ({ id: node.id, position: node.position }))).toEqual(
      workflow.nodes.map((node) => ({ id: node.id, position: node.position })),
    )
  })

  it('identifies a second touch as a group-transaction cancellation trigger', () => {
    const { actions } = createHarness()
    actions.startGroupPointer('portrait', ['prompt-1', 'video-1'], pointer(14, 100, 100), 1, { x: 300, y: 100 })

    // The lifecycle reads the active transaction and cancels when this second touch lands anywhere in the window.
    expect(
      isAdditionalCanvasGroupPointer(
        {
          groupId: 'portrait',
          memberIds: ['prompt-1', 'video-1'],
          moved: false,
          pointerId: 14,
          startClient: { x: 100, y: 100 },
          startPositions: new Map(),
          startToolbarAnchor: { x: 300, y: 100 },
          workflowRevision: 1,
          zoom: 1,
        },
        { isPrimary: false, pointerId: 15, pointerType: 'touch' } as PointerEvent,
      ),
    ).toBe(true)
    expect(
      isAdditionalCanvasGroupPointer(
        {
          groupId: 'portrait',
          memberIds: ['prompt-1', 'video-1'],
          moved: false,
          pointerId: 14,
          startClient: { x: 100, y: 100 },
          startPositions: new Map(),
          startToolbarAnchor: { x: 300, y: 100 },
          workflowRevision: 1,
          zoom: 1,
        },
        { isPrimary: true, pointerId: 14, pointerType: 'touch' } as PointerEvent,
      ),
    ).toBe(false)
  })
})
