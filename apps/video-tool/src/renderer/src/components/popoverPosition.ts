export type PopoverRect = Readonly<{ left: number; top: number; right: number; bottom: number }>
export type PopoverPosition = Readonly<{
  left: number
  top: number
  maxWidth: number
  maxHeight: number
  placement: 'top' | 'bottom'
}>

export const POPOVER_SAFE_MARGIN = 12
export const POPOVER_ANCHOR_GAP = 6

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(value, Math.max(min, max)))

/** Client/CSS pixel intersection, not React Flow coordinates. Empty intersections remain empty. */
export const intersectPopoverBoundary = (boundary: PopoverRect, viewport: PopoverRect): PopoverRect => {
  const left = Math.max(boundary.left, viewport.left)
  const top = Math.max(boundary.top, viewport.top)
  return {
    left,
    top,
    right: Math.max(left, Math.min(boundary.right, viewport.right)),
    bottom: Math.max(top, Math.min(boundary.bottom, viewport.bottom)),
  }
}

export const popoverAnchorIntersectsBoundary = (anchor: PopoverRect, boundary: PopoverRect): boolean =>
  boundary.right > boundary.left &&
  boundary.bottom > boundary.top &&
  anchor.right >= boundary.left &&
  anchor.left <= boundary.right &&
  anchor.bottom >= boundary.top &&
  anchor.top <= boundary.bottom

export const popoverBoundarySize = (boundary: PopoverRect): Readonly<{ width: number; height: number }> => ({
  width: Math.max(0, boundary.right - boundary.left - POPOVER_SAFE_MARGIN * 2),
  height: Math.max(0, boundary.bottom - boundary.top - POPOVER_SAFE_MARGIN * 2),
})

/** Final constraint for menus whose domain supplies a right-click/port/stage-local point. */
export const constrainPopoverPoint = (
  point: Readonly<{ left: number; top: number }>,
  boundary: PopoverRect,
  size: Readonly<{ width: number; height: number }>,
): Readonly<{ left: number; top: number }> => {
  const available = popoverBoundarySize(boundary)
  return {
    left: clamp(
      point.left,
      boundary.left + POPOVER_SAFE_MARGIN,
      boundary.right - POPOVER_SAFE_MARGIN - Math.min(size.width, available.width),
    ),
    top: clamp(
      point.top,
      boundary.top + POPOVER_SAFE_MARGIN,
      boundary.bottom - POPOVER_SAFE_MARGIN - Math.min(size.height, available.height),
    ),
  }
}

/** Width is constrained before DOM height measurement; this function never scales a panel. */
export const resolvePopoverPosition = ({
  anchor,
  boundary,
  width,
  height,
  maxHeight = 320,
  placement = 'auto',
}: Readonly<{
  anchor: PopoverRect
  boundary: PopoverRect
  width: number
  height: number
  maxHeight?: number
  placement?: 'auto' | 'top' | 'bottom'
}>): PopoverPosition => {
  const available = popoverBoundarySize(boundary)
  const wanted = Math.max(0, Math.min(height, maxHeight, available.height))
  const above = Math.min(
    available.height,
    Math.max(0, anchor.top - boundary.top - POPOVER_SAFE_MARGIN - POPOVER_ANCHOR_GAP),
  )
  const below = Math.min(
    available.height,
    Math.max(0, boundary.bottom - anchor.bottom - POPOVER_SAFE_MARGIN - POPOVER_ANCHOR_GAP),
  )
  const preferTop = placement !== 'bottom'
  const preferred = preferTop ? above : below
  const alternate = preferTop ? below : above
  const usePreferred = preferred >= wanted || (alternate < wanted && preferred >= alternate)
  const up = preferTop === usePreferred
  const constrainedHeight = Math.min(maxHeight, up ? above : below)
  const actualHeight = Math.min(wanted, constrainedHeight)
  return {
    left: clamp(
      anchor.left,
      boundary.left + POPOVER_SAFE_MARGIN,
      boundary.right - POPOVER_SAFE_MARGIN - Math.min(width, available.width),
    ),
    top: clamp(
      up ? anchor.top - actualHeight - POPOVER_ANCHOR_GAP : anchor.bottom + POPOVER_ANCHOR_GAP,
      boundary.top + POPOVER_SAFE_MARGIN,
      boundary.bottom - POPOVER_SAFE_MARGIN - actualHeight,
    ),
    maxWidth: available.width,
    maxHeight: constrainedHeight,
    placement: up ? 'top' : 'bottom',
  }
}
