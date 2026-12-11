import { describe, expect, it } from 'vitest'
import { parseWindowBackdropLayers, windowBackdropColor } from './windowAppearance'

describe('transient window backdrop display hints', () => {
  it.each([
    null, {}, [null], [{ red: -1, green: 0, blue: 0, alpha: 0.4 }],
    [{ red: 0.5, green: 0, blue: 0, alpha: 0.4 }],
    [{ red: 0, green: 0, blue: 0, alpha: Number.NaN }],
    [{ red: 0, green: 0, blue: 0, alpha: 1.01 }],
    [{ red: 0, green: 0, blue: 0, alpha: 0.4, windowId: 1 }],
    Array.from({ length: 17 }, () => ({ red: 0, green: 0, blue: 0, alpha: 0.4 })),
  ])('rejects malformed or unbounded hints: %j', value => {
    expect(parseWindowBackdropLayers(value)).toBeUndefined()
  })

  it('copies and freezes accepted layers, including an explicit reset', () => {
    const layer = { red: 0, green: 0, blue: 0, alpha: 0.4 }
    const raw = [layer]
    const parsed = parseWindowBackdropLayers(raw)
    layer.alpha = 0.9
    expect(parsed?.[0]?.alpha).toBe(0.4)
    expect(Object.isFrozen(parsed)).toBe(true)
    expect(Object.isFrozen(parsed?.[0])).toBe(true)
    expect(parseWindowBackdropLayers([])).toEqual([])
  })

  it('composites in paint order without progressively rounding nested scrims', () => {
    const black = { red: 0, green: 0, blue: 0, alpha: 0.4 }
    expect(windowBackdropColor('#fafafa', [])).toBe('#fafafa')
    expect(windowBackdropColor('#fafafa', [black])).toBe('#969696')
    expect(windowBackdropColor('#fafafa', [black, black])).toBe('#5a5a5a')
    expect(windowBackdropColor('#0d0d0d', [black, black])).toBe('#050505')
    const white = { red: 255, green: 255, blue: 255, alpha: 0.5 }
    expect(windowBackdropColor('#fafafa', [black, white])).not.toBe(windowBackdropColor('#fafafa', [white, black]))
    expect(() => windowBackdropColor('url(untrusted)', [])).toThrow()
  })
})
