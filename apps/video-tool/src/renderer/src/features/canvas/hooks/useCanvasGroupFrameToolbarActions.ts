import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'

import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasMultiSelectionToolbar'
import type { CanvasPoint } from '../../../workflow/canvasCommandModel'
import type { WorkflowHistory } from '../../../workflow/history'
import { openCanvasMultiSelectionToolbar } from './canvasGroupFrameToolbarModel'

export const useCanvasGroupFrameToolbarActions = (
  historyRef: MutableRefObject<WorkflowHistory>,
  setMultiSelectionToolbar: Dispatch<SetStateAction<CanvasMultiSelectionToolbarState | undefined>>,
) =>
  useCallback(
    (memberIds: readonly string[], anchor: CanvasPoint): void => {
      openCanvasMultiSelectionToolbar(
        setMultiSelectionToolbar,
        historyRef.current.present.nodes,
        new Set(memberIds),
        anchor,
      )
    },
    [historyRef, setMultiSelectionToolbar],
  )
