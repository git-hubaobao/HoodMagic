import { describe, expect, it, vi } from 'vitest'

import {
  canvasMultiSelectionToolbarAnchorForFrame,
  canvasMultiSelectionToolbarAnchorForNodeSelection,
  openCanvasMultiSelectionToolbar,
  resolveCanvasMultiSelectionToolbarState,
} from './canvasGroupFrameToolbarModel'

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    bottom: top + height,
    height,
    left,
    right: left + width,
    toJSON: () => ({}),
    top,
    width,
    x: left,
    y: top,
  }) as DOMRect

describe('canvas multi-selection toolbar model', () => {
  it('derives one explicit toolbar state for an exact group, mixed selection, and invalid selection', () => {
    const nodes = [{ id: 'image-1', groupId: 'portrait' }, { id: 'video-1', groupId: 'portrait' }, { id: 'text-1' }]

    expect(resolveCanvasMultiSelectionToolbarState(nodes, new Set(['image-1', 'video-1']), { x: 360, y: 120 })).toEqual(
      {
        canGroup: false,
        canUngroup: true,
        clientPoint: { x: 360, y: 120 },
        nodeCount: 2,
        selectionGroupId: 'portrait',
      },
    )
    expect(
      resolveCanvasMultiSelectionToolbarState(nodes, new Set(['image-1', 'video-1', 'text-1']), {
        x: 360,
        y: 120,
      }),
    ).toEqual({
      canGroup: true,
      canUngroup: true,
      clientPoint: { x: 360, y: 120 },
      nodeCount: 3,
    })
    expect(resolveCanvasMultiSelectionToolbarState(nodes, new Set(['image-1']), { x: 0, y: 0 })).toBeUndefined()
    expect(
      resolveCanvasMultiSelectionToolbarState(nodes, new Set(['missing', 'text-1']), { x: 0, y: 0 }),
    ).toBeUndefined()
  })

  it('anchors a node selection at its title-inclusive upper center', () => {
    const title = { getBoundingClientRect: () => rect(212, 150, 96, 18) } as HTMLElement
    const image = {
      dataset: { id: 'image-1' },
      getBoundingClientRect: () => rect(200, 180, 120, 100),
      querySelector: vi.fn(() => title),
    } as unknown as HTMLElement
    const video = {
      dataset: { id: 'video-1' },
      getBoundingClientRect: () => rect(420, 260, 240, 140),
      querySelector: vi.fn(() => null),
    } as unknown as HTMLElement
    const stage = { querySelectorAll: vi.fn(() => [image, video]) } as unknown as HTMLElement

    expect(
      canvasMultiSelectionToolbarAnchorForNodeSelection(stage, new Set(['image-1', 'video-1']), { x: 0, y: 0 }),
    ).toEqual({ x: 430, y: 150 })
  })

  it('keeps the group toolbar clear of the upward group grip while converting to client coordinates', () => {
    expect(
      canvasMultiSelectionToolbarAnchorForFrame(
        { bottom: 418, height: 286, left: 182, right: 678, top: 132, width: 496 },
        rect(100, 80, 1200, 800),
      ),
    ).toEqual({ x: 530, y: 190 })
  })

  it('opens the shared toolbar through one state projection for every selection entry point', () => {
    const setToolbar = vi.fn()
    const nodes = [
      { id: 'image-1', groupId: 'portrait' },
      { id: 'video-1', groupId: 'portrait' },
    ]

    expect(
      openCanvasMultiSelectionToolbar(setToolbar, nodes, new Set(['image-1', 'video-1']), { x: 320, y: 160 }),
    ).toEqual({
      canGroup: false,
      canUngroup: true,
      clientPoint: { x: 320, y: 160 },
      nodeCount: 2,
      selectionGroupId: 'portrait',
    })
    expect(setToolbar).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ selectionGroupId: 'portrait', canGroup: false, canUngroup: true }),
    )
  })
})
