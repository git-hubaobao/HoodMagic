import { describe, expect, it } from 'vitest'

import {
  arrangeCanvasSelection,
  type CanvasSelectionGeometry,
  expandCanvasSelectionIds,
} from './canvasMultiSelectionModel'

const geometry = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  groupId?: string,
): CanvasSelectionGeometry => ({
  id,
  ...(groupId ? { groupId } : {}),
  position: { x, y },
  width,
  height,
})

describe('canvas multi-selection model', () => {
  it('keeps member selection exact by default instead of treating groupId as selection intent', () => {
    const nodes = [{ id: 'a', groupId: 'group-1' }, { id: 'b', groupId: 'group-1' }, { id: 'c' }]
    expect([...expandCanvasSelectionIds(nodes, new Set(['a', 'c', 'missing']))]).toEqual(['a', 'c'])
  })

  it('expands partial selection to every member of an existing group', () => {
    const nodes = [{ id: 'a', groupId: 'group-1' }, { id: 'b', groupId: 'group-1' }, { id: 'c' }]

    expect([...expandCanvasSelectionIds(nodes, new Set(['a', 'c']), 'groups')]).toEqual(['a', 'b', 'c'])
  })

  it('aligns mixed-size nodes by their visible right and bottom edges', () => {
    const nodes = [geometry('a', 0, 0, 100, 80), geometry('b', 200, 120, 50, 40), geometry('c', 400, 220, 100, 100)]

    expect(Object.fromEntries(arrangeCanvasSelection(nodes, 'right'))).toEqual({
      a: { x: 400, y: 0 },
      b: { x: 450, y: 120 },
      c: { x: 400, y: 220 },
    })
    expect(Object.fromEntries(arrangeCanvasSelection(nodes, 'bottom'))).toEqual({
      a: { x: 0, y: 240 },
      b: { x: 200, y: 280 },
      c: { x: 400, y: 220 },
    })
  })

  it('distributes mixed-size nodes with equal visible gaps', () => {
    const nodes = [geometry('a', 0, 0, 100, 80), geometry('b', 180, 120, 50, 40), geometry('c', 400, 220, 100, 100)]
    const positions = arrangeCanvasSelection(nodes, 'distribute-horizontal')

    expect(Object.fromEntries(positions)).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 225, y: 120 },
      c: { x: 400, y: 220 },
    })
    expect(positions.get('b')!.x - (positions.get('a')!.x + 100)).toBe(125)
    expect(positions.get('c')!.x - (positions.get('b')!.x + 50)).toBe(125)
  })

  it('moves grouped nodes as one unit and preserves internal offsets', () => {
    const nodes = [
      geometry('a', 0, 0, 100, 80, 'group-1'),
      geometry('b', 120, 40, 50, 40, 'group-1'),
      geometry('c', 300, 160, 100, 100),
    ]
    const positions = arrangeCanvasSelection(nodes, 'right')

    expect(Object.fromEntries(positions)).toEqual({
      a: { x: 230, y: 0 },
      b: { x: 350, y: 40 },
      c: { x: 300, y: 160 },
    })
    expect(positions.get('b')!.x - positions.get('a')!.x).toBe(120)
    expect(positions.get('b')!.y - positions.get('a')!.y).toBe(40)
  })
})
