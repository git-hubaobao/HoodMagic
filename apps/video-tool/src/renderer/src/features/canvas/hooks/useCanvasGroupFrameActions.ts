import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useRef } from 'react'
import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasMultiSelectionToolbar'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import {
  type CanvasNodeController,
  type CanvasNodeTransition,
  transitionCanvasNodes,
} from '../../../workflow/canvasNodeController'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  type CanvasGroupPointerTransaction,
  canvasGroupPointerChanges,
  canvasGroupPointerToolbarAnchor,
  createCanvasGroupPointerTransaction,
} from './canvasGroupFramePointerContracts'
import { useCanvasGroupFrameKeyboardActions } from './useCanvasGroupFrameKeyboardActions'
import { useCanvasGroupFramePointerLifecycle } from './useCanvasGroupFramePointerLifecycle'
import { useCanvasGroupFrameSelectionActions } from './useCanvasGroupFrameSelectionActions'
import { useCanvasGroupFrameToolbarActions } from './useCanvasGroupFrameToolbarActions'

type UseCanvasGroupFrameActionsOptions = Readonly<{
  applyNodeTransition: (transition: CanvasNodeTransition) => void
  historyRef: MutableRefObject<WorkflowHistory>
  mutationsDisabled: boolean
  nodeControllerRef: MutableRefObject<CanvasNodeController>
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  closeNodeComposer?: (options?: Readonly<{ restoreFocus?: boolean }>) => void
  selectedEdgeIdsRef: MutableRefObject<Set<string>>
  setMultiSelectionToolbar: Dispatch<SetStateAction<CanvasMultiSelectionToolbarState | undefined>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
  workflowRevision: number
}>
export const useCanvasGroupFrameActions = ({
  applyNodeTransition,
  historyRef,
  mutationsDisabled,
  nodeControllerRef,
  selectCanvasNodes,
  closeNodeComposer,
  selectedEdgeIdsRef,
  setMultiSelectionToolbar,
  setSelectedEdgeIds,
  workflowRevision,
}: UseCanvasGroupFrameActionsOptions) => {
  const activeRef = useRef<CanvasGroupPointerTransaction | undefined>(undefined)
  const suppressClickGroupIdRef = useRef<string | undefined>(undefined)
  const setGroupToolbar = useCanvasGroupFrameToolbarActions(historyRef, setMultiSelectionToolbar)
  const { openGroupSelection, prepareGroupSelection } = useCanvasGroupFrameSelectionActions({
    ...(closeNodeComposer ? { closeNodeComposer } : {}),
    selectCanvasNodes,
    selectedEdgeIdsRef,
    setGroupToolbar,
    setSelectedEdgeIds,
  })
  const cancelGroupPointer = useCallback((): void => {
    if (!activeRef.current) return
    activeRef.current = undefined
    suppressClickGroupIdRef.current = undefined
    // Custom group events have no delayed React Flow final batch, so settle only this local cancellation.
    const cancelled = transitionCanvasNodes(nodeControllerRef.current, historyRef.current, { type: 'cancel-pointer' })
    applyNodeTransition(cancelled)
    applyNodeTransition(
      transitionCanvasNodes(cancelled.controller, cancelled.history, {
        type: 'pointer-stop',
        draggedNodes: [],
        mutationsDisabled,
      }),
    )
  }, [applyNodeTransition, historyRef, mutationsDisabled, nodeControllerRef])
  const consumeGroupPointerClick = useCallback((groupId: string): boolean => {
    if (suppressClickGroupIdRef.current !== groupId) return false
    suppressClickGroupIdRef.current = undefined
    return true
  }, [])
  const startGroupPointer = useCallback(
    (
      groupId: string,
      memberIds: readonly string[],
      event: PointerEvent,
      zoom: number,
      anchor: CanvasPoint,
    ): boolean => {
      if (event.isPrimary === false) {
        cancelGroupPointer()
        return false
      }
      if (activeRef.current) {
        if (activeRef.current.pointerId !== event.pointerId) cancelGroupPointer()
        return false
      }
      if (mutationsDisabled || memberIds.length === 0) return false
      const positionsById = new Map(nodeControllerRef.current.flowNodes.map((node) => [node.id, node.position]))
      for (const node of historyRef.current.present.nodes) positionsById.set(node.id, node.position)
      const transaction = createCanvasGroupPointerTransaction(
        groupId,
        memberIds,
        event,
        zoom,
        positionsById,
        anchor,
        workflowRevision,
      )
      if (!transaction) return false
      prepareGroupSelection()
      selectCanvasNodes(memberIds, memberIds[0])
      setGroupToolbar(memberIds, anchor)
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, { type: 'pointer-start' }),
      )
      activeRef.current = transaction
      suppressClickGroupIdRef.current = undefined
      return true
    },
    [
      applyNodeTransition,
      cancelGroupPointer,
      historyRef,
      mutationsDisabled,
      nodeControllerRef,
      prepareGroupSelection,
      selectCanvasNodes,
      setGroupToolbar,
      workflowRevision,
    ],
  )
  const moveGroupPointer = useCallback(
    (event: PointerEvent): void => {
      const active = activeRef.current
      if (!active || active.pointerId !== event.pointerId || mutationsDisabled) return
      const changes = canvasGroupPointerChanges(active, event)
      if (!changes) {
        cancelGroupPointer()
        return
      }
      if (
        changes.some(
          (change) =>
            change.position.x !== active.startPositions.get(change.id)?.x ||
            change.position.y !== active.startPositions.get(change.id)?.y,
        )
      ) {
        activeRef.current = { ...active, moved: true }
      }
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
          type: 'changes',
          changes,
          mutationsDisabled: false,
        }),
      )
    },
    [applyNodeTransition, cancelGroupPointer, historyRef, mutationsDisabled, nodeControllerRef],
  )
  const stopGroupPointer = useCallback(
    (event: PointerEvent): void => {
      const active = activeRef.current
      if (!active || active.pointerId !== event.pointerId) return
      // Include the final pointer coordinate, even if no last move was emitted.
      moveGroupPointer(event)
      if (!activeRef.current) return
      if (!activeRef.current.moved) {
        cancelGroupPointer()
        return
      }
      activeRef.current = undefined
      const draggedNodes = nodeControllerRef.current.flowNodes.filter((node) => active.memberIds.includes(node.id))
      const transition = transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
        type: 'pointer-stop',
        draggedNodes,
        mutationsDisabled,
      })
      applyNodeTransition(transition)
      if (transition.commit === 'pointer') {
        suppressClickGroupIdRef.current = active.groupId
        setGroupToolbar(active.memberIds, canvasGroupPointerToolbarAnchor(active, event))
      }
    },
    [
      applyNodeTransition,
      cancelGroupPointer,
      historyRef,
      moveGroupPointer,
      mutationsDisabled,
      nodeControllerRef,
      setGroupToolbar,
    ],
  )
  const moveGroupByKeyboard = useCanvasGroupFrameKeyboardActions({
    applyNodeTransition,
    historyRef,
    mutationsDisabled,
    nodeControllerRef,
    selectCanvasNodes,
  })
  useCanvasGroupFramePointerLifecycle({
    activeRef,
    cancelGroupPointer,
    historyRef,
    mutationsDisabled,
    workflowRevision,
  })
  return {
    cancelGroupPointer,
    consumeGroupPointerClick,
    moveGroupByKeyboard,
    moveGroupPointer,
    openGroupSelection,
    startGroupPointer,
    stopGroupPointer,
  }
}
export type CanvasGroupFrameActions = ReturnType<typeof useCanvasGroupFrameActions>
