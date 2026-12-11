import type { CanvasNodeIdentityAssignment } from '@hoodmagic/video-core'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { CanvasMultiSelectionToolbarState } from '../../../components/workflow/CanvasMultiSelectionToolbar'
import type { CanvasPortCreateMenuState } from '../../../components/workflow/CanvasPortCreateMenu'
import type { CanvasMenuState } from '../../../workflow/canvasCommandModel'
import type { CanvasPortDragIntent } from '../../../workflow/canvasWorkflowLoader'

export type CanvasNodeComposerState = Readonly<{
  nodeId: string
  opener: HTMLElement
  focusPrimaryControl?: boolean
}>

const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable="true"], .nokey'))

type CanvasNodeSelectionSetter = (nodeIds: readonly string[], primarySelectedNodeId?: string) => void

const remapNodeId = (nodeId: string, assignments: readonly CanvasNodeIdentityAssignment[]): string =>
  assignments.find((assignment) => assignment.draftNodeId === nodeId)?.permanentNodeId ?? nodeId

export const useCanvasWorkbenchOverlayState = ({
  selectCanvasNodes,
}: Readonly<{ selectCanvasNodes?: CanvasNodeSelectionSetter }> = {}) => {
  const portDragRef = useRef<CanvasPortDragIntent | undefined>(undefined)
  const [portCreateMenu, setPortCreateMenu] = useState<CanvasPortCreateMenuState | undefined>(undefined)
  const [menuState, setMenuState] = useState<CanvasMenuState | undefined>()
  const [selectionGestureActive, setSelectionGestureActive] = useState(false)
  const selectionGestureActiveRef = useRef(false)
  const selectionToolbarGenerationRef = useRef(0)
  const [multiSelectionToolbar, setMultiSelectionToolbar] = useState<CanvasMultiSelectionToolbarState | undefined>()
  const closeMultiSelectionToolbar = useCallback((): void => {
    selectionToolbarGenerationRef.current += 1
    setMultiSelectionToolbar(undefined)
  }, [])
  const [nodeComposer, setNodeComposer] = useState<CanvasNodeComposerState | undefined>()
  const nodeComposerRef = useRef(nodeComposer)
  nodeComposerRef.current = nodeComposer
  const pointerEditableFocusRef = useRef<Readonly<{ element: HTMLElement; target: EventTarget | null }> | undefined>(
    undefined,
  )
  useEffect(() => {
    const rememberEditableFocus = (event: PointerEvent): void => {
      if (event.button !== 0) return
      const activeElement = document.activeElement
      pointerEditableFocusRef.current =
        activeElement instanceof HTMLElement && isEditableTarget(activeElement)
          ? { element: activeElement, target: event.target }
          : undefined
    }
    window.addEventListener('pointerdown', rememberEditableFocus, true)
    return () => window.removeEventListener('pointerdown', rememberEditableFocus, true)
  }, [])
  const openNodeComposer = useCallback(
    (nodeId: string, opener: HTMLElement, options: Readonly<{ focusPrimaryControl?: boolean }> = {}): void => {
      const pointerEditableFocus = pointerEditableFocusRef.current
      pointerEditableFocusRef.current = undefined
      const preservedFocus =
        options.focusPrimaryControl === true ||
        !(pointerEditableFocus?.target instanceof Node) ||
        !opener.contains(pointerEditableFocus.target) ||
        !pointerEditableFocus.element.isConnected
          ? undefined
          : pointerEditableFocus.element
      selectCanvasNodes?.([nodeId], nodeId)
      setNodeComposer({ focusPrimaryControl: options.focusPrimaryControl === true, nodeId, opener })
      if (!preservedFocus) return
      window.requestAnimationFrame(() => {
        if (preservedFocus.isConnected) preservedFocus.focus({ preventScroll: true })
      })
    },
    [selectCanvasNodes],
  )
  const closeNodeComposer = useCallback((options: Readonly<{ restoreFocus?: boolean }> = {}): void => {
    const opener = nodeComposerRef.current?.opener
    setNodeComposer(undefined)
    if (options.restoreFocus === false || !opener?.isConnected) return
    window.requestAnimationFrame(() => opener.focus())
  }, [])
  const remapNodeIdentityAssignments = useCallback((assignments: readonly CanvasNodeIdentityAssignment[]): void => {
    if (assignments.length === 0) return
    if (portDragRef.current) {
      portDragRef.current = {
        ...portDragRef.current,
        nodeId: remapNodeId(portDragRef.current.nodeId, assignments),
      }
    }
    setPortCreateMenu((current) =>
      current
        ? {
            ...current,
            originNodeId: remapNodeId(current.originNodeId, assignments),
          }
        : current,
    )
    setMenuState((current) =>
      current?.target.kind === 'node'
        ? {
            ...current,
            target: {
              ...current.target,
              id: remapNodeId(current.target.id, assignments),
            },
          }
        : current,
    )
    const currentComposer = nodeComposerRef.current
    if (!currentComposer) return
    const remappedComposer = {
      ...currentComposer,
      nodeId: remapNodeId(currentComposer.nodeId, assignments),
    }
    nodeComposerRef.current = remappedComposer
    setNodeComposer(remappedComposer)
  }, [])
  const [spacePanActive, setSpacePanActive] = useState(false)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'Space' && !isEditableTarget(event.target)) setSpacePanActive(true)
    }
    const handleKeyUp = (event: KeyboardEvent): void => {
      if (event.code === 'Space') setSpacePanActive(false)
    }
    const clearSpacePan = (): void => setSpacePanActive(false)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', clearSpacePan)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', clearSpacePan)
    }
  }, [])

  useEffect(() => {
    if (!selectionGestureActive) return
    const cancelSelectionGesture = (): void => {
      selectionGestureActiveRef.current = false
      setSelectionGestureActive(false)
      closeMultiSelectionToolbar()
    }
    window.addEventListener('pointercancel', cancelSelectionGesture, true)
    window.addEventListener('blur', cancelSelectionGesture)
    return () => {
      window.removeEventListener('pointercancel', cancelSelectionGesture, true)
      window.removeEventListener('blur', cancelSelectionGesture)
    }
  }, [closeMultiSelectionToolbar, selectionGestureActive])

  return {
    closeNodeComposer,
    closeMultiSelectionToolbar,
    menuState,
    multiSelectionToolbar,
    nodeComposer,
    openNodeComposer,
    portCreateMenu,
    portDragRef,
    remapNodeIdentityAssignments,
    selectionGestureActive,
    selectionGestureActiveRef,
    selectionToolbarGenerationRef,
    setMenuState,
    setMultiSelectionToolbar,
    setPortCreateMenu,
    setSelectionGestureActive,
    spacePanActive,
  }
}
