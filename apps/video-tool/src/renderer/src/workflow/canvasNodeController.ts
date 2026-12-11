import type { CanvasOperation, WorkflowNode } from '@hoodmagic/video-core'
import { applyNodeChanges, type NodeChange } from '@xyflow/react'

import { commitHistory, type WorkflowHistory } from './history'
import { applyFlowNodeChanges, reconcileFlowNodes, type WorkflowFlowNode } from './workflowAdapter'

export type CanvasNodeController = Readonly<{
  flowNodes: WorkflowFlowNode[]
  primarySelectedNodeId?: string | undefined
  pointer:
    | Readonly<{ phase: 'idle' }>
    | Readonly<{ phase: 'active'; nodeIds?: readonly string[] }>
    | Readonly<{ phase: 'finalizing'; token: number; nodeIds?: readonly string[] }>
    | Readonly<{ phase: 'cancelled' }>
  nextAbortToken: number
}>

export type CanvasNodeControllerEvent =
  | Readonly<{ type: 'reconcile' }>
  | Readonly<{ type: 'select'; nodeIds: readonly string[]; primarySelectedNodeId?: string }>
  | Readonly<{ type: 'pointer-start'; nodeIds?: readonly string[] }>
  | Readonly<{
      type: 'changes'
      changes: readonly NodeChange<WorkflowFlowNode>[]
      mutationsDisabled: boolean
    }>
  | Readonly<{
      type: 'pointer-stop'
      draggedNodes: readonly WorkflowFlowNode[]
      mutationsDisabled: boolean
    }>
  | Readonly<{ type: 'pointer-abort'; token: number }>
  | Readonly<{ type: 'cancel-pointer' }>

export type CanvasNodeTransition = Readonly<{
  controller: CanvasNodeController
  history: WorkflowHistory
  commit: 'none' | 'keyboard' | 'pointer'
  abortFinalizerToken?: number
}>

export const createCanvasNodeController = (
  domainNodes: readonly WorkflowNode[],
  primarySelectedNodeId?: string,
): CanvasNodeController => ({
  flowNodes: reconcileFlowNodes([], domainNodes, primarySelectedNodeId),
  ...(primarySelectedNodeId ? { primarySelectedNodeId } : {}),
  pointer: { phase: 'idle' },
  nextAbortToken: 1,
})

const primarySelectionAfterChanges = (
  controller: CanvasNodeController,
  flowNodes: readonly WorkflowFlowNode[],
  changes: readonly NodeChange<WorkflowFlowNode>[],
): string | undefined => {
  let primarySelectedNodeId = controller.primarySelectedNodeId
  for (const change of changes) {
    if (change.type !== 'select') {
      continue
    }
    if (change.selected) {
      primarySelectedNodeId = change.id
    } else if (primarySelectedNodeId === change.id) {
      primarySelectedNodeId = undefined
    }
  }

  return flowNodes.some((node) => node.id === primarySelectedNodeId && Boolean(node.selected))
    ? primarySelectedNodeId
    : flowNodes.find((node) => node.selected)?.id
}

const unchangedTransition = (controller: CanvasNodeController, history: WorkflowHistory): CanvasNodeTransition => ({
  controller,
  history,
  commit: 'none',
})

const moveOperationForChanges = (
  nodes: readonly WorkflowNode[],
  changes: readonly NodeChange<WorkflowFlowNode>[],
): CanvasOperation => {
  const movedNodeIds = new Set(changes.filter((change) => change.type === 'position').map((change) => change.id))
  return {
    type: 'move_nodes',
    positions: Object.fromEntries(
      nodes.filter((node) => movedNodeIds.has(node.id)).map((node) => [node.id, structuredClone(node.position)]),
    ),
  }
}

const hasChangedNodePosition = (current: readonly WorkflowNode[], next: readonly WorkflowNode[]): boolean =>
  next.some((node, index) => {
    const previous = current[index]
    return (
      previous?.id === node.id && (previous.position.x !== node.position.x || previous.position.y !== node.position.y)
    )
  })

const authoritativeController = (controller: CanvasNodeController, history: WorkflowHistory): CanvasNodeController => {
  const stopDraggingChanges: NodeChange<WorkflowFlowNode>[] = controller.flowNodes
    .filter((node) => node.dragging)
    .map((node) => ({ type: 'position', id: node.id, dragging: false }))
  const stoppedFlowNodes =
    stopDraggingChanges.length === 0
      ? controller.flowNodes
      : applyNodeChanges(stopDraggingChanges, controller.flowNodes)
  return {
    ...controller,
    flowNodes: reconcileFlowNodes(stoppedFlowNodes, history.present.nodes, controller.primarySelectedNodeId),
    pointer: { phase: 'idle' },
  }
}

