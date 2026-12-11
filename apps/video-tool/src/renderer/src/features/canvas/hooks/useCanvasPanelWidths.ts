import type { InterfaceLanguage } from '@hoodmagic/storage'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { CanvasPanelResizeHandleProps } from '../../../components/workflow/CanvasPanelResizeHandle'
import { getCopy, rendererErrorMessage } from '../../../i18n'
import {
  CANVAS_PANEL_WIDTH_LIMITS,
  type CanvasPanelWidthKey,
  type CanvasPanelWidths,
  type CanvasViewState,
  clampCanvasPanelWidth,
} from '../../../workflow/canvasViewState'
import { writeCanvasViewState } from '../../../workflow/canvasWorkflowLoader'
import {
  bindCanvasPanelResizeListeners,
  canvasPanelWidthForKey,
  resolveCanvasPanelWidths,
} from '../application/CanvasPanelWidthController'

const PANEL_WIDTH_PERSIST_DELAY_MS = 180

type CanvasPanelWidthStyle = CSSProperties &
  Readonly<{
    '--canvas-drawer-width': string
  }>

type ActiveResize = Readonly<{
  panel: CanvasPanelWidthKey
  pointerId: number
  startX: number
  startWidth: number
  direction: 1 | -1
}>

type UseCanvasPanelWidthsOptions = Readonly<{
  canvasViewStateRef: RefObject<CanvasViewState>
  language: InterfaceLanguage
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  workflowId: string
}>

export const useCanvasPanelWidths = ({
  canvasViewStateRef,
  language,
  languageRef,
  onError,
  workflowId,
}: UseCanvasPanelWidthsOptions) => {
  const [panelWidths, setPanelWidths] = useState(() => resolveCanvasPanelWidths(canvasViewStateRef.current.panelWidths))
  const [resizingPanel, setResizingPanel] = useState<CanvasPanelWidthKey>()
  const panelWidthsRef = useRef(panelWidths)
  const activeResizeRef = useRef<ActiveResize | undefined>(undefined)
  const persistTimerRef = useRef<number | undefined>(undefined)
  const persistencePendingRef = useRef(false)
  panelWidthsRef.current = panelWidths

  const flushPersistence = useCallback((): void => {
    if (persistTimerRef.current !== undefined) window.clearTimeout(persistTimerRef.current)
    persistTimerRef.current = undefined
    if (!persistencePendingRef.current) return
    persistencePendingRef.current = false
    const current = canvasViewStateRef.current
    try {
      canvasViewStateRef.current = writeCanvasViewState({
        workflowId,
        viewport: current.viewport,
        ...(current.selectedNodeId ? { selectedNodeId: current.selectedNodeId } : {}),
        panelWidths: panelWidthsRef.current,
        ...(current.migration ? { migration: current.migration } : {}),
      })
    } catch (error) {
      onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
    }
  }, [canvasViewStateRef, languageRef, onError, workflowId])

  const schedulePersistence = useCallback((): void => {
    if (persistTimerRef.current !== undefined) window.clearTimeout(persistTimerRef.current)
    persistTimerRef.current = window.setTimeout(flushPersistence, PANEL_WIDTH_PERSIST_DELAY_MS)
  }, [flushPersistence])

  const updateWidth = useCallback(
    (panel: CanvasPanelWidthKey, value: number): void => {
      const width = clampCanvasPanelWidth(panel, value)
      if (panelWidthsRef.current[panel] === width) return
      const next = { ...panelWidthsRef.current, [panel]: width }
      panelWidthsRef.current = next
      canvasViewStateRef.current = { ...canvasViewStateRef.current, panelWidths: next }
      setPanelWidths(next)
      persistencePendingRef.current = true
      schedulePersistence()
    },
    [canvasViewStateRef, schedulePersistence],
  )

  const finishPointerResize = useCallback((): void => {
    activeResizeRef.current = undefined
    setResizingPanel(undefined)
    flushPersistence()
  }, [flushPersistence])

  useEffect(() => {
    if (!resizingPanel) return undefined
    const handlePointerMove = (event: globalThis.PointerEvent): void => {
      const active = activeResizeRef.current
      if (!active || event.pointerId !== active.pointerId) return
      event.preventDefault()
      updateWidth(active.panel, active.startWidth + (event.clientX - active.startX) * active.direction)
    }
    const handlePointerEnd = (event: globalThis.PointerEvent): void => {
      if (event.pointerId !== activeResizeRef.current?.pointerId) return
      finishPointerResize()
    }
    return bindCanvasPanelResizeListeners(window, {
      move: handlePointerMove,
      end: handlePointerEnd,
      blur: finishPointerResize,
    })
  }, [finishPointerResize, resizingPanel, updateWidth])

  useEffect(
    () => () => {
      flushPersistence()
    },
    [flushPersistence],
  )

  const createHandleProps = useCallback(
    (panel: CanvasPanelWidthKey, side: 'start' | 'end', label: string): CanvasPanelResizeHandleProps => {
      const limits = CANVAS_PANEL_WIDTH_LIMITS[panel]
      const direction = side === 'end' ? 1 : -1
      return {
        label,
        side,
        value: panelWidths[panel],
        minimum: limits.minimum,
        maximum: limits.maximum,
        onBlur: flushPersistence,
        onPointerDown: (event: ReactPointerEvent<HTMLHRElement>) => {
          if (event.button !== 0 || compactPointer(event)) return
          event.preventDefault()
          activeResizeRef.current = {
            panel,
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: panelWidthsRef.current[panel],
            direction,
          }
          setResizingPanel(panel)
        },
        onKeyDown: (event: ReactKeyboardEvent<HTMLHRElement>) => {
          const next = canvasPanelWidthForKey(panel, side, panelWidthsRef.current[panel], event.key, event.shiftKey)
          if (next === undefined) return
          event.preventDefault()
          updateWidth(panel, next)
        },
      }
    },
    [flushPersistence, panelWidths, updateWidth],
  )

  const replacePanelWidths = useCallback((widths: CanvasPanelWidths): void => {
    const next = resolveCanvasPanelWidths(widths)
    panelWidthsRef.current = next
    setPanelWidths(next)
  }, [])

  const style = useMemo<CanvasPanelWidthStyle>(
    () => ({
      '--canvas-drawer-width': `${panelWidths.assets}px`,
    }),
    [panelWidths],
  )
  const copy = getCopy(language).canvas
  return {
    assetResizeHandle: createHandleProps('assets', 'end', copy.resizeAssetsPanel),
    panelWidths,
    replacePanelWidths,
    resizingPanel,
    style,
  }
}

const compactPointer = (event: ReactPointerEvent<HTMLHRElement>): boolean =>
  event.pointerType === 'touch' && !event.isPrimary
