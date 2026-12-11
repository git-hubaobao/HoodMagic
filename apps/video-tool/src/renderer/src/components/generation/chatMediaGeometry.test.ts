import { describe, expect, it } from 'vitest'
import { getChatMediaGalleryGeometry, getChatMediaGeometry, resolveChatMediaDimensions } from './chatMediaGeometry'

describe('Chat media geometry', () => {
  it.each([
    [1200, 1600, 240, 320],
    [1080, 1920, 180, 320],
    [1024, 1024, 288, 288],
    [1600, 1200, 1280 / 3, 320],
    [1920, 1080, 480, 270],
  ])('contains %sx%s at %sx%s without changing the ratio', (width, height, expectedWidth, expectedHeight) => {
    const size = getChatMediaGeometry({ dimensions: { width, height } })
    expect(size.width).toBeCloseTo(expectedWidth)
    expect(size.height).toBeCloseTo(expectedHeight)
    expect(size.width / size.height).toBeCloseTo(width / height, 10)
    expect(size.hasActualDimensions).toBe(true)
  })

  it('prioritizes actual output facts over decode fallback and the requested ratio', () => {
    expect(
      resolveChatMediaDimensions({
        dimensions: { width: 1080, height: 1920 },
        decodedDimensions: { width: 640, height: 480 },
        requestedRatio: '16:9',
      }),
    ).toEqual({ width: 1080, height: 1920, hasActualDimensions: true })
  })

  it('uses decoded dimensions only when persisted output facts are incomplete', () => {
    const size = getChatMediaGeometry({
      dimensions: { width: 0, height: 1000 },
      decodedDimensions: { width: 1200, height: 1600 },
      requestedRatio: '16:9',
    })
    expect(size).toEqual({ width: 240, height: 320, aspectRatio: '1200 / 1600', hasActualDimensions: true })
  })

  it.each(['smart', 'adaptive', '0:2', 'NaN:Infinity', 'broken', ''])(
    'treats invalid/unknown request %s as a placeholder rather than output facts',
    (requestedRatio) => {
      const size = getChatMediaGeometry({ requestedRatio, defaultRatio: '16:9' })
      expect(size.width).toBe(480)
      expect(size.height).toBe(270)
      expect(size.hasActualDimensions).toBe(false)
    },
  )

  it('shrinks with the available column without enlarging small originals', () => {
    expect(getChatMediaGeometry({ dimensions: { width: 120, height: 80 } })).toMatchObject({ width: 120, height: 80 })
    const narrow = getChatMediaGeometry({ dimensions: { width: 1920, height: 1080 }, availableWidth: 240 })
    expect(narrow).toMatchObject({ width: 240, height: 135 })
  })

  it.each([
    [16_000, 100],
    [100, 16_000],
    [1, 100_000],
    [100_000, 1],
  ])('preserves the entire extreme %sx%s output', (width, height) => {
    const size = getChatMediaGeometry({ dimensions: { width, height }, availableWidth: 240 })
    expect(size.width).toBeLessThanOrEqual(240)
    expect(size.height).toBeLessThanOrEqual(320)
    expect(size.width).toBeGreaterThan(0)
    expect(size.height).toBeGreaterThan(0)
    expect(size.width / size.height).toBeCloseTo(width / height, 9)
  })

  it('places four portrait results at 210x280 in a 996px column', () => {
    const gallery = getChatMediaGalleryGeometry(Array(4).fill({ dimensions: { width: 600, height: 800 } }), 996)
    expect(gallery.items).toHaveLength(4)
    expect(gallery.items.every((item) => item.width === 210 && item.height === 280)).toBe(true)
    expect(gallery.overflows).toBe(false)
  })

  it('fits a readable 200-280px row when possible and otherwise scrolls instead of hiding results', () => {
    const inputs = Array(4).fill({ dimensions: { width: 600, height: 800 } })
    const fitted = getChatMediaGalleryGeometry(inputs, 700)
    expect(fitted.rowHeight).toBeGreaterThanOrEqual(200)
    expect(fitted.rowHeight).toBeLessThan(280)
    expect(fitted.overflows).toBe(false)
    const narrow = getChatMediaGalleryGeometry(inputs, 500)
    expect(narrow.items).toHaveLength(4)
    expect(narrow.rowHeight).toBe(280)
    expect(narrow.overflows).toBe(true)
  })

  it('uses single-result limits for one result and retains mixed and small results', () => {
    expect(getChatMediaGalleryGeometry([{ dimensions: { width: 1080, height: 1920 } }], 996).items[0]).toMatchObject({
      width: 180,
      height: 320,
    })
    const gallery = getChatMediaGalleryGeometry(
      [
        { dimensions: { width: 80, height: 40 } },
        { dimensions: { width: 1920, height: 1080 } },
        { dimensions: { width: 1080, height: 1920 } },
      ],
      360,
    )
    expect(gallery.items).toHaveLength(3)
    expect(gallery.items[0]).toMatchObject({ width: 80, height: 40 })
    const landscape = gallery.items[1]
    const portrait = gallery.items[2]
    if (!landscape || !portrait) throw new Error('Missing gallery fixture')
    expect(landscape.width / landscape.height).toBeCloseTo(16 / 9)
    expect(portrait.width / portrait.height).toBeCloseTo(9 / 16)
    expect(gallery.overflows).toBe(true)
  })
})
