import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { Viewport } from '@xyflow/react'
import type { RefObject } from 'react'
import { useCallback, useEffect } from 'react'

import { rendererErrorMessage } from '../../../i18n'
import type { CanvasViewState } from '../../../workflow/canvasViewState'
import { writeCanvasViewState } from '../../../workflow/canvasWorkflowLoader'

type UseCanvasViewportStateOptions = Readonly<{
  canvasViewStateRef: RefObject<CanvasViewState>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  selectedNodeId: string | undefined
  selectedNodeIdRef: RefObject<string | undefined>
  workflowId: string
}>

type CanvasViewportState = Readonly<{
  ensureCompactSelectionVisible: () => Promise<boolean>
  handleMoveEnd: (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => void
}>

export const useCanvasViewportState = ({
  canvasViewStateRef,
  languageRef,
  onError,
  selectedNodeId,
  selectedNodeIdRef,
  workflowId,
}: UseCanvasViewportStateOptions): CanvasViewportState => {
  useEffect(() => {
    try {
      canvasViewStateRef.current = writeCanvasViewState({
        workflowId,
        viewport: canvasViewStateRef.current.viewport,
        ...(selectedNodeId ? { selectedNodeId } : {}),
      })
    } catch (error) {
      onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
    }
  }, [canvasViewStateRef, languageRef, onError, selectedNodeId, workflowId])

  // A selected node must never mutate the user's local viewport merely to make
  // room for a persistent panel. Node details now render as an on-demand overlay.
  const ensureCompactSelectionVisible = useCallback(async (): Promise<boolean> => false, [])

  const handleMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport): void => {
      try {
        canvasViewStateRef.current = writeCanvasViewState({
          workflowId,
          viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom },
          ...(selectedNodeIdRef.current ? { selectedNodeId: selectedNodeIdRef.current } : {}),
        })
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [canvasViewStateRef, languageRef, onError, selectedNodeIdRef, workflowId],
  )

  return { ensureCompactSelectionVisible, handleMoveEnd }
}
