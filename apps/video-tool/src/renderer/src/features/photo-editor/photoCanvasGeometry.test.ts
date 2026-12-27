import { expect, it } from 'vitest'
import { addStrokePoint, cropBounds, fitScale, imageFrame, toImage, zoomPan, type StrokePoint } from './photoCanvasGeometry'

const view = { width: 848, height: 648 }, image = { width: 1600, height: 900 }
const frame = imageFrame(view, image, fitScale(view, image), { x: 0, y: 0 })

it('maps the fitted image in either drag direction and includes all pixels at the outer edge', () => {
  expect(frame).toEqual({ x: 24, y: 99, width: 800, height: 450 })
  const a = toImage({ x: 24, y: 99 }, frame, image, true)
  const b = toImage({ x: 970, y: 550 }, frame, image, true)
  expect(cropBounds(b, a)).toEqual({ x: 0, y: 0, ...image })
  expect(cropBounds(a, b)).toEqual(cropBounds(b, a))
  expect(toImage({ x: 824, y: 549 }, frame, image)).toEqual({ x: 1599, y: 899 })
})

it('keeps the pixel under the mouse fixed during zoom, even after panning', () => {
  const anchor = { x: 200, y: 375 }
  const moved = imageFrame(view, image, 1, { x: -117, y: 36 })
  const enlarged = imageFrame(view, image, 2, zoomPan(view, moved, anchor, 2))
  expect(toImage(anchor, enlarged, image)).toEqual(toImage(anchor, moved, image))
  const far = imageFrame(view, image, 1, { x: -5000, y: 5000 })
  expect(far.x + far.width).toBe(32)
  expect(far.y).toBe(view.height - 32)
})

it('keeps taps and the full length of a long stroke within the command limit', () => {
  const points: StrokePoint[] = []
  addStrokePoint(points, { x: 0, y: 0 })
  addStrokePoint(points, { x: 0, y: 0 })
  expect(points).toEqual([[0, 0]])
  for (let x = 1; x <= 5000; x++) addStrokePoint(points, { x, y: x + 1 })
  expect(points.length).toBeLessThanOrEqual(1024)
  expect(points[0]).toEqual([0, 0])
  expect(points.at(-1)).toEqual([5000, 5001])
})
