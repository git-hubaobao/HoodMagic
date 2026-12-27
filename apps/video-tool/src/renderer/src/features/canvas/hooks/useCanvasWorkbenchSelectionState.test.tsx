import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createElement, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { createCanvasNodeController } from '../../../workflow/canvasNodeController'
import { useCanvasWorkbenchSelectionState } from './useCanvasWorkbenchSelectionState'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

describe('useCanvasWorkbenchSelectionState', () => {
  it('owns the initial node, edge, and flow selection projections', () => {
    const workflow = createPrimaryWorkflow('selection-state', '2026-07-29T00:00:00.000Z')
    const state = mountHook(() =>
      useCanvasWorkbenchSelectionState({
        initialSelectedNodeId: 'video-1',
        initialWorkflow: workflow,
        mountedRef: { current: false },
      }),
    )

    expect(state.selectedNodeId).toBe('video-1')
    expect(state.selectedNodeIdRef.current).toBe('video-1')
    expect(state.selectedEdgeIds).toEqual(new Set())
    expect(state.flowEdgesRef.current).toHaveLength(workflow.edges.length)
    expect(state.nodeControllerRef.current.primarySelectedNodeId).toBe('video-1')
  })

  it('projects initial edges once and keeps remapped endpoints across rerenders', () => {
    const workflow = createPrimaryWorkflow('selection-render', '2026-07-29T00:00:00.000Z')
    let reads = 0
    const initialWorkflow = {
      ...workflow,
      get edges() {
        reads++
        return workflow.edges
      },
    }
    const state = mountHook(() => {
      const [remapped, setRemapped] = useState(false)
      const selection = useCanvasWorkbenchSelectionState({
        initialSelectedNodeId: 'video-1',
        initialWorkflow,
        mountedRef: { current: false },
      })
      if (!remapped) {
        selection.remapNodeIdentityAssignments([{ draftNodeId: 'video-1', permanentNodeId: 'video-2' }])
        setRemapped(true)
      }
      return selection
    })
    expect(state.flowEdgesRef.current[0]?.target).toBe('video-2')
    expect(reads).toBe(1)
  })

  it('reconciles removed selections and updates controller refs while unmounted', () => {
    const workflow = createPrimaryWorkflow('selection-reconcile', '2026-07-29T00:00:00.000Z')
    const state = mountHook(() =>
      useCanvasWorkbenchSelectionState({
        initialSelectedNodeId: 'video-1',
        initialWorkflow: workflow,
        mountedRef: { current: false },
      }),
    )
    state.selectedEdgeIdsRef.current = new Set(['missing-edge'])

    state.reconcileSelection({
      ...workflow,
      nodes: workflow.nodes.filter((node) => node.id !== 'video-1'),
      edges: [],
    })

    expect(state.selectedNodeIdRef.current).toBeUndefined()
    expect(state.selectedEdgeIdsRef.current).toEqual(new Set())

    const controller = createCanvasNodeController(workflow.nodes, 'prompt-1')
    state.replaceNodeController(controller)
    expect(state.nodeControllerRef.current).toBe(controller)
    expect(state.selectedNodeIdRef.current).toBe('prompt-1')
  })

  it('remaps the selected node and React Flow controller projection after a Main identity assignment', () => {
    const workflow = createPrimaryWorkflow('selection-identity-remap', '2026-09-03T00:00:00.000Z')
    const state = mountHook(() =>
      useCanvasWorkbenchSelectionState({
        initialSelectedNodeId: 'video-1',
        initialWorkflow: workflow,
        mountedRef: { current: false },
      }),
    )

    state.remapNodeIdentityAssignments([{ draftNodeId: 'video-1', permanentNodeId: 'video-2' }])

    expect(state.selectedNodeIdRef.current).toBe('video-2')
    expect(state.nodeControllerRef.current.primarySelectedNodeId).toBe('video-2')
    expect(state.nodeControllerRef.current.flowNodes.map((node) => node.id)).toContain('video-2')
    expect(state.nodeControllerRef.current.flowNodes.map((node) => node.id)).not.toContain('video-1')
  })
})
