import { describe, expect, it } from 'vitest'
import { layoutDirectorTrajectoryLabels } from './directorTrajectoryLabels'

const assertReadable = (labels: ReturnType<typeof layoutDirectorTrajectoryLabels>, width: number, height: number) => {
  for (const [index, label] of labels.entries()) {
    expect(label.left).toBeGreaterThanOrEqual(8); expect(label.top).toBeGreaterThanOrEqual(8)
    expect(label.left + label.width).toBeLessThanOrEqual(width - 8); expect(label.top + label.height).toBeLessThanOrEqual(height - 8)
    for (const other of labels.slice(index + 1)) expect(label.left + label.width + 5 <= other.left || other.left + other.width + 5 <= label.left || label.top + label.height + 5 <= other.top || other.top + other.height + 5 <= label.top).toBe(true)
  }
}
describe('trajectory time label placement', () => {
  it('retains all nine orbit timestamps when a side view projects them together', () => {
    const anchors = Array.from({ length: 9 }, (_, frame) => ({ frame, x: 470 + frame * 15, y: 190 - frame * 3 }))
    const labels = layoutDirectorTrajectoryLabels(anchors, 1280, 720)
    expect(labels.map(label => label.frame)).toEqual(anchors.map(anchor => anchor.frame)); assertReadable(labels, 1280, 720)
    expect(layoutDirectorTrajectoryLabels(anchors, 1280, 720)).toEqual(labels)
  })
  it('keeps labels inside the image at each corner', () => {
    const labels = layoutDirectorTrajectoryLabels([{ frame: 0, x: 0, y: 0 }, { frame: 1, x: 1280, y: 0 }, { frame: 2, x: 0, y: 720 }, { frame: 3, x: 1280, y: 720 }], 1280, 720)
    expect(labels).toHaveLength(4); assertReadable(labels, 1280, 720)
  })
  it('preserves readable endpoint times at image capacity without overlapping', () => {
    const labels = layoutDirectorTrajectoryLabels(Array.from({ length: 100 }, (_, frame) => ({ frame, x: 100, y: 70 })), 320, 180)
    expect(labels.some(label => label.frame === 0)).toBe(true); expect(labels.some(label => label.frame === 99)).toBe(true)
    expect(labels.length).toBeGreaterThan(2); assertReadable(labels, 320, 180)
  })
  it('does not emit non-finite or impossible rectangles', () => {
    expect(layoutDirectorTrajectoryLabels([{ frame: 0, x: NaN, y: 0 }], 1280, 720)).toEqual([])
    expect(layoutDirectorTrajectoryLabels([{ frame: 0, x: 0, y: 0 }], 40, 30)).toEqual([])
  })
})
