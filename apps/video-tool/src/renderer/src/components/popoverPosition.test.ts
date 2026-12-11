import { describe, expect, it } from 'vitest'
import {
  constrainPopoverPoint,
  intersectPopoverBoundary,
  popoverAnchorIntersectsBoundary,
  resolvePopoverPosition,
} from './popoverPosition'

const boundary = { left: 220, top: 160, right: 820, bottom: 700 }
const anchor = { left: 480, top: 400, right: 580, bottom: 432 }

describe('CSS-pixel popover boundaries', () => {
  it.each([
    { left: 220, top: 160, right: 252, bottom: 192 },
    { left: 788, top: 160, right: 820, bottom: 192 },
    { left: 220, top: 668, right: 252, bottom: 700 },
    { left: 788, top: 668, right: 820, bottom: 700 },
  ])('keeps all four corners within the offset stage with 12px safety', (corner) => {
    const result = resolvePopoverPosition({ anchor: corner, boundary, width: 240, height: 180 })
    expect(result.left).toBeGreaterThanOrEqual(boundary.left + 12)
    expect(result.left + 240).toBeLessThanOrEqual(boundary.right - 12)
    expect(result.top).toBeGreaterThanOrEqual(boundary.top + 12)
    expect(result.top + Math.min(180, result.maxHeight)).toBeLessThanOrEqual(boundary.bottom - 12)
  })

  it('retains preferred direction when it fits even if the other side has more space', () => {
    expect(resolvePopoverPosition({ anchor, boundary, width: 240, height: 80 }).placement).toBe('top')
    const down = resolvePopoverPosition({ anchor, boundary, width: 240, height: 80, placement: 'bottom' })
    expect(down.placement).toBe('bottom')
    expect(down.top).toBe(anchor.bottom + 6)
  })

  it('flips or selects the larger side and caps scrollable height when neither fits', () => {
    const result = resolvePopoverPosition({ anchor, boundary, width: 240, height: 500 })
    expect(result).toMatchObject({ top: 438, placement: 'bottom', maxHeight: 250 })
    const atBottom = { ...anchor, top: 650, bottom: 682 }
    expect(
      resolvePopoverPosition({ anchor: atBottom, boundary, width: 240, height: 180, placement: 'bottom' }).placement,
    ).toBe('top')
  })

  it('narrows oversized menus and recomputes height for a moved/resized boundary', () => {
    const narrow = { left: 300, top: 200, right: 440, bottom: 460 }
    const result = resolvePopoverPosition({
      anchor: { left: 320, right: 360, top: 260, bottom: 292 },
      boundary: narrow,
      width: 700,
      height: 600,
    })
    expect(result).toMatchObject({ left: 312, maxWidth: 116, maxHeight: 150, top: 298 })
    expect(
      resolvePopoverPosition({ anchor, boundary: { ...boundary, top: 380 }, width: 240, height: 120 }).placement,
    ).toBe('bottom')
  })

  it('intersects a partly offscreen stage with the viewport and detects invalid anchors', () => {
    const visible = intersectPopoverBoundary(
      { left: -200, top: -20, right: 820, bottom: 900 },
      { left: 0, top: 0, right: 640, bottom: 600 },
    )
    expect(visible).toEqual({ left: 0, top: 0, right: 640, bottom: 600 })
    expect(popoverAnchorIntersectsBoundary(anchor, visible)).toBe(true)
    expect(popoverAnchorIntersectsBoundary({ left: 800, top: 400, right: 900, bottom: 432 }, visible)).toBe(false)
    expect(popoverAnchorIntersectsBoundary(anchor, { left: 900, top: 900, right: 900, bottom: 900 })).toBe(false)
  })

  it('never emits negative dimensions on extremely small stages', () => {
    const result = resolvePopoverPosition({
      anchor,
      boundary: { left: 480, top: 400, right: 490, bottom: 410 },
      width: 240,
      height: 300,
    })
    expect(result.maxWidth).toBe(0)
    expect(result.maxHeight).toBe(0)
  })

  it('shares final clamping for point menus without replacing right-click or port anchors', () => {
    expect(constrainPopoverPoint({ left: 810, top: 690 }, boundary, { width: 220, height: 800 })).toEqual({
      left: 588,
      top: 172,
    })
    expect(constrainPopoverPoint({ left: 350, top: 250 }, boundary, { width: 180, height: 100 })).toEqual({
      left: 350,
      top: 250,
    })
  })
})
