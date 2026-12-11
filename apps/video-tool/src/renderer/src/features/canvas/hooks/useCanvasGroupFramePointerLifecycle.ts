import { type MutableRefObject, useEffect } from 'react'

import type { WorkflowHistory } from '../../../workflow/history'
import { type CanvasGroupPointerTransaction, isAdditionalCanvasGroupPointer } from './canvasGroupFramePointerContracts'

export const useCanvasGroupFramePointerLifecycle = ({
  activeRef,
  cancelGroupPointer,
  historyRef,
  mutationsDisabled,
  workflowRevision,
}: Readonly<{
  activeRef: MutableRefObject<CanvasGroupPointerTransaction | undefined>
  cancelGroupPointer: () => void
  historyRef: MutableRefObject<WorkflowHistory>
  mutationsDisabled: boolean
  workflowRevision: number
}>): void => {
  useEffect(() => {
    const cancelForAdditionalPointer = (event: PointerEvent): void => {
      if (isAdditionalCanvasGroupPointer(activeRef.current, event)) cancelGroupPointer()
    }
    const cancelForEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing) cancelGroupPointer()
    }
    window.addEventListener('blur', cancelGroupPointer)
    window.addEventListener('keydown', cancelForEscape, true)
    window.addEventListener('pointercancel', cancelGroupPointer, true)
    window.addEventListener('pointerdown', cancelForAdditionalPointer, true)
    return () => {
      window.removeEventListener('blur', cancelGroupPointer)
      window.removeEventListener('keydown', cancelForEscape, true)
      window.removeEventListener('pointercancel', cancelGroupPointer, true)
      window.removeEventListener('pointerdown', cancelForAdditionalPointer, true)
    }
  }, [activeRef, cancelGroupPointer])

  useEffect(() => {
    if (mutationsDisabled) cancelGroupPointer()
    const active = activeRef.current
    if (!active) return
    const currentIds = new Set(historyRef.current.present.nodes.map((node) => node.id))
    if (active.workflowRevision !== workflowRevision || active.memberIds.some((id) => !currentIds.has(id))) {
      cancelGroupPointer()
    }
  }, [activeRef, cancelGroupPointer, historyRef, mutationsDisabled, workflowRevision])
}
