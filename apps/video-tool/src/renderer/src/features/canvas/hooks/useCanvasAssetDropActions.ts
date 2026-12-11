import type { DragEvent as ReactDragEvent, RefObject } from 'react'
import { useCallback, useEffect } from 'react'

import {
  CANVAS_ASSET_DRAG_MIME,
  CANVAS_TEXT_LIBRARY_DRAG_MIME,
  type CanvasPoint,
} from '../../../workflow/canvasCommandModel'
import { hasWorkflowCapacityFor, type WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { WorkflowHistory } from '../../../workflow/history'

type UseCanvasAssetDropActionsOptions = Readonly<{
  addAsset: (assetId: string, position?: CanvasPoint) => Promise<void>
  addTextLibraryItem: (itemId: string, position?: CanvasPoint) => Promise<void>
  closeCanvasMenu: () => void
  historyRef: RefObject<WorkflowHistory>
  mutationsDisabled: boolean
  nodeCapacityAvailable: boolean
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  screenToFlowPosition: (point: CanvasPoint) => CanvasPoint
}>

export const useCanvasAssetDropActions = ({
  addAsset,
  addTextLibraryItem,
  closeCanvasMenu,
  historyRef,
  mutationsDisabled,
  nodeCapacityAvailable,
  persistenceRef,
  screenToFlowPosition,
}: UseCanvasAssetDropActionsOptions) => {
  useEffect(() => {
    const preventNavigation = (event: globalThis.DragEvent): void => {
      event.preventDefault()
    }
    window.addEventListener('dragover', preventNavigation)
    window.addEventListener('drop', preventNavigation)
    return () => {
      window.removeEventListener('dragover', preventNavigation)
      window.removeEventListener('drop', preventNavigation)
    }
  }, [])

  const handleDragOver = useCallback(
    (event: ReactDragEvent<HTMLDivElement>): void => {
      event.preventDefault()
      event.dataTransfer.dropEffect = mutationsDisabled || !nodeCapacityAvailable ? 'none' : 'copy'
    },
    [mutationsDisabled, nodeCapacityAvailable],
  )

  const handleDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>): void => {
      event.preventDefault()
      closeCanvasMenu()
      if (
        persistenceRef.current.status === 'conflict' ||
        !hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })
      ) {
        return
      }
      const assetId = event.dataTransfer.getData(CANVAS_ASSET_DRAG_MIME)
      const textLibraryItemId = event.dataTransfer.getData(CANVAS_TEXT_LIBRARY_DRAG_MIME)
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY })
      if (assetId) {
        void addAsset(assetId, position)
        return
      }
      if (textLibraryItemId) void addTextLibraryItem(textLibraryItemId, position)
    },
    [addAsset, addTextLibraryItem, closeCanvasMenu, historyRef, persistenceRef, screenToFlowPosition],
  )

  return { handleDragOver, handleDrop }
}
