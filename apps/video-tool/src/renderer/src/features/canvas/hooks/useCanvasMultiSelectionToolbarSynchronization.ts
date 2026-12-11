import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useEffect, type Dispatch, type SetStateAction } from 'react'

import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasMultiSelectionToolbar'
import { expandCanvasSelectionIds } from '../../../workflow/canvasMultiSelectionModel'
import type { CanvasNodeController } from '../../../workflow/canvasNodeController'
import { resolveCanvasMultiSelectionToolbarState } from './canvasGroupFrameToolbarModel'

export const useCanvasMultiSelectionToolbarSynchronization = ({
  closeToolbar,
  nodeControllerRef,
  setToolbar,
  toolbar,
  workflow,
}: Readonly<{
  closeToolbar: () => void
  nodeControllerRef: Readonly<{ current: CanvasNodeController }>
  setToolbar: Dispatch<SetStateAction<CanvasMultiSelectionToolbarState | undefined>>
  toolbar: CanvasMultiSelectionToolbarState | undefined
  workflow: WorkflowDocument
}>): void => {
  useEffect(() => {
    if (!toolbar) return
    const selectedIds = expandCanvasSelectionIds(
      workflow.nodes,
      new Set(nodeControllerRef.current.flowNodes.filter((node) => node.selected).map((node) => node.id)),
    )
    const nextToolbar = resolveCanvasMultiSelectionToolbarState(workflow.nodes, selectedIds, toolbar.clientPoint)
    if (!nextToolbar) {
      closeToolbar()
      return
    }
    if (
      toolbar.nodeCount !== nextToolbar.nodeCount ||
      toolbar.canGroup !== nextToolbar.canGroup ||
      toolbar.canUngroup !== nextToolbar.canUngroup ||
      toolbar.selectionGroupId !== nextToolbar.selectionGroupId
    ) {
      setToolbar(nextToolbar)
    }
  }, [closeToolbar, nodeControllerRef, setToolbar, toolbar, workflow.nodes])
}
