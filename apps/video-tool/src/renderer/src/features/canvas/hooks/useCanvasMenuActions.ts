import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useRef } from 'react'

import type { CanvasPortCreateMenuState } from '../../../components/workflow/CanvasOverlays'
import {
  type CanvasFocusTarget,
  type CanvasMenuState,
  type CanvasMenuTarget,
  type CanvasPoint,
  captureCanvasMenuFocusTarget,
  closeCanvasMenuAndRestoreFocus,
} from '../../../workflow/canvasCommandModel'

type UseCanvasMenuActionsOptions = Readonly<{
  canvasElementRef: RefObject<HTMLDivElement | null>
  screenToFlowPosition: (point: CanvasPoint) => CanvasPoint
  selectCanvasNodes: (nodeIds: readonly string[], primarySelectedNodeId?: string) => void
  selectedEdgeIdsRef: RefObject<Set<string>>
  setMenuState: Dispatch<SetStateAction<CanvasMenuState | undefined>>
  setPortCreateMenu: Dispatch<SetStateAction<CanvasPortCreateMenuState | undefined>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasMenuActions = ({
  canvasElementRef,
  screenToFlowPosition,
  selectCanvasNodes,
  selectedEdgeIdsRef,
  setMenuState,
  setPortCreateMenu,
  setSelectedEdgeIds,
}: UseCanvasMenuActionsOptions) => {
  const menuFocusTargetRef = useRef<CanvasFocusTarget | null>(null)
  const menuStableTargetRef = useRef<CanvasMenuTarget | null>(null)
  const menuFocusGenerationRef = useRef(0)

  const resolveCurrentMenuFocusTarget = useCallback((): CanvasFocusTarget | undefined => {
    const stage = canvasElementRef.current
    const target = menuStableTargetRef.current
    if (!stage || !target || target.kind === 'pane') return stage ?? undefined
    const selector =
      target.kind === 'node'
        ? `.react-flow__node[data-id="${CSS.escape(target.id)}"]`
        : `.react-flow__edge[data-id="${CSS.escape(target.id)}"]`
    return captureCanvasMenuFocusTarget(stage.querySelector(selector))
  }, [canvasElementRef])

  const closeCanvasMenu = useCallback(
    (
      { restoreFocus }: Readonly<{ restoreFocus: boolean }> = {
        restoreFocus: false,
      },
    ): void => {
      const focusGeneration = ++menuFocusGenerationRef.current
      closeCanvasMenuAndRestoreFocus(
        { restoreFocus },
        () => setMenuState(undefined),
        menuFocusTargetRef.current ?? undefined,
        canvasElementRef.current ?? undefined,
        (restore) => window.requestAnimationFrame(restore),
        resolveCurrentMenuFocusTarget,
        () => menuFocusGenerationRef.current === focusGeneration,
      )
    },
    [canvasElementRef, resolveCurrentMenuFocusTarget, setMenuState],
  )

  const selectOnlyCanvasTarget = useCallback(
    (target: CanvasMenuTarget): void => {
      const nodeId = target.kind === 'node' ? target.id : undefined
      const edgeIds = target.kind === 'edge' ? new Set([target.id]) : new Set<string>()
      selectCanvasNodes(nodeId ? [nodeId] : [], nodeId)
      selectedEdgeIdsRef.current = edgeIds
      setSelectedEdgeIds(edgeIds)
    },
    [selectCanvasNodes, selectedEdgeIdsRef, setSelectedEdgeIds],
  )

  const openCanvasMenu = useCallback(
    (state: CanvasMenuState, focusTarget?: CanvasFocusTarget): void => {
      setPortCreateMenu(undefined)
      menuFocusGenerationRef.current += 1
      menuFocusTargetRef.current = focusTarget ?? canvasElementRef.current
      menuStableTargetRef.current = state.target
      selectOnlyCanvasTarget(state.target)
      setMenuState(state)
    },
    [canvasElementRef, selectOnlyCanvasTarget, setMenuState, setPortCreateMenu],
  )

  const showCanvasMenu = useCallback(
    (target: CanvasMenuTarget, clientPoint: CanvasPoint, focusTarget?: CanvasFocusTarget): void => {
      openCanvasMenu(
        {
          target,
          clientPoint,
          flowPoint: screenToFlowPosition(clientPoint),
        },
        focusTarget,
      )
    },
    [openCanvasMenu, screenToFlowPosition],
  )

  const centerPosition = useCallback(
    (offsetX = 0, offsetY = 0): CanvasPoint => {
      const bounds = canvasElementRef.current?.getBoundingClientRect()
      if (!bounds) return { x: 160 + offsetX, y: 120 + offsetY }
      return screenToFlowPosition({
        x: bounds.left + bounds.width / 2 + offsetX,
        y: bounds.top + bounds.height / 2 + offsetY,
      })
    },
    [canvasElementRef, screenToFlowPosition],
  )

  const stageCenterClientPoint = useCallback((): CanvasPoint => {
    const bounds = canvasElementRef.current?.getBoundingClientRect()
    return bounds ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 } : { x: 160, y: 120 }
  }, [canvasElementRef])

  return {
    centerPosition,
    closeCanvasMenu,
    showCanvasMenu,
    stageCenterClientPoint,
  } as const
}
