import type { VideoAnnotationKeyframe, VideoAnnotationObject } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import {
  commitAnnotationHistory,
  formatAnnotationTime,
  hasAnnotationContent,
  moveAnnotation,
  normalizedPoint,
  redoAnnotationHistory,
  resizeAnnotation,
  undoAnnotationHistory,
} from './videoAnnotationModel'

const rectangle: VideoAnnotationObject = {
  id: 'rectangle',
  type: 'rectangle',
  points: [
    { x: 0.1, y: 0.2 },
    { x: 0.4, y: 0.5 },
  ],
  color: '#ff0000',
  width: 0.005,
}
const frame: VideoAnnotationKeyframe['frame'] = {
  id: 'frame',
  sourceRevision: 'source',
  timestamp: 1,
  requestedTimestamp: 1,
  width: 1920,
  height: 1080,
  durationSeconds: 4,
  previewUrl: 'media://frame',
}

describe('video annotation geometry and gesture history', () => {
  it.each([
    { left: 100, top: 240, width: 960, height: 540 },
    { left: 210, top: 100, width: 270, height: 480 },
    { left: 50, top: 90, width: 640, height: 360 },
  ])('uses the fitted image bounds across orientation and viewport scale: %j', (rect) => {
    expect(normalizedPoint(rect.left + rect.width * 0.25, rect.top + rect.height * 0.75, rect)).toEqual({
      x: 0.25,
      y: 0.75,
    })
    expect(normalizedPoint(rect.left - 10, rect.top + rect.height + 10, rect)).toEqual({ x: 0, y: 1 })
  })
  it('clamps the entire object at the frame boundary without changing its size', () => {
    const moved = moveAnnotation(rectangle, -1, 1)
    expect(moved.points[0]).toEqual({ x: 0, y: 0.7 })
    expect(moved.points[1]?.x).toBeCloseTo(0.3)
    expect(moved.points[1]?.y).toBe(1)
    expect(rectangle.points[0]).toEqual({ x: 0.1, y: 0.2 })
  })
  it('resizes either arrow endpoint and scales text font with the box height', () => {
    const arrow = { ...rectangle, type: 'arrow' as const }
    expect(resizeAnnotation(arrow, { x: 0.6, y: 0.7 }, 0).points).toEqual([{ x: 0.6, y: 0.7 }, rectangle.points[1]])
    expect(resizeAnnotation(arrow, { x: 0.8, y: 0.9 }, 1).points).toEqual([rectangle.points[0], { x: 0.8, y: 0.9 }])
    const text = resizeAnnotation({ ...rectangle, type: 'text', text: '中文标注', fontSize: 0.03 }, { x: 0.7, y: 0.8 })
    expect(text.fontSize).toBeCloseTo(0.06)
  })
  it('resizes every brush point while preserving the opposite bounding corner', () => {
    const brush = {
      ...rectangle,
      type: 'brush' as const,
      points: [
        { x: 0.1, y: 0.2 },
        { x: 0.2, y: 0.3 },
        { x: 0.4, y: 0.5 },
      ],
    }
    const scaled = resizeAnnotation(brush, { x: 0.7, y: 0.8 })
    expect(scaled.points).toHaveLength(3)
    expect(scaled.points[0]).toEqual(brush.points[0])
    expect(scaled.points[1]?.x).toBeCloseTo(0.3)
    expect(scaled.points[2]?.y).toBeCloseTo(0.8)
    expect(brush.points[2]).toEqual({ x: 0.4, y: 0.5 })
  })
  it('undoes one completed gesture, redoes it, and discards redo on a new edit', () => {
    const empty = { past: [], present: [{ frame, objects: [] }], future: [] }
    const drawn = commitAnnotationHistory(empty, [{ frame, objects: [rectangle] }])
    const moved = commitAnnotationHistory(drawn, [{ frame, objects: [moveAnnotation(rectangle, 0.1, 0.1)] }])
    expect(undoAnnotationHistory(moved).present).toEqual(drawn.present)
    expect(redoAnnotationHistory(undoAnnotationHistory(moved))).toEqual(moved)
    expect(commitAnnotationHistory(undoAnnotationHistory(moved), [{ frame, objects: [] }]).future).toEqual([])
    expect(commitAnnotationHistory(drawn, drawn.present)).toBe(drawn)
  })
})

it('retains description-only frames and formats actual times at millisecond precision', () => {
  expect(hasAnnotationContent({ frame, objects: [], description: 'Edit this frame' })).toBe(true)
  expect(hasAnnotationContent({ frame, objects: [], description: '  \n ' })).toBe(false)
  expect(hasAnnotationContent({ frame, objects: [rectangle] })).toBe(true)
  expect(formatAnnotationTime(2.35)).toBe('00:02.350')
  expect(formatAnnotationTime(61.007)).toBe('01:01.007')
  expect(formatAnnotationTime(59.9999)).toBe('01:00.000')
})
