import type { MutableRefObject } from 'react'
import { useCallback } from 'react'

import {
  type CanvasNodeController,
  type CanvasNodeTransition,
  transitionCanvasNodes,
} from '../../../workflow/canvasNodeController'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import type { WorkflowHistory } from '../../../workflow/history'

export const useCanvasGroupFrameKeyboardActions = ({
  applyNodeTransition,
  historyRef,
  mutationsDisabled,
  nodeControllerRef,
  selectCanvasNodes,
}: Readonly<{
  applyNodeTransition: (transition: CanvasNodeTransition) => void
  historyRef: MutableRefObject<WorkflowHistory>
  mutationsDisabled: boolean
  nodeControllerRef: MutableRefObject<CanvasNodeController>
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
}>) =>
  useCallback(
    (_groupId: string, memberIds: readonly string[], delta: CanvasPoint): void => {
      if (mutationsDisabled || memberIds.length === 0) return
      selectCanvasNodes(memberIds, memberIds[0])
      const changes = memberIds.map((id) => {
        const node = historyRef.current.present.nodes.find((candidate) => candidate.id === id)
        return {
          type: 'position' as const,
          id,
          position: { x: (node?.position.x ?? 0) + delta.x, y: (node?.position.y ?? 0) + delta.y },
          dragging: false,
        }
      })
      applyNodeTransition(
        transitionCanvasNodes(nodeControllerRef.current, historyRef.current, {
          type: 'changes',
          changes,
          mutationsDisabled: false,
        }),
      )
    },
    [applyNodeTransition, historyRef, mutationsDisabled, nodeControllerRef, selectCanvasNodes],
  )
