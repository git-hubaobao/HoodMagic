import { describe, expect, it } from 'vitest'
import { canvasAlignmentGuides } from './canvasAlignmentGuides'

const node = (id: string, x: number, y: number) => ({ id, position: { x, y }, measured: { width: 20, height: 20 } })

describe('canvasAlignmentGuides', () => {
  it('finds edge/center alignment against the entire dragged selection without moving it', () => {
    const first = node('first', 12, 0), second = node('second', 30, 30)
    const stationary = node('neighbor', 10, 95)
    expect(canvasAlignmentGuides([first, second], [first, second, stationary], 1)).toEqual([
      { axis: 'x', at: 30, from: 0, to: 115 },
    ])
    expect(first.position).toEqual({ x: 12, y: 0 })
    expect(second.position).toEqual({ x: 30, y: 30 })
  })

  it('ignores the moving, hidden, unmeasured, relative and very remote targets', () => {
    const moving = node('moving', 10, 10)
    expect(canvasAlignmentGuides([moving], [
      moving,
      { ...node('hidden', 10, 60), hidden: true },
      { ...node('relative', 10, 60), parentId: 'parent' },
      { id: 'unmeasured', position: { x: 10, y: 60 } },
      node('remote', 10, 2000),
    ], 1)).toEqual([])
  })

  it('uses a screen-pixel tolerance independent of graph zoom', () => {
    const moving = node('moving', 13, 0), target = node('target', 10, 100)
    expect(canvasAlignmentGuides([moving], [target], 1)).toHaveLength(1)
    expect(canvasAlignmentGuides([moving], [target], 2)).toEqual([])
  })
})
