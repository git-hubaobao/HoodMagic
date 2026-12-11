import { describe, expect, it, vi } from 'vitest'

import {
  bindCanvasPanelResizeListeners,
  canvasPanelWidthForKey,
  resolveCanvasPanelWidths,
} from './CanvasPanelWidthController'

describe('CanvasPanelWidthController', () => {
  it('resolves missing widths to the validated UI defaults', () => {
    expect(resolveCanvasPanelWidths()).toEqual({ assets: 276, inspector: 326 })
    expect(resolveCanvasPanelWidths({})).toEqual({ assets: 276, inspector: 326 })
    expect(resolveCanvasPanelWidths({ assets: 219, inspector: 900 })).toEqual({
      assets: 220,
      inspector: 800,
    })
  })

  it('maps keyboard resizing by physical panel edge and clamps every result', () => {
    expect(canvasPanelWidthForKey('assets', 'end', 276, 'ArrowRight', false)).toBe(284)
    expect(canvasPanelWidthForKey('assets', 'end', 276, 'ArrowLeft', true)).toBe(244)
    expect(canvasPanelWidthForKey('inspector', 'start', 326, 'ArrowLeft', false)).toBe(334)
    expect(canvasPanelWidthForKey('inspector', 'start', 326, 'ArrowRight', true)).toBe(294)
    expect(canvasPanelWidthForKey('assets', 'end', 220, 'ArrowLeft', false)).toBe(220)
    expect(canvasPanelWidthForKey('inspector', 'start', 326, 'Home', false)).toBe(280)
    expect(canvasPanelWidthForKey('inspector', 'start', 326, 'End', false)).toBe(800)
    expect(canvasPanelWidthForKey('assets', 'end', 276, 'Enter', false)).toBeUndefined()
  })

  it('removes every resize listener with the same identity used during registration', () => {
    const registered = new Map<string, EventListener>()
    const target = {
      addEventListener: vi.fn((type: string, listener: EventListener) => {
        registered.set(type, listener)
      }),
      removeEventListener: vi.fn((type: string, listener: EventListener) => {
        expect(registered.get(type)).toBe(listener)
        registered.delete(type)
      }),
    }
    const move = vi.fn()
    const end = vi.fn()
    const blur = vi.fn()

    const cleanup = bindCanvasPanelResizeListeners(target, { move, end, blur })
    expect([...registered.keys()]).toEqual(['pointermove', 'pointerup', 'pointercancel', 'blur'])

    cleanup()

    expect(registered.size).toBe(0)
    expect(target.removeEventListener).toHaveBeenCalledTimes(4)
  })
})