export const transitionCanvasNodes = (
  controller: CanvasNodeController,
  history: WorkflowHistory,
  event: CanvasNodeControllerEvent,
): CanvasNodeTransition => {
  if (event.type === 'select') {
    const selectedNodeIds = new Set(event.nodeIds)
    const selectionChanges: NodeChange<WorkflowFlowNode>[] = controller.flowNodes.flatMap((node) => {
      const selected = selectedNodeIds.has(node.id)
      return Boolean(node.selected) === selected ? [] : [{ type: 'select', id: node.id, selected }]
    })
    const flowNodes =
      selectionChanges.length === 0 ? controller.flowNodes : applyNodeChanges(selectionChanges, controller.flowNodes)
    const primarySelectedNodeId =
      event.primarySelectedNodeId && selectedNodeIds.has(event.primarySelectedNodeId)
        ? event.primarySelectedNodeId
        : event.nodeIds.find((nodeId) => flowNodes.some((node) => node.id === nodeId))
    if (flowNodes === controller.flowNodes && primarySelectedNodeId === controller.primarySelectedNodeId) {
      return unchangedTransition(controller, history)
    }
    return {
      controller: {
        ...controller,
        flowNodes,
        ...(primarySelectedNodeId ? { primarySelectedNodeId } : { primarySelectedNodeId: undefined }),
      },
      history,
      commit: 'none',
    }
  }

  if (event.type === 'pointer-start') {
    return {
      controller: {
        ...controller,
        pointer: { phase: 'active', ...(event.nodeIds ? { nodeIds: [...event.nodeIds] } : {}) },
      },
      history,
      commit: 'none',
    }
  }

  if (event.type === 'changes') {
    const pointerNodeIds = 'nodeIds' in controller.pointer ? controller.pointer.nodeIds : undefined
    const changes = event.changes.filter(
      (change) => change.type !== 'position' || !pointerNodeIds || pointerNodeIds.includes(change.id),
    )
    const flowNodes = applyNodeChanges(changes, controller.flowNodes)
    const primarySelectedNodeId = primarySelectionAfterChanges(controller, flowNodes, changes)
    const finalPointerChange =
      controller.pointer.phase === 'active' &&
      changes.some((change) => change.type === 'position' && change.dragging === false)
    const abortFinalizerToken = finalPointerChange ? controller.nextAbortToken : undefined
    const nextController: CanvasNodeController = {
      ...controller,
      flowNodes,
      ...(finalPointerChange
        ? {
            pointer: {
              phase: 'finalizing' as const,
              token: controller.nextAbortToken,
              ...(pointerNodeIds ? { nodeIds: pointerNodeIds } : {}),
            },
            nextAbortToken: controller.nextAbortToken + 1,
          }
        : {}),
      ...(primarySelectedNodeId ? { primarySelectedNodeId } : { primarySelectedNodeId: undefined }),
    }
    const positionChanges = changes.filter((change) => change.type === 'position')
    const removeChanges = changes.filter((change) => change.type === 'remove')
    if (controller.pointer.phase === 'cancelled') {
      const consumedFinalPointerChange = positionChanges.some((change) => change.dragging === false)
      const authoritative = authoritativeController(nextController, history)
      return {
        controller: {
          ...authoritative,
          pointer: consumedFinalPointerChange ? { phase: 'idle' } : { phase: 'cancelled' },
        },
        history,
        commit: 'none',
      }
    }
    if (controller.pointer.phase !== 'idle' && removeChanges.length > 0) {
      const authoritative = authoritativeController(nextController, history)
      return {
        controller: {
          ...authoritative,
          flowNodes: applyNodeChanges(removeChanges, authoritative.flowNodes),
          ...(controller.pointer.phase === 'active' ? { pointer: { phase: 'cancelled' as const } } : {}),
        },
        history,
        commit: 'none',
      }
    }
    if (event.mutationsDisabled && positionChanges.length > 0) {
      const consumedFinalPointerChange = positionChanges.some((change) => change.dragging === false)
      const authoritative = authoritativeController(nextController, history)
      return {
        controller: {
          ...authoritative,
          ...(controller.pointer.phase === 'active' && !consumedFinalPointerChange
            ? { pointer: { phase: 'cancelled' as const } }
            : {}),
        },
        history,
        commit: 'none',
      }
    }
    if (controller.pointer.phase === 'idle' && positionChanges.length > 0 && !event.mutationsDisabled) {
      const nextDocument = {
        ...history.present,
        nodes: applyFlowNodeChanges(positionChanges, history.present.nodes),
      }
      if (!hasChangedNodePosition(history.present.nodes, nextDocument.nodes)) {
        return unchangedTransition(nextController, history)
      }
      const committed = commitHistory(history, nextDocument, [
        moveOperationForChanges(nextDocument.nodes, positionChanges),
      ])
      return {
        controller: {
          ...nextController,
          flowNodes: reconcileFlowNodes(flowNodes, committed.present.nodes, primarySelectedNodeId),
        },
        history: committed,
        commit: 'keyboard',
      }
    }
    return {
      controller: nextController,
      history,
      commit: 'none',
      ...(abortFinalizerToken === undefined ? {} : { abortFinalizerToken }),
    }
  }

  if (event.type === 'pointer-stop') {
    if (controller.pointer.phase === 'idle') {
      return unchangedTransition(controller, history)
    }
    if (controller.pointer.phase === 'cancelled') {
      return {
        controller: authoritativeController(controller, history),
        history,
        commit: 'none',
      }
    }
    if (event.mutationsDisabled) {
      return {
        controller: authoritativeController(controller, history),
        history,
        commit: 'none',
      }
    }
    const pointerNodeIds = 'nodeIds' in controller.pointer ? controller.pointer.nodeIds : undefined
    const positionChanges: NodeChange<WorkflowFlowNode>[] = event.draggedNodes
      .filter((node) => !pointerNodeIds || pointerNodeIds.includes(node.id))
      .map((node) => ({
        type: 'position',
        id: node.id,
        position: node.position,
        dragging: false,
      }))
    const flowNodes = applyNodeChanges(positionChanges, controller.flowNodes)
    const nextDocument = {
      ...history.present,
      nodes: applyFlowNodeChanges(positionChanges, history.present.nodes),
    }
    // React Flow can finalize a click, an empty/cancelled group drag, or a
    // drag back to its origin. Finish its pointer state without emitting a
    // semantic move or creating an autosave/history boundary.
    if (!hasChangedNodePosition(history.present.nodes, nextDocument.nodes)) {
      return unchangedTransition(authoritativeController({ ...controller, flowNodes }, history), history)
    }
    const committed = commitHistory(history, nextDocument, [
      moveOperationForChanges(nextDocument.nodes, positionChanges),
    ])
    return {
      controller: {
        ...controller,
        flowNodes: reconcileFlowNodes(flowNodes, committed.present.nodes, controller.primarySelectedNodeId),
        pointer: { phase: 'idle' },
      },
      history: committed,
      commit: 'pointer',
    }
  }

  if (event.type === 'pointer-abort') {
    return controller.pointer.phase === 'finalizing' && controller.pointer.token === event.token
      ? {
          controller: authoritativeController(controller, history),
          history,
          commit: 'none',
        }
      : unchangedTransition(controller, history)
  }

  if (event.type === 'cancel-pointer') {
    const authoritative = authoritativeController(controller, history)
    return {
      controller: {
        ...authoritative,
        ...(controller.pointer.phase === 'active' || controller.pointer.phase === 'cancelled'
          ? { pointer: { phase: 'cancelled' as const } }
          : {}),
      },
      history,
      commit: 'none',
    }
  }

  if (event.type === 'reconcile') {
    const domainNodeIds = new Set(history.present.nodes.map((node) => node.id))
    const removedDuringPointer = controller.flowNodes.some((node) => !domainNodeIds.has(node.id))
    const retainCancelledPhase =
      controller.pointer.phase === 'cancelled' || (controller.pointer.phase === 'active' && removedDuringPointer)
    const reconciledController =
      controller.pointer.phase !== 'idle' && removedDuringPointer
        ? authoritativeController(controller, history)
        : controller
    const flowNodes = reconcileFlowNodes(
      reconciledController.flowNodes,
      history.present.nodes,
      reconciledController.primarySelectedNodeId,
    )
    const primarySelectedNodeId = flowNodes.some(
      (node) => node.id === reconciledController.primarySelectedNodeId && Boolean(node.selected),
    )
      ? reconciledController.primarySelectedNodeId
      : flowNodes.find((node) => node.selected)?.id
    return {
      controller: {
        ...reconciledController,
        flowNodes,
        ...(primarySelectedNodeId ? { primarySelectedNodeId } : { primarySelectedNodeId: undefined }),
        ...(retainCancelledPhase ? { pointer: { phase: 'cancelled' as const } } : {}),
      },
      history,
      commit: 'none',
    }
  }

  return unchangedTransition(controller, history)
}
