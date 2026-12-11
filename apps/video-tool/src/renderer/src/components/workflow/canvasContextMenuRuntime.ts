export type CanvasStageBounds = Readonly<{
  left: number
  top: number
  width: number
  height: number
}>

type CanvasStageMeasureTarget = Readonly<{
  getBoundingClientRect: () => CanvasStageBounds
}>

type CanvasStageBoundsObserver = Readonly<{
  observe: (stage: unknown) => void
  disconnect: () => void
}>

type CanvasFocusTarget = Readonly<{
  focus: (options?: FocusOptions) => void
}>

export const DEFAULT_STAGE_RECT: CanvasStageBounds = {
  left: 0,
  top: 0,
  width: 1000,
  height: 700,
}

export const stageBounds = (stage: CanvasStageMeasureTarget): CanvasStageBounds => {
  const bounds = stage.getBoundingClientRect()
  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
  }
}

const createStageBoundsObserver = (onResize: () => void): CanvasStageBoundsObserver => {
  if (typeof ResizeObserver === 'undefined') {
    return { observe: () => undefined, disconnect: () => undefined }
  }
  const observer = new ResizeObserver(() => onResize())
  return {
    observe: (stage) => observer.observe(stage as Element),
    disconnect: () => observer.disconnect(),
  }
}

export const observeCanvasStageBounds = (
  stage: CanvasStageMeasureTarget,
  onBounds: (bounds: CanvasStageBounds) => void,
  createObserver: (onResize: () => void) => CanvasStageBoundsObserver = createStageBoundsObserver,
): (() => void) => {
  const readBounds = (): void => onBounds(stageBounds(stage))
  readBounds()
  const observer = createObserver(readBounds)
  observer.observe(stage)
  return () => observer.disconnect()
}

export const focusCanvasMenuAvailability = (
  enabled: readonly boolean[],
  items: readonly (CanvasFocusTarget | null)[],
  root: CanvasFocusTarget,
): void => {
  const firstEnabled = enabled.findIndex(Boolean)
  if (firstEnabled >= 0) {
    items[firstEnabled]?.focus({ preventScroll: true })
    return
  }
  root.focus({ preventScroll: true })
}

export const CANVAS_MENU_RUNTIME = {
  observeStageBounds: observeCanvasStageBounds,
  focusAvailability: focusCanvasMenuAvailability,
} as const
