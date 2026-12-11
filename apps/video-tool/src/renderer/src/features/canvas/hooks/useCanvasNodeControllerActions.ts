import type { RefObject } from 'react'
import { useCallback } from 'react'

import { type CanvasNodeController, transitionCanvasNodes } from '../../../workflow/canvasNodeController'
import type { WorkflowHistory } from '../../../workflow/history'

type UseCanvasNodeControllerActionsOptions = Readonly<{
  historyRef: RefObject<WorkflowHistory>
  nodeControllerRef: RefObject<CanvasNodeController>
  replaceNodeController: (controller: CanvasNodeController) => void
}>

export const useCanvasNodeControllerActions = ({
  historyRef,
  nodeControllerRef,
  replaceNodeController,
}: UseCanvasNodeControllerActionsOptions) => {
  const reconcileNodeController = useCallback(
    (nextHistory: WorkflowHistory = historyRef.current): CanvasNodeController => {
      const transition = transitionCanvasNodes(nodeControllerRef.current, nextHistory, { type: 'reconcile' })
      replaceNodeController(transition.controller)
      return transition.controller
    },
    [historyRef, nodeControllerRef, replaceNodeController],
  )

  const selectCanvasNodes = useCallback(
    (nodeIds: readonly string[], primarySelectedNodeId?: string): void => {
      const controller = reconcileNodeController()
      const transition = transitionCanvasNodes(controller, historyRef.current, {
        type: 'select',
        nodeIds,
        ...(primarySelectedNodeId ? { primarySelectedNodeId } : {}),
      })
      replaceNodeController(transition.controller)
    },
    [historyRef, reconcileNodeController, replaceNodeController],
  )

  return { reconcileNodeController, selectCanvasNodes }
}
