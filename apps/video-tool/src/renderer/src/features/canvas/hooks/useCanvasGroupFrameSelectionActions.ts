import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import type { CanvasPoint } from '../../../workflow/canvasCommandModel'

type UseCanvasGroupFrameSelectionActionsOptions = Readonly<{
  closeNodeComposer?: (options?: Readonly<{ restoreFocus?: boolean }>) => void
  selectCanvasNodes: (nodeIds: readonly string[], primaryNodeId?: string) => void
  selectedEdgeIdsRef: MutableRefObject<Set<string>>
  setGroupToolbar: (memberIds: readonly string[], anchor: CanvasPoint) => void
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasGroupFrameSelectionActions = ({
  closeNodeComposer,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setGroupToolbar,
  setSelectedEdgeIds,
}: UseCanvasGroupFrameSelectionActionsOptions) => {
  const prepareGroupSelection = useCallback((): void => {
    closeNodeComposer?.({ restoreFocus: false })
    selectedEdgeIdsRef.current = new Set()
    setSelectedEdgeIds(new Set())
  }, [closeNodeComposer, selectedEdgeIdsRef, setSelectedEdgeIds])
  const openGroupSelection = useCallback(
    (_groupId: string, memberIds: readonly string[], anchor: CanvasPoint): void => {
      if (memberIds.length === 0) return
      prepareGroupSelection()
      selectCanvasNodes(memberIds, memberIds[0])
      setGroupToolbar(memberIds, anchor)
    },
    [prepareGroupSelection, selectCanvasNodes, setGroupToolbar],
  )
  return { openGroupSelection, prepareGroupSelection }
}
