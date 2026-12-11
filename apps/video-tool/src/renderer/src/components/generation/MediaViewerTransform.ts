export type MediaViewerTransform = Readonly<{ scale: number; x: number; y: number }>
export const initialMediaViewerTransform: MediaViewerTransform = { scale: 1, x: 0, y: 0 }
export const clampMediaViewerScale = (scale: number): number => Math.min(8, Math.max(1, scale))

/** Scale is relative to the fitted viewport, not a claim of original-pixel 1:1. */
export const zoomMediaViewerAtPoint = (
  current: MediaViewerTransform,
  requestedScale: number,
  point: Readonly<{ x: number; y: number }>,
): MediaViewerTransform => {
  const scale = clampMediaViewerScale(requestedScale)
  if (scale === 1) return initialMediaViewerTransform
  const ratio = scale / current.scale
  return { scale, x: point.x - (point.x - current.x) * ratio, y: point.y - (point.y - current.y) * ratio }
}
