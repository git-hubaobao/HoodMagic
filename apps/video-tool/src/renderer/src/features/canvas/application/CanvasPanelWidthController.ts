import {
  CANVAS_PANEL_WIDTH_LIMITS,
  type CanvasPanelWidthKey,
  type CanvasPanelWidths,
  clampCanvasPanelWidth,
} from '../../../workflow/canvasViewState'

export type ResolvedCanvasPanelWidths = Readonly<Record<CanvasPanelWidthKey, number>>

export const resolveCanvasPanelWidths = (widths: CanvasPanelWidths = {}): ResolvedCanvasPanelWidths => ({
  assets: clampCanvasPanelWidth('assets', widths.assets ?? CANVAS_PANEL_WIDTH_LIMITS.assets.defaultValue),
  inspector: clampCanvasPanelWidth('inspector', widths.inspector ?? CANVAS_PANEL_WIDTH_LIMITS.inspector.defaultValue),
})

export const canvasPanelWidthForKey = (
  panel: CanvasPanelWidthKey,
  side: 'start' | 'end',
  current: number,
  key: string,
  accelerated: boolean,
): number | undefined => {
  const limits = CANVAS_PANEL_WIDTH_LIMITS[panel]
  const direction = side === 'end' ? 1 : -1
  const step = accelerated ? 32 : 8
  if (key === 'Home') return limits.minimum
  if (key === 'End') return limits.maximum
  if (key === 'ArrowLeft') return clampCanvasPanelWidth(panel, current - step * direction)
  if (key === 'ArrowRight') return clampCanvasPanelWidth(panel, current + step * direction)
  return undefined
}

type CanvasPanelResizeEventTarget = Readonly<{
  addEventListener: (type: string, listener: EventListener, options?: AddEventListenerOptions) => void
  removeEventListener: (type: string, listener: EventListener) => void
}>

type CanvasPanelResizeListeners = Readonly<{
  move: (event: globalThis.PointerEvent) => void
  end: (event: globalThis.PointerEvent) => void
  blur: () => void
}>

export const bindCanvasPanelResizeListeners = (
  target: CanvasPanelResizeEventTarget,
  listeners: CanvasPanelResizeListeners,
): (() => void) => {
  const move = listeners.move as EventListener
  const end = listeners.end as EventListener
  const blur = listeners.blur as EventListener
  target.addEventListener('pointermove', move, { passive: false })
  target.addEventListener('pointerup', end)
  target.addEventListener('pointercancel', end)
  target.addEventListener('blur', blur)
  return () => {
    target.removeEventListener('pointermove', move)
    target.removeEventListener('pointerup', end)
    target.removeEventListener('pointercancel', end)
    target.removeEventListener('blur', blur)
  }
}
